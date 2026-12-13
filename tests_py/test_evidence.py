"""v0.10 证据分档/收入区间/渠道/失败/周刊单测（固定样本，不打网络）。"""
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from earningrouter.evidence import (author_key, credibility_note,
                                    derive_evidence, derive_outcome,
                                    enrich_project_card,
                                    extract_growth_channels,
                                    parse_monthly_revenue_usd, revenue_band)
from earningrouter.projects import load_curated_projects, validate_project_cards
from earningrouter.weekly import build_weekly_html, select_weekly_top


class EvidenceTest(unittest.TestCase):
    def test_tiers(self):
        self.assertEqual(
            derive_evidence("后续 TrustMRR 同步 $8,338 MRR")[0], "verified")
        self.assertEqual(
            derive_evidence("MRR $17,680（帖中引TrustMRR过期快照，转述）")[0],
            "unverified")
        self.assertEqual(
            derive_evidence("$10,139 MRR（作者自述截图）")[0], "author-claimed")
        self.assertEqual(derive_evidence(None)[0], "unverified")
        self.assertEqual(
            derive_evidence("示例利润率 15%（测算示例）")[0], "unverified")
        # 显式标注优先
        self.assertEqual(
            derive_evidence("$5 MRR", explicit="verified")[0], "verified")

    def test_band_parsing_conservative(self):
        self.assertEqual(parse_monthly_revenue_usd("$87,000 MRR")[0], 87000)
        self.assertEqual(revenue_band(parse_monthly_revenue_usd("$462 MRR")[0]),
                         "lt1k")
        self.assertEqual(
            revenue_band(parse_monthly_revenue_usd("ARR $250,772")[0]), "gt10k")
        self.assertEqual(
            revenue_band(parse_monthly_revenue_usd("月总收入 985.58 元")[0]),
            "lt1k")
        self.assertEqual(revenue_band(parse_monthly_revenue_usd("零收入")[0]),
                         "zero")
        for claim in ("约 $3M 累计收入", "48 小时毛收入 $356,000+",
                      "月入10万为预期话术", "81 MRR（币种未注明）",
                      "8-25 美元/小时", "人民币42,238元/首49天"):
            self.assertIsNone(parse_monthly_revenue_usd(claim)[0], claim)

    def test_channels_and_outcome(self):
        channels = extract_growth_channels("靠 SEO 与 Reddit 社区获客，Product Hunt 发布")
        self.assertIn("SEO", channels)
        self.assertIn("Reddit", channels)
        self.assertEqual(derive_outcome("十个应用零收入", "", "零收入"),
                         "zero-revenue")
        self.assertEqual(derive_outcome("关闭复盘", "shut down", None), "failure")
        self.assertEqual(
            derive_outcome("从 $0 到 $10k 复盘", "", "$10k/月"), "retrospective")
        self.assertIsNone(derive_outcome("AI 工具", "分享做法", "$10k MRR"))

    def test_credibility_note(self):
        note = credibility_note(
            title="t", author="@a", platform="X", claim="$5k MRR（作者自述）",
            evidence="author-claimed", origin="curated", info_level="deep",
            published_at="2026-01-01", outcome=None, risk="中等")
        self.assertIn("可信点", note["trust"])
        self.assertIn("存疑点", note["doubt"])
        self.assertEqual(author_key(" @LevelsIO "), "levelsio")

    def test_curated_cards_enriched_and_valid(self):
        cards = load_curated_projects("2026-12-13")
        self.assertEqual(validate_project_cards(cards), [])
        self.assertGreaterEqual(len(cards), 89)
        verified = [c for c in cards if c["revenueEvidence"] == "verified"]
        self.assertGreaterEqual(len(verified), 5)
        failures = [c for c in cards
                    if c["outcomeType"] in ("failure", "zero-revenue")]
        self.assertGreaterEqual(len(failures), 2)
        blog = [c for c in cards if c["projectPlatform"] == "博客"]
        self.assertGreaterEqual(len(blog), 3)
        for card in cards:
            self.assertTrue(card["detail"]["credibilityNote"]["trust"])

    def test_weekly_selection_and_html(self):
        cards = load_curated_projects("2026-12-13")
        for card in cards:
            card.setdefault("moneyKeywords", ["搞钱"])
        top = select_weekly_top(cards, now_ms=1797000000000)
        self.assertLessEqual(len(top), 10)
        authors = [c["authorKey"] for c in top]
        self.assertEqual(len(authors), len(set(authors)))
        from collections import Counter
        self.assertTrue(all(n <= 2 for n in
                            Counter(c["projectPlatform"] for c in top).values()))
        html = build_weekly_html(cards, "2026-12-13T00:00:00Z",
                                 now_ms=1797000000000)
        self.assertIn("本周搞钱帖子 Top 10", html)
        self.assertIn("查看原帖", html)
        self.assertIn("非收益承诺", html)

    def test_enrich_explicit_overrides(self):
        card = {"title": "t", "description": "SEO 获客", "revenueClaim": "$100 MRR",
                "origin": "curated", "author": "@a", "projectPlatform": "X",
                "platform": "X", "publishedAt": None, "risk": "中等",
                "detail": {"infoLevel": "deep", "oneLiner": "", "businessModel": "",
                           "howAuthorDid": []}}
        enrich_project_card(card, explicit={"revenueEvidence": "verified",
                                            "outcomeType": "failure"})
        self.assertEqual(card["revenueEvidence"], "verified")
        self.assertEqual(card["outcomeType"], "failure")
        self.assertIn("SEO", card["growthChannels"])


if __name__ == "__main__":
    unittest.main()
