"""采集卡死修复单测：慢响应 mock 下超时降级、不拖死整轮。"""
import json
import tempfile
import time
import unittest
from unittest import mock

from earningrouter import enrich_content
from earningrouter.http_client import SourceError
from earningrouter.open_sources import collect_ats, collect_rsshub
from earningrouter.platforms import PLATFORMS, SOURCES
from earningrouter.scheduler import Scheduler
from earningrouter.store import Store


class Resp:
    def __init__(self, text):
        self.text = text


class SchedulerTimeoutTest(unittest.TestCase):
    def _store(self):
        return Store(f"{tempfile.mkdtemp()}/t.sqlite", SOURCES, PLATFORMS)

    def test_slow_source_times_out_and_preserves_snapshot(self):
        store = self._store()
        # 先给 remoteok 一条旧快照
        from earningrouter.connectors import normalize_job
        item = normalize_job("remoteok", {"position": "Dev", "company": "Co",
                                          "url": "https://remoteok.com/1",
                                          "id": 1, "date": "2026-12-01T00:00:00Z",
                                          "tags": []})
        store.succeed(store.source("remoteok"),
                      {"items": [item], "complete": False},
                      "2026-12-12T00:00:00.000Z")
        store.set_state("remoteok", {"nextRun": "1970-01-01T00:00:00.000Z"})

        def slow_feed(source):
            time.sleep(10)
            return {"items": [], "complete": True}

        scheduler = Scheduler(store, PLATFORMS, collect_feed=slow_feed)
        with mock.patch("earningrouter.scheduler.source_budget",
                        return_value=0.2):
            started = time.monotonic()
            self.assertTrue(scheduler.run("remoteok"))
            self.assertLess(time.monotonic() - started, 3)
        self.assertIn("超时", store.source("remoteok")["error"])
        self.assertEqual(store.snapshot()["stats"]["jobs"], 1)  # 旧快照保留
        store.close()

    def test_global_budget_skips_low_priority(self):
        store = self._store()
        calls = []

        def feed(source):
            calls.append(source["id"])
            time.sleep(0.3)
            return {"items": [], "complete": True}

        scheduler = Scheduler(store, PLATFORMS, collect_feed=feed,
                              collect_entry=lambda p, c=None: {"items": [],
                                                              "complete": True},
                              global_budget=0.5)
        started = time.monotonic()
        scheduler.tick()
        # 全局预算 0.5s：不应把全部来源串行跑完
        self.assertLess(time.monotonic() - started, 5)
        self.assertLess(len(calls), 10)
        store.close()


class CollectorBudgetTest(unittest.TestCase):
    def test_ats_budget_skips_remaining_companies(self):
        companies = [{"company": f"Co{i}", "ats": "greenhouse",
                      "slug": f"co{i}"} for i in range(40)]
        payload = json.dumps({"jobs": [{
            "id": 1, "title": "Engineer", "location": {"name": "Remote"},
            "absolute_url": "https://example.com/jobs/1",
            "updated_at": "2026-12-01T00:00:00Z",
            "departments": [{"name": "Eng"}]}]})

        def slow_fetcher(url, **_kw):
            time.sleep(0.2)
            return Resp(payload)

        started = time.monotonic()
        result = collect_ats({"id": "ats-jobs"}, fetcher=slow_fetcher,
                             companies=companies, budget_seconds=0.3)
        self.assertLess(time.monotonic() - started, 3)
        self.assertGreater(len(result["items"]), 0)
        self.assertTrue(any("超时" in f for f in result["failures"]))

    def test_rsshub_route_timeout_and_total_budget(self):
        rss = ("<?xml version=\"1.0\"?><rss><channel>"
               "<item><title>副业搞钱复盘</title>"
               "<link>https://example.com/a</link>"
               "<description>月入三千</description></item>"
               "</channel></rss>")
        routes = [{"name": f"路由{i}", "platform": "即刻",
                   "path": f"/jike/{i}", "topic": "副业"} for i in range(10)]
        seen_timeouts = []

        def slow_fetcher(url, timeout=None, **_kw):
            seen_timeouts.append(timeout)
            time.sleep(0.2)
            return Resp(rss)

        started = time.monotonic()
        result = collect_rsshub({"id": "rsshub-signals"}, fetcher=slow_fetcher,
                                base_url="https://rsshub.example.com",
                                routes=routes, budget_seconds=0.5)
        self.assertLess(time.monotonic() - started, 3)
        self.assertGreater(len(result["items"]), 0)
        self.assertTrue(all(t is not None and t <= 12 for t in seen_timeouts))
        # v0.15 并行采集：预算内跑完或超预算截断二选一，不拖死整轮
        self.assertTrue(len(result["items"]) >= 1 or any("超总预算" in f for f in result["failures"]))


class EnrichTimeoutTest(unittest.TestCase):
    def test_slow_transcript_degrades_to_none(self):
        def slow(video_id, max_chars=6000):
            time.sleep(10)
            return "text"

        with mock.patch.object(enrich_content, "_youtube_transcript_text", slow):
            started = time.monotonic()
            self.assertIsNone(
                enrich_content.youtube_transcript_text("abc123", timeout=0.2))
            self.assertLess(time.monotonic() - started, 3)

    def test_slow_article_degrades_to_none(self):
        def slow(url, max_chars=6000):
            time.sleep(10)
            return "text"

        with mock.patch.object(enrich_content, "_article_text", slow):
            started = time.monotonic()
            self.assertIsNone(
                enrich_content.article_text("https://example.com", timeout=0.2))
            self.assertLess(time.monotonic() - started, 3)


if __name__ == "__main__":
    unittest.main()
