"""v0.14 薅羊毛专区 + AI 搞钱专区（合规公开源，零依赖）。

薅羊毛：
- 线报酷开放 API（官方公开只读、免登录、限流 60 次/分/端点/IP）：
  feed 各频道（含葫芦侠三楼/赚客吧/微博/豆瓣/酷安/免费赚钱中心）、
  type=zdm 值得买独立流、rank 一小时榜、shenghuo 生活优惠。
  葫芦侠/赚客吧无官方 feed、属登录态社区，本站只经线报酷公开分类流
  聚合标题/价格/链接/日期/来源+自写摘要，回链原文，不直连抓取。
- 什么值得买官方 RSS、DealNews 官方 RSS（结构化 price/expires/retailer）、
  Slickdeals 关键词 feed、SharewareOnSale / Giveaway of the Day 限免 feed；
  Epic 免费游戏走自托管 RSSHub 路由（见 data/rsshub_routes.json，deal 标记）。
- 羊毛时效短：每条带 expiresAt（源头截止优先，否则按频道 TTL 估算并
  标注「估算过期」），过期后快照自动归档下架，前端默认隐藏过期。

AI 搞钱：
- GitHub Search 8 组 AI 变现查询（开源变现项目）、Hugging Face
  models/spaces trending（可复刻应用）、Product Hunt AI feed（AI 新产品）、
  The Rundown / Ben's Bites / TLDR AI / 量子位 RSS（每日情报）。
- 工具目录/接单平台/PromptBase 无官方接口，前端只做人工入口玩法卡，不爬。

条目复用信号层（kind=signal）+ 专属字段 deal*/aiSection，不新增 kind，
避免冲击项目库/筛选体系；薅羊毛平台不在 PROJECT_PLATFORMS 内，
不会被加工成项目卡。
"""
from __future__ import annotations

import json
import os
import re
import time
import urllib.parse
import xml.etree.ElementTree as ET
from datetime import datetime, timedelta, timezone

BEIJING = timezone(timedelta(hours=8))

from .http_client import SourceError, call_fetcher, request, safe_url
from .progress import log
from .signals import signal_item
from .textutil import iso_now, parse_iso_ms, plain_text, timestamp

XIANBAO_BASE = "https://new.xianbao.fun"
XIANBAO_HOST = "new.xianbao.fun"

# 线报酷频道：(alias, 展示名, TTL 小时)。rows_now=0 的频道（豆瓣主组/
# 慢慢买/更新较慢活动）不采，避免空转；其余逐个实测有量。
XIANBAO_CHANNELS = [
    ("huluxia", "葫芦侠三楼", 72),
    ("zuankeba", "赚客吧", 72),
    ("xinzuanba", "新赚吧", 72),
    ("mianfei", "免费赚钱中心", 72),
    ("haodan", "好单线报", 48),
    ("weibo", "微博线报", 48),
    ("weibo-chaohua", "微博超话", 48),
    ("douban-maizu", "豆瓣线报-买组", 72),
    ("douban-pinzu", "豆瓣线报-拼组", 72),
    ("douban-fazu", "豆瓣线报-发组", 72),
    ("kuan", "酷安", 72),
    ("xiaodigu", "小嘀咕", 72),
    ("iqnew", "爱Q生活网", 72),
    ("xiaodao", "小刀娱乐网", 72),
    ("douban-maobathtub", "豆瓣爱猫澡盆", 72),
    ("douban-gouzu", "豆瓣狗组", 72),
]
DEAL_TTL_HOURS = 48


def _json(text: str):
    try:
        return json.loads(text)
    except (ValueError, TypeError):
        raise SourceError("来源没有返回有效 JSON；未覆盖已有快照。")


def _expiry(published_at, ttl_hours: float, explicit=None) -> str | None:
    """过期时间：源头明确截止优先；否则发布时间+TTL 估算（前端标注估算）。"""
    explicit_iso = timestamp(explicit) if explicit else None
    if explicit_iso:
        return explicit_iso
    published_ms = parse_iso_ms(published_at)
    if published_ms is None:
        return None
    return iso_now(published_ms + ttl_hours * 3_600_000)


def deal_item(source_id, original_id, title, author, summary, platform,
              channel, category, url, published_at, *, price=None,
              currency="CNY", mall="", ttl_hours=DEAL_TTL_HOURS,
              expires_at=None, expiry_estimated=True) -> dict:
    """薅羊毛条目：信号层 + deal 字段。只存事实元数据+自写摘要，回链原文。"""
    # 时区兜底：发布时间明显在未来（>15分钟）多为时区误读，钳到当前
    _pub_ms = parse_iso_ms(published_at)
    if _pub_ms and _pub_ms > time.time() * 1000 + 900_000:
        published_at = iso_now()
    price_value = price if isinstance(price, (int, float)) and price >= 0 else None
    if price_value is not None:
        symbol = "¥" if currency == "CNY" else "$" if currency == "USD" else ""
        price_text = f"{symbol}{price_value:g}" if symbol else f"{price_value:g} {currency}"
    else:
        price_text = ""
    item = signal_item(
        source_id, original_id, title, author or channel,
        summary or "线报条目，价格与活动规则以原文为准，下单前核对是否仍有效。",
        platform, "副业", url, published_at)
    item.update({
        "dealChannel": channel,
        "dealCategory": category or channel,
        "dealPrice": price_value,
        "dealCurrency": currency if price_value is not None else "",
        "dealPriceText": price_text,
        "dealMall": plain_text(mall, 60),
        "expiresAt": _expiry(published_at, ttl_hours, expires_at),
        "dealExpiryEstimated": bool(expiry_estimated and not expires_at),
        "revenue": "省钱/限免信息，不承诺可抢到",
        "settlement": "价格、库存与活动规则以商家/原文为准；羊毛时效短，下单前核对最终付款价，拒绝先付费领券类话术。",
        "riskNote": "线报可能已过期、需领券凑单或为推广链接；核对最终付款价与商家资质，"
                    "不下载来路不明的破解/刷单工具，不交押金、不刷单垫付。",
    })
    return item


# ---------------------------------------------------------------- 线报酷
def parse_xianbao_items(data, channel: str, ttl_hours: float = DEAL_TTL_HOURS) -> list:
    items = []
    for raw in ((data or {}).get("data") or {}).get("items") or []:
        if not isinstance(raw, dict):
            continue
        title = plain_text(raw.get("title"), 240)
        url = safe_url(raw.get("url"), [XIANBAO_HOST])
        if not title or not url:
            continue
        category = plain_text((raw.get("category") or {}).get("name"), 80) or channel
        content = plain_text(raw.get("content"), 600)
        summary = (f"线报酷·{channel}聚合（回链原文核对活动规则）。"
                   + (f"原文摘要：{content}" if content else ""))
        items.append(deal_item(
            "xianbao-deals", f"xianbao-{raw.get('id') or url}", title,
            plain_text(raw.get("author"), 80), summary, "线报酷",
            channel, category, url,
            timestamp(raw.get("published_at"), naive_tz=BEIJING), price=raw.get("price"),
            ttl_hours=ttl_hours))
    return items


def parse_xianbao_zdm(data) -> list:
    items = []
    for raw in ((data or {}).get("data") or {}).get("items") or []:
        if not isinstance(raw, dict):
            continue
        title = plain_text(raw.get("title"), 240)
        url = safe_url(raw.get("url"), ["www.smzdm.com", "smzdm.com"])
        if not title or not url:
            continue
        mall = plain_text(raw.get("mall"), 60)
        category = plain_text(raw.get("category_name"), 80) or "值得买好价"
        summary = (f"什么值得买好价（经线报酷值得买流聚合，回链原文）"
                   f"{'，商城：' + mall if mall else ''}。价格与券信息以原文为准。")
        items.append(deal_item(
            "xianbao-deals", f"zdm-{raw.get('id') or url}", title,
            plain_text(raw.get("author"), 80), summary, "什么值得买",
            "值得买", category, url, timestamp(raw.get("published_at"), naive_tz=BEIJING),
            price=raw.get("price"), mall=mall, ttl_hours=48))
    return items


def parse_xianbao_shenghuo(data) -> list:
    items = []
    for raw in ((data or {}).get("data") or {}).get("items") or []:
        if not isinstance(raw, dict):
            continue
        title = plain_text(raw.get("act_name"), 240)
        url = safe_url(raw.get("h5"))
        if not title or not url:
            continue
        end = plain_text(raw.get("end_date"), 30)
        # 生活优惠为长期活动：截止日期明确则用之（过远的 2030 类按 90 天封顶展示）
        expires = None
        if re.fullmatch(r"\d{4}-\d{2}-\d{2}", end or ""):
            end_ms = parse_iso_ms(f"{end}T23:59:59+08:00")
            cap_ms = time.time() * 1000 + 90 * 86_400_000
            if end_ms and end_ms > time.time() * 1000:
                expires = iso_now(min(end_ms, cap_ms))
        items.append(deal_item(
            "xianbao-deals", f"shenghuo-{raw.get('act_id') or url}", title,
            plain_text(raw.get("cate_name"), 60) or "生活优惠",
            f"生活优惠活动（线报酷 shenghuo 聚合）：{plain_text(raw.get('desc'), 300)}"
            f"{'，活动截止 ' + end if end else ''}。领取规则以活动页为准。",
            "线报酷", "生活优惠",
            plain_text(raw.get("cate_name"), 60) or "生活优惠",
            url, iso_now(), ttl_hours=24 * 30, expires_at=expires,
            expiry_estimated=not expires))
    return items


def _xianbao_get(fetcher, path: str, params: dict, timeout: float):
    url = f"{XIANBAO_BASE}{path}?" + urllib.parse.urlencode(params)
    result = call_fetcher(fetcher, url, allowed_hosts=[XIANBAO_HOST],
                          timeout=max(1.0, timeout))
    payload = _json(result.text)
    if payload.get("code") != 0:
        raise SourceError(f"线报酷 API 返回 code={payload.get('code')}："
                          f"{plain_text(payload.get('msg'), 120)}")
    return payload


def collect_xianbao(source: dict, fetcher=request,
                    budget_seconds: float = 120.0) -> dict:
    """线报酷全频道 + 值得买流 + 一小时榜 + 生活优惠（串行低频，守限流）。"""
    deadline = time.monotonic() + budget_seconds
    items, failures = [], []

    def remaining():
        return deadline - time.monotonic()

    for alias, label, ttl in XIANBAO_CHANNELS:
        if remaining() <= 0:
            failures.append("线报酷采集超预算，其余频道跳过")
            break
        try:
            payload = _xianbao_get(fetcher, "/api/v1/feed",
                                   {"cate": alias, "limit": "50"},
                                   min(12.0, remaining()))
            items.extend(parse_xianbao_items(payload, label, ttl))
        except Exception as error:
            failures.append(f"{label}：{error}")
    extra = [
        ("值得买流", lambda: parse_xianbao_zdm(_xianbao_get(
            fetcher, "/api/v1/feed", {"type": "zdm", "limit": "50"},
            min(12.0, remaining())))),
        ("一小时榜", lambda: parse_xianbao_items(_xianbao_get(
            fetcher, "/api/v1/rank", {"act": "yixiaoshi", "limit": "30"},
            min(12.0, remaining())), "一小时榜", 24)),
        ("生活优惠", lambda: parse_xianbao_shenghuo(_xianbao_get(
            fetcher, "/api/v1/shenghuo", {"pageSize": "100"},
            min(12.0, remaining())))),
    ]
    for label, run in extra:
        if remaining() <= 0:
            failures.append(f"线报酷{label}超预算跳过")
            continue
        try:
            items.extend(run())
        except Exception as error:
            failures.append(f"{label}：{error}")
    if not items:
        raise SourceError(
            f"线报酷采集全部失败，保留上次快照。{'；'.join(failures[:3])}")
    deduped = {item["id"]: item for item in items}
    ordered = sorted(deduped.values(),
                     key=lambda it: str(it.get("publishedAt") or ""), reverse=True)
    log(f"xianbao-deals 采集 {len(ordered)} 条（{len(XIANBAO_CHANNELS)} 频道+值得买+榜单+生活优惠）")
    return {"items": ordered[:1500], "complete": not failures,
            "totalAvailable": None, "failures": failures}


def collect_xianbao_light(fetcher=request, budget_seconds: float = 30.0) -> list:
    """10 分钟热点轮次的轻量羊毛刷新：全站流 + 一小时榜 + 值得买流。"""
    deadline = time.monotonic() + budget_seconds
    items = []
    specs = [
        ("/api/v1/feed", {"limit": "50"}, lambda p: parse_xianbao_items(p, "全站线报", 48)),
        ("/api/v1/rank", {"act": "yixiaoshi", "limit": "30"},
         lambda p: parse_xianbao_items(p, "一小时榜", 24)),
        ("/api/v1/feed", {"type": "zdm", "limit": "30"}, parse_xianbao_zdm),
        ("/api/v1/feed", {"cate": "huluxia", "limit": "20"},
         lambda p: parse_xianbao_items(p, "葫芦侠三楼", 72)),
    ]
    for path, params, parse in specs:
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            break
        try:
            items.extend(parse(_xianbao_get(fetcher, path, params,
                                            min(10.0, remaining))))
        except Exception as error:
            log(f"热点羊毛轻量刷新 {path} 失败：{error}（保留其余）")
    deduped = {item["id"]: item for item in items}
    return sorted(deduped.values(),
                  key=lambda it: str(it.get("publishedAt") or ""), reverse=True)


# ---------------------------------------------------------------- 好价/限免 feed
def _local(tag: str) -> str:
    return tag.rsplit("}", 1)[-1]


def parse_dealnews_rss(text: str) -> list:
    """DealNews 官方 RSS：结构化 dealnews:price/expires/retailer/category。"""
    items = []
    try:
        root = ET.fromstring(str(text or ""))
    except ET.ParseError:
        return items
    for node in root.iter():
        if _local(node.tag) != "item":
            continue
        fields, link = {}, ""
        for child in node:
            name = _local(child.tag)
            if name == "link":
                link = (child.text or "").strip() or link
            else:
                fields.setdefault(name, child.text or "")
        title = plain_text(fields.get("title"), 240)
        url = safe_url(link, ["www.dealnews.com", "dealnews.com"])
        if not title or not url:
            continue
        price = None
        price_match = re.search(r"[\d,]+(?:\.\d+)?", fields.get("price") or "")
        if price_match:
            try:
                price = float(price_match.group(0).replace(",", ""))
            except ValueError:
                price = None
        expires = timestamp((fields.get("expires") or "").strip())
        retailer = plain_text(fields.get("retailer"), 60)
        items.append(deal_item(
            "deal-feeds", url, title, retailer or "DealNews",
            f"DealNews 好价（官方 RSS，事实元数据+回链原文）"
            f"{'，商家：' + retailer if retailer else ''}。价格与截止以原文为准。",
            "DealNews", "DealNews",
            plain_text(fields.get("category"), 60) or "好价",
            url, timestamp((fields.get("pubDate") or "").strip()),
            price=price, currency="USD", mall=retailer, ttl_hours=72,
            expires_at=expires, expiry_estimated=not expires))
    return items


# (名称, URL, 平台, 频道, TTL小时, 币种)
DEAL_FEEDS = [
    ("什么值得买官方RSS", "https://www.smzdm.com/rss", "什么值得买", "值得买", 48, "CNY"),
    ("什么值得买海淘", "https://haitao.smzdm.com/feed", "什么值得买", "值得买海淘", 48, "CNY"),
    ("什么值得买原创", "https://post.smzdm.com/feed", "什么值得买", "值得买原创", 72, "CNY"),
    ("Slickdeals免费", "https://slickdeals.net/newsearch.php?rss=1&q=free&searcharea=deals&searchin=first",
     "Slickdeals", "Slickdeals", 72, "USD"),
    ("SharewareOnSale限免", "https://sharewareonsale.com/product-tag/giveaway/feed",
     "SharewareOnSale", "限免软件", 96, "USD"),
    ("GiveawayOfTheDay", "https://feeds.feedburner.com/giveawayoftheday/feed",
     "Giveaway of the Day", "限免软件", 48, "USD"),
]


def parse_deal_feed(text: str, platform: str, channel: str,
                    ttl_hours: float, currency: str) -> list:
    from .open_sources import parse_feed_entries
    items = []
    for entry in parse_feed_entries(text)[:60]:
        url = safe_url(entry["link"])
        if not url:
            continue
        price_match = re.search(
            r"(?:¥|￥|RMB|CNY|\$)\s*([\d,]+(?:\.\d+)?)|([\d,]+(?:\.\d+)?)\s*元",
            entry["title"])
        price = None
        if price_match:
            try:
                price = float((price_match.group(1) or price_match.group(2)).replace(",", ""))
            except (ValueError, AttributeError):
                price = None
        items.append(deal_item(
            "deal-feeds", url, entry["title"], entry["author"] or platform,
            f"{platform} 公开 feed 聚合（只存标题/价格/链接/日期，回链原文核对）。"
            + (entry["summary"][:300] if entry["summary"] else ""),
            platform, channel, channel, url,
            timestamp(entry["published"]), price=price, currency=currency,
            ttl_hours=ttl_hours))
    return items


def collect_deal_feeds(source: dict, fetcher=request, feeds=None,
                       budget_seconds: float = 90.0) -> dict:
    deadline = time.monotonic() + budget_seconds
    items, failures = [], []
    # DealNews 单独走结构化解析
    try:
        result = call_fetcher(fetcher, "https://www.dealnews.com/?rss=1",
                              allowed_hosts=["www.dealnews.com", "dealnews.com"],
                              timeout=min(15.0, max(1.0, deadline - time.monotonic())))
        items.extend(parse_dealnews_rss(result.text)[:120])
    except Exception as error:
        failures.append(f"DealNews：{error}")
    for name, url, platform, channel, ttl, currency in (feeds or DEAL_FEEDS):
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            failures.append("好价 feed 采集超预算，其余跳过")
            break
        host = urllib.parse.urlsplit(url).hostname
        try:
            result = call_fetcher(fetcher, url, allowed_hosts=[host],
                                  timeout=min(15.0, remaining))
            items.extend(parse_deal_feed(result.text, platform, channel, ttl, currency))
        except Exception as error:
            failures.append(f"{name}：{error}")
    if not items:
        raise SourceError(
            f"好价/限免 feed 全部失败，保留上次快照。{'；'.join(failures[:3])}")
    deduped = {item["id"]: item for item in items}
    ordered = sorted(deduped.values(),
                     key=lambda it: str(it.get("publishedAt") or ""), reverse=True)
    return {"items": ordered[:3000], "complete": not failures,
            "totalAvailable": None, "failures": failures}


# ---------------------------------------------------------------- AI 搞钱
AI_SECTIONS = ("product", "replicable", "opensource", "news")
AI_SECTION_NAMES = {"product": "AI新产品", "replicable": "可复刻应用",
                    "opensource": "开源变现项目", "news": "每日情报"}


def ai_item(base: dict, section: str) -> dict:
    base["aiSection"] = section if section in AI_SECTIONS else "news"
    base["signalTopic"] = "AI变现"
    return base


def _ai_github_queries(now: datetime) -> list:
    since = (now - timedelta(days=180)).date().isoformat()
    return [
        f"topic:ai-agent created:>{since} stars:>50",
        f"topic:ai-tools created:>{since} stars:>100",
        '"make money with ai" in:name,description stars:>20',
        f"topic:chatgpt created:>{since} stars:>100",
        f"topic:prompt-engineering stars:>100",
        f"topic:ai-automation created:>{since} stars:>20",
        '"ai side hustle" in:name,description stars:>10',
        f"topic:llm-app created:>{since} stars:>50",
    ]


def collect_ai_github(source: dict, fetcher=request,
                      budget_seconds: float = 90.0) -> dict:
    from .open_sources import parse_github_repos
    deadline = time.monotonic() + budget_seconds
    headers = {"Accept": "application/vnd.github+json"}
    token = os.environ.get("GITHUB_TOKEN") or os.environ.get("GH_TOKEN")
    if token:
        headers["Authorization"] = f"Bearer {token}"
    items, failures = [], []
    for query in _ai_github_queries(datetime.now(timezone.utc)):
        if time.monotonic() >= deadline:
            failures.append("AI GitHub 采集超时，其余查询跳过")
            break
        url = ("https://api.github.com/search/repositories?"
               + urllib.parse.urlencode({"q": query, "sort": "stars",
                                         "order": "desc", "per_page": "50"}))
        try:
            result = call_fetcher(
                fetcher, url, headers=headers, allowed_hosts=["api.github.com"],
                timeout=min(12.0, max(1.0, deadline - time.monotonic())))
            for item in parse_github_repos(_json(result.text), "AI变现",
                                           source_id="ai-github"):
                items.append(ai_item(item, "opensource"))
        except Exception as error:
            failures.append(f"GitHub {query}：{error}")
    if not items:
        raise SourceError(
            f"AI GitHub 采集全部失败，保留上次快照。{'；'.join(failures[:3])}")
    deduped = {item["id"]: item for item in items}
    ordered = sorted(deduped.values(),
                     key=lambda it: str(it.get("publishedAt") or ""), reverse=True)
    return {"items": ordered[:400], "complete": not failures,
            "totalAvailable": None, "failures": failures}


def parse_huggingface(data, kind: str) -> list:
    """HF trending models/spaces -> 可复刻应用信号（标注许可/热度，不承诺变现）。"""
    items = []
    for raw in data if isinstance(data, list) else []:
        if not isinstance(raw, dict) or raw.get("private"):
            continue
        repo_id = plain_text(raw.get("id") or raw.get("modelId"), 140)
        if not repo_id:
            continue
        likes = raw.get("likes")
        downloads = raw.get("downloads")
        tags = [t for t in (raw.get("tags") or []) if isinstance(t, str)]
        license_tag = next((t.split(":", 1)[1] for t in tags
                            if t.startswith("license:")), "")
        meta = []
        if isinstance(likes, (int, float)):
            meta.append(f"♥ {int(likes)}")
        if isinstance(downloads, (int, float)):
            meta.append(f"下载 {int(downloads)}")
        if raw.get("pipeline_tag"):
            meta.append(plain_text(raw["pipeline_tag"], 40))
        if raw.get("sdk"):
            meta.append(f"SDK {plain_text(raw['sdk'], 30)}")
        if license_tag:
            meta.append(f"许可 {license_tag}")
        label = "Space 应用" if kind == "spaces" else "模型"
        url = (f"https://huggingface.co/spaces/{repo_id}" if kind == "spaces"
               else f"https://huggingface.co/{repo_id}")
        items.append(ai_item(signal_item(
            "huggingface-ai", f"hf-{kind}-{repo_id}",
            f"{repo_id}（HF 热门{label}）",
            repo_id.split("/")[0], " · ".join(meta)
            + f"。Hugging Face 热榜{label}，需求已被验证的原型参考；"
              "复刻/商用前核对许可与模型条款，不代表能赚钱。",
            "Hugging Face", "AI变现", url,
            timestamp(raw.get("createdAt"))), "replicable"))
    return items


def collect_huggingface(source: dict, fetcher=request,
                        budget_seconds: float = 60.0) -> dict:
    deadline = time.monotonic() + budget_seconds
    items, failures = [], []
    for kind in ("spaces", "models"):
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            break
        url = (f"https://huggingface.co/api/{kind}?"
               + urllib.parse.urlencode({"sort": "trendingScore", "limit": "50"}))
        try:
            result = call_fetcher(fetcher, url, allowed_hosts=["huggingface.co"],
                                  timeout=min(15.0, remaining))
            items.extend(parse_huggingface(_json(result.text), kind))
        except Exception as error:
            failures.append(f"HF {kind}：{error}")
    if not items:
        raise SourceError(
            f"Hugging Face 采集失败，保留上次快照。{'；'.join(failures[:3])}")
    deduped = {item["id"]: item for item in items}
    return {"items": list(deduped.values())[:120], "complete": not failures,
            "totalAvailable": None, "failures": failures}


AI_NEWS_FEEDS = [
    ("The Rundown AI", "https://www.therundown.ai/feed"),
    ("Ben's Bites", "https://www.bensbites.com/feed"),
    ("TLDR AI", "https://tldr.tech/api/rss/ai"),
    ("量子位", "https://www.qbitai.com/feed"),
]


def collect_ai_news(source: dict, fetcher=request,
                    budget_seconds: float = 90.0) -> dict:
    """PH AI 新产品 + AI newsletter 每日情报（只存标题/链接/日期+短摘要）。"""
    from .open_sources import parse_feed_entries, parse_producthunt_atom
    deadline = time.monotonic() + budget_seconds
    items, failures = [], []
    try:
        result = call_fetcher(
            fetcher, "https://www.producthunt.com/feed?category=artificial-intelligence",
            allowed_hosts=["www.producthunt.com", "producthunt.com"],
            timeout=min(15.0, max(1.0, deadline - time.monotonic())))
        for item in parse_producthunt_atom(result.text, source_id="ai-news"):
            item["signalTopic"] = "AI变现"
            items.append(ai_item(item, "product"))
    except Exception as error:
        failures.append(f"Product Hunt AI：{error}")
    for name, url in AI_NEWS_FEEDS:
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            failures.append("AI 情报采集超预算，其余跳过")
            break
        host = urllib.parse.urlsplit(url).hostname
        try:
            result = call_fetcher(fetcher, url, allowed_hosts=[host],
                                  timeout=min(15.0, remaining))
            for entry in parse_feed_entries(result.text)[:20]:
                link = safe_url(entry["link"])
                if not link:
                    continue
                items.append(ai_item(signal_item(
                    "ai-news", link, entry["title"], entry["author"] or name,
                    f"{name} 每日 AI 情报（只存标题/链接/日期，回链原文）。"
                    + (entry["summary"][:300] if entry["summary"] else ""),
                    name, "AI变现", link, timestamp(entry["published"])), "news"))
        except Exception as error:
            failures.append(f"{name}：{error}")
    if not items:
        raise SourceError(
            f"AI 情报采集全部失败，保留上次快照。{'；'.join(failures[:3])}")
    deduped = {item["id"]: item for item in items}
    ordered = sorted(deduped.values(),
                     key=lambda it: str(it.get("publishedAt") or ""), reverse=True)
    return {"items": ordered[:300], "complete": not failures,
            "totalAvailable": None, "failures": failures}


DEALS_AI_COLLECTORS = {
    "xianbao-deals": collect_xianbao,
    "deal-feeds": collect_deal_feeds,
    "ai-github": collect_ai_github,
    "huggingface-ai": collect_huggingface,
    "ai-news": collect_ai_news,
}

DEALS_AI_SOURCES = [
    {"id": "xianbao-deals", "name": "线报酷薅羊毛",
     "url": "https://new.xianbao.fun/docs/api.html",
     "docs": "https://new.xianbao.fun/docs/api.html",
     "intervalMs": 3600000, "kind": "signals",
     "scope": "官方开放 API：葫芦侠三楼/赚客吧/微博/豆瓣/酷安/免费赚钱中心等频道"
              "+值得买流+一小时榜+生活优惠，只存标题/价格/链接/日期/来源，过期下架",
     "attribution": "保留频道、作者与线报原文链接；价格与活动规则以原文/商家为准。"},
    {"id": "deal-feeds", "name": "好价/限免 Feed",
     "url": "https://www.smzdm.com/rss", "docs": "https://www.smzdm.com/dingyue",
     "intervalMs": 3600000, "kind": "signals",
     "scope": "什么值得买官方 RSS、DealNews 官方 RSS（结构化价格/截止）、"
              "Slickdeals 免费关键词、SharewareOnSale/Giveaway 限免",
     "attribution": "保留来源与原文链接，事实元数据聚合，价格截止以原文为准。"},
    {"id": "ai-github", "name": "GitHub AI 变现项目",
     "url": "https://api.github.com/search/repositories",
     "docs": "https://docs.github.com/rest/search",
     "intervalMs": 6 * 3600000, "kind": "signals",
     "scope": "Search API 8 组 AI 变现查询：ai-agent/ai-tools/prompt/自动化/副业合集",
     "attribution": "保留仓库全名与 GitHub 原链接，star 不代表收入。"},
    {"id": "huggingface-ai", "name": "Hugging Face 热榜",
     "url": "https://huggingface.co/api/spaces",
     "docs": "https://huggingface.co/docs/hub/api",
     "intervalMs": 6 * 3600000, "kind": "signals",
     "scope": "Hub API models/spaces trending（免 token），可复刻应用原型参考",
     "attribution": "保留作者与 HF 原页链接，复刻商用先核对许可。"},
    {"id": "ai-news", "name": "AI 新产品与每日情报",
     "url": "https://www.producthunt.com/feed?category=artificial-intelligence",
     "docs": "https://www.producthunt.com/",
     "intervalMs": 6 * 3600000, "kind": "signals",
     "scope": "Product Hunt AI Atom feed + The Rundown/Ben's Bites/TLDR AI/量子位 RSS",
     "attribution": "保留产品/作者与原文链接，只存标题链接日期与短摘要。"},
]
