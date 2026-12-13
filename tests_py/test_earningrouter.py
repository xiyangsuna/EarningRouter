"""Python 后端单测：固定样本，不打真实网络。运行：python -m unittest discover -s tests_py"""
import json
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from earningrouter.build_data import (build_feed_xml, merge_static_details,
                                      prepare_due_sources, seed_store_from_catalog,
                                      split_static_catalog, trim_catalog_for_static,
                                      validate_static_catalog)
from earningrouter.connectors import collect_jobs, normalize_job, parse_wwr_rss
from earningrouter.discovery import aggregate_discovery
from earningrouter.enrich import (assess_risk, assess_signal_risk, dedupe_jobs,
                                  extract_skills, normalize_employment_type,
                                  normalize_level, normalize_salary, parse_salary_text,
                                  source_health)
from earningrouter.health import health_payload
from earningrouter.http_client import SourceError, safe_url
from earningrouter.platforms import PLATFORMS, SOURCES
from earningrouter.scheduler import Scheduler
from earningrouter.signals import (TELEGRAM_CHANNELS, YOUTUBE_CHANNELS,
                                   collect_signals, parse_telegram_preview,
                                   parse_youtube_rss)
from earningrouter.store import Store
from earningrouter.textutil import plain_text, timestamp


class FakeResponse:
    def __init__(self, text, status=200, headers=None, url="https://example.com/"):
        self.text, self.status, self.url = text, status, url
        self.headers = headers or {}


class TextAndUrlTest(unittest.TestCase):
    def test_plain_text_strips_script_and_tags(self):
        self.assertEqual(plain_text("<p>Hello <b>world</b></p><script>alert(1)</script>"),
                         "Hello world")
        self.assertEqual(plain_text(None), "")
        self.assertEqual(plain_text(123), "")

    def test_safe_url_rejects_unsafe(self):
        self.assertIsNone(safe_url("http://example.com/x"))
        self.assertIsNone(safe_url("https://user:pass@example.com/"))
        self.assertIsNone(safe_url("https://127.0.0.1/admin"))
        self.assertIsNone(safe_url("https://localhost/x"))
        self.assertIsNone(safe_url("https://example.com:8080/"))
        self.assertIsNone(safe_url("https://evil.com/", ["example.com"]))
        self.assertEqual(safe_url("https://example.com/x", ["example.com"]),
                         "https://example.com/x")

    def test_timestamp_survives_garbage(self):
        self.assertIsNone(timestamp(999999999999999999))
        self.assertIsNone(timestamp("not a date"))
        self.assertIsNone(timestamp(None))
        self.assertTrue(timestamp(1700000000).startswith("2023-11-14"))
        self.assertTrue(timestamp("2026-12-12T00:00:00Z").endswith("Z"))


class NormalizeJobTest(unittest.TestCase):
    def test_himalayas_mapping(self):
        item = normalize_job("himalayas", {
            "title": "Senior React Developer", "description": "<p>Build UI</p>",
            "companyName": "Acme", "locationRestrictions": ["United States"],
            "applicationLink": "https://himalayas.app/jobs/1", "guid": "g1",
            "pubDate": 1700000000, "employmentType": "Full Time",
            "seniority": ["Senior"], "categories": ["Engineering"],
            "minSalary": 100000, "maxSalary": 150000, "currency": "USD",
            "salaryPeriod": "annual"})
        self.assertEqual(item["kind"], "job")
        self.assertEqual(item["regions"], ["NA"])
        self.assertEqual(item["employmentType"], "全职")
        self.assertEqual(item["level"], "高级")
        self.assertIn("React", item["skills"])
        self.assertIsNotNone(item["salaryNorm"])

    def test_v2ex_salary_segment_only(self):
        item = normalize_job("v2ex", {
            "title": "[远程] 前端工程师", "content": "薪资 15-25k\n电话 13800138000",
            "member": {"username": "alice"}, "url": "https://www.v2ex.com/t/1",
            "id": 1, "created": 1700000000})
        self.assertEqual(item["salary"]["max"], 25000)  # 下限怪癖同 Node 版
        self.assertEqual(item["regions"], ["CN"])

    def test_workingnomads_and_remotive(self):
        item = normalize_job("workingnomads", {
            "title": "Designer", "description": "d", "company_name": "Co",
            "location": "Anywhere", "url": "https://www.workingnomads.com/job/1",
            "pub_date": "2026-12-01T00:00:00Z", "category_name": "Design",
            "tags": "ui, figma"})
        self.assertEqual(item["regions"], ["global"])
        item = normalize_job("remotive", {
            "title": "Writer", "description": "d", "company_name": "Co",
            "candidate_required_location": "Worldwide",
            "url": "https://remotive.com/remote-jobs/1", "id": 9,
            "publication_date": "2026-12-01T00:00:00Z", "job_type": "contract",
            "salary": "$60k - $80k", "tags": [], "category": "Writing"})
        self.assertEqual(item["employmentType"], "合同制")
        self.assertEqual(item["salary"]["min"], 60000)

    def test_rejects_bad_rows(self):
        self.assertIsNone(normalize_job("himalayas", {"title": "x"}))
        self.assertIsNone(normalize_job("remoteok", {"position": "Casino Dealer",
                                                    "company": "BetCo",
                                                    "url": "https://remoteok.com/1",
                                                    "id": 1}))

    def test_wwr_rss_parse(self):
        xml = """<rss><channel><item><title>Acme: Backend Engineer</title>
        <region>Anywhere in the World</region><category>Programming</category>
        <type>Full-Time</type><skills>Python, SQL</skills>
        <description>Build APIs</description><pubDate>Mon, 01 Dec 2026 00:00:00 GMT</pubDate>
        <guid>https://weworkremotely.com/remote-jobs/1</guid></item></channel></rss>"""
        rows = parse_wwr_rss(xml)
        self.assertEqual(len(rows), 1)
        item = normalize_job("weworkremotely", rows[0])
        self.assertEqual(item["company"], "Acme")
        self.assertEqual(item["regions"], ["global"])


class CollectJobsTest(unittest.TestCase):
    def test_null_payload_is_source_error(self):
        source = {"id": "arbeitnow", "url": "https://www.arbeitnow.com/api/job-board-api"}
        with self.assertRaises(SourceError):
            collect_jobs(source, fetcher=lambda url: FakeResponse("null"))

    def test_feed_shape_and_cap(self):
        payload = json.dumps([{"position": f"Job {i}", "company": "Co",
                               "url": f"https://remoteok.com/{i}", "id": i,
                               "date": "2026-12-01T00:00:00Z", "tags": []}
                              for i in range(5)])
        source = {"id": "remoteok", "url": "https://remoteok.com/api"}
        result = collect_jobs(source, fetcher=lambda url: FakeResponse(payload))
        # 与 Node 版一致：id=0 为 falsy 被丢弃（既有行为，迁移保持对齐）
        self.assertEqual(len(result["items"]), 4)
        self.assertFalse(result["complete"])


class EnrichTest(unittest.TestCase):
    def test_salary_unknown_stays_unknown(self):
        self.assertIsNone(normalize_salary({"min": 100, "max": 200, "currency": "", "period": ""}))
        norm = normalize_salary({"min": 120000, "max": None, "currency": "USD", "period": "annual"})
        self.assertEqual(norm["minMonthlyCNY"], 72000)
        self.assertIn("固定参考汇率", norm["note"])

    def test_parse_salary_text(self):
        self.assertIsNone(parse_salary_text("15-25k"))
        parsed = parse_salary_text("15-25k", assume_cny_monthly=True)
        # 与 Node 版一致的既有怪癖："15-25k" 下限解析为 15（salaryNorm 折算后 <100 被置空）
        self.assertEqual((parsed["min"], parsed["max"], parsed["currency"]), (15, 25000, "CNY"))
        self.assertEqual(parse_salary_text("$14 - $20/hour")["period"], "hourly")

    def test_skill_synonyms_and_no_false_positives(self):
        skills = extract_skills("Senior ReactJS developer, golang a plus", [])
        self.assertIn("React", skills)
        self.assertIn("Go", skills)
        # 普通英文词不应误提取
        skills = extract_skills("We will go to market and sales will grow", [])
        self.assertNotIn("Go", skills)
        self.assertNotIn("销售", skills)

    def test_anti_scam_flags(self):
        bad = {"kind": "job", "title": "轻松赚钱", "company": "X",
               "description": "先交押金培训费，保证收益，日入过千，加微信详聊"}
        self.assertEqual(assess_risk(bad)["level"], "high")
        good = {"kind": "job", "title": "Backend Engineer", "company": "Acme Inc",
                "description": "Build and maintain APIs with a distributed team. " * 5}
        self.assertEqual(assess_risk(good)["level"], "low")

    def test_signal_risk(self):
        self.assertEqual(assess_signal_risk(
            {"title": "月入过万稳赚，限时名额报名", "description": ""})["level"], "high")
        self.assertEqual(assess_signal_risk(
            {"title": "我的远程工作日常分享", "description": "记录真实工作流程"})["level"], "low")

    def test_dedupe_cross_source(self):
        base = {"kind": "job", "company": "Acme", "title": "Senior Engineer",
                "description": "x" * 200, "skills": [], "publishedAt": "2026-12-01T00:00:00.000Z"}
        a = {**base, "id": "a", "sourceId": "himalayas",
             "source": {"name": "Himalayas", "url": "https://himalayas.app/1"}}
        b = {**base, "id": "b", "sourceId": "jobicy",
             "source": {"name": "Jobicy", "url": "https://jobicy.com/1"}}
        result = dedupe_jobs([a, b])
        self.assertEqual(result["removed"], 1)
        self.assertEqual(len(result["items"]), 1)
        self.assertEqual(len(result["items"][0]["alsoSources"]), 1)

    def test_employment_and_level_enums(self):
        self.assertEqual(normalize_employment_type("Full-Time"), "全职")
        self.assertEqual(normalize_employment_type("teilzeit"), "兼职")
        self.assertEqual(normalize_employment_type(""), "未披露")
        self.assertEqual(normalize_level("Senior"), "高级")
        self.assertEqual(normalize_level("Lead"), "专家/负责人")

    def test_source_health(self):
        health = source_health({"status": "ready", "lastSuccess": "2026-12-12T00:00:00.000Z",
                                "count": 10, "complete": True},
                               now_ms=1765584000000)  # 2026-12-12T08:00Z 附近
        self.assertIn(health["label"], ("健康", "可用"))
        self.assertEqual(source_health({"status": "disabled", "disabled": "受限"})["label"], "未启用")


class SignalsTest(unittest.TestCase):
    def test_youtube_rss_parse(self):
        xml = """<feed xmlns:yt="http://www.youtube.com/xml/schemas/2015"
        xmlns:media="http://search.yahoo.com/mrss/"><entry>
        <yt:videoId>abc123</yt:videoId><title>保证收益月入过万</title>
        <link href="https://www.youtube.com/watch?v=abc123"/>
        <published>2026-12-10T00:00:00+00:00</published>
        <media:group><media:description>卖课引流</media:description></media:group>
        </entry></feed>"""
        items = parse_youtube_rss(xml, YOUTUBE_CHANNELS[0])
        self.assertEqual(len(items), 1)
        self.assertEqual(items[0]["kind"], "signal")
        self.assertEqual(items[0]["origin"], "auto")

    def test_telegram_preview_parse(self):
        html = """<div class="tgme_widget_message" data-post="remote_cn/42">
        <div class="tgme_widget_message_text">远程前端岗位<br>薪资面议</div>
        <time datetime="2026-12-10T01:00:00+00:00"></time></div>"""
        items = parse_telegram_preview(html, TELEGRAM_CHANNELS[0])
        self.assertEqual(len(items), 1)
        self.assertEqual(items[0]["source"]["url"], "https://t.me/remote_cn/42")

    def test_single_channel_failure_tolerated(self):
        calls = {"n": 0}

        def fetcher(url, allowed_hosts=None):
            calls["n"] += 1
            if calls["n"] == 1:
                raise SourceError("来源返回 HTTP 403。", "blocked")
            return FakeResponse(
                '<feed xmlns:yt="http://www.youtube.com/xml/schemas/2015"><entry>'
                f"<yt:videoId>v{calls['n']}</yt:videoId><title>T</title>"
                f'<link href="https://www.youtube.com/watch?v=v{calls["n"]}"/>'
                "<published>2026-12-10T00:00:00+00:00</published></entry></feed>")

        result = collect_signals({"id": "youtube-signals"}, fetcher=fetcher)
        self.assertGreater(len(result["items"]), 0)
        self.assertFalse(result["complete"])


class StoreSchedulerTest(unittest.TestCase):
    def _store(self):
        tmp = tempfile.mkdtemp()
        return Store(f"{tmp}/test.sqlite", SOURCES, PLATFORMS)

    def test_seed_platforms_and_snapshot(self):
        store = self._store()
        snapshot = store.snapshot()
        self.assertEqual(snapshot["stats"]["platforms"], len(PLATFORMS))
        store.close()

    def test_failure_preserves_snapshot(self):
        store = self._store()
        source = store.source("remoteok")
        item = normalize_job("remoteok", {"position": "Dev", "company": "Co",
                                          "url": "https://remoteok.com/1", "id": 1,
                                          "date": "2026-12-01T00:00:00Z", "tags": []})
        store.succeed(source, {"items": [item], "complete": False}, "2026-12-12T00:00:00.000Z")
        store.fail(store.source("remoteok"), SourceError("boom"), "2026-12-12T01:00:00.000Z")
        snapshot = store.snapshot()
        self.assertEqual(snapshot["stats"]["jobs"], 1)
        self.assertEqual(store.source("remoteok")["lastSuccess"], "2026-12-12T00:00:00.000Z")
        store.close()

    def test_scheduler_respects_deadline(self):
        store = self._store()
        store.set_state("remoteok", {"nextRun": "2999-01-01T00:00:00.000Z"})
        scheduler = Scheduler(store, PLATFORMS,
                              collect_feed=lambda s: {"items": [], "complete": True})
        self.assertFalse(scheduler.run("remoteok"))
        store.close()


class BuildDataTest(unittest.TestCase):
    def _snapshot(self):
        store = Store(f"{tempfile.mkdtemp()}/t.sqlite", SOURCES, PLATFORMS)
        snapshot = store.snapshot()
        store.close()
        return snapshot

    def test_trim_split_merge_roundtrip(self):
        data = trim_catalog_for_static(self._snapshot())
        validate_static_catalog(data)
        index, details = split_static_catalog(data)
        self.assertEqual(index["detailsFile"], "details-0.json")
        self.assertEqual(len(index["detailsFiles"]), 8)
        self.assertNotIn("description", index["items"][0])
        merged = merge_static_details(index, details)
        self.assertIn("description", merged["items"][0])

    def test_validate_rejects_personal_leftovers(self):
        data = trim_catalog_for_static(self._snapshot())
        data["items"][0]["title"] = "/home/user/secret"
        with self.assertRaises(ValueError):
            validate_static_catalog(data)

    def test_seed_and_cooldown(self):
        data = trim_catalog_for_static(self._snapshot())
        index, details = split_static_catalog(data)
        store = Store(f"{tempfile.mkdtemp()}/t.sqlite", SOURCES, PLATFORMS)
        seeded = seed_store_from_catalog(store, merge_static_details(index, details))
        self.assertGreater(seeded["items"], 0)
        store.set_state("remoteok", {"status": "limited",
                                     "nextRun": "2999-01-01T00:00:00.000Z"})
        prepare_due_sources(store)
        self.assertEqual(store.source("remoteok")["nextRun"], "2999-01-01T00:00:00.000Z")
        store.close()

    def test_feed_xml_escapes(self):
        data = {"generatedAt": "2026-12-12T00:00:00.000Z", "items": [
            {"id": "x1", "kind": "job", "title": "A & B <Dev>", "platform": "P",
             "subtitle": "Co", "publishedAt": "2026-12-11T00:00:00.000Z",
             "source": {"url": "https://example.com/1"}, "descriptionExcerpt": "d"}]}
        xml = build_feed_xml(data)
        self.assertIn("A &amp; B &lt;Dev&gt;", xml)


class DiscoveryHealthTest(unittest.TestCase):
    def test_discovery_aggregation(self):
        items = [{"id": f"s{i}", "kind": "signal", "title": "AI 智能体变现",
                  "subtitle": "频道", "platform": "YouTube", "category": "digital",
                  "signalTopic": "AI变现", "skills": ["AI变现"],
                  "publishedAt": "2026-12-11T00:00:00.000Z",
                  "description": "agent 应用"} for i in range(6)]
        results = aggregate_discovery(items, now_ms=1765584000000)
        ai = next(r for r in results if r["theme"]["id"] == "ai-monetization")
        self.assertEqual(ai["counts"]["signals"], 6)
        small = next(r for r in results if r["theme"]["id"] == "small-business")
        self.assertEqual(small["trend"], "样本少")

    def test_health_payload_counts_blocked(self):
        payload = health_payload({"sources": [
            {"status": "ready"}, {"status": "blocked"}, {"status": "disabled", "disabled": "x"}],
            "stats": {"jobs": 1}}, {"running": True, "lastTick": None})
        self.assertEqual(payload["sources"]["limitedOrError"], 1)
        self.assertEqual(payload["sources"]["disabled"], 1)


if __name__ == "__main__":
    unittest.main()
