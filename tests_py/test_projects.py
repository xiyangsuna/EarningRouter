"""真实项目库单测：每张卡必须有真实链接/平台/分类。"""
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from earningrouter.projects import (PROJECT_CATEGORIES, PROJECT_PLATFORMS,
                                   build_project_library, classify_project,
                                   derive_projects_from_signals,
                                   load_curated_projects, revenue_claim,
                                   validate_project_cards)

SIGNALS = [
    {"kind": "signal", "signalPlatform": "YouTube", "platform": "YouTube",
     "title": "How I Built a $15K/Month App with Claude",
     "descriptionExcerpt": "Step by step: built the app, marketed with one creator.",
     "company": "Starter Story", "signalTopic": "副业",
     "publishedAt": "2026-12-02T00:00:00.000Z",
     "source": {"name": "YouTube · Starter Story",
                "url": "https://www.youtube.com/watch?v=u3U65SIEWfg"}},
    {"kind": "signal", "signalPlatform": "YouTube", "platform": "YouTube",
     "title": "保证收益月入过万，限时名额报名我的课程",
     "descriptionExcerpt": "join my course now",
     "company": "卖课号", "signalTopic": "副业",
     "publishedAt": "2026-12-03T00:00:00.000Z",
     "source": {"name": "YouTube · 卖课号",
                "url": "https://www.youtube.com/watch?v=badbadbad00"}},
    {"kind": "signal", "signalPlatform": "Telegram", "platform": "Telegram",
     "title": "ToB内容剪辑",
     "descriptionExcerpt": "来源: 智联招聘 薪资: 7-9k 远程剪辑接单",
     "company": "远程工作者", "signalTopic": "远程工作",
     "publishedAt": "2026-12-10T00:00:00.000Z",
     "source": {"name": "Telegram · 远程工作者",
                "url": "https://t.me/remote_cn/1234"}},
    {"kind": "signal", "signalPlatform": "Telegram", "platform": "Telegram",
     "title": "Staff Software Engineer",
     "descriptionExcerpt": "hiring remote",
     "company": "Remote Jobs by Remote OK", "signalTopic": "远程工作",
     "publishedAt": "2026-12-10T00:00:00.000Z",
     "source": {"name": "Telegram · Remote Jobs by Remote OK",
                "url": "https://t.me/remoteok/999"}},
    {"kind": "signal", "signalPlatform": "YouTube", "platform": "YouTube",
     "title": "Random vlog about my cat",
     "descriptionExcerpt": "cute cat video",
     "company": "日常号", "signalTopic": "内容创作",
     "publishedAt": "2026-12-01T00:00:00.000Z",
     "source": {"name": "YouTube · 日常号",
                "url": "https://www.youtube.com/watch?v=catcatcat00"}},
]


class ProjectLibraryTest(unittest.TestCase):
    def test_derive_cards_have_real_links(self):
        cards, stats = derive_projects_from_signals(SIGNALS, "2026-12-12")
        self.assertEqual(stats["youtube"], 2)
        self.assertEqual(stats["telegram"], 1)  # 纯招聘频道不做项目卡
        self.assertEqual(validate_project_cards(cards), [])
        app = next(c for c in cards if "App" in c["title"])
        self.assertEqual(app["source"]["url"],
                         "https://www.youtube.com/watch?v=u3U65SIEWfg")
        self.assertIn("$15K/Month", app["revenue"])
        self.assertIn("未核验", app["revenue"])
        self.assertTrue(app["steps"])
        self.assertIn("原文", app["stepSource"])

    def test_course_selling_marked_high_risk(self):
        cards, stats = derive_projects_from_signals(SIGNALS, "2026-12-12")
        bad = next(c for c in cards if "保证收益" in c["title"])
        self.assertEqual(bad["risk"], "较高")
        self.assertGreaterEqual(stats["highRisk"], 1)

    def test_classify_and_revenue(self):
        self.assertEqual(classify_project("Shopify dropshipping store"), "跨境电商")
        self.assertEqual(classify_project("摆摊卖卤味"), "实体小生意")
        self.assertIn("$15K", revenue_claim("makes $15K/month"))
        self.assertIsNone(revenue_claim("no money mentioned"))

    def test_curated_projects_all_valid_and_platforms_covered(self):
        cards = load_curated_projects("2026-12-12")
        self.assertEqual(validate_project_cards(cards), [])
        for card in cards:
            self.assertIn(card["projectPlatform"], PROJECT_PLATFORMS)
            self.assertIn(card["projectCategory"], PROJECT_CATEGORIES)
            self.assertTrue(card["source"]["url"].startswith("https://"))

    def test_build_library_counts(self):
        cards, stats = build_project_library(SIGNALS, "2026-12-12")
        self.assertEqual(stats["total"], len(cards))
        self.assertEqual(sum(stats["byPlatform"].values()), len(cards))
        self.assertEqual(sum(stats["byCategory"].values()), len(cards))


if __name__ == "__main__":
    unittest.main()
