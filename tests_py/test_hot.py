"""v0.13 热点层单测：热度分排序/衰减/搞钱加权、hot.json 结构、
预算超时降级（mock 慢源）、种子保留。"""
import json
import tempfile
import time
import unittest
from pathlib import Path

from earningrouter.hot import (HotError, build_hot, evidence_score, hot_score,
                               load_seed_items, money_score, rank_hot,
                               recency_score, source_weight)
from earningrouter.textutil import iso_now

NOW = 1_800_000_000_000  # 固定 now（ms），保证纯函数断言确定
HOUR = 3_600_000


def item(id="a", kind="signal", platform="Hacker News", hours_ago=0,
         title="普通帖子", url=None, **extra):
    base = {
        "id": id, "kind": kind, "platform": platform, "title": title,
        "subtitle": "作者甲", "author": "作者甲",
        "publishedAt": iso_now(NOW - hours_ago * HOUR) if hours_ago is not None else None,
        "source": {"name": platform, "url": url or f"https://example.com/{id}"},
        "moneyKeywords": [],
    }
    base.update(extra)
    return base


class HotScoreTest(unittest.TestCase):
    def test_recency_48h_half_life_decay(self):
        fresh = recency_score(iso_now(NOW), NOW)
        day2 = recency_score(iso_now(NOW - 48 * HOUR), NOW)
        day4 = recency_score(iso_now(NOW - 96 * HOUR), NOW)
        self.assertAlmostEqual(fresh, 40.0)
        self.assertAlmostEqual(day2, 20.0)
        self.assertAlmostEqual(day4, 10.0)
        self.assertGreater(fresh, day2)
        self.assertGreater(day2, day4)

    def test_recency_future_clamped_and_missing_zero(self):
        self.assertAlmostEqual(recency_score(iso_now(NOW + 5 * HOUR), NOW), 40.0)
        self.assertEqual(recency_score(None, NOW), 0.0)
        self.assertEqual(recency_score("不是日期", NOW), 0.0)

    def test_money_keyword_weighting_diminishing(self):
        none = item(moneyKeywords=[])
        one = item(moneyKeywords=["副业"])
        two = item(moneyKeywords=["副业", "月入"])
        many = item(moneyKeywords=["副业", "月入", "变现", "接单", "创业"])
        self.assertEqual(money_score(none), 0.0)
        self.assertGreater(money_score(one), money_score(none))
        self.assertGreater(money_score(two), money_score(one))
        self.assertEqual(money_score(many), 30.0)  # 封顶
        # 无预标注字段时从标题现算（money.py 关键词矩阵）；
        # 已标注为空列表表示全文确无命中，直接采信不重算
        unlabeled = item(title="副业月入过万复盘")
        del unlabeled["moneyKeywords"]
        self.assertGreater(money_score(unlabeled), 0)
        self.assertEqual(money_score(item(title="副业月入", moneyKeywords=[])), 0.0)

    def test_evidence_tier_weighting(self):
        verified = item(kind="project", revenueEvidence="verified")
        claimed = item(kind="project", revenueEvidence="author-claimed")
        unverified = item(kind="project", revenueEvidence="unverified")
        signal = item()
        self.assertGreater(evidence_score(verified), evidence_score(claimed))
        self.assertGreater(evidence_score(claimed), evidence_score(unverified))
        self.assertGreater(evidence_score(unverified), evidence_score(signal))
        # evidence 字段别名同样生效
        self.assertEqual(evidence_score(item(evidence="verified")), 15.0)

    def test_source_weights(self):
        self.assertGreater(source_weight(item(platform="X")),
                           source_weight(item(platform="YouTube")))
        self.assertGreater(source_weight(item(platform="Hacker News")),
                           source_weight(item(platform="RSSHub")))
        self.assertEqual(source_weight(item(platform="未知平台")), 6.0)
        self.assertEqual(
            source_weight({"sourceId": "hn-signals", "platform": ""}), 14.0)

    def test_score_ordering_money_and_evidence_beat_plain(self):
        plain_fresh = item(id="plain", hours_ago=1)
        money_fresh = item(id="money", hours_ago=1, title="独立开发副业月入复盘",
                           moneyKeywords=["独立开发", "副业", "月入"])
        old_verified = item(id="old", kind="project", platform="X",
                            hours_ago=24 * 30, revenueEvidence="verified",
                            moneyKeywords=["副业", "月入"])
        self.assertGreater(hot_score(money_fresh, NOW), hot_score(plain_fresh, NOW))
        # 一个月前的已验证搞钱帖仍有分（不被新近衰减清零），但低于新鲜搞钱帖
        self.assertGreater(hot_score(old_verified, NOW), 20)
        self.assertGreater(hot_score(money_fresh, NOW), hot_score(old_verified, NOW))
        self.assertLessEqual(hot_score(money_fresh, NOW), 100)


class RankHotTest(unittest.TestCase):
    def test_top_sorted_stream_latest_and_kinds_filtered(self):
        items = [
            item(id="old-money", hours_ago=72, title="副业月入变现复盘",
                 moneyKeywords=["副业", "月入", "变现"]),
            item(id="fresh", hours_ago=0),
            item(id="mid", hours_ago=10, title="副业接单经验", moneyKeywords=["副业", "接单"]),
            item(id="job1", kind="job", hours_ago=0),
            item(id="plat1", kind="platform", hours_ago=0),
            item(id="undated", hours_ago=None, title="副业月入", moneyKeywords=["副业", "月入"]),
        ]
        top, stream = rank_hot(items, NOW)
        scores = [entry["score"] for entry in top]
        self.assertEqual(scores, sorted(scores, reverse=True))
        self.assertNotIn("job1", [e["id"] for e in top])
        self.assertNotIn("plat1", [e["id"] for e in top])
        self.assertEqual(stream[0]["id"], "fresh")  # 实时流最新在前
        self.assertNotIn("undated", [e["id"] for e in stream])  # 无时间不进实时流
        self.assertIn("undated", [e["id"] for e in top])

    def test_dedupe_same_url_prefers_project_card(self):
        url = "https://news.ycombinator.com/item?id=1"
        signal = item(id="hn-signal", hours_ago=0, url=url)
        project = item(id="project-1", kind="project", hours_ago=0, url=url,
                       revenueEvidence="author-claimed")
        top, stream = rank_hot([signal, project], NOW)
        self.assertEqual(len(top), 1)
        self.assertEqual(top[0]["id"], "project-1")
        self.assertEqual(top[0]["evidence"], "author-claimed")
        self.assertEqual(len(stream), 1)

    def test_top_platform_cap_diversifies(self):
        items = ([item(id=f"hn{n}", hours_ago=0) for n in range(40)]
                 + [item(id=f"yt{n}", platform="YouTube", hours_ago=30,
                         moneyKeywords=["副业"]) for n in range(40)]
                 + [item(id=f"tg{n}", platform="Telegram", hours_ago=30,
                         moneyKeywords=["副业"]) for n in range(40)]
                 + [item(id=f"gh{n}", platform="GitHub", hours_ago=30,
                         moneyKeywords=["副业"]) for n in range(40)])
        top, _stream = rank_hot(items, NOW)
        self.assertEqual(len(top), 50)
        hn = sum(1 for e in top if e["platform"] == "Hacker News")
        self.assertLessEqual(hn, 15)  # 高频源不独占热点榜
        scores = [e["score"] for e in top]
        self.assertEqual(scores, sorted(scores, reverse=True))
        # 只有一个平台时放宽上限填满
        top_one, _ = rank_hot(items[:40], NOW)
        self.assertEqual(len(top_one), 40)

    def test_light_fields_and_limits(self):
        items = [item(id=f"i{n}", hours_ago=n) for n in range(150)]
        top, stream = rank_hot(items, NOW)
        self.assertEqual(len(top), 50)
        self.assertEqual(len(stream), 100)
        self.assertTrue({"id", "title", "url", "platform", "kind",
                         "publishedAt", "score", "moneyKeywords",
                         "evidence", "author", "summaryZh", "summaryEn",
                         "howToZh", "trackZh", "insightZh",
                         "summaryMethod", "contentBasis"} <= set(top[0]))


class BuildHotTest(unittest.TestCase):
    def _seed_dir(self):
        tmp = Path(tempfile.mkdtemp(prefix="hot-test-"))
        (tmp / "shards").mkdir()
        project = item(id="project-1", kind="project", platform="X", hours_ago=2,
                       title="副业月入复盘", revenueEvidence="verified",
                       moneyKeywords=["副业", "月入"])
        signal = item(id="sig-1", hours_ago=1, title="Show HN 新工具")
        job = item(id="job-1", kind="job", hours_ago=0)
        (tmp / "data.json").write_text(json.dumps({
            "generatedAt": iso_now(NOW), "items": [project, job],
            "shards": [{"file": "shards/signal-0.json", "kind": "signal", "count": 1},
                       {"file": "shards/job-0.json", "kind": "job", "count": 1}],
        }, ensure_ascii=False), "utf-8")
        (tmp / "shards" / "signal-0.json").write_text(json.dumps(
            {"generatedAt": iso_now(NOW), "kind": "signal", "items": [signal]},
            ensure_ascii=False), "utf-8")
        return tmp

    def test_seed_loading_skips_jobs(self):
        tmp = self._seed_dir()
        items = load_seed_items(tmp / "data.json")
        self.assertEqual({it["id"] for it in items}, {"project-1", "sig-1"})
        self.assertEqual(load_seed_items(tmp / "不存在.json"), [])

    def test_build_hot_structure_seed_only(self):
        tmp = self._seed_dir()
        out = tmp / "hot.json"
        result = build_hot(out, seed_path=tmp / "data.json",
                           collectors=[], now_ms=NOW, deal_collector=False)
        payload = json.loads(out.read_text("utf-8"))
        self.assertEqual(set(payload), {"generatedAt", "intervalMinutes", "note",
                                        "top", "stream", "deals", "discovered",
                                        "funnel", "freshness",
                                        "domestic", "sources"})
        # 漏斗四段与新鲜度 SLA（v0.17）
        self.assertEqual(payload["funnel"]["collected"], 0)
        self.assertEqual(payload["freshness"]["targets"],
                         {"hotMinutes": 10, "jobsHours": 1})
        self.assertTrue(payload["freshness"]["sources"])
        self.assertEqual(payload["domestic"]["target"], 1000)
        self.assertEqual(payload["intervalMinutes"], 10)
        self.assertIn("cron", payload["note"])
        self.assertIn("延迟", payload["note"])
        self.assertEqual(payload["generatedAt"], iso_now(NOW))
        self.assertEqual(payload["top"][0]["id"], "project-1")  # X+搞钱+已验证居首
        self.assertEqual(payload["stream"][0]["id"], "sig-1")  # 最新信号居首
        self.assertEqual(payload["sources"][0]["name"], "种子快照")
        for source in payload["sources"]:
            self.assertEqual(set(source), {"name", "status", "count", "ms"})
        self.assertTrue(result["written"])
        self.assertEqual(result["seedCount"], 2)

    def test_slow_source_budget_timeout_keeps_seed(self):
        tmp = self._seed_dir()

        def slow():
            time.sleep(5)
            return [item(id="slow-1", hours_ago=0)]

        started = time.monotonic()
        result = build_hot(tmp / "hot.json", seed_path=tmp / "data.json",
                           budget_seconds=0.3,
                           collectors=[("慢源", slow, 0.3)], now_ms=NOW, deal_collector=False)
        elapsed = time.monotonic() - started
        self.assertLess(elapsed, 2)  # 预算硬切，不等慢源
        payload = result["payload"]
        slow_source = next(s for s in payload["sources"] if s["name"] == "慢源")
        self.assertEqual(slow_source["status"], "timeout")
        self.assertEqual(slow_source["count"], 0)
        self.assertIn("project-1", [e["id"] for e in payload["top"]])  # 种子保留

    def test_failing_source_keeps_seed_and_fresh_merges(self):
        tmp = self._seed_dir()

        def boom():
            raise RuntimeError("来源挂了")

        fresh = [item(id="fresh-1", platform="Telegram", hours_ago=0,
                      title="副业接单新机会", moneyKeywords=["副业", "接单"])]
        result = build_hot(tmp / "hot.json", seed_path=tmp / "data.json",
                           budget_seconds=5,
                           collectors=[("坏源", boom, 5),
                                       ("快源", lambda: fresh, 5),
                                       ("未配置源", None, 0)],
                           now_ms=NOW, deal_collector=False)
        statuses = {s["name"]: s["status"] for s in result["payload"]["sources"]}
        self.assertEqual(statuses["坏源"], "error")
        self.assertEqual(statuses["快源"], "ok")
        self.assertEqual(statuses["未配置源"], "skipped")
        ids = [e["id"] for e in result["payload"]["top"]]
        self.assertIn("fresh-1", ids)
        self.assertIn("project-1", ids)

    def test_no_items_keeps_old_hot_file(self):
        tmp = Path(tempfile.mkdtemp(prefix="hot-test-"))
        out = tmp / "hot.json"
        out.write_text('{"old": true}\n', "utf-8")

        def boom():
            raise RuntimeError("全挂")

        with self.assertRaises(HotError):
            build_hot(out, seed_path=tmp / "data.json", budget_seconds=1,
                      collectors=[("坏源", boom, 1)], now_ms=NOW, deal_collector=False)
        self.assertEqual(out.read_text("utf-8"), '{"old": true}\n')


if __name__ == "__main__":
    unittest.main()
