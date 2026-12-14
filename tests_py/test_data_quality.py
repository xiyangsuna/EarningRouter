"""数据质量线单测：同源去重/异地保留/过期归档/证据扩充/项目同题/可信分层/质量统计。"""
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from earningrouter.build_data import source_trust_tier, trim_catalog_for_static
from earningrouter.enrich import dedupe_jobs, is_stale_job, locations_compatible
from earningrouter.evidence import (dedupe_project_cards, derive_evidence,
                                    enrich_project_card,
                                    parse_monthly_revenue_usd, revenue_band)

NOW_MS = 1797206400000  # 2026-12-14T00:00:00Z 附近


def _job(jid, source_id, *, company="Acme", title="Backend Engineer",
         location="United States", published="2026-12-10T00:00:00.000Z",
         description="Build APIs. " * 20, url=None):
    return {"id": jid, "kind": "job", "sourceId": source_id, "company": company,
            "platform": source_id, "subtitle": company,
            "title": title, "locationText": location, "description": description,
            "skills": ["Python"], "publishedAt": published,
            "fetchedAt": "2026-12-13T00:00:00.000Z",
            "firstSeen": "2026-12-12T00:00:00.000Z",
            "changedAt": "2026-12-12T00:00:00.000Z",
            "source": {"name": source_id, "url": url or f"https://example.com/{jid}"}}


class DedupeSameSourceTest(unittest.TestCase):
    def test_same_source_repost_merged(self):
        a = _job("a", "ats-jobs", description="short")
        b = _job("b", "ats-jobs", description="much longer description " * 10,
                 published="2026-12-11T00:00:00.000Z")
        c = _job("c", "ats-jobs", description="mid length")
        result = dedupe_jobs([a, b, c])
        self.assertEqual(len(result["items"]), 1)
        self.assertEqual(result["removed"], 2)
        self.assertEqual(result["removedSameSource"], 2)
        self.assertEqual(result["removedCrossSource"], 0)
        primary = result["items"][0]
        self.assertEqual(primary["id"], "b")  # 保留最丰富者
        self.assertEqual(primary["sameSourceRepostCount"], 2)
        self.assertEqual(primary["mergedCount"], 2)
        self.assertEqual(len(primary["alsoSources"]), 2)
        self.assertTrue(all(e["sameSource"] for e in primary["alsoSources"]))
        self.assertEqual(primary["publishedAt"], "2026-12-11T00:00:00.000Z")

    def test_different_location_kept(self):
        berlin = _job("a", "arbeitnow", location="Berlin")
        paris = _job("b", "arbeitnow", location="Paris, France")
        result = dedupe_jobs([berlin, paris])
        self.assertEqual(len(result["items"]), 2)
        self.assertEqual(result["removed"], 0)

    def test_missing_location_merges(self):
        a = _job("a", "himalayas", location="United States")
        b = _job("b", "himalayas", location="")
        result = dedupe_jobs([a, b])
        self.assertEqual(len(result["items"]), 1)

    def test_same_country_remote_list_merges(self):
        a = _job("a", "ats-jobs", location="Sydney, Australia (remote)")
        b = _job("b", "ats-jobs", location="Melbourne, Australia (remote)")
        result = dedupe_jobs([a, b])
        self.assertEqual(len(result["items"]), 1)
        self.assertEqual(len(result["items"][0]["locations"]), 2)

    def test_cross_source_still_merged(self):
        a = _job("a", "himalayas")
        b = _job("b", "jobicy")
        result = dedupe_jobs([a, b])
        self.assertEqual(result["removed"], 1)
        self.assertEqual(result["removedCrossSource"], 1)
        self.assertEqual(len(result["items"][0]["alsoSources"]), 1)
        self.assertFalse(result["items"][0]["alsoSources"][0]["sameSource"])

    def test_cross_source_different_location_kept(self):
        a = _job("a", "himalayas", location="Germany")
        b = _job("b", "jobicy", location="Japan")
        result = dedupe_jobs([a, b])
        self.assertEqual(len(result["items"]), 2)

    def test_rapidfuzz_adapter(self):
        try:
            import rapidfuzz  # noqa: F401
        except ImportError:
            self.skipTest("rapidfuzz 未安装（可选借用适配）")
        self.assertTrue(locations_compatible(
            {"locationText": "United States (Remote)"},
            {"locationText": "Remote - United States"}))
        self.assertFalse(locations_compatible({"locationText": "Berlin"},
                                              {"locationText": "Paris, France"}))

    def test_location_compat_units(self):
        self.assertTrue(locations_compatible({"locationText": "Remote"},
                                             {"locationText": "Germany"}))
        self.assertTrue(locations_compatible(
            {"locationText": "United States"},
            {"locationText": "Canada, United States, Mexico"}))
        self.assertFalse(locations_compatible({"locationText": "Berlin"},
                                              {"locationText": "Mülheim"}))


class StaleJobTest(unittest.TestCase):
    def test_old_unconfirmed_is_stale(self):
        old = _job("a", "ats-jobs", published="2026-08-01T00:00:00.000Z")
        self.assertTrue(is_stale_job(old, NOW_MS))

    def test_old_with_future_expiry_kept(self):
        old = _job("a", "himalayas", published="2026-08-01T00:00:00.000Z")
        old["expiresAt"] = "2027-01-01T00:00:00.000Z"
        self.assertFalse(is_stale_job(old, NOW_MS))

    def test_old_with_bumped_changed_at_still_stale(self):
        # changedAt 每轮抓取都会推进（哈希含易变字段），不算来源再确认
        old = _job("a", "ats-jobs", published="2026-08-01T00:00:00.000Z")
        old["firstSeen"] = "2026-11-01T00:00:00.000Z"
        old["changedAt"] = "2026-12-01T00:00:00.000Z"
        self.assertTrue(is_stale_job(old, NOW_MS))

    def test_fresh_and_missing_published_kept(self):
        self.assertFalse(is_stale_job(_job("a", "ats-jobs"), NOW_MS))
        no_pub = _job("b", "ats-jobs", published=None)
        self.assertFalse(is_stale_job(no_pub, NOW_MS))


class EvidenceChineseTest(unittest.TestCase):
    def test_chinese_income_expressions_claimed(self):
        for claim in ("月流水3万", "净利润2万/月", "实际到手8000元", "月销售额15万",
                      "年流水100万", "月GMV 20万"):
            self.assertEqual(derive_evidence(claim)[0], "author-claimed", claim)

    def test_weak_expression_needs_amount(self):
        self.assertEqual(derive_evidence("分享利润结构与回本逻辑")[0], "unverified")
        self.assertEqual(derive_evidence("利润约5000元")[0], "author-claimed")

    def test_example_and_second_hand_still_blocked(self):
        self.assertEqual(derive_evidence("示例：月流水3万（测算）")[0], "unverified")
        self.assertEqual(derive_evidence("转述：月流水3万")[0], "unverified")

    def test_monthly_band_chinese(self):
        usd, note = parse_monthly_revenue_usd("月流水3万")
        self.assertIsNotNone(usd)
        self.assertEqual(revenue_band(usd), "1k-10k")
        self.assertIn("推定", note)  # 币种缺省标注
        self.assertIn("毛口径", note)
        usd2, _ = parse_monthly_revenue_usd("净利润2万元/月")
        self.assertEqual(revenue_band(usd2), "1k-10k")
        usd3, _ = parse_monthly_revenue_usd("日流水1000元")
        self.assertEqual(revenue_band(usd3), "1k-10k")
        # 多金额同句：月口径金额优先于邻近的日均金额，不被窗口误吞
        usd4, _ = parse_monthly_revenue_usd(
            "日均销售额800-1000美金、月销售额25000美金、月利润约3-4万人民币")
        self.assertEqual(revenue_band(usd4), "gt10k")
        # 澳元显式识别，不推定人民币
        usd5, note5 = parse_monthly_revenue_usd("月GMV约8万澳元")
        self.assertEqual(revenue_band(usd5), "gt10k")
        self.assertNotIn("推定", note5)

    def test_context_scan_fills_missing_claim(self):
        card = {"title": "独立站月流水3万的复盘", "description": "分享选品与投放过程",
                "revenueClaim": None, "origin": "auto", "author": "@a",
                "projectPlatform": "博客", "platform": "博客",
                "publishedAt": "2026-12-01", "risk": "中等",
                "detail": {"infoLevel": "limited", "oneLiner": "",
                           "businessModel": "", "howAuthorDid": []}}
        enrich_project_card(card)
        self.assertEqual(card["revenueEvidence"], "author-claimed")
        self.assertIn("月流水3万", card["revenueClaim"])
        self.assertEqual(card["revenueBand"], "1k-10k")

    def test_cn2an_adapter(self):
        try:
            import cn2an  # noqa: F401
        except ImportError:
            self.skipTest("cn2an 未安装（可选借用适配）")
        usd, note = parse_monthly_revenue_usd("净利润二万/月")
        self.assertEqual(revenue_band(usd), "1k-10k")
        self.assertIn("cn2an", note)
        # 范围数字转换失败时保守不猜：不崩溃
        usd2, _ = parse_monthly_revenue_usd("月挣两三万")
        self.assertTrue(usd2 is None or usd2 > 0)

    def test_price_parser_fallback(self):
        try:
            import price_parser  # noqa: F401
        except ImportError:
            self.skipTest("price-parser 未安装（可选借用适配）")
        usd, _ = parse_monthly_revenue_usd("$87,000 MRR")
        self.assertEqual(usd, 87000)

    def test_context_scan_blocks_questions(self):
        card = {"title": "月流水多少才算跑通？求助", "description": "想请教大家",
                "revenueClaim": None, "origin": "auto", "author": "@a",
                "projectPlatform": "博客", "platform": "博客",
                "publishedAt": "2026-12-01", "risk": "中等",
                "detail": {"infoLevel": "limited", "oneLiner": "",
                           "businessModel": "", "howAuthorDid": []}}
        enrich_project_card(card)
        self.assertEqual(card["revenueEvidence"], "unverified")


class ProjectDedupeTest(unittest.TestCase):
    def _card(self, cid, title, author, url, origin="auto"):
        return {"id": cid, "kind": "project", "title": title, "author": author,
                "origin": origin, "publishedAt": "2026-12-01",
                "description": "d" * 50,
                "source": {"name": "HN", "url": url}, "detail": {}}

    def test_same_title_same_author_merged(self):
        a = self._card("1", "Show HN: My Tool Does X", "dev1",
                       "https://news.ycombinator.com/item?id=1")
        b = self._card("2", "My Tool Does X", "dev1",
                       "https://news.ycombinator.com/item?id=2")
        cards, removed = dedupe_project_cards([a, b])
        self.assertEqual(removed, 1)
        self.assertEqual(len(cards), 1)
        self.assertEqual(cards[0]["mergedCount"], 1)

    def test_same_title_different_author_kept(self):
        a = self._card("1", "Ask HN: How do I get customers?", "alice",
                       "https://news.ycombinator.com/item?id=1")
        b = self._card("2", "Ask HN: How do I get customers?", "bob",
                       "https://news.ycombinator.com/item?id=2")
        cards, removed = dedupe_project_cards([a, b])
        self.assertEqual(removed, 0)
        self.assertEqual(len(cards), 2)

    def test_same_title_same_url_merged(self):
        a = self._card("1", "ProfiTree – Tax Savings Tool", "shah1",
                       "https://www.profitree-tax.com/")
        b = self._card("2", "ProfiTree – Tax Savings Tool", "shah_1",
                       "https://profitree-tax.com")
        cards, removed = dedupe_project_cards([a, b])
        self.assertEqual(removed, 1)

    def test_same_title_different_youtube_video_kept(self):
        a = self._card("1", "How I Make Money With AI Tools", "alice",
                       "https://www.youtube.com/watch?v=aaa111")
        b = self._card("2", "How I Make Money With AI Tools", "bob",
                       "https://www.youtube.com/watch?v=bbb222")
        cards, removed = dedupe_project_cards([a, b])
        self.assertEqual(removed, 0)

    def test_generic_short_title_not_merged(self):
        a = self._card("1", "Show HN", "alice", "https://a.example.com")
        b = self._card("2", "Show HN", "alice", "https://b.example.com")
        cards, removed = dedupe_project_cards([a, b])
        self.assertEqual(removed, 0)


class BuildQualityTest(unittest.TestCase):
    def _snapshot(self):
        job_old = _job("old1", "ats-jobs", published="2026-08-01T00:00:00.000Z")
        job_new = _job("new1", "ats-jobs")
        project = {"id": "p1", "kind": "project", "sourceId": "project-library",
                   "platform": "博客", "subtitle": "@a · 博客",
                   "title": "独立站月流水3万复盘", "author": "@a", "origin": "auto",
                   "projectPlatform": "博客", "projectCategory": "跨境电商",
                   "revenueEvidence": "author-claimed", "revenueBand": "1k-10k",
                   "growthChannels": [], "outcomeType": None,
                   "source": {"name": "博客", "url": "https://example.com/p1"},
                   "description": "正文", "publishedAt": "2026-12-01T00:00:00.000Z"}
        platform = {"id": "platform-x", "kind": "platform", "sourceId": "platform-x",
                    "platform": "X", "subtitle": "入口",
                    "title": "入口", "source": {"name": "X", "url": "https://example.com"}}
        return {"items": [job_old, job_new, project, platform], "archived": [],
                "sources": [{"id": "ats-jobs", "kind": "jobs", "name": "ATS",
                             "scope": "Greenhouse 公开职位 API", "status": "ready",
                             "count": 2, "url": "https://boards-api.greenhouse.io/"}],
                "runs": [], "generatedAt": "2026-12-14T00:00:00.000Z",
                "stats": {"dedupedRemoved": 3}}

    def test_trim_archives_stale_and_emits_quality(self):
        data = trim_catalog_for_static(self._snapshot())
        job_ids = [it["id"] for it in data["items"] if it["kind"] == "job"]
        self.assertEqual(job_ids, ["new1"])
        archived_ids = [it["id"] for it in data["archived"]]
        self.assertIn("old1", archived_ids)
        stale = next(it for it in data["archived"] if it["id"] == "old1")
        self.assertIn("archivedReason", stale)
        self.assertTrue(stale["publishedAt"])  # 时间戳保留供新鲜度展示
        self.assertTrue(stale["fetchedAt"])
        quality = data["stats"]["quality"]
        self.assertEqual(quality["jobsArchivedStale"], 1)
        self.assertEqual(quality["jobsOver60dActiveShare"], 0)
        self.assertEqual(quality["dedupedRemoved"], 3)
        self.assertGreater(quality["dedupeRate"], 0)
        self.assertEqual(quality["evidenceAuthorClaimed"], 1)
        self.assertEqual(quality["byTrustTier"]["官方API"]["sources"], 1)
        self.assertEqual(data["sources"][0]["trustTier"], "官方API")
        self.assertEqual(data["stats"]["staleArchived"], 1)

    def test_trust_tier_mapping(self):
        self.assertEqual(source_trust_tier({"id": "weworkremotely"}), "官方RSS")
        self.assertEqual(source_trust_tier({"id": "remoteok"}), "聚合API")
        self.assertEqual(source_trust_tier({"id": "platform-upwork", "kind": "platform"}),
                         "精选人工")
        self.assertEqual(source_trust_tier(
            {"id": "unknown-x", "scope": "官方 RSS feed"}), "官方RSS")


if __name__ == "__main__":
    unittest.main()
