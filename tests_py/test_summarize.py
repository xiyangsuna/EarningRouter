"""双语总结单测：规则版字段/赛道/依据等级/不编造 + LLM 预留与降级。"""
import copy
import json
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from earningrouter.summarize import (SUMMARY_KEYS, bilingual_summary,
                                     classify_track, content_basis,
                                     llm_configured, summarize_items)

NO_LLM = {"env": {}}

AI_POST = {
    "title": "How I Built a $15K/Month App with Claude",
    "platform": "X", "projectCategory": "AI工具变现", "author": "indie",
    "description": "Built the app in a weekend, marketed with one creator, "
                   "now paying customers every week.",
    "moneyKeywords": ["side hustle", "mrr"],
    "revenueClaim": "$15K/Month（作者自述）",
    "revenueEvidence": "author-claimed",
}


class TestShapeAndPurity(unittest.TestCase):
    def test_exact_keys_and_types(self):
        out = bilingual_summary(AI_POST, **NO_LLM)
        self.assertEqual(tuple(out.keys()), SUMMARY_KEYS)
        for key in ("summaryZh", "summaryEn", "trackZh", "trackEn",
                    "insightZh", "insightEn", "suitableZh", "suitableEn",
                    "risksZh", "risksEn"):
            self.assertIsInstance(out[key], str, key)
            self.assertTrue(out[key].strip(), key)
        for key in ("howToZh", "howToEn"):
            self.assertIsInstance(out[key], list, key)
            self.assertGreaterEqual(len(out[key]), 3, key)
            self.assertTrue(all(isinstance(s, str) and s for s in out[key]))
        self.assertEqual(out["method"], "rule")
        self.assertIn(out["contentBasis"],
                      ("full", "excerpt", "title-only", "subtitle"))

    def test_pure_and_deterministic(self):
        item = copy.deepcopy(AI_POST)
        snapshot = copy.deepcopy(item)
        first = bilingual_summary(item, **NO_LLM)
        second = bilingual_summary(item, **NO_LLM)
        self.assertEqual(item, snapshot)
        self.assertEqual(first, second)

    def test_empty_and_non_dict_items_do_not_crash(self):
        for item in ({}, None, "junk", {"title": ""}):
            out = bilingual_summary(item, **NO_LLM)
            self.assertEqual(out["contentBasis"], "title-only")
            self.assertEqual(out["trackZh"], "其他机会")
            self.assertTrue(out["summaryZh"])

    def test_batch(self):
        outs = summarize_items([AI_POST, {}], **NO_LLM)
        self.assertEqual(len(outs), 2)
        self.assertEqual(outs[0]["trackZh"], "AI工具")


class TestRuleContent(unittest.TestCase):
    def test_ai_post_bilingual(self):
        out = bilingual_summary(AI_POST, **NO_LLM)
        self.assertEqual((out["trackZh"], out["trackEn"]),
                         ("AI工具", "AI tools"))
        self.assertIn(AI_POST["title"], out["summaryZh"])
        self.assertIn(AI_POST["title"], out["summaryEn"])  # 英文保留原标题
        self.assertIn("Built the app", out["summaryEn"])   # 英文摘录原样引用
        self.assertIn("$15K/Month", out["summaryZh"])      # 只引用原文数字
        self.assertIn("作者自述，未核验", out["summaryZh"])
        self.assertIn("author-claimed", out["summaryEn"])
        self.assertIn("存疑", out["insightZh"])
        self.assertIn("side hustle", out["summaryZh"])     # moneyKeywords
        self.assertTrue(any("Claude" in s for s in out["howToZh"]))

    def test_no_revenue_invented_when_source_silent(self):
        out = bilingual_summary(
            {"title": "用 Notion 模板做副业的复盘", "platform": "知乎",
             "description": "分享了模板制作和上架过程，没有提收入。"}, **NO_LLM)
        self.assertIn("未披露可核验的收益数字", out["summaryZh"])
        self.assertNotRegex(out["summaryZh"] + out["summaryEn"],
                            r"[\$¥￥]\s*\d|月入\s*\d")

    def test_settlement_text_not_treated_as_revenue_claim(self):
        # 真实数据里 revenue 可能是结算说明，不是收益宣称
        out = bilingual_summary(
            {"title": "自由职业项目接单", "platform": "Upwork",
             "description": "开发、设计、翻译等专业服务，按合同项目收费。",
             "revenue": "按商品 / 服务 / 平台规则结算"}, **NO_LLM)
        self.assertIn("未披露可核验的收益数字", out["summaryZh"])
        self.assertNotIn("收益宣称", out["summaryZh"])

    def test_verified_evidence_insight(self):
        out = bilingual_summary(
            {**AI_POST, "revenueEvidence": "verified",
             "revenueEvidenceNote": "TrustMRR 同步"}, **NO_LLM)
        self.assertIn("有支付/后台证据", out["summaryZh"])
        self.assertIn("可信度相对较高", out["insightZh"])
        self.assertIn("毛收入", out["insightZh"])

    def test_red_flags_course_and_guaranteed(self):
        out = bilingual_summary(
            {"title": "保证收益月入过万，限时名额报名我的课程",
             "platform": "YouTube", "description": "join my course"}, **NO_LLM)
        self.assertIn("红旗信号", out["insightZh"])
        self.assertIn("Red flags", out["insightEn"])
        self.assertIn("卖课", out["risksZh"])

    def test_failure_outcome_insight(self):
        out = bilingual_summary(
            {**AI_POST, "outcomeType": "failure"}, **NO_LLM)
        self.assertIn("失败/零收入/复盘", out["insightZh"])

    def test_detail_steps_preferred_in_howto(self):
        item = {"title": "小红书带货复盘", "platform": "小红书",
                "description": "三个月带货过程记录，选品和佣金都写了。",
                "detail": {"infoLevel": "deep", "howAuthorDid": [
                    {"step": "先选垂类再谈选品", "source": "原文"},
                    {"step": "每周复盘佣金数据", "source": "原文"}]}}
        out = bilingual_summary(item, **NO_LLM)
        self.assertEqual(out["contentBasis"], "full")
        self.assertTrue(any("先选垂类再谈选品" in s for s in out["howToZh"]))
        self.assertEqual(out["trackZh"], "内容带货")

    def test_chinese_excerpt_not_machine_translated(self):
        out = bilingual_summary(
            {"title": "闲鱼卖模板的经验", "platform": "知乎",
             "description": "我把简历模板挂到闲鱼上，靠搜索流量出单，"
                            "每天花半小时回复消息。"}, **NO_LLM)
        self.assertIn("闲鱼", out["summaryZh"])
        self.assertIn("source text is in Chinese", out["summaryEn"])


class TestTracks(unittest.TestCase):
    def test_each_track_by_keywords(self):
        cases = [
            ({"title": "用 ChatGPT 做 AI 工具变现"}, "AI工具"),
            ({"title": "小红书带货涨粉实操"}, "内容带货"),
            ({"title": "Shopify 独立站跨境卖货复盘"}, "跨境电商"),
            ({"title": "在 Fiverr 接单做设计"}, "技能接单"),
            ({"title": "卖 Notion 模板这个数字产品"}, "数字产品"),
            ({"title": "同城上门保洁本地服务获客"}, "本地服务"),
            ({"title": "远程工作岗位：英文客服"}, "远程工作"),
            ({"title": "数据标注平台任务时薪记录"}, "平台任务"),
            ({"title": "今天天气不错"}, "其他机会"),
        ]
        for item, expected in cases:
            with self.subTest(title=item["title"]):
                zh, en = classify_track(item)
                self.assertEqual(zh, expected)
                self.assertTrue(en and en.isascii())

    def test_explicit_category_wins_over_keywords(self):
        zh, _ = classify_track({"title": "AI 工具测评", "platform": "X",
                                "projectCategory": "跨境电商"})
        self.assertEqual(zh, "跨境电商")

    def test_money_keywords_help_classify(self):
        zh, _ = classify_track({"title": "我的副业记录",
                                "moneyKeywords": ["接单"]})
        self.assertEqual(zh, "技能接单")

    def test_deal_fields_force_deals_track(self):
        item = {"title": "某耳机好价", "platform": "值得买",
                "description": "历史低价，刚需可入，活动到今晚。",
                "dealPriceText": "¥299", "dealMall": "京东",
                "dealChannel": "好价", "expiresAt": "2026-12-14T00:00:00Z",
                "dealExpiryEstimated": True}
        out = bilingual_summary(item, **NO_LLM)
        self.assertEqual((out["trackZh"], out["trackEn"]),
                         ("羊毛省钱", "Deals & savings"))
        self.assertIn("¥299", out["summaryZh"])
        self.assertIn("京东", out["summaryZh"])
        self.assertIn("2026-12-14", out["summaryZh"])
        self.assertIn("预估", out["summaryZh"])
        self.assertIn("省钱/限免信息而非赚钱项目", out["insightZh"])
        self.assertTrue(any("最终付款价" in s for s in out["howToZh"]))


class TestContentBasis(unittest.TestCase):
    def test_video_without_transcript_is_title_only(self):
        item = {"title": "AI副业实操全记录", "platform": "YouTube",
                "description": "简介里写了很多做法细节和收入数字，"
                               "但这不是视频字幕，不应冒充正文。"}
        out = bilingual_summary(item, **NO_LLM)
        self.assertEqual(out["contentBasis"], "title-only")
        self.assertIn("仅标题摘要，未获取字幕", out["summaryZh"])
        self.assertIn("Title-only summary", out["summaryEn"])
        self.assertNotIn("简介里写了很多", out["summaryZh"])
        self.assertTrue(any("打开原视频" in s for s in out["howToZh"]))

    def test_bilibili_and_douyin_also_title_only(self):
        for platform in ("B站", "抖音", "bilibili"):
            self.assertEqual(
                content_basis({"title": "副业分享", "platform": platform}),
                "title-only", platform)

    def test_video_with_transcript_uses_subtitle_basis(self):
        item = {"title": "AI副业实操", "platform": "YouTube",
                "transcript": "我先用 Claude 做了个小工具，然后上架收费，"
                              "第一个月就有人付费。后面我又加了订阅制。"}
        out = bilingual_summary(item, **NO_LLM)
        self.assertEqual(out["contentBasis"], "subtitle")
        self.assertIn("字幕要点", out["summaryZh"])
        self.assertIn("Claude", out["summaryZh"])
        self.assertNotIn("仅标题摘要", out["summaryZh"])

    def test_short_subtitle_author_line_not_treated_as_transcript(self):
        # 本项目 subtitle 是作者行（Starter Story · YouTube），不是字幕
        item = {"title": "How I Built an App", "platform": "YouTube",
                "subtitle": "Starter Story · YouTube"}
        self.assertEqual(content_basis(item), "title-only")

    def test_long_subtitle_treated_as_transcript(self):
        item = {"title": "副业视频", "platform": "抖音",
                "subtitle": "大家好，今天分享我做同城团购的完整过程，"
                            "从选品到上架再到核销，每一步都讲清楚，"
                            "包括怎么跟商家谈佣金、怎么处理退款和售后问题，"
                            "最后复盘一下这个月的真实数据和踩过的坑，"
                            "也聊聊新手最容易忽略的三个细节：核销率怎么算、"
                            "团长佣金怎么结算、以及活动结束之后怎么把顾客"
                            "沉淀到自己的社群里做复购。"}
        self.assertEqual(content_basis(item), "subtitle")

    def test_non_video_bases(self):
        self.assertEqual(content_basis({"title": "x", "platform": "X"}),
                         "title-only")
        self.assertEqual(content_basis(
            {"title": "x", "platform": "X",
             "description": "这是一段足够长的原文摘录内容，包含具体做法。"}),
                         "excerpt")
        self.assertEqual(content_basis(
            {"title": "x", "platform": "博客",
             "description": "长正文。" * 200}), "full")
        self.assertEqual(content_basis(
            {"title": "x", "platform": "博客",
             "fullText": "正文内容。" * 60}), "full")


def _llm_response(payload_dict):
    return {"choices": [{"message": {
        "content": json.dumps(payload_dict, ensure_ascii=False)}}]}


LLM_OK = {
    "summaryZh": "作者用 Claude 做了应用并收费（作者自述，未核验）。",
    "summaryEn": "The author built an app with Claude: "
                 "\"How I Built a $15K/Month App with Claude\".",
    "howToZh": ["做最小版本", "上架收费"],
    "howToEn": ["Build an MVP", "Charge for it"],
    "trackZh": "AI工具", "trackEn": "AI tools",
    "insightZh": "数字为作者自述。", "insightEn": "Author-claimed numbers.",
    "suitableZh": "会用 AI 的人", "suitableEn": "AI tool users",
    "risksZh": "同质化", "risksEn": "Copycats",
}


class TestLLM(unittest.TestCase):
    def test_no_key_never_calls_transport(self):
        def boom(*args):
            raise AssertionError("无 key 不应发请求")
        out = bilingual_summary(AI_POST, env={}, transport=boom)
        self.assertEqual(out["method"], "rule")
        self.assertFalse(llm_configured({}))
        self.assertTrue(llm_configured({"EARNINGROUTER_LLM_API_KEY": "k"}))

    def test_use_llm_false_skips_even_with_key(self):
        def boom(*args):
            raise AssertionError("use_llm=False 不应发请求")
        out = bilingual_summary(
            AI_POST, env={"EARNINGROUTER_LLM_API_KEY": "k"},
            transport=boom, use_llm=False)
        self.assertEqual(out["method"], "rule")

    def test_llm_success_merges_and_keeps_basis(self):
        seen = {}

        def fake_transport(url, headers, payload, timeout):
            seen.update(url=url, headers=headers, payload=payload,
                        timeout=timeout)
            return _llm_response(LLM_OK)

        env = {"EARNINGROUTER_LLM_API_KEY": "test-key",
               "EARNINGROUTER_LLM_BASE_URL": "https://llm.example.com/v1/",
               "EARNINGROUTER_LLM_MODEL": "test-model"}
        out = bilingual_summary(AI_POST, env=env, transport=fake_transport,
                                timeout=7)
        self.assertEqual(out["method"], "llm")
        self.assertEqual(out["summaryZh"], LLM_OK["summaryZh"])
        self.assertEqual(out["howToZh"], LLM_OK["howToZh"])
        self.assertEqual(out["contentBasis"], "excerpt")  # 不许 LLM 抬高
        self.assertEqual(seen["url"],
                         "https://llm.example.com/v1/chat/completions")
        self.assertEqual(seen["headers"]["Authorization"], "Bearer test-key")
        self.assertEqual(seen["payload"]["model"], "test-model")
        self.assertEqual(seen["timeout"], 7)
        prompt = seen["payload"]["messages"][1]["content"]
        self.assertIn("不编造收益数字", prompt)
        self.assertIn(AI_POST["title"], prompt)

    def test_llm_defaults_base_url_and_model(self):
        seen = {}

        def fake_transport(url, headers, payload, timeout):
            seen.update(url=url, model=payload["model"])
            return _llm_response(LLM_OK)

        bilingual_summary(AI_POST,
                          env={"EARNINGROUTER_LLM_API_KEY": "k"},
                          transport=fake_transport)
        self.assertEqual(seen["url"],
                         "https://api.openai.com/v1/chat/completions")
        self.assertTrue(seen["model"])

    def test_llm_timeout_and_errors_fall_back_to_rule(self):
        env = {"EARNINGROUTER_LLM_API_KEY": "k"}
        for transport in (
                lambda *a: (_ for _ in ()).throw(TimeoutError("slow")),
                lambda *a: (_ for _ in ()).throw(OSError("down")),
                lambda *a: {"choices": []},
                lambda *a: {"choices": [{"message": {"content": "not json"}}]},
                lambda *a: _llm_response({"summaryZh": "", "summaryEn": ""}),
                lambda *a: _llm_response(["not", "a", "dict"]),
        ):
            out = bilingual_summary(AI_POST, env=env, transport=transport)
            self.assertEqual(out["method"], "rule")
            self.assertIn(AI_POST["title"], out["summaryZh"])

    def test_llm_invented_money_rejected(self):
        invented = {**LLM_OK,
                    "summaryZh": "作者月入 $99999，非常赚钱。",
                    "summaryEn": "The author makes $99999 a month."}
        out = bilingual_summary(
            AI_POST, env={"EARNINGROUTER_LLM_API_KEY": "k"},
            transport=lambda *a: _llm_response(invented))
        self.assertEqual(out["method"], "rule")

    def test_llm_code_fenced_json_accepted(self):
        def fake_transport(url, headers, payload, timeout):
            return {"choices": [{"message": {"content":
                    "```json\n" + json.dumps(LLM_OK, ensure_ascii=False)
                    + "\n```"}}]}
        out = bilingual_summary(AI_POST,
                                env={"EARNINGROUTER_LLM_API_KEY": "k"},
                                transport=fake_transport)
        self.assertEqual(out["method"], "llm")

    def test_llm_partial_fields_merge_over_rule(self):
        partial = {"summaryZh": "LLM 中文总结（作者自述，未核验）。",
                   "summaryEn": LLM_OK["summaryEn"]}
        out = bilingual_summary(
            AI_POST, env={"EARNINGROUTER_LLM_API_KEY": "k"},
            transport=lambda *a: _llm_response(partial))
        self.assertEqual(out["method"], "llm")
        self.assertEqual(out["summaryZh"], partial["summaryZh"])
        self.assertEqual(out["trackZh"], "AI工具")      # 缺失字段保留规则版
        self.assertGreaterEqual(len(out["howToZh"]), 3)


if __name__ == "__main__":
    unittest.main()
