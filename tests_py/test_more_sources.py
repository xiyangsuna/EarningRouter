"""v0.11 全面平台接入单测：固定样本，不打真实网络。"""
import os
import unittest
from unittest import mock

from earningrouter.http_client import SourceError
from earningrouter.more_sources import (
    MORE_COLLECTORS, MORE_SOURCES, collect_ezindie, collect_reddit_api,
    collect_x_api, collect_youtube_api, parse_ezindie_issue,
    parse_indiehackers_sitemap, parse_reddit_rss, parse_sitemap_entries,
    parse_starterstory_sitemap)
from earningrouter.open_sources import load_rsshub_routes
from earningrouter.projects import PROJECT_PLATFORMS, assess_signal_quality


class RedditRssTest(unittest.TestCase):
    def test_parse_and_money_filter(self):
        atom = """<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom">
        <entry><title>I built a side hustle making $2k MRR</title>
        <link href="https://www.reddit.com/r/SideProject/comments/abc/x/"/>
        <published>2026-12-10T00:00:00Z</published>
        <author><name>/u/alice</name></author>
        <content>How I built it step by step</content></entry>
        <entry><title>My cat photo</title>
        <link href="https://www.reddit.com/r/SideProject/comments/def/y/"/>
        <content>cute</content></entry></feed>"""
        items = parse_reddit_rss(atom, "SideProject", "副业")
        self.assertEqual(len(items), 1)
        self.assertEqual(items[0]["platform"], "Reddit")
        self.assertEqual(items[0]["company"], "u/alice")


class SitemapTest(unittest.TestCase):
    def test_entries_field_order(self):
        xml = ("<urlset><url><changefreq>monthly</changefreq>"
               "<lastmod>2026-12-01T00:00:00Z</lastmod>"
               "<loc>https://www.indiehackers.com/post/my-saas-hit-1k-mrr-abcdef12</loc>"
               "</url></urlset>")
        entries = parse_sitemap_entries(xml)
        self.assertEqual(len(entries), 1)
        items = parse_indiehackers_sitemap(xml)
        self.assertEqual(items[0]["title"], "My saas hit 1k mrr")
        self.assertEqual(items[0]["platform"], "Indie Hackers")

    def test_starterstory_recent_first(self):
        xml = ("<urlset>"
               "<url><loc>https://www.starterstory.com/blog/old-case</loc>"
               "<lastmod>2020-01-01</lastmod></url>"
               "<url><loc>https://www.starterstory.com/stories/new-case</loc>"
               "<lastmod>2026-12-01</lastmod></url>"
               "<url><loc>https://www.starterstory.com/about</loc>"
               "<lastmod>2026-12-02</lastmod></url></urlset>")
        items = parse_starterstory_sitemap(xml)
        self.assertEqual(len(items), 2)
        self.assertIn("New case", items[0]["title"])


class EzindieTest(unittest.TestCase):
    def test_parse_issue_keeps_x_link(self):
        html = ("<h2>1、ApplyBot首次销售达到1000美元MRR</h2>"
                "<p>解读 <a href='https://x.com/edinsoncode/status/123'>原推</a></p>"
                "<h2>2、产品自荐：某工具</h2><p>无原帖链接</p>")
        items = parse_ezindie_issue(html, "https://www.ezindie.com/weekly/issue-169")
        self.assertEqual(len(items), 2)
        self.assertEqual(items[0]["company"], "@edinsoncode")
        self.assertIn("x.com/edinsoncode/status/123", items[0]["description"])
        self.assertEqual(items[0]["platform"], "ezindie周刊")


class KeySourcesTest(unittest.TestCase):
    def test_unconfigured_skips_blocked(self):
        with mock.patch.dict(os.environ, {}, clear=True):
            for fn in (collect_reddit_api, collect_youtube_api, collect_x_api):
                with self.assertRaises(SourceError) as ctx:
                    fn({})
                self.assertEqual(ctx.exception.status, "blocked")

    def test_key_sources_disabled_without_env(self):
        with mock.patch.dict(os.environ, {}, clear=True):
            import importlib
            import earningrouter.more_sources as ms
            importlib.reload(ms)
            disabled = {s["id"] for s in ms.MORE_SOURCES if s.get("disabled")}
            self.assertEqual(disabled, {"reddit-api-signals",
                                        "youtube-api-signals",
                                        "x-api-signals"})


class RegistryTest(unittest.TestCase):
    def test_new_platforms_in_project_system(self):
        for name in ("Indie Hackers", "Starter Story", "ezindie周刊",
                     "Discord", "微信公众号"):
            self.assertIn(name, PROJECT_PLATFORMS)

    def test_quality_gate_new_platforms(self):
        item = {"signalPlatform": "ezindie周刊",
                "title": "ApplyBot首次销售达到1000美元MRR",
                "description": "独立开发变现",
                "company": "@edinsoncode",
                "source": {"url": "https://www.ezindie.com/weekly/issue-169"}}
        keep, _ = assess_signal_quality(item)
        self.assertTrue(keep)

    def test_rsshub_routes_expanded(self):
        routes = load_rsshub_routes()
        self.assertGreaterEqual(len(routes), 36)
        paths = {r["path"] for r in routes}
        self.assertIn("/bilibili/ranking/0/3", paths)
        self.assertIn("/v2ex/tab/jobs", paths)
        # needsConfig 如实标注：微博/知乎模板不得自动跑
        for route in routes:
            if route["platform"] in ("微博", "知乎") and "{" in route["path"]:
                self.assertTrue(route["needsConfig"], route)

    def test_collectors_registered(self):
        for source_id in ("reddit-signals", "indiehackers-signals",
                          "starterstory-signals", "ezindie-signals"):
            self.assertIn(source_id, MORE_COLLECTORS)
            self.assertIn(source_id, {s["id"] for s in MORE_SOURCES})


if __name__ == "__main__":
    unittest.main()
