"""v0.14 薅羊毛+AI搞钱单测：线报酷/好价feed/HF/AI解析与采集降级、
羊毛过期标注、hot.json 羊毛并入 10 分钟轮次。"""
import json
import tempfile
import time
import unittest
from pathlib import Path

from earningrouter.deals_ai import (
    collect_ai_news, collect_deal_feeds, collect_huggingface,
    collect_xianbao, collect_xianbao_light, parse_deal_feed,
    parse_dealnews_rss, parse_huggingface, parse_xianbao_items,
    parse_xianbao_shenghuo, parse_xianbao_zdm)
from earningrouter.hot import build_hot
from earningrouter.http_client import SourceError
from earningrouter.textutil import iso_now, parse_iso_ms

NOW_S = 1_797_158_766  # 2026-12-13 18:46 +08


class Resp:
    def __init__(self, text):
        self.text = text
        self.status = 200


def xianbao_payload(items, category=None):
    return json.dumps({"code": 0, "msg": "", "data": {
        "type": "post", "category": category or {"id": 20, "alias": "huluxia",
                                                  "name": "葫芦侠三楼"},
        "count": len(items), "items": items}}, ensure_ascii=False)


class XianbaoParseTest(unittest.TestCase):
    def test_feed_items_price_channel_expiry(self):
        payload = json.loads(xianbao_payload([
            {"id": 1, "title": "和平登录抽奖", "content": "活动介绍",
             "url": "https://new.xianbao.fun/huluxia/1.html",
             "category": {"id": 20, "name": "葫芦侠三楼"}, "price": None,
             "published_at": NOW_S, "author": "小新"},
            {"id": 2, "title": "蛋糕 6.53元", "content": "领券下单",
             "url": "https://new.xianbao.fun/haodan/2.html",
             "category": {"id": 30, "name": "好单线报-食品饮料-淘宝"},
             "price": 6.53, "published_at": NOW_S, "author": "发报员G"},
            {"id": 3, "title": "无链接丢弃", "url": "javascript:alert(1)"},
        ]))
        items = parse_xianbao_items(payload, "葫芦侠三楼", 72)
        self.assertEqual(len(items), 2)
        self.assertEqual(items[0]["dealChannel"], "葫芦侠三楼")
        self.assertIsNone(items[0]["dealPrice"])
        self.assertEqual(items[1]["dealPriceText"], "¥6.53")
        self.assertEqual(items[1]["dealCategory"], "好单线报-食品饮料-淘宝")
        # 过期 = 发布时间 + TTL，标注估算
        self.assertAlmostEqual(
            parse_iso_ms(items[0]["expiresAt"]) - NOW_S * 1000,
            72 * 3_600_000, delta=2000)
        self.assertTrue(items[0]["dealExpiryEstimated"])
        self.assertEqual(items[0]["kind"], "signal")

    def test_zdm_stream(self):
        payload = {"code": 0, "data": {"type": "zdm", "items": [
            {"id": "187", "title": "巧克力 25.9元",
             "url": "https://www.smzdm.com/p/187/", "price": 25.9,
             "mall": "京东", "category_name": "食品生鲜",
             "published_at": NOW_S, "author": "熙熙"}]}}
        items = parse_xianbao_zdm(payload)
        self.assertEqual(len(items), 1)
        self.assertEqual(items[0]["platform"], "什么值得买")
        self.assertEqual(items[0]["dealMall"], "京东")
        self.assertEqual(items[0]["dealPriceText"], "¥25.9")

    def test_shenghuo_explicit_end_date(self):
        payload = {"code": 0, "data": {"items": [
            {"act_id": 3, "act_name": "饿了么红包", "cate_name": "淘宝闪购",
             "desc": "天天领", "end_date": "2030-12-10",
             "h5": "https://u.ele.me/abc"}]}}
        items = parse_xianbao_shenghuo(payload)
        self.assertEqual(len(items), 1)
        self.assertEqual(items[0]["dealChannel"], "生活优惠")
        self.assertFalse(items[0]["dealExpiryEstimated"])
        # 过远截止按 90 天封顶
        self.assertLessEqual(parse_iso_ms(items[0]["expiresAt"]),
                             time.time() * 1000 + 91 * 86_400_000)


class DealFeedParseTest(unittest.TestCase):
    def test_dealnews_structured_fields(self):
        xml = """<?xml version="1.0"?><rss version="2.0"
          xmlns:dealnews="https://www.dealnews.com/ns/rss/1.1.htm"><channel>
          <item><title>Woot Sale</title>
          <link>https://www.dealnews.com/x/1.html?iref=rss</link>
          <description>desc</description>
          <pubDate>Sun, 13 Dec 2026 05:46:40 -0500</pubDate>
          <dealnews:price>$126</dealnews:price>
          <dealnews:retailer>Woot</dealnews:retailer>
          <dealnews:expires>2026-12-14T00:58:00-05:00</dealnews:expires>
          <dealnews:category>Tools</dealnews:category></item>
          </channel></rss>"""
        items = parse_dealnews_rss(xml)
        self.assertEqual(len(items), 1)
        self.assertEqual(items[0]["dealPrice"], 126.0)
        self.assertEqual(items[0]["dealCurrency"], "USD")
        self.assertEqual(items[0]["dealMall"], "Woot")
        self.assertFalse(items[0]["dealExpiryEstimated"])
        self.assertIsNotNone(items[0]["expiresAt"])

    def test_generic_feed_price_from_title(self):
        xml = """<?xml version="1.0"?><rss version="2.0"><channel>
          <item><title>牛奶 450ml 10元</title>
          <link>https://www.smzdm.com/p/9/</link>
          <description>好价</description>
          <pubDate>Sun, 13 Dec 2026 10:00:00 +0800</pubDate></item>
          </channel></rss>"""
        items = parse_deal_feed(xml, "什么值得买", "值得买", 48, "CNY")
        self.assertEqual(items[0]["dealPrice"], 10.0)
        self.assertEqual(items[0]["dealPriceText"], "¥10")


class CollectMockTest(unittest.TestCase):
    def test_collect_xianbao_all_channels(self):
        calls = []

        def fetcher(url, **kwargs):
            calls.append(url)
            if "type=zdm" in url:
                return Resp(json.dumps({"code": 0, "data": {"items": [
                    {"id": "9", "title": "好价", "url": "https://www.smzdm.com/p/9/",
                     "price": 9, "published_at": NOW_S}]}}))
            if "/rank" in url:
                return Resp(xianbao_payload([
                    {"id": 99, "title": "榜单线报",
                     "url": "https://new.xianbao.fun/zuankeba/99.html",
                     "category": {"name": "赚客吧"}, "published_at": NOW_S}]))
            if "/shenghuo" in url:
                return Resp(json.dumps({"code": 0, "data": {"items": [
                    {"act_id": 1, "act_name": "红包", "cate_name": "外卖",
                     "desc": "领", "end_date": "2027-01-01",
                     "h5": "https://example.com/a"}]}}))
            return Resp(xianbao_payload([
                {"id": len(calls), "title": f"线报{len(calls)}",
                 "url": f"https://new.xianbao.fun/huluxia/{len(calls)}.html",
                 "category": {"name": "葫芦侠三楼"}, "published_at": NOW_S}]))

        result = collect_xianbao({}, fetcher=fetcher)
        channels = {it["dealChannel"] for it in result["items"]}
        self.assertIn("葫芦侠三楼", channels)
        self.assertIn("值得买", channels)
        self.assertIn("一小时榜", channels)
        self.assertIn("生活优惠", channels)
        self.assertGreaterEqual(len(result["items"]), 17)

    def test_collect_xianbao_all_fail_raises(self):
        def fetcher(url, **kwargs):
            raise SourceError("boom")
        with self.assertRaises(SourceError):
            collect_xianbao({}, fetcher=fetcher, budget_seconds=5)

    def test_light_refresh_partial_failure(self):
        def fetcher(url, **kwargs):
            if "/rank" in url:
                raise SourceError("rank down")
            return Resp(xianbao_payload([
                {"id": 1, "title": "线报",
                 "url": "https://new.xianbao.fun/huluxia/1.html",
                 "category": {"name": "葫芦侠三楼"}, "published_at": NOW_S}]))
        items = collect_xianbao_light(fetcher=fetcher, budget_seconds=10)
        self.assertEqual(len(items), 1)  # 去重后一条，其余失败降级

    def test_deal_feeds_partial(self):
        def fetcher(url, **kwargs):
            if "dealnews" in url:
                raise SourceError("down")
            return Resp("""<?xml version="1.0"?><rss version="2.0"><channel>
              <item><title>限免软件</title><link>https://example.com/free</link>
              <pubDate>Sun, 13 Dec 2026 10:00:00 +0000</pubDate></item>
              </channel></rss>""")
        result = collect_deal_feeds({}, fetcher=fetcher)
        self.assertGreater(len(result["items"]), 0)
        self.assertTrue(result["failures"])


class AiParseTest(unittest.TestCase):
    def test_huggingface_spaces_models(self):
        spaces = parse_huggingface([
            {"id": "a/b", "likes": 10, "sdk": "gradio",
             "tags": ["gradio"], "createdAt": "2026-12-01T00:00:00Z"},
            {"id": "x/y", "private": True},
        ], "spaces")
        self.assertEqual(len(spaces), 1)
        self.assertEqual(spaces[0]["aiSection"], "replicable")
        self.assertEqual(spaces[0]["source"]["url"],
                         "https://huggingface.co/spaces/a/b")
        models = parse_huggingface([
            {"id": "Qwen/Q", "likes": 5, "downloads": 100,
             "tags": ["license:apache-2.0"], "pipeline_tag": "text-generation",
             "createdAt": "2026-12-01T00:00:00Z"}], "models")
        self.assertIn("许可 apache-2.0", models[0]["description"])

    def test_collect_huggingface_mock(self):
        def fetcher(url, **kwargs):
            kind = "spaces" if "/spaces" in url else "models"
            return Resp(json.dumps([{"id": f"a/{kind}", "likes": 1,
                                     "createdAt": "2026-12-01T00:00:00Z"}]))
        result = collect_huggingface({}, fetcher=fetcher)
        self.assertEqual(len(result["items"]), 2)

    def test_collect_ai_news_mock(self):
        atom = """<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom">
          <entry><id>tag:x,1</id><title>AI Tool</title>
          <link rel="alternate" href="https://www.producthunt.com/posts/ai-tool"/>
          <published>2026-12-13T00:00:00-08:00</published>
          <content>desc</content><author><name>Maker</name></author></entry></feed>"""
        rss = """<?xml version="1.0"?><rss version="2.0"><channel>
          <item><title>AI 情报</title><link>https://example.com/ai</link>
          <pubDate>Sun, 13 Dec 2026 10:00:00 +0000</pubDate></item>
          </channel></rss>"""

        def fetcher(url, **kwargs):
            return Resp(atom if "producthunt" in url else rss)
        result = collect_ai_news({}, fetcher=fetcher)
        sections = {it["aiSection"] for it in result["items"]}
        self.assertEqual(sections, {"product", "news"})


class HotDealsTest(unittest.TestCase):
    def _seed(self, tmp):
        seed = Path(tmp) / "data.json"
        seed.write_text(json.dumps({"items": [{
            "id": "p1", "kind": "project", "platform": "X", "title": "副业帖",
            "publishedAt": iso_now(), "moneyKeywords": ["副业"],
            "source": {"url": "https://x.com/a/status/1"}}],
            "shards": []}), "utf-8")
        return seed

    def test_hot_includes_fresh_deals_and_drops_expired(self):
        now_ms = time.time() * 1000
        fresh = {"id": "d1", "kind": "signal", "title": "新鲜羊毛",
                 "platform": "线报酷", "dealChannel": "葫芦侠三楼",
                 "dealCategory": "葫芦侠三楼", "dealPriceText": "¥9",
                 "publishedAt": iso_now(now_ms),
                 "expiresAt": iso_now(now_ms + 3600_000),
                 "source": {"url": "https://new.xianbao.fun/huluxia/1.html"}}
        expired = {**fresh, "id": "d2", "title": "过期羊毛",
                   "expiresAt": iso_now(now_ms - 3600_000),
                   "source": {"url": "https://new.xianbao.fun/huluxia/2.html"}}
        with tempfile.TemporaryDirectory() as tmp:
            result = build_hot(Path(tmp) / "hot.json", seed_path=self._seed(tmp),
                               collectors=[], deal_collector=lambda: [fresh, expired],
                               now_ms=now_ms)
            deals = result["payload"]["deals"]
            self.assertEqual([d["title"] for d in deals], ["新鲜羊毛"])
            self.assertEqual(deals[0]["channel"], "葫芦侠三楼")
            source = [s for s in result["payload"]["sources"]
                      if "羊毛" in s["name"]][0]
            self.assertEqual(source["status"], "ok")
            self.assertEqual(source["count"], 1)

    def test_hot_deal_failure_falls_back_to_seed(self):
        now_ms = time.time() * 1000
        with tempfile.TemporaryDirectory() as tmp:
            seed = Path(tmp) / "data.json"
            seed.write_text(json.dumps({"items": [
                {"id": "p1", "kind": "project", "platform": "X", "title": "副业帖",
                 "publishedAt": iso_now(now_ms), "moneyKeywords": ["副业"],
                 "source": {"url": "https://x.com/a/status/1"}},
                {"id": "d1", "kind": "signal", "title": "种子羊毛",
                 "platform": "线报酷", "dealChannel": "赚客吧",
                 "publishedAt": iso_now(now_ms),
                 "expiresAt": iso_now(now_ms + 3600_000),
                 "source": {"url": "https://new.xianbao.fun/zuankeba/1.html"}},
            ], "shards": []}), "utf-8")

            def boom():
                raise SourceError("xianbao down")
            result = build_hot(Path(tmp) / "hot.json", seed_path=seed,
                               collectors=[], deal_collector=boom, now_ms=now_ms)
            self.assertEqual([d["title"] for d in result["payload"]["deals"]],
                             ["种子羊毛"])


if __name__ == "__main__":
    unittest.main()
