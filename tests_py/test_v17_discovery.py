"""v0.17 线2：发现漏斗/增量采集/新鲜度 SLA/扩采集量单测。

覆盖：条件请求缓存（304 跳过正文）、源健康退避与分位、并行收集
截止纪律、feed 容错解析（36氪未闭合 CDATA）、热榜解析器、WBI
签名、ATS 新平台解析、DEV/Trending 解析、HN 轻量模式截止、
项目质量门扩源与 HN 占比平衡、hot 漏斗四段计数。
"""
import hashlib
import json
import time
import unittest
import urllib.parse

from earningrouter.domestic_fast import (
    _cls_signed_query, _wbi_sign, parse_36kr_rank, parse_baidu_hot,
    parse_bili_hotword, parse_cls_telegraph, parse_csdn_hot,
    parse_hellogithub, parse_jin10_flash, parse_smzdm_rank,
    parse_thepaper_hot, parse_toutiao_hot, parse_weibo_hot,
    parse_wscn_lives, parse_zhihu_hot)
from earningrouter.hot import build_hot, funnel_counts
from earningrouter.http_client import (
    ConditionalCache, Response, SourceError, SourceHealth,
    cached_request, collect_parallel, percentile)
from earningrouter.more_sources import _slug_title
from earningrouter.open_sources import (
    collect_hn, parse_ats_jobs, parse_devto_articles,
    parse_feed_entries, parse_github_trending)
from earningrouter.projects import (
    assess_signal_quality, balance_platform_share)


class _Headers(dict):
    def get(self, key, default=None):
        return super().get(key, default)


def resp(text, status=200, headers=None):
    return Response(status, _Headers(headers or {}), text, "https://x.example/")


class SurrogateScrubTest(unittest.TestCase):
    def test_scrub_and_content_hash(self):
        from earningrouter.connectors import content_hash
        from earningrouter.http_client import scrub_surrogates
        bad = {"title": "副业\ud83d残片", "tags": ["ok\ud83e"]}
        clean = scrub_surrogates(bad)
        self.assertEqual(clean["title"], "副业\ufffd残片")
        clean["title"].encode("utf-8")  # 不抛错
        # 历史快照含孤代理时 content_hash 不中断构建
        digest = content_hash(bad)
        self.assertEqual(len(digest), 64)


class ConditionalCacheTest(unittest.TestCase):
    def test_304_reuses_cached_body_and_saves_bytes(self):
        cache = ConditionalCache()
        calls = []

        def fetcher(url, etag=None, last_modified=None, **kw):
            calls.append((etag, last_modified))
            if etag == '"v1"':
                return resp("", status=304)
            return resp("正文内容", headers={"ETag": '"v1"'})

        first, nm1 = cached_request("https://x.example/feed", cache,
                                    fetcher=fetcher)
        self.assertFalse(nm1)
        self.assertEqual(first.text, "正文内容")
        second, nm2 = cached_request("https://x.example/feed", cache,
                                     fetcher=fetcher)
        self.assertTrue(nm2)
        self.assertEqual(second.text, "正文内容")  # 304 沿用缓存正文
        self.assertEqual(calls[1], ('"v1"', None))  # 发了 If-None-Match
        stats = cache.snapshot_stats()
        self.assertEqual(stats["notModified"], 1)
        self.assertGreater(stats["bytesSaved"], 0)

    def test_no_validators_no_cache_entry(self):
        cache = ConditionalCache()
        cached_request("https://x.example/a", cache,
                       fetcher=lambda url, **kw: resp("无校验器"))
        self.assertEqual(cache.snapshot_stats()["entries"], 0)


class SourceHealthTest(unittest.TestCase):
    def test_backoff_grows_and_resets(self):
        health = SourceHealth()
        health.record("s1", False, latency_ms=100, error="boom",
                      now_ms=1000, now_iso="t1")
        state = health.snapshot()["s1"]
        self.assertEqual(state["consecutiveFailures"], 1)
        self.assertEqual(state["backoffUntilMs"], 1000 + 60_000)
        self.assertTrue(health.should_skip("s1", now_ms=2000))
        self.assertFalse(health.should_skip("s1", now_ms=100_000))
        health.record("s1", False, error="boom2", now_ms=2000, now_iso="t2")
        self.assertEqual(health.snapshot()["s1"]["backoffUntilMs"],
                         2000 + 120_000)  # 指数退避 60->120
        health.record("s1", True, latency_ms=50, now_ms=3000, now_iso="t3")
        state = health.snapshot()["s1"]
        self.assertEqual(state["consecutiveFailures"], 0)
        self.assertIsNone(state["backoffUntilMs"])
        self.assertEqual(state["lastSuccessAt"], "t3")
        self.assertEqual(state["failures"], 2)
        self.assertEqual(state["successes"], 1)

    def test_retry_after_wins_over_backoff(self):
        health = SourceHealth()
        err = SourceError("限流", "limited", retry_after=9_999_999)
        health.record("s", False, error=err, now_ms=1000, now_iso="t")
        self.assertEqual(health.snapshot()["s"]["backoffUntilMs"], 9_999_999)

    def test_percentile_and_latency_stats(self):
        self.assertIsNone(percentile([], 50))
        self.assertEqual(percentile([10, 20, 30, 40], 50), 20)
        self.assertEqual(percentile([10, 20, 30, 40], 95), 40)
        health = SourceHealth()
        for ms in (100, 200, 300):
            health.record("s", True, latency_ms=ms, now_iso="t")
        state = health.snapshot()["s"]
        self.assertEqual(state["latencyP50Ms"], 200)
        self.assertEqual(state["latencyP95Ms"], 300)

    def test_restore_from_previous_snapshot(self):
        health = SourceHealth({"s": {"attempts": 5, "failures": 2,
                                     "consecutiveFailures": 2,
                                     "backoffUntilMs": 5000,
                                     "lastSuccessAt": "old"}})
        self.assertTrue(health.should_skip("s", now_ms=4000))
        self.assertEqual(health.snapshot()["s"]["attempts"], 5)


class CollectParallelTest(unittest.TestCase):
    def test_deadline_returns_partial_without_blocking(self):
        def slow():
            time.sleep(2.0)
            return ["慢"]

        started = time.monotonic()
        results, failures = collect_parallel(
            [("快", lambda: ["快"]), ("慢", slow)],
            time.monotonic() + 0.3, max_workers=2)
        elapsed = time.monotonic() - started
        self.assertLess(elapsed, 1.5)  # 不被慢任务拖死
        self.assertEqual(results.get("快"), ["快"])
        self.assertTrue(any("超时" in f for f in failures))

    def test_failure_visible_not_swallowed(self):
        def boom():
            raise SourceError("挂了")

        results, failures = collect_parallel(
            [("坏", boom)], time.monotonic() + 5, max_workers=1)
        self.assertEqual(results, {})
        self.assertIn("挂了", failures[0])


class FeedParseTest(unittest.TestCase):
    def test_unclosed_cdata_fallback(self):
        # 36氪 feed 形态：description CDATA 内含 ]]> 导致 ET 解析失败
        text = ('<?xml version="1.0"?><rss><channel>'
                '<item><title>36氪文章</title>'
                '<link><![CDATA[https://36kr.com/p/123?f=rss]]></link>'
                '<pubDate>2026-12-14 08:00:00 +0800</pubDate>'
                '<description><![CDATA[正文 ]]> 残片</description></item>'
                '<item><title>第二篇</title><link>http://36kr.com/p/456</link>'
                '<description>摘要</description></item>'
                '</channel></rss>')
        entries = parse_feed_entries(text)
        self.assertEqual(len(entries), 2)
        self.assertEqual(entries[0]["link"], "https://36kr.com/p/123?f=rss")
        self.assertEqual(entries[1]["link"], "https://36kr.com/p/456")  # http 升级

    def test_slug_title_strips_mixed_case_id(self):
        title = _slug_title(
            "https://www.indiehackers.com/post/"
            "do-founders-care-about-dr4-2AeZVo7AGqDT1YvzHjkZ")
        self.assertEqual(title, "Do founders care about dr4")


class HotlistParseTest(unittest.TestCase):
    def test_weibo_zhihu_toutiao(self):
        weibo = parse_weibo_hot({"data": {"realtime": [
            {"mid": "1", "word": "副业热搜", "num": 100,
             "onboard_time": 1797133073}]}})
        self.assertEqual(weibo[0]["platform"], "微博")
        self.assertIn("副业", weibo[0]["moneyKeywords"])
        zhihu = parse_zhihu_hot({"data": [{"target": {
            "id": "9", "title": "如何做副业", "excerpt": "摘要",
            "created": 1797133073,
            "url": "https://www.zhihu.com/question/123"},
            "detail_text": "100 万热度"}]})
        self.assertEqual(zhihu[0]["source"]["url"],
                         "https://www.zhihu.com/question/123")
        toutiao = parse_toutiao_hot({"data": [{
            "ClusterIdStr": "77", "Title": "头条话题", "HotValue": "9"}]})
        self.assertEqual(toutiao[0]["platform"], "今日头条")

    def test_baidu_36kr_thepaper_wscn_cls_jin10(self):
        sdata = json.dumps({"data": {"cards": [{"content": [
            {"word": "百度热搜词", "desc": "描述", "query": "百度热搜词",
             "index": 1}]}]}})
        baidu = parse_baidu_hot(f"<!--s-data:{sdata}-->")
        self.assertEqual(baidu[0]["title"], "百度热搜词")
        kr = parse_36kr_rank({"data": {"hotRankList": [{
            "itemId": "411", "publishTime": "2026-12-14T00:00:00Z",
            "templateMaterial": {"widgetTitle": "36氪热榜文",
                                 "authorName": "作者"}}]}})
        self.assertEqual(kr[0]["source"]["url"], "https://www.36kr.com/p/411")
        paper = parse_thepaper_hot({"data": {"hotNews": [{
            "contId": "55", "name": "澎湃热榜文", "pubTime": 1797133073000}]}})
        self.assertEqual(paper[0]["platform"], "澎湃新闻")
        wscn = parse_wscn_lives({"data": {"items": [{
            "id": "a1", "content_text": "快讯内容", "display_time": 1797133073}]}})
        self.assertEqual(wscn[0]["platform"], "华尔街见闻")
        cls = parse_cls_telegraph({"data": {"roll_data": [{
            "id": 7, "title": "电报标题", "brief": "电报摘要",
            "ctime": 1797133073, "is_ad": 0}, {
            "id": 8, "title": "广告", "brief": "", "is_ad": 1}]}})
        self.assertEqual(len(cls), 1)  # 广告过滤
        jin10 = parse_jin10_flash(
            'var newest = [{"id":"1","time":"2026-12-14 10:00:00",'
            '"data":{"content":"金十快讯内容"}}];')
        self.assertEqual(jin10[0]["platform"], "金十数据")

    def test_csdn_hellogithub_smzdm_hotword_and_cls_sign(self):
        csdn = parse_csdn_hot({"data": [{
            "articleTitle": "副业接单指南",
            "articleDetailUrl": "https://blog.csdn.net/a/1",
            "nickName": "作者", "viewCount": 100}]})
        self.assertEqual(csdn[0]["platform"], "CSDN")
        hg = parse_hellogithub({"data": [{
            "item_id": "abc", "full_name": "o/r", "title": "工具介绍",
            "summary": "摘要", "primary_lang": "Python", "author": "o"}]})
        self.assertEqual(hg[0]["platform"], "GitHub")
        smzdm = parse_smzdm_rank({"data": [{
            "article_id": "99", "title": "好价标题", "content": "内容",
            "channel_name": "好价", "publish_time": 1797133073}]})
        self.assertIn("smzdm.com/p/99", smzdm[0]["source"]["url"])
        hotword = parse_bili_hotword({"list": [{
            "show_name": "B站热搜词", "score": 100}]})
        self.assertEqual(hotword[0]["platform"], "B站")
        query = _cls_signed_query({"rn": "30"})
        self.assertIn("sign=", query)
        self.assertIn("appName=CailianpressWeb", query)

    def test_wbi_sign_deterministic_shape(self):
        signed = _wbi_sign({"rid": "0", "type": "all"},
                           "7cd084941338484aae1ad9425b84077c",
                           "4932caff0ff746eab6f01bf08b70ac45")
        self.assertIn("w_rid=", signed)
        self.assertIn("wts=", signed)
        self.assertIn("rid=0", signed)


class AtsParseTest(unittest.TestCase):
    def test_workable_smartrecruiters_bamboohr(self):
        wk = parse_ats_jobs({"company": "Acme", "ats": "workable",
                             "slug": "acme"}, {"jobs": [{
            "title": "Engineer", "shortcode": "ABC", "city": "London",
            "country": "UK", "telecommuting": True,
            "url": "https://apply.workable.com/j/ABC",
            "published_on": "2026-12-01", "employment_type": "Full-time",
            "department": "Eng", "description": "d"}]})
        self.assertEqual(len(wk), 1)
        self.assertIn("Remote", wk[0]["locationText"])
        sr = parse_ats_jobs({"company": "AbbVie", "ats": "smartrecruiters",
                             "slug": "AbbVie"}, {"content": [{
            "id": "123", "name": "Scientist",
            "location": {"city": "Irvine", "country": "us", "remote": True},
            "releasedDate": "2026-12-14T00:00:00Z",
            "typeOfEmployment": {"label": "Full-time"},
            "function": {"label": "Research"}}]})
        self.assertEqual(len(sr), 1)
        self.assertIn("jobs.smartrecruiters.com/AbbVie/123",
                      sr[0]["source"]["url"])
        bb = parse_ats_jobs({"company": "Acme", "ats": "bamboohr",
                             "slug": "acme"}, {"result": [{
            "id": "9", "jobOpeningName": "Designer", "isRemote": True,
            "location": {"city": "NYC", "state": "NY"},
            "employmentStatusLabel": "Permanent",
            "departmentLabel": "Design"}]})
        self.assertEqual(len(bb), 1)
        self.assertIn("acme.bamboohr.com/careers/9", bb[0]["source"]["url"])


class DevTrendingParseTest(unittest.TestCase):
    def test_devto_and_trending(self):
        dev = parse_devto_articles([{
            "id": 1, "title": "How I made $5k with my SaaS",
            "url": "https://dev.to/a/b", "description": "story",
            "tag_list": ["saas"], "positive_reactions_count": 42,
            "comments_count": 3, "user": {"name": "Ann"},
            "published_at": "2026-12-14T00:00:00Z"}], "副业")
        self.assertEqual(dev[0]["platform"], "DEV Community")
        self.assertIn("42 赞", dev[0]["description"])
        html = ('<article class="Box-row"><h2>'
                '<a href="/owner/repo">owner / repo</a></h2>'
                '<p class="col-9">A tool to make money</p>'
                '<span itemprop="programmingLanguage">Python</span>'
                '<a href="/owner/repo/stargazers">1,234</a>'
                '56 stars today</article>')
        trending = parse_github_trending(html)
        self.assertEqual(len(trending), 1)
        self.assertIn("★ 1,234", trending[0]["description"])
        self.assertIn("近期 +56 星", trending[0]["description"])


class HnLightTest(unittest.TestCase):
    def test_light_mode_skips_deep_sections_and_respects_deadline(self):
        calls = []

        def fetcher(url, **kw):
            calls.append(url)
            time.sleep(0.05)
            return resp(json.dumps({"hits": [{
                "objectID": str(len(calls)), "title": "Show HN: side hustle tool",
                "author": "a", "created_at": "2026-12-14T00:00:00Z",
                "url": "https://example.com", "points": 5,
                "num_comments": 1, "story_text": "make money"}]}))

        started = time.monotonic()
        result = collect_hn({"id": "hn-signals"}, fetcher=fetcher,
                            budget_seconds=5, light=True)
        self.assertLess(time.monotonic() - started, 5)
        self.assertTrue(result["items"])
        self.assertFalse(any("numericFilters" in u for u in calls))
        self.assertFalse(any("Who+is+hiring" in u or "Who%20is%20hiring" in u
                             for u in calls))


class ProjectGateTest(unittest.TestCase):
    def _item(self, platform, title, url, description=""):
        return {"signalPlatform": platform, "platform": platform,
                "title": title, "company": "作者",
                "description": description,
                "source": {"url": url}}

    def test_new_platform_gates(self):
        keep, _ = assess_signal_quality(self._item(
            "Starter Story", "Brumate",
            "https://www.starterstory.com/businesses/brumate"))
        self.assertTrue(keep)  # 精选案例直通
        keep, _ = assess_signal_quality(self._item(
            "Starter Story", "Some news",
            "https://www.starterstory.com/blog/news"))
        self.assertFalse(keep)  # blog 资讯仍需强证据
        keep, _ = assess_signal_quality(self._item(
            "Indie Hackers", "My product",
            "https://www.indiehackers.com/product/my-product"))
        self.assertTrue(keep)
        keep, _ = assess_signal_quality(self._item(
            "Indie Hackers", "Got 3 paid clients this week",
            "https://www.indiehackers.com/post/x"))
        self.assertTrue(keep)  # 收益里程碑表述
        keep, _ = assess_signal_quality(self._item(
            "掘金", "Vue3 源码解析：响应式原理",
            "https://juejin.cn/post/1"))
        self.assertFalse(keep)  # 纯技术帖拒绝
        keep, _ = assess_signal_quality(self._item(
            "掘金", "独立开发副业：我靠接单月入过万",
            "https://juejin.cn/post/2"))
        self.assertTrue(keep)
        keep, _ = assess_signal_quality(self._item(
            "DEV Community", "How I built a SaaS that makes $2k/month",
            "https://dev.to/a/b"))
        self.assertTrue(keep)

    def test_hn_share_balance(self):
        def card(i, platform, quality_kw=1):
            return {"id": f"{platform}-{i}", "projectPlatform": platform,
                    "moneyKeywords": ["x"] * quality_kw,
                    "revenueClaim": None, "revenueEvidence": "unverified",
                    "detail": {"infoLevel": "limited"}}

        cards = [card(i, "Hacker News", quality_kw=i % 3) for i in range(90)]
        cards += [card(i, "GitHub") for i in range(10)]
        kept, stats = balance_platform_share(cards)
        hn = [c for c in kept if c["projectPlatform"] == "Hacker News"]
        self.assertEqual(len(hn), 40)  # 10 * 0.8/0.2
        self.assertEqual(stats["Hacker News"]["cappedOut"], 50)
        self.assertLessEqual(stats["Hacker News"]["shareAfter"], 0.8)
        # 高质量卡优先保留
        self.assertTrue(all(len(c["moneyKeywords"]) >= 1 for c in hn))


class DiscoveryFreshnessTest(unittest.TestCase):
    def test_theme_fresh_counts(self):
        from earningrouter.discovery import aggregate_discovery
        now = 1797216000000
        from datetime import datetime, timezone
        fetched = datetime.fromtimestamp(
            (now - 1800000) / 1000, timezone.utc).strftime(
                "%Y-%m-%dT%H:%M:%SZ")  # 30 分钟前抓取
        items = [{
            "id": f"i{n}", "kind": "signal", "title": "AI 智能体副业赚钱项目分享",
            "description": "人工智能 agent 副业", "platform": "博客",
            "signalTopic": "AI变现",
            "publishedAt": "2026-12-10T00:00:00Z",
            "fetchedAt": fetched,
            "source": {"url": f"https://example.com/{n}"},
            "moneyKeywords": ["副业"],
        } for n in range(3)]
        themes = aggregate_discovery(items, now)
        self.assertTrue(themes)
        self.assertTrue(any(t.get("fresh1h") == 3 for t in themes))
        self.assertTrue(all("fresh24h" in t for t in themes))


class FunnelTest(unittest.TestCase):
    def test_funnel_four_stages(self):
        now = time.time() * 1000
        seed = [{"id": "s1", "kind": "signal", "title": "种子搞钱帖",
                 "source": {"url": "https://example.com/seed"},
                 "moneyKeywords": ["副业"]}]
        fresh = [
            {"id": "n1", "kind": "signal", "title": "新副业帖一",
             "source": {"url": "https://example.com/new1"},
             "moneyKeywords": ["副业"], "publishedAt": "2026-12-14T00:00:00Z"},
            {"id": "n2", "kind": "signal", "title": "无关新闻",
             "source": {"url": "https://example.com/news"},
             "moneyKeywords": [], "publishedAt": "2026-12-14T00:00:00Z"},
            {"id": "s1", "kind": "signal", "title": "种子搞钱帖",
             "source": {"url": "https://example.com/seed"},
             "moneyKeywords": ["副业"], "publishedAt": "2026-12-14T00:00:00Z"},
            {"id": "n3", "kind": "signal", "title": "新副业帖二赚钱方法",
             "source": {"url": "https://example.com/new2"},
             "moneyKeywords": ["赚钱"], "publishedAt": "2026-12-14T00:00:00Z"},
        ]
        funnel, new_items = funnel_counts(fresh, seed, now,
                                          ranked_ids={"n1"})
        self.assertEqual(funnel["collected"], 4)
        self.assertEqual(funnel["moneyHit"], 3)
        self.assertEqual(funnel["dedupedNew"], 2)  # 种子重复被剔除
        self.assertEqual(funnel["ranked"], 1)
        self.assertEqual({it["id"] for it in new_items}, {"n1", "n3"})


if __name__ == "__main__":
    unittest.main()
