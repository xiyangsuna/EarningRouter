"""v0.9 开源收集路线单测：固定样本，不打真实网络。"""
import json
import unittest

from earningrouter.enrich_content import transcript_key_points
from earningrouter.money import is_money_post, money_keywords
from earningrouter.open_sources import (
    collect_ats, collect_rsshub, load_ats_companies, load_rsshub_routes, parse_ats_jobs, parse_feed_entries,
    parse_github_repos, parse_hn_hits, parse_producthunt_atom)
from earningrouter.projects import load_curated_projects
from earningrouter.http_client import SourceError


class MoneyKeywordsTest(unittest.TestCase):
    def test_chinese_and_english(self):
        self.assertIn("搞钱", money_keywords("分享我的搞钱副业"))
        self.assertIn("side hustle", money_keywords("My side hustle journey"))
        self.assertIn("mrr", money_keywords("Hit $5k MRR today"))
        self.assertTrue(is_money_post("独立开发月入过万"))
        self.assertFalse(is_money_post("今天天气不错"))


class HnTest(unittest.TestCase):
    def test_parse_and_money_filter(self):
        data = {"hits": [
            {"objectID": "1", "title": "Show HN: My side hustle tool",
             "author": "alice", "url": "https://example.com/tool",
             "story_text": "It makes money online", "points": 42,
             "num_comments": 7, "created_at": "2026-12-01T00:00:00Z"},
            {"objectID": "2", "title": "Show HN: A chess engine",
             "author": "bob", "url": None, "story_text": "",
             "points": 3, "num_comments": 0,
             "created_at": "2026-12-01T00:00:00Z"},
        ]}
        items = parse_hn_hits(data, "副业", require_money=True)
        self.assertEqual(len(items), 1)
        self.assertEqual(items[0]["platform"], "Hacker News")
        self.assertIn("side hustle", items[0]["moneyKeywords"])
        all_items = parse_hn_hits(data, "副业")
        self.assertEqual(len(all_items), 2)
        self.assertIn("news.ycombinator.com", all_items[1]["source"]["url"])


class ProductHuntTest(unittest.TestCase):
    def test_parse_atom(self):
        atom = """<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom">
        <entry><id>tag:x,1</id><title>MoneyTool</title>
        <link rel="alternate" href="https://www.producthunt.com/posts/moneytool"/>
        <published>2026-12-10T00:00:00Z</published>
        <content>Make money online with AI\n Discussion\n |\n Link</content>
        <author><name>Carol</name></author></entry></feed>"""
        items = parse_producthunt_atom(atom)
        self.assertEqual(len(items), 1)
        self.assertEqual(items[0]["platform"], "Product Hunt")
        self.assertEqual(items[0]["company"], "Carol")
        self.assertNotIn("Discussion", items[0]["description"])


class GitHubTest(unittest.TestCase):
    def test_parse_repos(self):
        data = {"items": [{"id": 9, "full_name": "alice/saas-tool",
                           "html_url": "https://github.com/alice/saas-tool",
                           "description": "Micro SaaS boilerplate",
                           "stargazers_count": 321, "language": "TypeScript",
                           "topics": ["saas"], "owner": {"login": "alice"},
                           "created_at": "2026-11-01T00:00:00Z"}]}
        items = parse_github_repos(data, "副业")
        self.assertEqual(len(items), 1)
        self.assertIn("★ 321", items[0]["description"])
        spam = {"items": [{"id": 10, "full_name": "bob/vpn-tizi",
                           "html_url": "https://github.com/bob/vpn-tizi",
                           "description": "免费VPN梯子翻墙推荐",
                           "owner": {"login": "bob"}}]}
        self.assertEqual(parse_github_repos(spam, "副业"), [])


class AtsTest(unittest.TestCase):
    def test_greenhouse_remote_first(self):
        company = {"company": "Acme", "ats": "greenhouse", "slug": "acme"}
        data = {"jobs": [
            {"id": 1, "title": "Engineer", "location": {"name": "Berlin"},
             "absolute_url": "https://job-boards.greenhouse.io/acme/jobs/1",
             "updated_at": "2026-12-01T00:00:00Z", "departments": [{"name": "Eng"}]},
            {"id": 2, "title": "Designer", "location": {"name": "Remote - Worldwide"},
             "absolute_url": "https://acme.example.com/careers/2",
             "updated_at": "2026-12-02T00:00:00Z", "departments": [{"name": "Design"}]},
        ]}
        jobs = parse_ats_jobs(company, data)
        self.assertEqual(len(jobs), 2)
        self.assertEqual(jobs[0]["title"], "Designer")
        self.assertEqual(jobs[0]["regions"], ["global"])
        # 公司自有域名官方职位链接保留（只做 https 公网校验）
        self.assertEqual(jobs[0]["source"]["url"],
                         "https://acme.example.com/careers/2")

    def test_lever_and_ashby(self):
        lever = parse_ats_jobs(
            {"company": "Acme", "ats": "lever", "slug": "acme"},
            [{"id": "a", "text": "PM", "hostedUrl": "https://jobs.lever.co/acme/a",
              "categories": {"location": "Remote", "commitment": "Full-time",
                             "department": "Product"},
              "createdAt": 1765000000000, "descriptionPlain": "Build things"}])
        self.assertEqual(len(lever), 1)
        ashby = parse_ats_jobs(
            {"company": "Acme", "ats": "ashby", "slug": "acme"},
            {"jobs": [{"id": "b", "title": "SWE", "location": "EU",
                       "isRemote": True, "isListed": True,
                       "jobUrl": "https://jobs.ashbyhq.com/acme/b",
                       "publishedAt": "2026-12-01T00:00:00Z",
                       "employmentType": "FullTime", "department": "Eng",
                       "descriptionPlain": "Code"}]})
        self.assertEqual(len(ashby), 1)
        self.assertIn("Remote", ashby[0]["locationText"])

    def test_collect_partial_failure_still_complete(self):
        companies = [{"company": f"Co{i}", "ats": "greenhouse",
                      "slug": f"co{i}"} for i in range(20)]

        class Resp:
            text = json.dumps({"jobs": [{
                "id": 1, "title": "Engineer",
                "location": {"name": "Remote"},
                "absolute_url": "https://example.com/jobs/1",
                "updated_at": "2026-12-01T00:00:00Z",
                "departments": [{"name": "Eng"}]}]})

        def fetcher(url, **_kw):
            if "co0" in url:
                raise RuntimeError("boom")
            return Resp()

        result = collect_ats({"id": "ats-jobs"}, fetcher=fetcher,
                             companies=companies)
        self.assertTrue(result["complete"])
        self.assertEqual(len(result["failures"]), 1)
        # Greenhouse 无正文时描述为诚实合成说明，不冒充 JD
        self.assertIn("完整职位描述", result["items"][0]["description"])


class RsshubTest(unittest.TestCase):
    def test_unconfigured_skips(self):
        with self.assertRaises(SourceError):
            collect_rsshub({"id": "rsshub-signals"}, base_url="", routes=[])

    def test_feed_entries_and_money_filter(self):
        rss = """<?xml version="1.0"?><rss><channel>
        <item><title>副业搞钱复盘</title><link>https://example.com/a</link>
        <description>月入三千的方法</description>
        <pubDate>Wed, 10 Dec 2026 00:00:00 GMT</pubDate></item>
        <item><title>今天的天气</title><link>https://example.com/b</link>
        <description>晴</description></item></channel></rss>"""
        entries = parse_feed_entries(rss)
        self.assertEqual(len(entries), 2)

        class Resp:
            text = rss
        items = collect_rsshub(
            {"id": "rsshub-signals"}, fetcher=lambda *a, **k: Resp(),
            base_url="https://rsshub.example.com",
            routes=[{"name": "测试", "platform": "Reddit",
                     "path": "/reddit/subreddit/sidehustle", "topic": "副业"}])
        self.assertEqual(len(items["items"]), 1)
        self.assertEqual(items["items"][0]["platform"], "Reddit")


class EnrichContentTest(unittest.TestCase):
    def test_key_points(self):
        text = ("Short. I built this tool in a weekend and it now makes "
                "$5k MRR from paying customers. " + "Filler sentence here. " * 3)
        points = transcript_key_points(text)
        self.assertTrue(any("MRR" in p for p in points))


class AtsRegistryTest(unittest.TestCase):
    def test_validated_registry(self):
        companies = load_ats_companies()
        self.assertGreaterEqual(len(companies), 50)
        slugs = [(c["ats"], c["slug"]) for c in companies]
        self.assertEqual(len(slugs), len(set(slugs)))


class RsshubRegistryTest(unittest.TestCase):
    def test_verified_routes_only(self):
        routes = load_rsshub_routes()
        paths = [r["path"] for r in routes]
        # v0.11 Reddit RSSHub 路由仅作 needsConfig 清单标注，不自动跑
        for route in routes:
            if route["path"].startswith("/reddit/"):
                self.assertTrue(route.get("needsConfig"), route["path"])
        # 需登录态凭据的路由必须标注 needsConfig，不自动跑
        for route in routes:
            if route["path"].startswith(("/twitter/", "/xiaohongshu/",
                                         "/douyin/", "/weibo/")):
                self.assertTrue(route.get("needsConfig"), route["path"])
        # 有可自动采集的具体路由（无模板参数、无需配置）
        auto = [r for r in routes
                if not r.get("needsConfig") and "{" not in r["path"]]
        self.assertGreaterEqual(len(auto), 5)


class CuratedMoneyPostsTest(unittest.TestCase):
    def test_tagged_curated_posts_in_money_view(self):
        cards = load_curated_projects("2026-12-12")
        by_platform = {}
        for card in cards:
            by_platform[card["projectPlatform"]] = \
                by_platform.get(card["projectPlatform"], 0) + 1
        self.assertGreaterEqual(by_platform.get("X", 0), 40)
        for platform in ("微博", "Reddit", "即刻"):
            self.assertGreaterEqual(by_platform.get(platform, 0), 1)
        # 新精选搞钱帖子都带 moneyKeywords，能进「搞钱帖子」聚合视图
        new_platforms = [c for c in cards if c["projectPlatform"]
                         in ("微博", "Reddit", "即刻")]
        self.assertTrue(all(c["moneyKeywords"] for c in new_platforms))


if __name__ == "__main__":
    unittest.main()
