"""全网比价单测：解析/归一/到手价/评分/监控（网络受限项用 fixture 覆盖）。"""
import json
import tempfile
import unittest
from pathlib import Path

from earningrouter.price_compare import (
    PriceStore, extract_spec, group_offers, landed_price, match_score,
    parse_query, recommend, run_monitor_tick, score_offers, search_compare,
    spec_key)
from earningrouter.price_sources import (
    channel_status, make_offer, parse_coupon_text, parse_jd_union,
    parse_pdd_goods, parse_smzdm_search, parse_suning_search,
    parse_taobao_material, parse_xianbao_price_items)

NOW = 1_800_000_000_000

SUNING_HTML = """
<script>param.numFound="3";</script>
<ul><li class="item-wrap 0071615758-12441021181 basic" id="0071615758-12441021181">
  <span class="def-price" datasku="12441021181|||||0071615758||"></span>
  <div class="title-selling-point"><a href="//product.suning.com/0071615758/12441021181.html">小米REDMI K80 雪岩白 16GB+256GB 红米K80 5G手机</a></div>
  <div class="info-evaluate"><a><i>40+</i>评价</a></div>
  <div class="store-stock"><a title='秋月晨手机专营店' class='store-name'>秋月晨手机专营店</a></div>
</li>
<li class="item-wrap 0010328335-12449521562 basic" id="0010328335-12449521562">
  <span class="def-price" datasku="12449521562|||||0010328335||"></span>
  <div class="title-selling-point"><a>小米手环10陶瓷版 智能运动手环</a></div>
  <div class="info-evaluate"><a><i>1.2万+</i>评价</a></div>
  <div class="store-stock"><a title='小米苏宁自营店' class='store-name'>小米苏宁自营店</a></div>
</li></ul>
"""

SMZDM_SEARCH = {"data": {"rows": [
    {"article_title": "小米 手环9 Pro 黑色", "article_price": "254.15元",
     "article_mall": "京东", "article_url": "https://www.smzdm.com/p/11/"},
    {"article_title": "小米 手环9 Pro 智能手环", "article_price": "527元",
     "article_mall": "天猫超市", "article_url": "https://www.smzdm.com/p/12/"},
    {"article_title": "过期好价", "article_price": "过期 | 100元（需用券）",
     "article_mall": "京东", "article_url": "https://www.smzdm.com/p/13/"},
    {"article_title": "红米K80至尊版 16GB+512GB", "article_price": "2249.1元（需用券）",
     "article_mall": "京东", "article_url": "https://www.smzdm.com/p/14/"},
]}}

XIANBAO_ZDM = {"code": 0, "data": {"items": [
    {"id": "1", "title": "红米K80 12+256GB 券后价 2050元 满2000减100",
     "url": "https://www.smzdm.com/p/1/", "price": 2150, "brand": "Redmi",
     "mall": "京东", "pic": "https://y.zdmimg.com/x.jpg"},
    {"id": "2", "title": "坦博尔轻薄羽绒服 TA5330259D 248.2元",
     "url": "https://www.smzdm.com/p/2/", "price": 248.2, "brand": "TANBOER",
     "mall": "京东"},
    {"id": "3", "title": "无价条目", "url": "https://www.smzdm.com/p/3/", "price": None},
]}}


def offer(channel="jd", title="红米K80 12GB+256GB", price=2100, **kw):
    return make_offer(channel, title, f"https://example.com/{channel}",
                      price=price, source="测试源", fetched_at="2026-12-14T00:00:00.000Z", **kw)


class ParseTest(unittest.TestCase):
    def test_parse_query_link_and_keyword(self):
        parsed = parse_query("https://item.jd.com/100012043978.html 红米K80")
        self.assertEqual(parsed["jdSku"], "100012043978")
        self.assertEqual(parsed["channelHint"], "jd")
        self.assertIn("红米K80", parsed["keyword"])
        self.assertEqual(parse_query("小米手环9")["keyword"], "小米手环9")

    def test_suning_parse(self):
        offers = parse_suning_search(SUNING_HTML)
        self.assertEqual(len(offers), 2)
        first = offers[0]
        self.assertEqual(first["channel"], "suning")
        self.assertIsNone(first["price"])  # 价格异步端点，解析层不编造
        self.assertEqual(first["sku"], "12441021181")
        self.assertEqual(first["reviewCount"], 40)
        self.assertEqual(first["shopName"], "秋月晨手机专营店")
        self.assertIn("product.suning.com/0071615758/12441021181.html", first["url"])
        self.assertEqual(offers[1]["reviewCount"], 12000)

    def test_smzdm_search_parse_expired_dropped(self):
        offers = parse_smzdm_search(SMZDM_SEARCH)
        self.assertEqual(len(offers), 3)  # 过期条目剔除
        channels = {o["channel"] for o in offers}
        self.assertEqual(channels, {"jd", "tmall"})
        jd = next(o for o in offers if o["price"] == 254.15)
        self.assertEqual(jd["channel"], "jd")
        coupon_offer = next(o for o in offers if o["price"] == 2249.1)
        self.assertTrue(coupon_offer["coupons"])
        self.assertFalse(coupon_offer["coupons"][0]["verified"])

    def test_xianbao_parse_mall_mapping(self):
        offers = parse_xianbao_price_items(XIANBAO_ZDM)
        self.assertEqual(len(offers), 2)  # 无价条目丢弃
        self.assertEqual(offers[0]["channel"], "jd")
        self.assertEqual(offers[0]["price"], 2150)
        kinds = [c["kind"] for c in offers[0]["coupons"]]
        self.assertIn("full_reduce", kinds)
        self.assertTrue(all(not c["verified"] for c in offers[0]["coupons"]))

    def test_coupon_text_patterns(self):
        coupons = parse_coupon_text("满300减50 店铺券20元 百亿补贴30元 返利5元",
                                    source="t")
        by_kind = {c["kind"]: c for c in coupons}
        self.assertEqual(by_kind["full_reduce"]["amount"], 50)
        self.assertEqual(by_kind["full_reduce"]["threshold"], 300)
        self.assertEqual(by_kind["shop_coupon"]["amount"], 20)
        self.assertEqual(by_kind["subsidy"]["amount"], 30)
        self.assertEqual(by_kind["rebate"]["amount"], 5)

    def test_alliance_parsers_verified_coupons(self):
        tb = parse_taobao_material({"tbk_dg_material_optional_response": {
            "result_list": {"map_data": [{
                "title": "红米K80", "zk_final_price": "2099", "reserve_price": "2499",
                "coupon_amount": "100", "coupon_start_fee": "2000",
                "coupon_end_time": "2030-01-01", "user_type": "1",
                "volume": 5000, "shop_title": "小米天猫旗舰店",
                "coupon_share_url": "https://uland.taobao.com/x"}]}}})
        self.assertEqual(tb[0]["channel"], "tmall")
        self.assertTrue(tb[0]["coupons"][0]["verified"])
        jd = parse_jd_union({"jd_union_open_goods_query_response": {
            "queryResult": json.dumps({"data": [{
                "skuName": "红米K80", "materialUrl": "https://item.jd.com/1.html",
                "priceInfo": {"price": 2199, "lowestCouponPrice": 2099},
                "couponInfo": {"couponList": [{"discount": 100, "quota": 2000,
                                               "useEndTime": "2030-01-01"}]},
                "comments": 8000, "goodCommentsShare": 97,
                "shopInfo": {"shopName": "小米京东自营", "shopLevel": 5},
                "imageInfo": {"imageList": [{"url": "https://img.example/x.jpg"}]}}]})}})
        self.assertEqual(jd[0]["price"], 2099)
        self.assertEqual(jd[0]["goodRate"], 97)
        pdd = parse_pdd_goods({"goods_search_response": {"goods_list": [{
            "goods_name": "红米K80", "min_group_price": 199900,
            "min_normal_price": 249900, "coupon_discount": 5000,
            "coupon_min_order_amount": 100000, "sales_tip": "已拼10万+件",
            "mall_name": "小米拼多多店", "goods_sign": "abc"}]}})
        self.assertEqual(pdd[0]["price"], 1999)
        self.assertEqual(pdd[0]["coupons"][0]["amount"], 50)
        self.assertEqual(pdd[0]["sales"], 100000)

    def test_channel_status_needs_key_and_upgrade(self):
        plain = {c["id"]: c for c in channel_status({})}
        self.assertEqual(plain["taobao"]["status"], "needs_key")
        self.assertEqual(plain["suning"]["status"], "live_public")
        env = {"TAOBAO_APP_KEY": "k", "TAOBAO_APP_SECRET": "s", "TAOBAO_ADZONE_ID": "1"}
        upgraded = {c["id"]: c for c in channel_status(env)}
        self.assertEqual(upgraded["taobao"]["status"], "official")
        self.assertTrue(upgraded["tmall"]["configured"])


class NormalizeTest(unittest.TestCase):
    def test_spec_extract_and_key_separates_storage(self):
        a = extract_spec("红米K80 12GB+256GB 玄夜黑")
        b = extract_spec("红米K80 16GB+512GB")
        self.assertEqual(a["storage"], "12+256GB")
        self.assertNotEqual(spec_key(a), spec_key(b))
        self.assertIn("K80", " ".join(a["models"]))

    def test_group_offers_accessory_and_low_match(self):
        offers = (parse_suning_search(SUNING_HTML)
                  + parse_xianbao_price_items(XIANBAO_ZDM)
                  + parse_smzdm_search(SMZDM_SEARCH)
                  + [offer("taobao", "红米K80手机壳 防摔保护套", 19.9)])
        grouped = group_offers(offers, "红米K80")
        labels = [g["label"] for g in grouped["groups"]]
        self.assertTrue(any("256" in label for label in labels))
        self.assertTrue(any("512" in label for label in labels))
        self.assertEqual(len(grouped["accessories"]), 1)  # 手机壳单列
        self.assertGreaterEqual(grouped["droppedLowMatch"], 1)  # 羽绒服低匹配剔除

    def test_match_score_storage_mismatch_penalty(self):
        same = match_score("红米K80 256GB", "红米K80 12GB+256GB")
        diff = match_score("红米K80 256GB", "红米K80 16GB+512GB")
        self.assertGreater(same, diff)


class LandedPriceTest(unittest.TestCase):
    def test_verified_stack_unverified_excluded_expired_dropped(self):
        item = offer(price=2100, list_price=2499, shipping_fee=0, coupons=[
            {"kind": "shop_coupon", "label": "店铺券100", "amount": 100,
             "threshold": 2000, "expiresAt": "2030-01-01T00:00:00.000Z",
             "verified": True, "source": "联盟API"},
            {"kind": "platform_coupon", "label": "平台券50", "amount": 50,
             "threshold": None, "expiresAt": None, "verified": False, "source": "标题解析"},
            {"kind": "full_reduce", "label": "满3000减200", "amount": 200,
             "threshold": 3000, "expiresAt": None, "verified": True, "source": "联盟API"},
            {"kind": "shop_coupon", "label": "过期券30", "amount": 30,
             "threshold": None, "expiresAt": "2020-01-01T00:00:00.000Z",
             "verified": True, "source": "联盟API"},
        ])
        result = landed_price(item, NOW)
        self.assertEqual(result["landedPrice"], 2000)  # 2100-100，已核实且达门槛
        self.assertEqual(result["unverifiedSaving"], 50)
        self.assertEqual(result["possiblePrice"], 1950)
        notes = {line["label"]: line.get("note", "") for line in result["lines"]}
        self.assertIn("未达门槛", notes["满3000减200"])
        self.assertIn("已过期", notes["过期券30"])
        self.assertIn("待核实", notes["平台券50"])

    def test_shipping_unknown_not_invented(self):
        result = landed_price(offer(price=100, shipping_fee=None), NOW)
        self.assertEqual(result["landedPrice"], 100)
        shipping = next(l for l in result["lines"] if l["kind"] == "shipping")
        self.assertIsNone(shipping["amount"])
        self.assertIn("未计入", shipping["note"])


class ScoringTest(unittest.TestCase):
    def _scored(self, weights=None):
        offers = [
            offer("jd", price=2100, sales=50000, review_count=8000, good_rate=97,
                  shop_score=5, ship_days=1),
            offer("suning", price=2000, review_count=12000, good_rate=98),
            offer("pdd", price=1900),
        ]
        for item in offers:
            item["landed"] = landed_price(item, NOW)
        return score_offers(offers, weights)

    def test_missing_dims_downweighted_not_fabricated(self):
        scored = self._scored()
        pdd = next(o for o in scored if o["channel"] == "pdd")
        self.assertIsNone(pdd["score"]["dims"]["sales"])
        self.assertLess(pdd["score"]["coverage"], 1)
        self.assertIsNotNone(pdd["score"]["total"])  # 其余维度仍可评分
        jd = next(o for o in scored if o["channel"] == "jd")
        self.assertEqual(jd["score"]["dims"]["price"], 0)  # 最贵价格分最低
        self.assertGreater(jd["score"]["dims"]["reviews"], 80)
        suning = next(o for o in scored if o["channel"] == "suning")
        self.assertGreater(suning["score"]["dims"]["reviews"], jd["score"]["dims"]["reviews"])

    def test_price_only_mode(self):
        scored = self._scored({"priceOnly": True})
        self.assertEqual(scored[0]["channel"], "pdd")  # 最低价居首
        self.assertEqual(scored[0]["score"]["total"], 100)

    def test_recommendation_evidence_chain(self):
        rec = recommend(self._scored())
        self.assertIsNotNone(rec)
        self.assertEqual(rec["cheapestChannel"], "拼多多")
        self.assertEqual(len(rec["evidence"]), 3)
        self.assertTrue(all(e["fetchedAt"] and e["source"] for e in rec["evidence"]))
        self.assertTrue(rec["reasons"])


class MonitorTest(unittest.TestCase):
    def _store(self):
        tmp = Path(tempfile.mkdtemp(prefix="price-test-"))
        return PriceStore(str(tmp / "price.db"))

    def _result(self, price, in_stock=True):
        item = offer("jd", price=price, in_stock=in_stock)
        item["landed"] = landed_price(item, NOW)
        return {"groups": [{"offers": [item]}]}

    def test_tick_target_drop_restock_alerts(self):
        store = self._store()
        sub = store.subscribe("红米K80", target_price=2050, restock_alert=True)
        prices = iter([(2100, False), (2000, True)])
        tick1 = run_monitor_tick(store, now_ms=NOW,
                                 search_fn=lambda q: self._result(*next(prices)))
        self.assertEqual(tick1["alerts"], [])  # 2100 未达目标、无历史不报降价
        tick2 = run_monitor_tick(store, now_ms=NOW + 600_000,
                                 search_fn=lambda q: self._result(*next(prices)))
        kinds = {a["kind"] for a in tick2["alerts"]}
        self.assertIn("target", kinds)   # 2000 <= 2050
        self.assertIn("restock", kinds)  # 缺货 -> 有货
        history = store.history(sub["id"])
        self.assertEqual(len(history), 2)
        self.assertEqual(tick2["tickSeconds"], 600)

    def test_drop_alert_without_target(self):
        store = self._store()
        store.subscribe("小米手环9", drop_alert=True)
        prices = iter([300, 280])
        run_monitor_tick(store, now_ms=NOW, search_fn=lambda q: self._result(next(prices)))
        tick = run_monitor_tick(store, now_ms=NOW + 600_000,
                                search_fn=lambda q: self._result(next(prices)))
        self.assertEqual([a["kind"] for a in tick["alerts"]], ["drop"])
        self.assertIn("降价", tick["alerts"][0]["message"])


class SearchCompareTest(unittest.TestCase):
    def test_end_to_end_with_collected_fixture(self):
        collected = {
            "offers": parse_suning_search(SUNING_HTML) + parse_xianbao_price_items(XIANBAO_ZDM)
                      + parse_smzdm_search(SMZDM_SEARCH),
            "sources": [{"name": "fixture", "status": "ok", "count": 5, "ms": 1, "note": ""}],
            "channels": channel_status({}),
        }
        result = search_compare("红米K80", collected=collected, now_ms=NOW)
        self.assertGreaterEqual(result["coverage"]["channelCount"], 2)
        self.assertGreaterEqual(result["coverage"]["groupCount"], 2)
        main = result["groups"][0]
        landed = [o["landed"]["landedPrice"] for o in main["offers"]]
        self.assertEqual(landed, sorted(landed))  # 按到手价排序
        self.assertIn("抓取时点价", result["disclaimer"])
        # 京东聚合报价的待核实满减不计入最佳价
        jd = next(o for g in result["groups"] for o in g["offers"] if o["channel"] == "jd")
        self.assertEqual(jd["landed"]["landedPrice"], 2150)
        self.assertEqual(jd["landed"]["unverifiedSaving"], 100)


if __name__ == "__main__":
    unittest.main()
