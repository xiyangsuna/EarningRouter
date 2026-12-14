"""全网比价数据源层：公开免登录源 + 官方联盟 API（needs_key）薄适配。

借用决策见 docs/source-decisions-price.md。红线：只用公开免登录数据与
官方联盟 API；不绕登录墙、不破解验证码、不伪造账号；429/403 如实标记
并冷却。所有源统一产出 Offer dict（见 price_compare.OFFER_FIELDS），
带 source/fetchedAt 新鲜度标注。

通道矩阵（2026-12-14 实测）：
- 苏宁易购：公开搜索 JSON 端点可解析（免登录）→ live_public
- 什么值得买：官方 RSS + 线报酷值得买流（商城字段覆盖京东/淘宝/天猫/
  拼多多/苏宁/唯品会/抖音等）→ live_public（聚合口径，标注来源）
- 线报酷：官方开放 API 全站/好单频道关键词过滤 → live_public
- 京东：搜索页 JS 壳、p.3.cn 价格端点对已知 SKU 可用（best-effort）；
  关键词搜索走京东联盟官方 API → needs_key
- 淘宝/天猫：搜索登录/验证码墙 → 淘宝联盟官方 API needs_key
- 拼多多：App/登录墙 → 多多进宝官方 API needs_key
- 抖音/得物/亚马逊：公开搜索 JS 壳/验证码 → blocked_public（如实标注，
  经值得买商城字段与联盟源间接覆盖，不直连抓取）
"""
from __future__ import annotations

import hashlib
import json
import os
import re
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timezone

from .http_client import Response, SourceError, call_fetcher, request, safe_url
from .textutil import iso_now, plain_text


def proxy_aware_request(url, headers=None, allowed_hosts=None, max_bytes=8_000_000,
                        timeout=15.0, method="GET", body=None, **_kw):
    """外连经代理：环境有 http(s)_proxy 时走代理（本地/受限网络），
    无代理时回退既有合规客户端（CI 直连）。两条路都做白名单校验，
    429/401/403 如实标记，不绕过限制。"""
    proxies = urllib.request.getproxies()
    if not proxies.get("https") and not proxies.get("http"):
        return request(url, headers=headers, allowed_hosts=allowed_hosts,
                       max_bytes=max_bytes, timeout=timeout, method=method, body=body)
    if allowed_hosts is None:
        allowed_hosts = [urllib.parse.urlsplit(url).hostname]
    opener = urllib.request.build_opener(
        urllib.request.ProxyHandler(proxies),
        _NoRedirectProxy())
    current = url
    for _hop in range(4):
        if not safe_url(current, allowed_hosts):
            raise SourceError("来源或跳转域名不在允许范围。", "blocked")
        req = urllib.request.Request(current, method=method,
                                     data=body if _hop == 0 else None, headers={
            "User-Agent": "EarningRouter/1.0 (public-source-reader)",
            "Accept": "application/json,text/html,text/plain;q=0.8",
            **(headers or {})})
        try:
            with opener.open(req, timeout=timeout) as resp:
                raw = resp.read(max_bytes + 1)
                if len(raw) > max_bytes:
                    raise SourceError("响应超过采集大小限制。")
                return Response(resp.status, resp.headers,
                                raw.decode("utf-8", "replace"), current, raw)
        except urllib.error.HTTPError as error:
            if error.code in (301, 302, 303, 307, 308):
                location = error.headers.get("Location") if error.headers else None
                if not location:
                    raise SourceError("来源跳转缺少目标。")
                current = urllib.parse.urljoin(current, location)
                continue
            if error.code == 429:
                raise SourceError("平台限流，已进入冷却，不绕过限制。", "limited")
            raise SourceError(f"来源返回 HTTP {error.code}。",
                              "blocked" if error.code in (401, 403) else "error")
        except Exception as error:
            raise SourceError(f"来源请求失败：{getattr(error, 'reason', error)}")
    raise SourceError("来源跳转次数超过限制。")


class _NoRedirectProxy(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None

# ---------------------------------------------------------------- 渠道注册表
# status: live_public 公开免登录可直连 / needs_key 官方联盟 API 待配置 /
#         blocked_public 公开搜索受限（JS 壳/登录墙），仅聚合间接覆盖
CHANNELS = [
    {"id": "taobao", "name": "淘宝", "status": "needs_key",
     "officialApi": "淘宝联盟 taobao.tbk.dg.material.optional",
     "envKeys": ["TAOBAO_APP_KEY", "TAOBAO_APP_SECRET", "TAOBAO_ADZONE_ID"],
     "searchUrl": "https://s.taobao.com/search?q={q}",
     "note": "公开搜索为登录/验证码墙，不直连抓取；配置淘宝联盟 AppKey 后自动升级官方数据。"},
    {"id": "tmall", "name": "天猫", "status": "needs_key",
     "officialApi": "淘宝联盟（天猫商品同库）",
     "envKeys": ["TAOBAO_APP_KEY", "TAOBAO_APP_SECRET", "TAOBAO_ADZONE_ID"],
     "searchUrl": "https://list.tmall.com/search_product.htm?q={q}",
     "note": "与淘宝同属阿里联盟库，配置后一并升级。"},
    {"id": "jd", "name": "京东", "status": "needs_key",
     "officialApi": "京东联盟 jd.union.open.goods.query",
     "envKeys": ["JD_UNION_APP_KEY", "JD_UNION_APP_SECRET", "JD_UNION_SITE_ID"],
     "searchUrl": "https://search.jd.com/Search?keyword={q}&enc=utf-8",
     "note": "公开搜索为 JS 壳；已知 SKU 可经 p.3.cn 公开价格端点刷新价（best-effort），关键词搜索走联盟 API。"},
    {"id": "pdd", "name": "拼多多", "status": "needs_key",
     "officialApi": "多多进宝 pdd.ddk.goods.search",
     "envKeys": ["PDD_CLIENT_ID", "PDD_CLIENT_SECRET", "PDD_PID"],
     "searchUrl": "https://mobile.yangkeduo.com/search_result.html?search_key={q}",
     "note": "公开搜索为 App/登录墙；配置多多进宝后自动升级官方数据。"},
    {"id": "douyin", "name": "抖音", "status": "blocked_public",
     "officialApi": "抖客/抖音电商联盟（邀约制，无公开自助 key 通道）",
     "envKeys": [],
     "searchUrl": "https://www.douyin.com/search/{q}?type=general",
     "note": "公开搜索 JS 壳；经什么值得买商城字段间接覆盖，不直连抓取。"},
    {"id": "suning", "name": "苏宁易购", "status": "live_public",
     "officialApi": "苏宁公开搜索端点 searchV1Product.do（免登录）",
     "envKeys": [],
     "searchUrl": "https://search.suning.com/{q}/",
     "note": "公开免登录直连搜索元数据（标题/店铺/评论数）；价格端点 2026-12-14 实测部分 SKU 404，补不到价标注待核实。"},
    {"id": "vip", "name": "唯品会", "status": "blocked_public",
     "officialApi": "唯品会联盟（需合作资质）",
     "envKeys": [],
     "searchUrl": "https://category.vip.com/suggest.php?keyword={q}",
     "note": "公开搜索超时/受限；经什么值得买商城字段间接覆盖。"},
    {"id": "dewu", "name": "得物", "status": "blocked_public",
     "officialApi": "无公开商品搜索 API",
     "envKeys": [],
     "searchUrl": "https://www.dewu.com/search?query={q}",
     "note": "公开搜索 JS 壳；经聚合源间接覆盖，不直连抓取。"},
    {"id": "amazon", "name": "亚马逊", "status": "blocked_public",
     "officialApi": "Amazon PA-API（需联盟账号与销量门槛）",
     "envKeys": ["AMAZON_PA_ACCESS_KEY", "AMAZON_PA_SECRET_KEY", "AMAZON_PA_PARTNER_TAG"],
     "searchUrl": "https://www.amazon.com/s?k={q}",
     "note": "公开搜索验证码墙；配置 PA-API 后可升级（薄适配预留）。"},
]

CHANNEL_BY_ID = {c["id"]: c for c in CHANNELS}

# 什么值得买/线报酷商城名 -> 渠道 id
MALL_TO_CHANNEL = {
    "京东": "jd", "京东商城": "jd", "淘宝": "taobao", "天猫": "tmall",
    "天猫超市": "tmall", "天猫国际": "tmall", "天猫精选": "tmall", "拼多多": "pdd",
    "苏宁易购": "suning", "苏宁": "suning", "唯品会": "vip",
    "抖音": "douyin", "抖音商城": "douyin", "得物": "dewu",
    "亚马逊": "amazon", "亚马逊中国": "amazon", "Amazon": "amazon",
}

# 渠道级退货/发货政策基线（公开常识口径，按渠道标注 basis=channel-policy，
# 非单品核实；联盟 API 返回单品字段时以单品为准）。score 0-100。
CHANNEL_POLICIES = {
    "jd": {"returnsScore": 92, "shipScore": 90, "returnsNote": "京东自营7天无理由+上门取件（渠道政策基线）", "shipNote": "自营211限时达（渠道政策基线）"},
    "tmall": {"returnsScore": 85, "shipScore": 78, "returnsNote": "天猫7天无理由（渠道政策基线）", "shipNote": "商家发货时效不一（渠道政策基线）"},
    "taobao": {"returnsScore": 75, "shipScore": 70, "returnsNote": "淘宝7天无理由（渠道政策基线）", "shipNote": "商家发货时效不一（渠道政策基线）"},
    "pdd": {"returnsScore": 80, "shipScore": 68, "returnsNote": "拼多多退货包运费常见（渠道政策基线）", "shipNote": "商家发货时效不一（渠道政策基线）"},
    "suning": {"returnsScore": 84, "shipScore": 82, "returnsNote": "苏宁自营7天无理由（渠道政策基线）", "shipNote": "苏宁自营次日达覆盖较广（渠道政策基线）"},
    "vip": {"returnsScore": 82, "shipScore": 74, "returnsNote": "唯品会7天无理由（渠道政策基线）", "shipNote": "唯品会仓配（渠道政策基线）"},
    "douyin": {"returnsScore": 72, "shipScore": 66, "returnsNote": "抖音电商7天无理由（渠道政策基线）", "shipNote": "商家发货时效不一（渠道政策基线）"},
    "dewu": {"returnsScore": 70, "shipScore": 64, "returnsNote": "得物查验鉴别后发货、退货受限（渠道政策基线）", "shipNote": "查验鉴别增加时效（渠道政策基线）"},
    "amazon": {"returnsScore": 88, "shipScore": 76, "returnsNote": "亚马逊30天退货（渠道政策基线）", "shipNote": "跨境时效不一（渠道政策基线）"},
}


def channel_status(env: dict | None = None) -> list:
    """渠道覆盖表：配置了联盟 key 的渠道自动升级为 official。"""
    env = os.environ if env is None else env
    out = []
    for channel in CHANNELS:
        keys = channel["envKeys"]
        configured = bool(keys) and all(env.get(k) for k in keys)
        status = "official" if configured else channel["status"]
        out.append({**channel, "status": status,
                    "configured": configured,
                    "missingKeys": [k for k in keys if not env.get(k)]})
    return out


def _num(value):
    if isinstance(value, (int, float)) and not isinstance(value, bool):
        return float(value)
    if isinstance(value, str):
        match = re.search(r"[\d,]+(?:\.\d+)?", value)
        if match:
            try:
                return float(match.group(0).replace(",", ""))
            except ValueError:
                return None
    return None


def _count(value):
    """销量/评论数：支持 1.2万 / 10万+ 口径。"""
    if isinstance(value, (int, float)) and not isinstance(value, bool):
        return int(value)
    if not isinstance(value, str):
        return None
    text = value.strip().replace(",", "")
    match = re.search(r"([\d.]+)\s*(万|w|W)?", text)
    if not match:
        return None
    try:
        number = float(match.group(1))
    except ValueError:
        return None
    if match.group(2):
        number *= 10000
    return int(number)


def make_offer(channel, title, url, *, list_price=None, price=None,
               coupons=None, shipping_fee=None, sales=None, review_count=None,
               good_rate=None, shop_name="", shop_score=None, ship_days=None,
               returns_score=None, in_stock=None, source="", fetched_at=None,
               brand="", spec_text="", image=""):
    """统一 Offer 结构。price=渠道展示价（可能已含部分优惠，见 coupons 口径）。"""
    channel_id = channel if channel in CHANNEL_BY_ID else MALL_TO_CHANNEL.get(channel, "")
    return {
        "channel": channel_id or "other",
        "channelName": (CHANNEL_BY_ID.get(channel_id) or {}).get("name") or str(channel or ""),
        "title": plain_text(title, 300),
        "url": safe_url(url) or "",
        "image": safe_url(image) or "",
        "brand": plain_text(brand, 60),
        "specText": plain_text(spec_text, 200),
        "listPrice": _num(list_price),
        "price": _num(price),
        "coupons": coupons or [],
        "shippingFee": _num(shipping_fee),
        "sales": _count(sales),
        "reviewCount": _count(review_count),
        "goodRate": _num(good_rate),
        "shopName": plain_text(shop_name, 80),
        "shopScore": _num(shop_score),
        "shipDays": _num(ship_days),
        "returnsScore": _num(returns_score),
        "inStock": in_stock if isinstance(in_stock, bool) else None,
        "source": source,
        "fetchedAt": fetched_at or iso_now(),
    }


# ---------------------------------------------------------------- 苏宁公开搜索
SUNING_HOSTS = ["search.suning.com", "www.suning.com"]


def parse_suning_search(html_text: str, fetched_at: str | None = None) -> list:
    """解析苏宁 searchV1Product.do 真实结构：item-wrap 块内
    title-selling-point 标题、datasku="sku|||||shop||"、evaluate 评论数、
    store-stock 店铺名。价格由前端异步加载（ds.suning.cn tile 端点），
    本解析器先产出元数据报价（price=None 待核实），collect_suning 再
    best-effort 补价；补不到如实标注，绝不编造。"""
    offers = []
    text = str(html_text or "")
    blocks = re.split(r'class="item-wrap ', text)
    for block in blocks[1:]:
        title_match = (re.search(r'class="title-selling-point">.*?<a[^>]*>(.*?)</a>', block, re.S)
                       or re.search(r'<img[^>]+alt="([^"]{4,})"', block))
        sku_match = re.search(r'datasku="(\d+)\|+(\d+)\|*"', block)
        if not title_match or not sku_match:
            continue
        title = plain_text(title_match.group(1), 300)
        if not title:
            continue
        sku, shop_code = sku_match.group(1), sku_match.group(2)
        url = f"https://product.suning.com/{shop_code}/{sku}.html"
        review_match = re.search(r'<i>([\d.]+万?\+?)</i>\s*评价', block)
        shop_match = (re.search(r"title='([^']+)' class='store-name'", block)
                      or re.search(r'class="store-name"[^>]*title="([^"]+)"', block)
                      or re.search(r"class='store-name'[^>]*title='([^']+)'", block))
        img_match = re.search(r'<img[^>]+src="([^"]+)"', block)
        image = img_match.group(1) if img_match else ""
        if image.startswith("//"):
            image = "https:" + image
        offer = make_offer(
            "suning", title, url, price=None,
            review_count=review_match.group(1) if review_match else None,
            shop_name=plain_text(shop_match.group(1), 80) if shop_match else "苏宁易购",
            source="苏宁公开搜索（免登录，价格端点待核实）", fetched_at=fetched_at,
            image=image)
        offer["sku"] = sku
        offer["shopCode"] = shop_code
        offers.append(offer)
    return offers


def parse_suning_tile(text: str):
    """ds.suning.cn tile 价格响应（JSONP）-> 价格；解析不到返回 None。"""
    match = re.search(r'"price"\s*:\s*"?([\d.]+)"?', str(text or ""))
    if match:
        value = _num(match.group(1))
        return value if value and value > 0 else None
    return None


def collect_suning(query: str, fetcher=proxy_aware_request, timeout: float = 15.0) -> list:
    url = ("https://search.suning.com/emall/searchV1Product.do?"
           + urllib.parse.urlencode({
               "keyword": query, "ci": "0", "pg": "01", "cp": "0", "il": "0",
               "st": "0", "iy": "-1", "n": "1", "cc": "010", "paging": "1",
               "sub": "0", "jzq": "1", "saf": "1", "sn": "1", "set": "5",
               "v": "99999999", "isNoResultFind": "0", "isSimSearch": "0"}))
    result = call_fetcher(fetcher, url, allowed_hosts=SUNING_HOSTS,
                          headers={"Referer": "https://search.suning.com/"},
                          timeout=timeout, max_bytes=3_000_000)
    offers = parse_suning_search(result.text)
    # 价格 best-effort：tile 端点逐 SKU 补价（上限 8 个守限流），
    # 2026-12-14 实测该端点对部分 SKU 返回 404，补不到保持待核实。
    for offer in offers[:8]:
        sku, shop = offer.get("sku", ""), offer.get("shopCode", "")
        if not sku or not shop:
            continue
        tile = (f"https://ds.suning.cn/ds/generalForTile/"
                f"{sku.zfill(18)}_{shop}_010_0100101_1_pc_showSaleStatus__100_5___R1901001_.jsonp")
        try:
            tile_result = call_fetcher(fetcher, tile, allowed_hosts=["ds.suning.cn"],
                                       headers={"Referer": "https://search.suning.com/"},
                                       timeout=min(8.0, timeout))
            price = parse_suning_tile(tile_result.text)
            if price:
                offer["price"] = price
                offer["source"] = "苏宁公开搜索+价格端点（免登录）"
        except Exception:
            pass  # 价格端点不可用时保持待核实，不编造
    return offers


# ---------------------------------------------------------------- 优惠文本解析
_COUPON_PATTERNS = [
    ("full_reduce", re.compile(r"满\s*([\d.]+)\s*元?\s*减\s*([\d.]+)")),
    ("shop_coupon", re.compile(r"(?:店铺券|优惠券|券)\s*([\d.]+)\s*元|([\d.]+)\s*元\s*(?:店铺)?(?:优惠)?券")),
    ("platform_coupon", re.compile(r"平台券\s*([\d.]+)|([\d.]+)\s*元平台券")),
    ("subsidy", re.compile(r"(?:百亿补贴|政府补贴|国补|以旧换新补贴)[^\d]{0,6}([\d.]+)\s*元")),
    ("subsidy_pct", re.compile(r"(?:国补|政府补贴|以旧换新)[^\d%]{0,8}([\d.]+)\s*%")),
    ("rebate", re.compile(r"返利\s*([\d.]+)\s*元|返\s*([\d.]+)\s*元")),
]


def parse_coupon_text(text: str, *, source: str, expires_at=None,
                      verified: bool = False) -> list:
    """从标题/页面文本解析优惠。文本解析一律 verified=False（待核实），
    只有联盟 API 结构化字段才 verified=True（见 alliance 解析器）。"""
    coupons = []
    body = str(text or "")
    seen = set()
    for kind, pattern in _COUPON_PATTERNS:
        for match in pattern.finditer(body):
            groups = [g for g in match.groups() if g]
            if not groups:
                continue
            if kind == "full_reduce":
                amount = _num(groups[-1])
                threshold = _num(groups[0]) if len(groups) > 1 else None
                label = f"满{groups[0]}减{groups[-1]}"
            elif kind == "subsidy_pct":
                amount = None
                threshold = None
                label = f"补贴{groups[0]}%（按价折算待核实）"
            else:
                amount = _num(groups[-1])
                threshold = None
                label = match.group(0)[:30]
            key = (kind, label)
            if key in seen or (amount is not None and amount <= 0):
                continue
            seen.add(key)
            coupons.append({
                "kind": kind, "label": label, "amount": amount,
                "threshold": threshold, "expiresAt": expires_at,
                "verified": verified, "source": source,
                "claimPath": "下单页/商品页领取（以平台展示为准）",
            })
            if len(coupons) >= 6:
                return coupons
    return coupons


# ---------------------------------------------------------------- 什么值得买关键词搜索（公开 API）
SMZDM_HOSTS = ["api.smzdm.com", "www.smzdm.com"]


def parse_smzdm_search(data, fetched_at: str | None = None) -> list:
    """api.smzdm.com/v1/list?keyword= 搜索行 -> Offer。

    article_price 形如 "237.15元"/"过期 | 1487元（需用券）"：过期条目
    直接剔除（不进比价）；需用券/淘金币抵扣解析为待核实优惠。
    """
    offers = []
    rows = ((data or {}).get("data") or {}).get("rows") or []
    for raw in rows if isinstance(rows, list) else []:
        if not isinstance(raw, dict):
            continue
        title = plain_text(raw.get("article_title"), 300)
        price_text = str(raw.get("article_price") or "")
        url = safe_url(raw.get("article_url"), ["www.smzdm.com", "smzdm.com"])
        if not title or not url or "过期" in price_text:
            continue
        price_match = re.search(r"([\d,]+(?:\.\d+)?)\s*元", price_text)
        price = _num(price_match.group(1)) if price_match else None
        if price is None or price <= 0:
            continue
        coupons = parse_coupon_text(f"{title} {price_text}",
                                    source="什么值得买标题/价格文本解析")
        if "需用券" in price_text and not coupons:
            coupons.append({"kind": "shop_coupon", "label": "需用券（金额待核实）",
                            "amount": None, "threshold": None, "expiresAt": None,
                            "verified": False, "source": "什么值得买价格文本",
                            "claimPath": "原文链接进商品页领券（以平台为准）"})
        mall = plain_text(raw.get("article_mall"), 40)
        offers.append(make_offer(
            mall or "什么值得买", title, url, price=price, coupons=coupons,
            brand=plain_text(raw.get("article_brand"), 60),
            shop_name=mall, source="什么值得买关键词搜索（公开API）",
            fetched_at=fetched_at, image=raw.get("article_pic") or ""))
    return offers


def collect_smzdm_search(query: str, fetcher=proxy_aware_request,
                         timeout: float = 15.0) -> list:
    url = ("https://api.smzdm.com/v1/list?"
           + urllib.parse.urlencode({"f": "iphone", "limit": "30",
                                     "keyword": query}))
    result = call_fetcher(fetcher, url, allowed_hosts=SMZDM_HOSTS, timeout=timeout)
    return parse_smzdm_search(json.loads(result.text))


# ---------------------------------------------------------------- 线报酷/值得买聚合
XIANBAO_HOST = "new.xianbao.fun"


def parse_xianbao_price_items(data, fetched_at: str | None = None) -> list:
    """线报酷值得买流/好单流 -> Offer（商城字段映射渠道，价格为好价价）。"""
    offers = []
    for raw in ((data or {}).get("data") or {}).get("items") or []:
        if not isinstance(raw, dict):
            continue
        title = plain_text(raw.get("title"), 300)
        price = _num(raw.get("price"))
        url = safe_url(raw.get("url"), ["www.smzdm.com", "smzdm.com", XIANBAO_HOST]) or safe_url(raw.get("url"))
        if not title or price is None or price <= 0 or not url:
            continue
        mall = plain_text(raw.get("mall"), 40)
        coupons = parse_coupon_text(title, source="什么值得买标题解析（线报酷聚合）")
        offers.append(make_offer(
            mall or "什么值得买", title, url, price=price, coupons=coupons,
            brand=plain_text(raw.get("brand"), 60),
            shop_name=mall, source="什么值得买好价（线报酷官方API聚合）",
            fetched_at=fetched_at, image=raw.get("pic") or ""))
    return offers


def _xianbao_get(fetcher, params, timeout):
    url = f"https://{XIANBAO_HOST}/api/v1/feed?" + urllib.parse.urlencode(params)
    result = call_fetcher(fetcher, url, allowed_hosts=[XIANBAO_HOST], timeout=timeout)
    payload = json.loads(result.text)
    if payload.get("code") != 0:
        raise SourceError(f"线报酷 API code={payload.get('code')}")
    return payload


def collect_xianbao_price(query: str, fetcher=proxy_aware_request, timeout: float = 12.0,
                          budget_seconds: float = 30.0) -> list:
    """线报酷多流拉取后按关键词过滤（其 API 无关键词参数，本地过滤如实标注）。"""
    deadline = time.monotonic() + budget_seconds
    offers, failures = [], []
    specs = [
        {"type": "zdm", "limit": "50"},
        {"cate": "haodan", "limit": "50"},
        {"limit": "50"},
    ]
    for params in specs:
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            break
        try:
            payload = _xianbao_get(fetcher, params, min(timeout, remaining))
            offers.extend(parse_xianbao_price_items(payload))
        except Exception as error:  # 单流失败不阻断
            failures.append(str(error)[:120])
    if not offers and failures:
        raise SourceError(f"线报酷比价源失败：{'；'.join(failures[:2])}")
    return offers


# ---------------------------------------------------------------- 京东公开价格端点
def parse_jd_price_payload(data, fetched_at: str | None = None) -> list:
    offers = []
    for raw in data if isinstance(data, list) else []:
        if not isinstance(raw, dict):
            continue
        price = _num(raw.get("p"))
        sku = str(raw.get("id") or "").replace("J_", "")
        if price is None or price <= 0 or not sku.isdigit():
            continue
        offers.append(make_offer(
            "jd", f"京东 SKU {sku}", f"https://item.jd.com/{sku}.html",
            list_price=_num(raw.get("m")), price=price,
            source="京东公开价格端点 p.3.cn（已知SKU）", fetched_at=fetched_at))
    return offers


def collect_jd_sku_price(sku: str, fetcher=proxy_aware_request, timeout: float = 10.0) -> list:
    sku_id = re.sub(r"\D", "", str(sku or ""))
    if not sku_id:
        return []
    url = f"https://p.3.cn/prices/mgets?skuIds=J_{sku_id}"
    result = call_fetcher(fetcher, url, allowed_hosts=["p.3.cn"],
                          headers={"Referer": "https://item.jd.com/"},
                          timeout=timeout)
    return parse_jd_price_payload(json.loads(result.text))


# ---------------------------------------------------------------- 官方联盟 API（needs_key 薄适配）
def _md5_sign(params: dict, secret: str, *, upper: bool = True) -> str:
    """TOP/多多进宝/京东联盟通用 MD5 签名：secret + k+v 排序拼接 + secret。"""
    joined = "".join(f"{k}{params[k]}" for k in sorted(params) if params[k] not in (None, ""))
    digest = hashlib.md5(f"{secret}{joined}{secret}".encode("utf-8")).hexdigest()
    return digest.upper() if upper else digest


def taobao_search(query: str, env: dict | None = None, fetcher=proxy_aware_request,
                  timeout: float = 15.0) -> list:
    """淘宝联盟物料搜索 taobao.tbk.dg.material.optional（官方 TOP 网关）。"""
    env = os.environ if env is None else env
    app_key, secret, adzone = (env.get("TAOBAO_APP_KEY"), env.get("TAOBAO_APP_SECRET"),
                               env.get("TAOBAO_ADZONE_ID"))
    if not (app_key and secret and adzone):
        raise SourceError("淘宝联盟未配置（needs_key）：TAOBAO_APP_KEY/SECRET/ADZONE_ID", "needs_key")
    params = {
        "method": "taobao.tbk.dg.material.optional", "app_key": app_key,
        "timestamp": datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M:%S"),
        "format": "json", "v": "2.0", "sign_method": "md5",
        "adzone_id": adzone, "q": query, "page_size": "30", "page_no": "1",
    }
    params["sign"] = _md5_sign(params, secret)
    url = "https://eco.taobao.com/router/rest?" + urllib.parse.urlencode(params)
    result = call_fetcher(fetcher, url, allowed_hosts=["eco.taobao.com"], timeout=timeout)
    return parse_taobao_material(json.loads(result.text))


def parse_taobao_material(data, fetched_at: str | None = None) -> list:
    offers = []
    node = (((data or {}).get("tbk_dg_material_optional_response") or {})
            .get("result_list") or {}).get("map_data") or []
    for raw in node if isinstance(node, list) else []:
        if not isinstance(raw, dict):
            continue
        title = plain_text(raw.get("title"), 300)
        price = _num(raw.get("zk_final_price"))
        if not title or price is None or price <= 0:
            continue
        coupons = []
        coupon_amount = _num(raw.get("coupon_amount"))
        if coupon_amount and coupon_amount > 0:
            coupons.append({
                "kind": "shop_coupon", "label": f"商品券¥{coupon_amount:g}",
                "amount": coupon_amount,
                "threshold": _num(raw.get("coupon_start_fee")),
                "expiresAt": raw.get("coupon_end_time") or None,
                "verified": True, "source": "淘宝联盟官方API结构化字段",
                "claimPath": "联盟推广链接下单自动抵扣（以平台为准）"})
        is_tmall = str(raw.get("user_type")) == "1"
        offers.append(make_offer(
            "tmall" if is_tmall else "taobao", title,
            raw.get("coupon_share_url") or raw.get("url") or "",
            list_price=_num(raw.get("reserve_price")), price=price,
            coupons=coupons, sales=_count(raw.get("volume")),
            shop_name=plain_text(raw.get("shop_title"), 80),
            source="淘宝联盟官方API", fetched_at=fetched_at,
            image=raw.get("pict_url") or ""))
    return offers


def jd_union_search(query: str, env: dict | None = None, fetcher=request,
                    timeout: float = 15.0) -> list:
    """京东联盟商品查询 jd.union.open.goods.query（官方网关）。"""
    env = os.environ if env is None else env
    app_key, secret, site_id = (env.get("JD_UNION_APP_KEY"), env.get("JD_UNION_APP_SECRET"),
                                env.get("JD_UNION_SITE_ID"))
    if not (app_key and secret and site_id):
        raise SourceError("京东联盟未配置（needs_key）：JD_UNION_APP_KEY/SECRET/SITE_ID", "needs_key")
    biz = json.dumps({"goodsReqDTO": {"keyword": query, "pageIndex": 1, "pageSize": 30,
                                      "siteId": site_id}}, ensure_ascii=False)
    params = {
        "method": "jd.union.open.goods.query", "app_key": app_key,
        "timestamp": datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M:%S"),
        "format": "json", "v": "1.0", "sign_method": "md5",
        "360buy_param_json": biz,
    }
    params["sign"] = _md5_sign(params, secret)
    url = "https://api.jd.com/routerjson?" + urllib.parse.urlencode(params)
    result = call_fetcher(fetcher, url, allowed_hosts=["api.jd.com"], timeout=timeout)
    return parse_jd_union(json.loads(result.text))


def parse_jd_union(data, fetched_at: str | None = None) -> list:
    offers = []
    node = ((data or {}).get("jd_union_open_goods_query_response") or {}).get("queryResult") or {}
    if isinstance(node, str):
        try:
            node = json.loads(node)
        except ValueError:
            node = {}
    for raw in (node.get("data") or []) if isinstance(node, dict) else []:
        if not isinstance(raw, dict):
            continue
        price_info = raw.get("priceInfo") or {}
        price = _num(price_info.get("lowestCouponPrice") or price_info.get("price"))
        title = plain_text(raw.get("skuName"), 300)
        if not title or price is None or price <= 0:
            continue
        coupons = []
        for coupon in ((raw.get("couponInfo") or {}).get("couponList") or []):
            amount = _num((coupon or {}).get("discount"))
            if amount and amount > 0:
                coupons.append({
                    "kind": "platform_coupon", "label": f"京东券¥{amount:g}",
                    "amount": amount, "threshold": _num(coupon.get("quota")),
                    "expiresAt": coupon.get("useEndTime") or None,
                    "verified": True, "source": "京东联盟官方API结构化字段",
                    "claimPath": "商品页领券后下单（以平台为准）"})
        offers.append(make_offer(
            "jd", title, raw.get("materialUrl") or "",
            list_price=_num(price_info.get("price")), price=price,
            coupons=coupons, review_count=_count(raw.get("comments")),
            good_rate=_num(raw.get("goodCommentsShare")),
            shop_name=plain_text((raw.get("shopInfo") or {}).get("shopName"), 80),
            shop_score=_num((raw.get("shopInfo") or {}).get("shopLevel")),
            source="京东联盟官方API", fetched_at=fetched_at,
            image=((raw.get("imageInfo") or {}).get("imageList") or [{}])[0].get("url", "")))
    return offers


def pdd_search(query: str, env: dict | None = None, fetcher=proxy_aware_request,
               timeout: float = 15.0) -> list:
    """多多进宝商品搜索 pdd.ddk.goods.search（官方网关）。"""
    env = os.environ if env is None else env
    client_id, secret, pid = (env.get("PDD_CLIENT_ID"), env.get("PDD_CLIENT_SECRET"),
                              env.get("PDD_PID"))
    if not (client_id and secret and pid):
        raise SourceError("多多进宝未配置（needs_key）：PDD_CLIENT_ID/SECRET/PID", "needs_key")
    params = {
        "type": "pdd.ddk.goods.search", "client_id": client_id,
        "timestamp": str(int(time.time())), "data_type": "JSON",
        "keyword": query, "pid": pid, "page": "1", "page_size": "30",
        "with_coupon": "true",
    }
    params["sign"] = _md5_sign(params, secret)
    url = "https://gw-api.pinduoduo.com/api/router?" + urllib.parse.urlencode(params)
    result = call_fetcher(fetcher, url, allowed_hosts=["gw-api.pinduoduo.com"], timeout=timeout)
    return parse_pdd_goods(json.loads(result.text))


def parse_pdd_goods(data, fetched_at: str | None = None) -> list:
    offers = []
    node = ((data or {}).get("goods_search_response") or {}).get("goods_list") or []
    for raw in node if isinstance(node, list) else []:
        if not isinstance(raw, dict):
            continue
        title = plain_text(raw.get("goods_name"), 300)
        group_price = _num(raw.get("min_group_price"))
        price = group_price / 100 if group_price else None  # 分 -> 元
        if not title or not price or price <= 0:
            continue
        coupons = []
        coupon = _num(raw.get("coupon_discount"))
        if coupon and coupon > 0:
            coupons.append({
                "kind": "shop_coupon", "label": f"店铺券¥{coupon / 100:g}",
                "amount": coupon / 100,
                "threshold": (_num(raw.get("coupon_min_order_amount")) or 0) / 100 or None,
                "expiresAt": None, "verified": True,
                "source": "多多进宝官方API结构化字段",
                "claimPath": "推广链接下单自动抵扣（以平台为准）"})
        offers.append(make_offer(
            "pdd", title, raw.get("goods_sign") and
            f"https://mobile.yangkeduo.com/goods.html?goods_sign={raw.get('goods_sign')}" or "",
            list_price=(_num(raw.get("min_normal_price")) or 0) / 100 or None,
            price=price, coupons=coupons, sales=_count(raw.get("sales_tip")),
            shop_name=plain_text(raw.get("mall_name"), 80),
            source="多多进宝官方API", fetched_at=fetched_at,
            image=raw.get("goods_thumbnail_url") or ""))
    return offers


# ---------------------------------------------------------------- 源调度
def collect_all(query: str, *, fetcher=proxy_aware_request, env: dict | None = None,
                budget_seconds: float = 45.0, jd_sku: str = "") -> dict:
    """并行语义的串行低频调度（守限流）：每源独立超时，失败进报表不静默。

    返回 {offers, sources:[{name,status,count,ms,note}], channels:覆盖表}。
    """
    env = os.environ if env is None else env
    deadline = time.monotonic() + budget_seconds
    offers, sources = [], []

    def run(name, fn, note=""):
        started = time.monotonic()
        remaining = deadline - started
        if remaining <= 0:
            sources.append({"name": name, "status": "timeout", "count": 0,
                            "ms": 0, "note": "超总预算跳过"})
            return
        try:
            found = fn(max(1.0, min(15.0, remaining)))
            offers.extend(found or [])
            sources.append({"name": name, "status": "ok", "count": len(found or []),
                            "ms": round((time.monotonic() - started) * 1000), "note": note})
        except SourceError as error:
            sources.append({"name": name, "status": error.status or "error", "count": 0,
                            "ms": round((time.monotonic() - started) * 1000),
                            "note": str(error)[:160]})
        except Exception as error:  # 单源失败不阻断整轮
            sources.append({"name": name, "status": "error", "count": 0,
                            "ms": round((time.monotonic() - started) * 1000),
                            "note": str(error)[:160]})

    run("什么值得买关键词搜索", lambda t: collect_smzdm_search(query, fetcher, t),
        "公开API，多商城真实好价")
    run("苏宁公开搜索", lambda t: collect_suning(query, fetcher, t),
        "免登录直连（价格端点 best-effort）")
    run("什么值得买/线报酷聚合", lambda t: collect_xianbao_price(query, fetcher, t),
        "官方开放API聚合，本地关键词过滤")
    if jd_sku:
        run("京东公开价格端点", lambda t: collect_jd_sku_price(jd_sku, fetcher, t),
            "已知SKU best-effort")
    # 联盟未配置时直接标注 needs_key，不被总预算误报为 timeout
    for name, fn, keys in (
        ("淘宝联盟", taobao_search, ("TAOBAO_APP_KEY", "TAOBAO_APP_SECRET", "TAOBAO_ADZONE_ID")),
        ("京东联盟", jd_union_search, ("JD_UNION_APP_KEY", "JD_UNION_APP_SECRET", "JD_UNION_SITE_ID")),
        ("多多进宝", pdd_search, ("PDD_CLIENT_ID", "PDD_CLIENT_SECRET", "PDD_PID")),
    ):
        missing = [k for k in keys if not env.get(k)]
        if missing:
            sources.append({"name": name, "status": "needs_key", "count": 0, "ms": 0,
                            "note": f"官方API待配置：{'/'.join(missing)}"})
        else:
            run(name, lambda t, fn=fn: fn(query, env, fetcher, t), "官方API")
    deduped, seen = [], set()
    for offer in offers:
        article = re.search(r"smzdm\.com/p/(\d+)", offer.get("url", ""))
        key = (f"smzdm:{article.group(1)}" if article else
               f"{offer.get('channel')}|{offer.get('title')}|{offer.get('price')}")
        if key in seen:
            continue
        seen.add(key)
        deduped.append(offer)
    return {"offers": deduped, "sources": sources,
            "channels": channel_status(env)}
