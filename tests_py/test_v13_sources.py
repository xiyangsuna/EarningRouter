"""v0.13 数据源扩容校验：数量下限、无重复 id/url、字段齐全。

基线（v0.12 末）：RSSHub 128、博客 44、YouTube 73、Telegram 35、
ATS 230、精选 188（X 120）、deep 详情 82。
v0.13 目标：RSSHub +30、博客 +15、YouTube +15、Telegram +10、
ATS +40、X 150+、新帖 deep 详情同步补齐。
"""
import json
import re
import unittest
from pathlib import Path

from earningrouter.signals import TELEGRAM_CHANNELS, YOUTUBE_CHANNELS

DATA = Path(__file__).resolve().parent.parent / "earningrouter" / "data"

TOPICS = {"副业", "远程工作", "跨境电商", "AI变现", "自由职业", "内容创作", "本地生意"}
CATEGORIES = {"AI工具变现", "跨境电商", "内容带货", "技能接单", "数字产品",
              "本地服务", "实体小生意", "平台任务", "远程工作"}
PLATFORMS = {"X", "知乎", "B站", "抖音", "微博", "小红书", "即刻", "博客",
             "Reddit", "Discord", "微信公众号"}


def load(name):
    return json.loads((DATA / name).read_text("utf-8"))


def dupes(values):
    seen, out = set(), []
    for v in values:
        if v in seen:
            out.append(v)
        seen.add(v)
    return out


class RsshubRoutes(unittest.TestCase):
    def test_count_and_fields(self):
        routes = load("rsshub_routes.json")["routes"]
        self.assertGreaterEqual(len(routes), 158)  # 128 + 30
        self.assertEqual(dupes([r["path"] for r in routes]), [])
        for r in routes:
            for f in ("name", "platform", "path", "topic", "needsConfig", "note"):
                self.assertIn(f, r, r)
                self.assertTrue(r[f] or f == "needsConfig", r)
            self.assertTrue(r["path"].startswith("/"), r)
            self.assertIsInstance(r["needsConfig"], bool, r)
            self.assertIn(r["topic"], TOPICS, r)


class BlogFeeds(unittest.TestCase):
    def test_count_and_fields(self):
        feeds = load("blog_feeds.json")["feeds"]
        self.assertGreaterEqual(len(feeds), 59)  # 44 + 15
        self.assertEqual(dupes([f["url"] for f in feeds]), [])
        self.assertEqual(dupes([f["name"] for f in feeds]), [])
        for f in feeds:
            for k in ("name", "url", "topic", "platform", "site", "moneyOnly"):
                self.assertIn(k, f, f)
            self.assertRegex(f["url"], r"^https?://", f)
            self.assertRegex(f["site"], r"^https?://", f)
            self.assertIsInstance(f["moneyOnly"], bool, f)
            self.assertIn(f["topic"], TOPICS, f)


class AtsCompanies(unittest.TestCase):
    def test_count_and_fields(self):
        companies = load("ats_companies.json")["companies"]
        self.assertGreaterEqual(len(companies), 270)  # 230 + 40
        self.assertEqual(dupes([(c["ats"], c["slug"]) for c in companies]), [])
        self.assertEqual(
            dupes([c["company"].strip().lower() for c in companies]), [])
        for c in companies:
            for k in ("company", "ats", "slug"):
                self.assertTrue(c.get(k), c)
            # v0.17 扩板：新增 Workable/SmartRecruiters/BambooHR
            self.assertIn(c["ats"], {"greenhouse", "lever", "ashby",
                                     "workable", "smartrecruiters",
                                     "bamboohr"}, c)
            # 旧条目可无快照；有则必须是非负整数且 remoteJobs <= jobs
            for k in ("jobs", "remoteJobs"):
                if k in c:
                    self.assertIsInstance(c[k], int, c)
                    self.assertGreaterEqual(c[k], 0, c)
            if "jobs" in c and "remoteJobs" in c:
                self.assertLessEqual(c["remoteJobs"], c["jobs"], c)


class Channels(unittest.TestCase):
    def test_youtube(self):
        self.assertGreaterEqual(len(YOUTUBE_CHANNELS), 88)  # 73 + 15
        self.assertEqual(dupes([c["channelId"] for c in YOUTUBE_CHANNELS]), [])
        self.assertEqual(dupes([c["handle"] for c in YOUTUBE_CHANNELS]), [])
        for c in YOUTUBE_CHANNELS:
            for k in ("name", "handle", "channelId", "topic"):
                self.assertTrue(c.get(k), c)
            self.assertRegex(c["channelId"], r"^UC[\w-]{20,}$", c)
            self.assertIn(c["topic"], TOPICS, c)

    def test_telegram(self):
        self.assertGreaterEqual(len(TELEGRAM_CHANNELS), 45)  # 35 + 10
        self.assertEqual(dupes([c["username"] for c in TELEGRAM_CHANNELS]), [])
        for c in TELEGRAM_CHANNELS:
            for k in ("name", "username", "topic"):
                self.assertTrue(c.get(k), c)
            self.assertIn(c["topic"], TOPICS, c)


class ProjectsAndDetails(unittest.TestCase):
    def test_projects(self):
        projects = load("projects.json")["projects"]
        self.assertGreaterEqual(len(projects), 218)
        x = [p for p in projects if p["platform"] == "X"]
        self.assertGreaterEqual(len(x), 150)
        self.assertEqual(dupes([p["url"] for p in projects]), [])
        for p in projects:
            # 旧条目允许 publishedAt/steps/riskNote/sourceNote 缺失（运行时补齐），
            # 核心字段与 revenueClaim 键（可为 null）必须齐全。
            for k in ("platform", "author", "url", "title", "summary",
                      "category", "verifiedAt"):
                self.assertTrue(p.get(k), p["url"])
            self.assertIn("revenueClaim", p, p["url"])
            self.assertIn(p["platform"], PLATFORMS, p["url"])
            self.assertIn(p["category"], CATEGORIES, p["url"])
            if p.get("publishedAt"):
                self.assertRegex(p["publishedAt"],
                                 r"^\d{4}-\d{2}-\d{2}([T ].*)?$", p["url"])
            if "steps" in p:
                self.assertIsInstance(p["steps"], list, p["url"])
        # v0.13 新帖严格校验：至少 34 条字段齐全、收益标注未核验、含可信存疑
        # （同日旧批次条目格式较宽松，不在此严格口径内）
        def strict(p):
            return (p.get("verifiedAt") == "2026-12-13"
                    and "oEmbed" in (p.get("sourceNote") or "")
                    and bool(re.match(r"^\d{4}-\d{2}-\d{2}$",
                                      p.get("publishedAt") or ""))
                    and len(p.get("steps") or []) >= 2
                    and bool(p.get("riskNote"))
                    and (not p.get("revenueClaim")
                         or "未核验" in p["revenueClaim"])
                    and bool(p.get("credibilityNote", {}).get("trust"))
                    and bool(p.get("credibilityNote", {}).get("doubt")))
        self.assertGreaterEqual(len([p for p in projects if strict(p)]), 34)

    def test_details_cover_new_posts(self):
        projects = load("projects.json")["projects"]
        details = load("project_details.json")["details"]
        self.assertGreaterEqual(len(details), 116)  # 82 + 34
        urls = {p["url"] for p in projects}
        self.assertLessEqual(set(details), urls)
        # v0.13 新帖（严格口径同上）必须全部有 deep 详情
        def strict(p):
            return (p.get("verifiedAt") == "2026-12-13"
                    and "oEmbed" in (p.get("sourceNote") or "")
                    and bool(re.match(r"^\d{4}-\d{2}-\d{2}$",
                                      p.get("publishedAt") or ""))
                    and len(p.get("steps") or []) >= 2
                    and bool(p.get("riskNote"))
                    and bool(p.get("credibilityNote", {}).get("trust")))
        new = [p for p in projects if strict(p)]
        self.assertGreaterEqual(len(new), 34)
        for p in new:
            self.assertIn(p["url"], details, p["url"])
        for url, d in details.items():
            for k in ("oneLiner", "businessModel", "howAuthorDid",
                      "prerequisites", "costRevenue", "timeline",
                      "pitfalls", "firstWeek"):
                self.assertIn(k, d, url)
                # 旧详情 timeline 可为空列表；其余字段必须非空
                if k != "timeline":
                    self.assertTrue(d[k], url)
            self.assertGreaterEqual(len(d["howAuthorDid"]), 2, url)
            for step in d["howAuthorDid"]:
                self.assertTrue(step.get("step"), url)
                self.assertTrue(step.get("source"), url)
            self.assertGreaterEqual(len(d["firstWeek"]), 3, url)
            for item in d["firstWeek"]:
                self.assertTrue(item.get("day"), url)
                self.assertTrue(item.get("action"), url)
            for k in ("skills", "tools", "accounts", "budget"):
                self.assertIn(k, d["prerequisites"], url)
            for k in ("startup", "fixed", "incomeSources"):
                self.assertIn(k, d["costRevenue"], url)


if __name__ == "__main__":
    unittest.main()
