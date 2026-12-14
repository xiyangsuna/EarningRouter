"""v0.16 国内快速采集单测：解析器、国内子集筛选、并行聚合/去重/降级
（mock fetcher 按 URL 路由，线程安全）。"""
import hashlib
import json
import os
import threading
import time
import unittest
import urllib.parse
from unittest import mock

from earningrouter.domestic_fast import (
    BilibiliRiskControl, collect_domestic_fast, domestic_blog_feeds,
    domestic_rsshub_routes, parse_bilibili_ranking, parse_juejin_rank,
    parse_juejin_rss, parse_news_feed, parse_v2ex_topics)
from earningrouter.http_client import SourceError

NOW_S = "2026-12-13 10:00:00"


class Resp:
    def __init__(self, text):
        self.text = text
        self.status = 200
        self.headers = {}


def rss(title, link, summary="摘要"):
    return (f'<?xml version="1.0"?><rss version="2.0"><channel>'
            f"<item><title>{title}</title><link>{link}</link>"
            f"<description>{summary}</description>"
            f"<pubDate>Sun, 13 Dec 2026 10:00:00 +0800</pubDate></item>"
            f"</channel></rss>")


def xianbao_payload(items):
    return json.dumps({"code": 0, "data": {"items": items}})


class ParseTest(unittest.TestCase):
    def test_parse_v2ex_topics(self):
        items = parse_v2ex_topics([{
            "id": 123, "title": "分享一个副业项目",
            "url": "https://www.v2ex.com/t/123", "content": "正文",
            "created": 1797133073, "replies": 9,
            "member": {"username": "alice"}, "node": {"title": "分享创造"},
        }, {"id": 124, "title": "已删", "deleted": 1,
            "url": "https://www.v2ex.com/t/124"}], "副业")
        self.assertEqual(len(items), 1)
        item = items[0]
        self.assertEqual(item["platform"], "V2EX")
        self.assertEqual(item["kind"], "signal")
        self.assertIn("分享创造", item["description"])
        self.assertIn("副业", item["moneyKeywords"])
        self.assertIsNotNone(item["publishedAt"])

    def test_parse_juejin_rank_and_rss(self):
        items = parse_juejin_rank({"err_no": 0, "data": [{
            "content": {"content_id": "7300000000000000001",
                        "title": "AI 变现复盘", "brief": "", "ctime": 0},
            "author": {"name": "作者甲"},
            "content_counter": {"view": 100, "like": 5, "comment_count": 2},
        }, {"content": {"content_id": "bad", "title": "坏 id"}}]}, "AI变现")
        self.assertEqual(len(items), 1)
        self.assertEqual(items[0]["source"]["url"],
                         "https://juejin.cn/post/7300000000000000001")
        self.assertIsNone(items[0]["publishedAt"])  # ctime=0 不编造时间
        rss_items = parse_juejin_rss(rss("掘金文章", "https://juejin.cn/post/9"))
        self.assertEqual(rss_items[0]["platform"], "掘金")

    def test_parse_bilibili_ranking_and_risk_control(self):
        items = parse_bilibili_ranking({"code": 0, "data": {"list": [{
            "aid": 1, "bvid": "BV1xx", "title": "副业视频", "tname": "科技",
            "desc": "简介", "pubdate": 1796791296,
            "owner": {"name": "UP主"}, "stat": {"view": 1000, "like": 50},
        }]}}, "AI变现")
        self.assertEqual(items[0]["platform"], "B站")
        self.assertEqual(items[0]["source"]["url"],
                         "https://www.bilibili.com/video/BV1xx")
        with self.assertRaises(BilibiliRiskControl):
            parse_bilibili_ranking({"code": -352, "message": "-352"}, "副业")
        with self.assertRaises(SourceError):
            parse_bilibili_ranking({"code": -400, "message": "bad"}, "副业")

    def test_parse_news_feed(self):
        items = parse_news_feed(
            rss("36氪文章", "https://36kr.com/p/1?f=rss"), "36氪", "副业")
        self.assertEqual(items[0]["platform"], "36氪")
        self.assertEqual(parse_news_feed("<html>外壳</html>", "36氪", "副业"), [])


class SelectionTest(unittest.TestCase):
    def test_domestic_blog_feeds_excludes_foreign_and_dedicated(self):
        feeds = domestic_blog_feeds()
        names = {f["name"] for f in feeds}
        self.assertIn("量子位", names)
        self.assertIn("ezindie独立开发变现周刊", names)
        for excluded in ("少数派", "虎嗅", "IT之家", "掘金", "V2EX",
                         "Ahrefs Blog", "TechCrunch Startups"):
            self.assertNotIn(excluded, names)
        # 默认覆盖 moneyOnly=False（量优先），money_only=True 恢复原口径
        self.assertTrue(all(f["moneyOnly"] is False for f in feeds))
        strict = {f["name"]: f for f in domestic_blog_feeds(money_only=True)}
        self.assertTrue(strict["博客园"]["moneyOnly"])

    def test_domestic_rsshub_routes_filters_and_rotates(self):
        routes = [
            {"name": "B站热门", "platform": "B站", "path": "/bilibili/hot"},
            {"name": "知乎热榜", "platform": "知乎", "path": "/zhihu/hot"},
            {"name": "需配置", "platform": "微博", "path": "/weibo/hot",
             "needsConfig": True},
            {"name": "模板", "platform": "掘金", "path": "/juejin/{id}"},
            {"name": "海外", "platform": "GitHub", "path": "/github/trending"},
        ]
        selected, info = domestic_rsshub_routes(routes=routes, per_round=1,
                                                slot=0)
        self.assertEqual(info["total"], 2)
        self.assertEqual(len(selected), 1)
        self.assertEqual(selected[0]["moneyOnly"], False)
        selected2, _ = domestic_rsshub_routes(routes=routes, per_round=1,
                                              slot=1)
        self.assertNotEqual(selected[0]["path"], selected2[0]["path"])
        # 真实注册表：国内可跑路由应有百条量级，每轮切 120（v0.17 扩量）
        real, real_info = domestic_rsshub_routes(slot=0)
        self.assertGreaterEqual(real_info["total"], 100)
        self.assertEqual(len(real), 120)


def make_fetcher(calls=None, fail_hosts=(), slow_hosts=()):
    """按 URL 路由的 mock fetcher：每组返回少量唯一条目。"""
    lock = threading.Lock()

    def fetcher(url, **kwargs):
        if calls is not None:
            with lock:
                calls.append(url)
        host = urllib.parse.urlsplit(url).hostname or ""
        if host in slow_hosts:
            time.sleep(2)
        if host in fail_hosts:
            raise SourceError(f"{host} down")
        if host == "new.xianbao.fun":
            if "type=zdm" in url:
                return Resp(xianbao_payload([{
                    "id": "z1", "title": "值得买好价",
                    "url": "https://www.smzdm.com/p/z1/", "price": 9,
                    "published_at": NOW_S}]))
            if "/rank" in url:
                return Resp(xianbao_payload([{
                    "id": 99, "title": "榜单线报",
                    "url": "https://new.xianbao.fun/zuankeba/99.html",
                    "category": {"name": "赚客吧"}, "published_at": NOW_S}]))
            if "/shenghuo" in url:
                return Resp(xianbao_payload([{
                    "act_id": 1, "act_name": "生活红包", "cate_name": "外卖",
                    "desc": "领", "end_date": "2027-01-01",
                    "h5": "https://example.com/a"}]))
            cate = urllib.parse.parse_qs(
                urllib.parse.urlsplit(url).query).get("cate", ["all"])[0]
            return Resp(xianbao_payload([{
                "id": cate, "title": f"{cate} 线报",
                "url": f"https://new.xianbao.fun/{cate}/1.html",
                "category": {"name": cate}, "published_at": NOW_S}]))
        if host in ("www.dealnews.com", "dealnews.com"):
            return Resp(rss("Foreign Deal", "https://www.dealnews.com/1"))
        if host.endswith("smzdm.com"):
            return Resp(rss(f"好价 {host}", f"https://{host}/p/1/"))
        if host == "www.v2ex.com":
            tag = hashlib.md5(url.encode()).hexdigest()[:6]
            return Resp(json.dumps([{
                "id": int(tag, 16), "title": f"V2EX 主题 {tag}",
                "url": f"https://www.v2ex.com/t/{int(tag, 16)}",
                "content": "正文", "created": 1797133073, "replies": 1,
                "member": {"username": "bob"}, "node": {"title": "分享创造"},
            }]))
        if host == "api.juejin.cn":
            category = urllib.parse.parse_qs(
                urllib.parse.urlsplit(url).query)["category_id"][0]
            return Resp(json.dumps({"err_no": 0, "data": [{
                "content": {"content_id": "7300000000000000001"
                            if category == "1" else
                            str(7300000000000000000 + int(category[-4:])),
                            "title": "掘金综合热榜文" if category == "1"
                            else f"掘金分类文 {category[-4:]}",
                            "brief": "", "ctime": 0},
                "author": {"name": "作者甲"},
                "content_counter": {"view": 10},
            }]}))
        if host == "juejin.cn":  # RSS 与综合热榜同帖，验跨源去重
            return Resp(rss("掘金综合热榜文",
                            "https://juejin.cn/post/7300000000000000001"))
        if host == "api.bilibili.com":
            if "/x/web-interface/nav" in url:
                return Resp(json.dumps({"code": -101, "data": {"wbi_img": {
                    "img_url": "https://i0.hdslb.com/bfs/wbi/7cd084941338484aae1ad9425b84077c.png",
                    "sub_url": "https://i0.hdslb.com/bfs/wbi/4932caff0ff746eab6f01bf08b70ac45.png"}}}))
            if "/popular" in url or "rid=0" in url:
                return Resp(json.dumps({"code": 0, "data": {"list": [{
                    "aid": 1, "bvid": "BV1xx", "title": "B站热门视频",
                    "tname": "鬼畜", "desc": "", "pubdate": 1796791296,
                    "owner": {"name": "UP主"}, "stat": {"view": 100}}]}}))
            return Resp(json.dumps({"code": -352, "message": "-352"}))
        if host == "weibo.com":
            return Resp(json.dumps({"ok": 1, "data": {"realtime": [{
                "mid": "1", "word": "副业热搜", "num": 100,
                "onboard_time": 1797133073}]}}))
        if host == "www.toutiao.com":
            return Resp(json.dumps({"data": [{
                "ClusterIdStr": "123", "Title": "头条热榜话题",
                "HotValue": "100"}]}))
        if host == "rsshub.example.com":
            tag = urllib.parse.urlsplit(url).path.strip("/").replace("/", "-")
            return Resp(rss(f"RSSHub {tag}", f"https://example.com/{tag}"))
        # 其余国内博客/新闻 feed：链接域名与 feed 域名一致
        tag = hashlib.md5(url.encode()).hexdigest()[:6]
        return Resp(rss(f"国内文章 {tag}", f"https://{host}/p/{tag}"))

    return fetcher


class CollectTest(unittest.TestCase):
    def test_collect_all_groups_dedup_and_labels(self):
        calls = []
        with mock.patch.dict(os.environ, {}, clear=False):
            os.environ.pop("RSSHUB_BASE_URL", None)
            items, sources = collect_domestic_fast(
                budget_seconds=30, fetcher=make_fetcher(calls))
        by_id = {s["id"]: s for s in sources}
        self.assertEqual(by_id["rsshub"]["status"], "skipped")
        for group in ("xianbao", "deal-feeds", "blog-feeds", "domestic-news",
                      "v2ex", "juejin", "bilibili", "hotlists"):
            self.assertEqual(by_id[group]["status"], "ok", by_id[group])
            self.assertGreater(by_id[group]["count"], 0, group)
            self.assertIn("moneyHit", by_id[group])
        # 线报酷 16 频道 + 值得买 + 榜单 + 生活优惠
        self.assertEqual(by_id["xianbao"]["count"], 19)
        # DealNews 海外条目被过滤
        self.assertFalse(any(it["platform"] == "DealNews" for it in items))
        # 标注与结构
        self.assertTrue(all(it["domestic"] is True for it in items))
        self.assertTrue(all(it["region"] == "CN" for it in items))
        self.assertTrue(all(it["kind"] == "signal" for it in items))
        self.assertTrue(all(it["platform"] for it in items))
        # 跨源去重：掘金热榜综合文与 RSS 同帖只留一条
        juejin_titles = [it["title"] for it in items
                         if it["title"] == "掘金综合热榜文"]
        self.assertEqual(len(juejin_titles), 1)
        self.assertEqual(len({it["id"] for it in items}), len(items))
        self.assertEqual(sum(s["uniqueCount"] for s in sources), len(items))
        # B站：popular 2 页 + nav 取 WBI 密钥 + rid=0 成功 + rid=36
        # 返回 -352 后停止（不再打其余分区）
        bili_calls = [u for u in calls if "api.bilibili.com" in u]
        self.assertEqual(len(bili_calls), 5, bili_calls)
        self.assertTrue(any("-352" in f for f in by_id["bilibili"]["failures"]))
        # 新闻组四平台齐全
        platforms = {it["platform"] for it in items}
        for platform in ("36氪", "少数派", "虎嗅", "IT之家", "V2EX", "掘金",
                         "B站", "线报酷", "什么值得买"):
            self.assertIn(platform, platforms)

    def test_collect_rsshub_configured_only_domestic_routes(self):
        calls = []
        routes = [
            {"name": "B站热门", "platform": "B站", "path": "/bilibili/hot"},
            {"name": "知乎热榜", "platform": "知乎", "path": "/zhihu/hot"},
            {"name": "海外", "platform": "GitHub", "path": "/github/trending"},
            {"name": "需配置", "platform": "微博", "path": "/weibo/hot",
             "needsConfig": True},
        ]
        items, sources = collect_domestic_fast(
            budget_seconds=30, fetcher=make_fetcher(calls),
            rsshub_base_url="https://rsshub.example.com",
            rsshub_routes=routes)
        rsshub = {s["id"]: s for s in sources}["rsshub"]
        self.assertEqual(rsshub["status"], "ok")
        self.assertEqual(rsshub["count"], 2)
        rsshub_calls = [u for u in calls if "rsshub.example.com" in u]
        self.assertEqual(len(rsshub_calls), 2)
        self.assertFalse(any("github" in u or "weibo" in u
                             for u in rsshub_calls))

    def test_group_failure_degrades_not_raises(self):
        items, sources = collect_domestic_fast(
            budget_seconds=30,
            fetcher=make_fetcher(fail_hosts={"www.v2ex.com"}),
            rsshub_base_url="")
        by_id = {s["id"]: s for s in sources}
        self.assertEqual(by_id["v2ex"]["status"], "error")
        self.assertGreater(len(items), 0)
        self.assertEqual(by_id["xianbao"]["status"], "ok")

    def test_slow_group_times_out_within_budget(self):
        started = time.monotonic()
        items, sources = collect_domestic_fast(
            budget_seconds=1,
            fetcher=make_fetcher(slow_hosts={"api.bilibili.com"}),
            rsshub_base_url="")
        elapsed = time.monotonic() - started
        by_id = {s["id"]: s for s in sources}
        self.assertEqual(by_id["bilibili"]["status"], "timeout")
        self.assertLess(elapsed, 1.8)
        self.assertGreater(len(items), 0)


if __name__ == "__main__":
    unittest.main()
