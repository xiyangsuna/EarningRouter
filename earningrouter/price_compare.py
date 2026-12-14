"""全网比价·最佳价拿下（核心模块）。

链路：商品名/链接/关键词 -> 跨渠道检索（price_sources）-> 同款归一
（型号/规格/SKU 对齐，不同规格不混比）-> 到手价测算（标价−平台券−
店铺券−满减−补贴−返利+运费，过期券剔除、待核实优惠不计入最佳价）
-> 多维评分（价格/销量/评论与好评率/店铺评分/发货时效/退货政策，
缺失维度降权不编造）-> 推荐结论（最佳渠道+理由+证据链）-> 全网监控
（目标价/降价/补货提醒，10 分钟轮次，站内通知+推送配置接口）。

存储：SQLite（与既有 store 机制同风格，表 price_*，可与主 DB 同文件）。
调度：run_monitor_tick 与热点 10 分钟轮次同频（PRICE_TICK_SECONDS=600），
可由 scheduler 周期调用，也可独立 CLI 运行。

CLI：
  python -m earningrouter.price_compare search "红米K80 256GB"
  python -m earningrouter.price_compare build --out docs/price.json "红米K80" "小米手环9"
  python -m earningrouter.price_compare monitor-tick --db price.db
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import sqlite3
import time
import urllib.parse
from pathlib import Path

from .http_client import request
from .price_sources import CHANNEL_POLICIES, collect_all, proxy_aware_request
from .textutil import iso_now, parse_iso_ms, plain_text

PRICE_TICK_SECONDS = 600  # 与热点轮次同频：10 分钟
DISCLAIMER = "价格为抓取时点价，下单前以平台为准"
SCORE_DIMS = ["price", "sales", "reviews", "shop", "shipping", "returns"]
DIM_NAMES = {"price": "价格", "sales": "销量", "reviews": "评论与好评率",
             "shop": "店铺评分", "shipping": "发货时效", "returns": "退货政策"}
DEFAULT_WEIGHTS = {"price": 40, "sales": 15, "reviews": 15, "shop": 10,
                   "shipping": 10, "returns": 10}

# ---------------------------------------------------------------- 输入解析
_JD_SKU_RE = re.compile(r"(?:item\.jd\.com/|sku[=/]|J_)(\d{6,})")
_URL_RE = re.compile(r"https?://\S+")


def parse_query(raw: str) -> dict:
    """商品名/链接/关键词统一解析：链接抽 SKU 与渠道，文本作关键词。"""
    text = str(raw or "").strip()
    url_match = _URL_RE.search(text)
    url = url_match.group(0) if url_match else ""
    jd_sku = ""
    channel_hint = ""
    if url:
        host = (urllib.parse.urlsplit(url).hostname or "").lower()
        if "jd.com" in host:
            channel_hint = "jd"
            match = _JD_SKU_RE.search(url)
            jd_sku = match.group(1) if match else ""
        elif "taobao.com" in host:
            channel_hint = "taobao"
        elif "tmall.com" in host:
            channel_hint = "tmall"
        elif "yangkeduo.com" in host or "pinduoduo.com" in host:
            channel_hint = "pdd"
        elif "suning.com" in host:
            channel_hint = "suning"
        elif "vip.com" in host:
            channel_hint = "vip"
        elif "dewu.com" in host:
            channel_hint = "dewu"
        elif "amazon." in host:
            channel_hint = "amazon"
        elif "douyin.com" in host:
            channel_hint = "douyin"
    keyword = _URL_RE.sub(" ", text).strip()
    keyword = re.sub(r"\s+", " ", keyword)[:80]
    if not keyword and jd_sku:
        keyword = f"京东SKU {jd_sku}"
    if not keyword and url:
        keyword = channel_hint or "商品"
    return {"raw": text, "keyword": keyword, "url": url,
            "jdSku": jd_sku, "channelHint": channel_hint}


# ---------------------------------------------------------------- 同款归一
_STORAGE_RE = re.compile(r"(\d+(?:\.\d+)?)\s*(TB|GB|G)\b", re.I)
_RAM_RE = re.compile(r"(\d+)\s*(?:GB|G)\s*(?:运存|内存|RAM)?\s*\+\s*(\d+)\s*(?:GB|G|TB)", re.I)
_MODEL_RE = re.compile(r"(?<![A-Za-z0-9])([A-Za-z]{1,5}\d{2,5}[A-Za-z]?(?:\s?(?:Pro|Max|Ultra|Plus|SE|Lite|Mini))?)(?![A-Za-z0-9])", re.I)
_DIGIT_MODEL_RE = re.compile(r"(?<![A-Za-z0-9])(\d{1,3}\s?(?:Pro|Ultra|Max|Plus))(?![A-Za-z0-9])", re.I)
_SIZE_RE = re.compile(r"(\d+(?:\.\d+)?)\s*(英寸|寸|ml|ML|L|升|kg|KG|g|克|抽|包|片|只|双|件装)")
_ACCESSORY_WORDS = ["手机壳", "保护壳", "钢化膜", "贴膜", "支架", "充电器", "充电线",
                    "数据线", "耳机套", "表带", "贴纸", "配件", "收纳包", "镜头膜",
                    "手机套", "保护套", "壳膜", "防摔壳", "挂绳", "充电宝",
                    "保护膜", "水凝膜", "软膜", "手表膜", "陶瓷膜", "防窥膜",
                    "充电座", "磁吸充电", "腕带", "手环膜", "屏幕膜"]
_BRANDS = ["小米", "红米", "Redmi", "华为", "荣耀", "苹果", "Apple", "iPhone",
           "三星", "OPPO", "vivo", "一加", "realme", "魅族", "联想", "戴森",
           "索尼", "Sony", "任天堂", "坦博尔", "TANBOER", "美的", "海尔",
           "格力", "耐克", "Nike", "阿迪达斯", "adidas", "安踏", "李宁",
           "心相印", "清风", "维达", "洁柔", "得力", "晨光"]


def extract_spec(title: str) -> dict:
    """从标题抽型号/存储/规格。不同规格（存储/尺寸）不混比。"""
    text = str(title or "")
    storage = ""
    ram_match = _RAM_RE.search(text)
    if ram_match:
        unit = "TB" if ram_match.group(0).upper().endswith("TB") else "GB"
        storage = f"{ram_match.group(1)}+{ram_match.group(2)}{unit}"
    else:
        storages = _STORAGE_RE.findall(text)
        if storages:
            value, unit = storages[-1]
            storage = f"{float(value):g}{'TB' if unit.upper() == 'TB' else 'GB'}"
    models = [re.sub(r"\s+", "", m) for m in _MODEL_RE.findall(text)]
    models += [re.sub(r"\s+", "", m) for m in _DIGIT_MODEL_RE.findall(text)]
    models = [m for m in models if not re.fullmatch(r"\d{4}", m)]
    deduped_models, seen_models = [], set()
    for model in sorted(models, key=len, reverse=True):
        key = model.lower()
        if key in seen_models or any(key in kept.lower() for kept in deduped_models):
            continue
        seen_models.add(key)
        deduped_models.append(model)
    models = deduped_models
    variant = next((v for v in ("至尊版", "Ultra", "Pro", "Max", "Plus", "SE", "Lite")
                    if v.lower() in text.lower()), "")
    size_match = _SIZE_RE.search(text)
    size = f"{size_match.group(1)}{size_match.group(2)}" if size_match else ""
    brand = next((b for b in _BRANDS if b.lower() in text.lower()), "")
    accessory = any(w in text for w in _ACCESSORY_WORDS) or (
        "适用" in text and any(w in text for w in ("膜", "壳", "表带", "充电", "套", "支架")))
    return {"brand": brand, "models": models[:3], "storage": storage,
            "size": size, "variant": variant, "accessory": accessory}


def spec_key(spec: dict) -> str:
    parts = [spec.get("brand", "").lower(),
             " ".join(sorted(m.lower() for m in spec.get("models") or [])),
             (spec.get("variant") or "").lower(),
             spec.get("storage", ""), spec.get("size", "")]
    return "|".join(p for p in parts if p) or "unspecified"


def _cjk_bigrams(text: str) -> set:
    chars = re.findall(r"[\u4e00-\u9fff]", str(text or ""))
    return {"".join(pair) for pair in zip(chars, chars[1:])}


def match_score(query_keyword: str, title: str) -> float:
    """标题与查询的匹配度 0-1：词元 + CJK 二元组 + 型号命中加权，
    规格/版本不一致降权（分组时另行隔离，不混比）。"""
    query_tokens = [t for t in re.split(r"[\s,，、/]+", str(query_keyword or "").lower()) if t]
    if not query_tokens:
        return 0.0
    haystack = str(title or "").lower()
    token_hits = sum(1 for t in query_tokens if t in haystack)
    token_ratio = token_hits / len(query_tokens)
    query_bigrams = _cjk_bigrams(query_keyword)
    bigram_ratio = (len(query_bigrams & _cjk_bigrams(title)) / len(query_bigrams)
                    if query_bigrams else token_ratio)
    score = 0.55 * token_ratio + 0.45 * bigram_ratio
    query_spec = extract_spec(query_keyword)
    title_spec = extract_spec(title)
    shared_models = {m.lower() for m in query_spec["models"]} & {m.lower() for m in title_spec["models"]}
    if shared_models:
        score = min(1.0, score + 0.2)
    if query_spec["storage"] and title_spec["storage"] and query_spec["storage"] != title_spec["storage"]:
        score *= 0.5
    if title_spec.get("variant") and not query_spec.get("variant"):
        score *= 0.75  # 查询未指定版本时，Pro/至尊版等变体降权但不剔除
    return round(score, 3)


def group_offers(offers: list, query_keyword: str) -> dict:
    """同款归一：按 spec_key 分组，配件单列，低匹配剔除并计数。"""
    groups: dict = {}
    accessories, dropped = [], 0
    query_is_accessory = any(w in str(query_keyword or "") for w in _ACCESSORY_WORDS)
    for offer in offers:
        score = match_score(query_keyword, offer.get("title", ""))
        offer = {**offer, "matchScore": score}
        if score < 0.34:
            dropped += 1
            continue
        spec = extract_spec(f"{offer.get('title', '')} {offer.get('specText', '')}")
        offer["spec"] = spec
        if spec["accessory"] and not query_is_accessory:
            accessories.append(offer)
            continue
        key = spec_key(spec)
        groups.setdefault(key, {"specKey": key, "spec": spec, "offers": []})["offers"].append(offer)
    def group_rank(group):
        priced = sum(1 for o in group["offers"] if o.get("price") is not None)
        channels = len({o.get("channel") for o in group["offers"]})
        return (-priced, -channels, -len(group["offers"]),
                -max(o["matchScore"] for o in group["offers"]))
    ordered = sorted(groups.values(), key=group_rank)
    for group in ordered:
        group["offers"].sort(key=lambda o: -o["matchScore"])
        group["label"] = _group_label(group["spec"], group["offers"])
    return {"groups": ordered, "accessories": accessories, "droppedLowMatch": dropped}


def _group_label(spec: dict, offers: list) -> str:
    parts = [spec.get("brand", ""), " ".join(spec.get("models") or []),
             spec.get("storage", ""), spec.get("size", "")]
    label = " ".join(p for p in parts if p).strip()
    if label:
        return label
    return plain_text((offers[0].get("title") if offers else "同款"), 40) or "同款"


# ---------------------------------------------------------------- 到手价测算
def landed_price(offer: dict, now_ms: float | None = None) -> dict:
    """到手价 = 标价 − 平台券 − 店铺券 − 满减 − 补贴 − 返利 + 运费。

    口径：渠道展示价 price 视为已含渠道直降后的价；结构化已核实券
    （verified=True）在展示价基础上再扣（联盟口径：zk_final_price 未扣券）；
    待核实券不计入到手价，单列 unverifiedSaving 供参考；过期券剔除；
    满减按门槛校验（展示价达门槛才扣）；运费未知按 0 并标注未计入。
    """
    now = now_ms if now_ms is not None else time.time() * 1000
    price = offer.get("price")
    list_price = offer.get("listPrice")
    if price is None:
        return {"landedPrice": None, "listPrice": list_price, "lines": [],
                "unverifiedSaving": 0.0, "note": "无价格数据，不测算"}
    base = float(price)
    lines = [{"kind": "price", "label": "渠道展示价", "amount": round(base, 2),
              "verified": True, "source": offer.get("source", "")}]
    if list_price and float(list_price) > base:
        lines.append({"kind": "direct_cut", "label": "标价直降",
                      "amount": round(base - float(list_price), 2),
                      "verified": True, "source": offer.get("source", "")})
    total = base
    unverified_saving = 0.0
    for coupon in offer.get("coupons") or []:
        amount = coupon.get("amount")
        expires = parse_iso_ms(coupon.get("expiresAt"))
        expired = expires is not None and expires <= now
        line = {"kind": coupon.get("kind", "coupon"),
                "label": coupon.get("label", "优惠"),
                "amount": None, "verified": bool(coupon.get("verified")),
                "source": coupon.get("source", ""),
                "threshold": coupon.get("threshold"),
                "expiresAt": coupon.get("expiresAt"),
                "claimPath": coupon.get("claimPath", "")}
        if expired:
            line["note"] = "已过期，剔除"
            lines.append(line)
            continue
        if amount is None:
            line["note"] = "金额待核实，不计入"
            lines.append(line)
            continue
        threshold = coupon.get("threshold")
        if threshold is not None and base < float(threshold):
            line["note"] = f"未达门槛¥{float(threshold):g}，不计入"
            lines.append(line)
            continue
        if coupon.get("verified"):
            total -= float(amount)
            line["amount"] = round(-float(amount), 2)
            line["note"] = "已计入到手价"
        else:
            unverified_saving += float(amount)
            line["amount"] = round(-float(amount), 2)
            line["note"] = "待核实，不计入最佳价"
        lines.append(line)
    shipping = offer.get("shippingFee")
    if shipping is None:
        lines.append({"kind": "shipping", "label": "运费", "amount": None,
                      "verified": False, "source": "", "note": "运费未标注，未计入（下单页为准）"})
    else:
        total += float(shipping)
        lines.append({"kind": "shipping", "label": "运费",
                      "amount": round(float(shipping), 2), "verified": True,
                      "source": offer.get("source", ""), "note": "已计入"})
    total = max(0.0, round(total, 2))
    return {"landedPrice": total, "listPrice": list_price, "lines": lines,
            "unverifiedSaving": round(unverified_saving, 2),
            "possiblePrice": round(max(0.0, total - unverified_saving), 2)
            if unverified_saving else None,
            "note": DISCLAIMER}


# ---------------------------------------------------------------- 多维评分
def _scale(value, low, high):
    if value is None:
        return None
    if high <= low:
        return 100.0
    return round(max(0.0, min(100.0, (float(value) - low) / (high - low) * 100)), 1)


def score_offers(offers: list, weights: dict | None = None) -> list:
    """多维评分：组内相对归一。缺失维度=None，权重按可用维度重分配，
    coverage 标注数据覆盖率；priceOnly 模式只看价格。"""
    weights = {**DEFAULT_WEIGHTS, **(weights or {})}
    if weights.get("priceOnly"):
        weights = {dim: (100 if dim == "price" else 0) for dim in SCORE_DIMS}
    priced = [o for o in offers if (o.get("landed") or {}).get("landedPrice") is not None]
    prices = [o["landed"]["landedPrice"] for o in priced]
    sales_values = [o["sales"] for o in offers if o.get("sales")]
    review_values = [o["reviewCount"] for o in offers if o.get("reviewCount")]
    scored = []
    for offer in offers:
        landed = (offer.get("landed") or {}).get("landedPrice")
        dims: dict = {}
        dims["price"] = (round(100 * (1 - (landed - min(prices)) / (max(prices) - min(prices))), 1)
                         if landed is not None and len(prices) > 1 and max(prices) > min(prices)
                         else (100.0 if landed is not None else None))
        dims["sales"] = _scale(offer.get("sales"), 0, max(sales_values)) if sales_values else None
        review_parts = []
        if offer.get("reviewCount") and review_values:
            review_parts.append(_scale(offer["reviewCount"], 0, max(review_values)))
        if offer.get("goodRate") is not None:
            review_parts.append(round(float(offer["goodRate"]), 1)
                                if float(offer["goodRate"]) > 1 else round(float(offer["goodRate"]) * 100, 1))
        dims["reviews"] = round(sum(review_parts) / len(review_parts), 1) if review_parts else None
        shop_score = offer.get("shopScore")
        dims["shop"] = (round(float(shop_score) / 5 * 100, 1) if shop_score is not None and float(shop_score) <= 5
                        else (round(float(shop_score), 1) if shop_score is not None else None))
        if offer.get("shipDays") is not None:
            dims["shipping"] = _scale(-float(offer["shipDays"]), -7, 0)
        else:
            policy = CHANNEL_POLICIES.get(offer.get("channel", ""), {})
            dims["shipping"] = policy.get("shipScore")
        returns = offer.get("returnsScore")
        if returns is None:
            returns = CHANNEL_POLICIES.get(offer.get("channel", ""), {}).get("returnsScore")
        dims["returns"] = round(float(returns), 1) if returns is not None else None
        available = {d: dims[d] for d in SCORE_DIMS if dims[d] is not None}
        total_weight = sum(weights.get(d, 0) for d in available)
        total = (round(sum(dims[d] * weights.get(d, 0) for d in available) / total_weight, 1)
                 if total_weight else None)
        coverage = round(len(available) / len(SCORE_DIMS), 2)
        scored.append({**offer, "score": {"dims": dims, "total": total,
                                          "coverage": coverage,
                                          "weights": {d: weights.get(d, 0) for d in SCORE_DIMS}}})
    scored.sort(key=lambda o: (-(o["score"]["total"] or -1),
                               (o.get("landed") or {}).get("landedPrice") or 1e18))
    return scored


def recommend(scored: list, weights: dict | None = None) -> dict | None:
    """推荐结论：最佳渠道 + 理由 + 证据链（数据带来源与抓取时间）。"""
    usable = [o for o in scored if (o.get("landed") or {}).get("landedPrice") is not None]
    if not usable:
        return None
    best = usable[0]
    cheapest = min(usable, key=lambda o: o["landed"]["landedPrice"])
    reasons = []
    if best is cheapest:
        reasons.append(f"到手价最低（¥{best['landed']['landedPrice']:g}）")
    else:
        diff = round(best["landed"]["landedPrice"] - cheapest["landed"]["landedPrice"], 2)
        reasons.append(f"综合分最高（{best['score']['total']}），比最低价贵¥{diff:g}，"
                       f"最低价为{cheapest['channelName']}¥{cheapest['landed']['landedPrice']:g}")
    dims = best["score"]["dims"]
    strong = [DIM_NAMES[d] for d in SCORE_DIMS if (dims.get(d) or 0) >= 80]
    if strong:
        reasons.append(f"强项：{'、'.join(strong)}")
    missing = [DIM_NAMES[d] for d in SCORE_DIMS if dims.get(d) is None]
    if missing:
        reasons.append(f"无数据维度（已降权）：{'、'.join(missing)}")
    if best["landed"].get("unverifiedSaving"):
        reasons.append(f"另有待核实优惠¥{best['landed']['unverifiedSaving']:g}未计入最佳价，"
                       f"核实后可能低至¥{best['landed']['possiblePrice']:g}")
    evidence = [{
        "channel": o["channelName"], "landedPrice": o["landed"]["landedPrice"],
        "score": o["score"]["total"], "coverage": o["score"]["coverage"],
        "source": o.get("source", ""), "fetchedAt": o.get("fetchedAt", ""),
        "url": o.get("url", ""), "title": o.get("title", ""),
    } for o in usable]
    return {"channel": best["channel"], "channelName": best["channelName"],
            "landedPrice": best["landed"]["landedPrice"],
            "score": best["score"]["total"], "title": best["title"],
            "url": best["url"], "reasons": reasons, "evidence": evidence,
            "cheapestChannel": cheapest["channelName"],
            "cheapestPrice": cheapest["landed"]["landedPrice"],
            "note": DISCLAIMER}


# ---------------------------------------------------------------- 搜索主链路
def search_compare(raw_query: str, *, fetcher=proxy_aware_request, env: dict | None = None,
                   weights: dict | None = None, budget_seconds: float = 45.0,
                   now_ms: float | None = None, collected: dict | None = None) -> dict:
    parsed = parse_query(raw_query)
    data = collected or collect_all(parsed["keyword"], fetcher=fetcher, env=env,
                                    budget_seconds=budget_seconds,
                                    jd_sku=parsed["jdSku"])
    grouped = group_offers(data["offers"], parsed["keyword"])
    groups = []
    for group in grouped["groups"]:
        offers = [{**o, "landed": landed_price(o, now_ms)} for o in group["offers"]]
        scored = score_offers(offers, weights)
        scored.sort(key=lambda o: ((o.get("landed") or {}).get("landedPrice") is None,
                                   (o.get("landed") or {}).get("landedPrice") or 1e18))
        groups.append({**group, "offers": scored,
                       "recommendation": recommend(score_offers(offers, weights), weights)})
    channels_with_offers = sorted({o["channel"] for g in groups for o in g["offers"] if o["channel"]})
    return {
        "query": parsed, "generatedAt": iso_now(now_ms) if now_ms else iso_now(),
        "groups": groups, "accessories": grouped["accessories"],
        "droppedLowMatch": grouped["droppedLowMatch"],
        "sources": data["sources"], "channels": data["channels"],
        "coverage": {"channelsWithOffers": channels_with_offers,
                     "channelCount": len(channels_with_offers),
                     "offerCount": sum(len(g["offers"]) for g in groups),
                     "groupCount": len(groups)},
        "disclaimer": DISCLAIMER,
    }


# ---------------------------------------------------------------- 存储与监控
class PriceStore:
    """价格监控存储（SQLite，price_* 表；可与主 Store 同 DB 文件共存）。"""

    def __init__(self, filename: str):
        self.db = sqlite3.connect(filename, check_same_thread=False)
        self.db.row_factory = sqlite3.Row
        self.db.executescript(
            """PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;
            CREATE TABLE IF NOT EXISTS price_subscriptions (
              id TEXT PRIMARY KEY, query TEXT NOT NULL, spec_key TEXT NOT NULL,
              target_price REAL, drop_alert INTEGER NOT NULL DEFAULT 1,
              restock_alert INTEGER NOT NULL DEFAULT 0,
              channels TEXT NOT NULL DEFAULT '[]', active INTEGER NOT NULL DEFAULT 1,
              created_at TEXT NOT NULL, last_checked_at TEXT);
            CREATE TABLE IF NOT EXISTS price_history (
              id INTEGER PRIMARY KEY AUTOINCREMENT, sub_id TEXT NOT NULL,
              channel TEXT NOT NULL, landed_price REAL, in_stock INTEGER,
              title TEXT, url TEXT, source TEXT, checked_at TEXT NOT NULL);
            CREATE INDEX IF NOT EXISTS price_history_sub ON price_history(sub_id, checked_at);
            CREATE TABLE IF NOT EXISTS price_alerts (
              id INTEGER PRIMARY KEY AUTOINCREMENT, sub_id TEXT NOT NULL,
              kind TEXT NOT NULL, message TEXT NOT NULL, channel TEXT,
              landed_price REAL, created_at TEXT NOT NULL, read INTEGER NOT NULL DEFAULT 0);""")

    def subscribe(self, query: str, *, target_price=None, drop_alert=True,
                  restock_alert=False, channels=None, now=None) -> dict:
        parsed = parse_query(query)
        spec = spec_key(extract_spec(parsed["keyword"]))
        sub_id = "sub-" + hashlib.sha256(
            f"{parsed['keyword']}|{spec}|{target_price}".encode()).hexdigest()[:12]
        created = now or iso_now()
        self.db.execute(
            "INSERT INTO price_subscriptions VALUES (?,?,?,?,?,?,?,?,?,NULL) "
            "ON CONFLICT(id) DO UPDATE SET active=1, target_price=excluded.target_price",
            (sub_id, parsed["keyword"], spec, target_price,
             1 if drop_alert else 0, 1 if restock_alert else 0,
             json.dumps(channels or [], ensure_ascii=False), 1, created))
        self.db.commit()
        return self.subscription(sub_id)

    def subscription(self, sub_id: str) -> dict | None:
        row = self.db.execute("SELECT * FROM price_subscriptions WHERE id=?",
                              (sub_id,)).fetchone()
        return _sub_row(row) if row else None

    def subscriptions(self, active_only=True) -> list:
        sql = "SELECT * FROM price_subscriptions" + (" WHERE active=1" if active_only else "")
        return [_sub_row(r) for r in self.db.execute(sql).fetchall()]

    def unsubscribe(self, sub_id: str) -> None:
        self.db.execute("UPDATE price_subscriptions SET active=0 WHERE id=?", (sub_id,))
        self.db.commit()

    def record_history(self, sub_id: str, points: list, checked_at: str) -> None:
        for point in points:
            self.db.execute(
                "INSERT INTO price_history (sub_id,channel,landed_price,in_stock,title,url,source,checked_at) "
                "VALUES (?,?,?,?,?,?,?,?)",
                (sub_id, point.get("channel", ""), point.get("landedPrice"),
                 None if point.get("inStock") is None else int(bool(point["inStock"])),
                 point.get("title", ""), point.get("url", ""),
                 point.get("source", ""), checked_at))
        self.db.execute("UPDATE price_subscriptions SET last_checked_at=? WHERE id=?",
                        (checked_at, sub_id))
        self.db.commit()

    def history(self, sub_id: str, limit: int = 500) -> list:
        rows = self.db.execute(
            "SELECT * FROM price_history WHERE sub_id=? ORDER BY checked_at ASC, id ASC LIMIT ?",
            (sub_id, limit)).fetchall()
        return [{"channel": r["channel"], "landedPrice": r["landed_price"],
                 "inStock": None if r["in_stock"] is None else bool(r["in_stock"]),
                 "title": r["title"], "url": r["url"], "source": r["source"],
                 "checkedAt": r["checked_at"]} for r in rows]

    def last_best(self, sub_id: str, before: str | None = None) -> dict | None:
        sql = ("SELECT channel, MIN(landed_price) AS best, MAX(checked_at) AS at "
               "FROM price_history WHERE sub_id=? AND landed_price IS NOT NULL")
        params: list = [sub_id]
        if before:
            sql += " AND checked_at < ?"
            params.append(before)
        row = self.db.execute(sql, params).fetchone()
        if not row or row["best"] is None:
            return None
        return {"channel": row["channel"], "landedPrice": row["best"], "checkedAt": row["at"]}

    def add_alert(self, sub_id: str, kind: str, message: str, channel="",
                  landed_price=None, created_at=None) -> dict:
        created = created_at or iso_now()
        cursor = self.db.execute(
            "INSERT INTO price_alerts (sub_id,kind,message,channel,landed_price,created_at) "
            "VALUES (?,?,?,?,?,?)", (sub_id, kind, message, channel, landed_price, created))
        self.db.commit()
        return {"id": cursor.lastrowid, "subId": sub_id, "kind": kind,
                "message": message, "channel": channel,
                "landedPrice": landed_price, "createdAt": created, "read": False}

    def alerts(self, limit: int = 50) -> list:
        rows = self.db.execute(
            "SELECT * FROM price_alerts ORDER BY id DESC LIMIT ?", (limit,)).fetchall()
        return [{"id": r["id"], "subId": r["sub_id"], "kind": r["kind"],
                 "message": r["message"], "channel": r["channel"],
                 "landedPrice": r["landed_price"], "createdAt": r["created_at"],
                 "read": bool(r["read"])} for r in rows]

    def close(self):
        self.db.close()


def _sub_row(row) -> dict:
    return {"id": row["id"], "query": row["query"], "specKey": row["spec_key"],
            "targetPrice": row["target_price"], "dropAlert": bool(row["drop_alert"]),
            "restockAlert": bool(row["restock_alert"]),
            "channels": json.loads(row["channels"] or "[]"),
            "active": bool(row["active"]), "createdAt": row["created_at"],
            "lastCheckedAt": row["last_checked_at"]}


def _best_points(result: dict) -> list:
    """每渠道取最低到手价一条，作为历史曲线点。"""
    best: dict = {}
    for group in result.get("groups") or []:
        for offer in group["offers"]:
            landed = (offer.get("landed") or {}).get("landedPrice")
            if landed is None:
                continue
            channel = offer.get("channel") or offer.get("channelName", "")
            if channel not in best or landed < best[channel]["landedPrice"]:
                best[channel] = {"channel": channel, "landedPrice": landed,
                                 "inStock": offer.get("inStock"),
                                 "title": offer.get("title", ""),
                                 "url": offer.get("url", ""),
                                 "source": offer.get("source", "")}
    return list(best.values())


def run_monitor_tick(store: PriceStore, *, fetcher=proxy_aware_request, env: dict | None = None,
                     now_ms: float | None = None, search_fn=None,
                     push_fn=None) -> dict:
    """监控轮次（10 分钟同频接口）：逐订阅重搜、写历史、判提醒。

    提醒：target 达目标价 / drop 较上轮最佳降价 / restock 缺货后有货。
    推送：push_fn(alert) 可注入；默认读 env PRICE_PUSH_WEBHOOK POST JSON，
    未配置只做站内通知（alerts 表）。
    """
    now_iso = iso_now(now_ms) if now_ms else iso_now()
    search_fn = search_fn or (lambda q: search_compare(q, fetcher=fetcher, env=env, now_ms=now_ms))
    fired, checked = [], 0
    for sub in store.subscriptions():
        previous_best = store.last_best(sub["id"])
        previous_stock = {p["channel"]: p["inStock"] for p in store.history(sub["id"], 200)}
        result = search_fn(sub["query"])
        points = _best_points(result)
        if sub["channels"]:
            points = [p for p in points if p["channel"] in sub["channels"]]
        store.record_history(sub["id"], points, now_iso)
        checked += 1
        if not points:
            continue
        best = min(points, key=lambda p: p["landedPrice"])
        alerts = []
        if sub["targetPrice"] is not None and best["landedPrice"] <= float(sub["targetPrice"]):
            alerts.append(("target",
                           f"「{sub['query']}」已达目标价：{best['channel']}到手价¥{best['landedPrice']:g}"
                           f"（目标¥{float(sub['targetPrice']):g}）", best))
        elif sub["dropAlert"] and previous_best and best["landedPrice"] < previous_best["landedPrice"]:
            alerts.append(("drop",
                           f"「{sub['query']}」降价：¥{previous_best['landedPrice']:g} → "
                           f"¥{best['landedPrice']:g}（{best['channel']}）", best))
        if sub["restockAlert"]:
            for point in points:
                if point["inStock"] and previous_stock.get(point["channel"]) is False:
                    alerts.append(("restock",
                                   f"「{sub['query']}」补货：{point['channel']}已有货"
                                   f"（¥{point['landedPrice']:g}）", point))
        for kind, message, point in alerts:
            alert = store.add_alert(sub["id"], kind, message, point["channel"],
                                    point["landedPrice"], now_iso)
            fired.append(alert)
            _push_alert(alert, push_fn)
    return {"checked": checked, "alerts": fired, "checkedAt": now_iso,
            "tickSeconds": PRICE_TICK_SECONDS}


def _push_alert(alert: dict, push_fn=None) -> None:
    if push_fn:
        try:
            push_fn(alert)
        except Exception:
            pass  # 推送失败不阻断站内通知
        return
    webhook = os.environ.get("PRICE_PUSH_WEBHOOK")
    if not webhook:
        return
    try:
        body = json.dumps({"text": f"【全网比价】{alert['message']}",
                           "alert": alert}, ensure_ascii=False).encode()
        request(webhook, method="POST", body=body,
                headers={"Content-Type": "application/json"}, timeout=8.0)
    except Exception:
        pass


# ---------------------------------------------------------------- 快照构建（静态站 price.json）
def build_price_snapshot(queries: list, *, fetcher=proxy_aware_request, env: dict | None = None,
                         store: PriceStore | None = None,
                         now_ms: float | None = None) -> dict:
    """跑通真实商品全链路并产出前端快照（含监控演示订阅与提醒实测）。"""
    comparisons = []
    for query in queries:
        comparisons.append(search_compare(query, fetcher=fetcher, env=env, now_ms=now_ms))
    monitor_demo = None
    if store is not None and comparisons:
        first = comparisons[0]
        best_price = None
        for group in first["groups"]:
            for offer in group["offers"]:
                landed = (offer.get("landed") or {}).get("landedPrice")
                if landed is not None and (best_price is None or landed < best_price):
                    best_price = landed
        if best_price is not None:
            sub = store.subscribe(first["query"]["keyword"],
                                  target_price=round(best_price + 1, 2),
                                  drop_alert=True, restock_alert=True)
            tick = run_monitor_tick(
                store, now_ms=now_ms,
                search_fn=lambda q: search_compare(q, fetcher=fetcher, env=env, now_ms=now_ms))
            monitor_demo = {"subscription": sub, "tick": tick,
                            "history": store.history(sub["id"]),
                            "alerts": store.alerts(10),
                            "note": "目标价设为当前最佳价+1元以验证提醒链路（实测触发）"}
    channels = comparisons[0]["channels"] if comparisons else []
    return {"generatedAt": iso_now(now_ms) if now_ms else iso_now(),
            "intervalMinutes": PRICE_TICK_SECONDS // 60,
            "disclaimer": DISCLAIMER,
            "comparisons": comparisons, "channels": channels,
            "monitorDemo": monitor_demo}


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(prog="earningrouter.price_compare")
    sub = parser.add_subparsers(dest="command", required=True)
    search_parser = sub.add_parser("search")
    search_parser.add_argument("query")
    build_parser = sub.add_parser("build")
    build_parser.add_argument("queries", nargs="+")
    build_parser.add_argument("--out", default="docs/price.json")
    build_parser.add_argument("--db", default="price-monitor.db")
    tick_parser = sub.add_parser("monitor-tick")
    tick_parser.add_argument("--db", default="price-monitor.db")
    tick_parser.add_argument("--subscribe", default="")
    tick_parser.add_argument("--target", type=float, default=None)
    args = parser.parse_args(argv)
    if args.command == "search":
        result = search_compare(args.query)
        print(json.dumps(result, ensure_ascii=False, indent=2))
        return 0
    if args.command == "build":
        store = PriceStore(args.db)
        snapshot = build_price_snapshot(args.queries, store=store)
        out = Path(args.out)
        out.parent.mkdir(parents=True, exist_ok=True)
        out.write_text(json.dumps(snapshot, ensure_ascii=False, indent=1), "utf-8")
        for comparison in snapshot["comparisons"]:
            cov = comparison["coverage"]
            print(f"{comparison['query']['keyword']}: 渠道{cov['channelCount']} "
                  f"报价{cov['offerCount']} 同款组{cov['groupCount']}")
            for group in comparison["groups"][:2]:
                rec = group.get("recommendation") or {}
                print(f"  [{group['label']}] 推荐 {rec.get('channelName', '-')} "
                      f"¥{rec.get('landedPrice', '-')}（最低 {rec.get('cheapestChannel', '-')} "
                      f"¥{rec.get('cheapestPrice', '-')}）")
        demo = snapshot.get("monitorDemo") or {}
        print(f"监控实测：触发提醒 {len((demo.get('tick') or {}).get('alerts') or [])} 条")
        print(f"已写入 {out}")
        return 0
    store = PriceStore(args.db)
    if args.subscribe:
        print(json.dumps(store.subscribe(args.subscribe, target_price=args.target),
                         ensure_ascii=False))
    print(json.dumps(run_monitor_tick(store), ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
