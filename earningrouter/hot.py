"""v0.13 热点层：10 分钟级轻量热点榜 + 实时流（docs/hot.json）。

与每小时全量 build-data 分工：全量负责职位/项目库/归档的完整采集与加工；
热点层只做「种子快照打分 + 快源增量」，目标 2 分钟内产出，供前端热点榜/
实时流高频刷新。快源全部复用现有采集函数但限量限时、并行执行，严格总
预算（默认 100 秒）；任一快源失败/超时只降级为种子条目，绝不报错、
绝不清空已有热点。

热度分（0–100，纯函数可测）：
- 新近 40 分：48 小时半衰期指数衰减（刚发布 40，48h 后 20，96h 后 10）；
- 来源权重 0–15：X 精选/HN/PH/GitHub/Telegram/YouTube/RSSHub 等分档；
- 搞钱相关 0–30：money.py 关键词命中数（边际递减），无搞钱相关的新帖
  不应压过稍旧的搞钱帖；
- 证据档 0–15：verified > author-claimed > unverified > 无证据字段。
热点榜另设单平台上限（默认 15/50）：HN 等高频源不独占榜单，
保证 X/PH/GitHub/Telegram 等平台都有露出；条目不足时自动放宽填满。
"""
from __future__ import annotations

import json
import re
import os
import threading
import time
from pathlib import Path

from .http_client import (ConditionalCache, SourceError, SourceHealth,
                          collect_parallel)
from .money import money_keywords
from .progress import log
from .textutil import iso_now, parse_iso_ms

ROOT = Path(__file__).resolve().parent.parent
INTERVAL_MINUTES = 10
TOP_N = 50
STREAM_N = 100
DISCOVERED_N = 200
DOMESTIC_TARGET = 1000
DEFAULT_BUDGET_SECONDS = 300.0  # v0.16 发现轮次：国内≥1000条并行采集
HALF_LIFE_HOURS = 48.0
# 新鲜度 SLA（v0.17）：热点快源 ≤10 分钟、职位 ≤1 小时（职位由全量
# 构建每小时轮次保障，此处输出目标与各源实测供前端展示）。
SLA_TARGETS = {"hotMinutes": 10, "jobsHours": 1}
FAST_SOURCE_INTERVALS = {
    "Hacker News 最新": 10, "Product Hunt 新品": 10, "GitHub 新项目": 10,
    "GitHub Trending": 10, "DEV Community": 10, "Telegram 最新": 10,
    "YouTube 最新": 10, "RSSHub 快路由": 10, "国内快源合计（10分钟）": 10,
    "线报酷羊毛（10分钟）": 10,
}
# 条件请求缓存（进程内；HOT_HTTP_CACHE_PATH 给出时落盘跨轮复用）
_HTTP_CACHE = ConditionalCache(os.environ.get("HOT_HTTP_CACHE_PATH") or None)
NOTE = ("GitHub Actions cron 为尽力而为：*/10 计划可能延迟数分钟、甚至被跳过"
        "（平台高负载/仓库不活跃时），实际更新时间以 generatedAt 为准；"
        "快源采集失败时保留种子快照条目，不清空热点。")

# 来源权重（按 platform 分档；X 为人工精选故最高，RSSHub 为转发聚合故偏低）
SOURCE_WEIGHTS = {
    "x": 15.0, "twitter": 15.0,
    "hacker news": 14.0, "hn": 14.0,
    "product hunt": 13.0,
    "github": 12.0, "indie hackers": 12.0, "ezindie周刊": 12.0,
    "telegram": 11.0, "starter story": 11.0,
    "youtube": 10.0, "b站": 10.0, "bilibili": 10.0, "知乎": 10.0,
    "小红书": 10.0, "抖音": 10.0, "微博": 10.0, "即刻": 10.0,
    "微信公众号": 10.0, "discord": 10.0,
    "reddit": 9.0, "v2ex": 9.0,
    "博客": 8.0, "rsshub": 8.0,
}
# platform 缺失/未知时按 sourceId 前缀兜底
_SOURCE_ID_WEIGHTS = {
    "hn-signals": 14.0, "producthunt-signals": 13.0, "github-signals": 12.0,
    "telegram-signals": 11.0, "youtube-signals": 10.0, "rsshub-signals": 8.0,
}
DEFAULT_SOURCE_WEIGHT = 6.0
EVIDENCE_SCORES = {"verified": 15.0, "author-claimed": 9.0, "unverified": 3.0}
_MONEY_SCORES = (0.0, 15.0, 22.0, 27.0, 30.0)  # 命中 0/1/2/3/>=4 个关键词


class HotError(RuntimeError):
    """种子与快源都无条目时抛出：不写空 hot.json，保留旧热点。"""


# ------------------------------------------------------------------ 热度分
def recency_score(published_at, now_ms: float) -> float:
    """新近分：40 * 0.5^(年龄小时/48)；未来时间按刚发布计，无时间 0 分。"""
    published_ms = parse_iso_ms(published_at)
    if published_ms is None:
        return 0.0
    age_hours = max(0.0, (now_ms - published_ms) / 3_600_000)
    return 40.0 * 0.5 ** (age_hours / HALF_LIFE_HOURS)


def source_weight(item: dict) -> float:
    platform = str(item.get("signalPlatform") or item.get("platform") or "").strip().lower()
    if platform in SOURCE_WEIGHTS:
        return SOURCE_WEIGHTS[platform]
    return _SOURCE_ID_WEIGHTS.get(str(item.get("sourceId") or ""), DEFAULT_SOURCE_WEIGHT)


def item_money_keywords(item: dict) -> list:
    existing = item.get("moneyKeywords")
    if isinstance(existing, list):
        # 采集/加工阶段已按全文标注（空列表=确无命中），直接采信不再重算
        return [str(k) for k in existing]
    text = " ".join(str(item.get(field) or "") for field in
                    ("title", "subtitle", "descriptionExcerpt", "description"))
    return money_keywords(text)


def money_score(item: dict) -> float:
    return _MONEY_SCORES[min(len(item_money_keywords(item)), 4)]


def item_evidence(item: dict):
    tier = item.get("evidence") or item.get("revenueEvidence")
    return tier if tier in EVIDENCE_SCORES else None


def evidence_score(item: dict) -> float:
    return EVIDENCE_SCORES.get(item_evidence(item) or "", 0.0)


def hot_score(item: dict, now_ms: float) -> float:
    """热度分 0–100（保留一位小数）。纯函数：同输入同输出。"""
    total = (recency_score(item.get("publishedAt"), now_ms)
             + source_weight(item) + money_score(item) + evidence_score(item))
    return round(min(100.0, total), 1)


# ------------------------------------------------------------------ 条目整理
def _item_url(item: dict) -> str:
    source = item.get("source") or {}
    return str(source.get("url") or item.get("url") or "")


def _summary_fields(item: dict) -> dict:
    """双语总结字段（已有则透传，缺失规则生成；method 改名防冲突）。"""
    if item.get("summaryZh") and item.get("summaryEn"):
        keys = ("summaryZh", "summaryEn", "howToZh", "howToEn", "trackZh",
                "trackEn", "insightZh", "insightEn", "suitableZh",
                "suitableEn", "risksZh", "risksEn", "contentBasis")
        out = {k: item[k] for k in keys if item.get(k)}
        out["summaryMethod"] = item.get("summaryMethod") or item.get("method") or "rule"
        return out
    try:
        from .summarize import bilingual_summary
        summary = bilingual_summary(item)
    except Exception:
        return {}
    summary = dict(summary)
    summary["summaryMethod"] = summary.pop("method", "rule")
    return summary


def light_item(item: dict, score: float) -> dict:
    """hot.json 轻量条目：只留前端热点榜/实时流需要的字段。

    fetchedAt 为本轮抓取时间戳（种子条目沿用快照抓取时间，增量条目
    为本轮采集时刻），供前端展示数据新鲜度。
    """
    return {
        "id": str(item.get("id") or ""),
        "title": str(item.get("title") or ""),
        "url": _item_url(item),
        "platform": str(item.get("signalPlatform") or item.get("platform") or ""),
        "kind": str(item.get("kind") or ""),
        "publishedAt": item.get("publishedAt") or None,
        # 每条带抓取时间戳：增量条目为本轮采集时刻，种子信号沿用
        # 快照 fetchedAt，项目卡回退其核验时间 verifiedAt/firstSeen
        "fetchedAt": (item.get("fetchedAt") or item.get("verifiedAt")
                      or item.get("firstSeen") or None),
        "score": score,
        "moneyKeywords": item_money_keywords(item),
        "evidence": item_evidence(item),
        "author": str(item.get("author") or item.get("company")
                      or item.get("subtitle") or ""),
        "domestic": bool(item.get("domestic")),
        **_summary_fields(item),
    }


# ------------------------------------------------------------------ 发现漏斗
def _seed_keys(seed_items: list) -> tuple[set, set]:
    """种子 id/url 集合（去重后新增的判定基准）。"""
    ids, urls = set(), set()
    for item in seed_items or []:
        if item.get("id"):
            ids.add(str(item["id"]))
        url = _item_url(item)
        if url:
            urls.add(url.split("?")[0].rstrip("/").lower())
    return ids, urls


def _is_new(item: dict, seed_ids: set, seed_urls: set) -> bool:
    if str(item.get("id") or "") in seed_ids:
        return False
    url = _item_url(item).split("?")[0].rstrip("/").lower()
    return not url or url not in seed_urls


def funnel_counts(fresh_items: list, seed_items: list, now_ms: float,
                  ranked_ids: set | None = None) -> dict:
    """发现漏斗四段计数：采集量 → 搞钱命中 → 去重后新增 → 入榜。

    - collected：本轮快源+国内增量原始条数；
    - moneyHit：命中搞钱关键词或羊毛频道者；
    - dedupedNew：搞钱命中经 id/url/标题去重且不在种子快照中的新增；
    - ranked：dedupedNew 中进入热点榜/实时流/新发现榜者（ranked_ids
      给出时统计，否则与 dedupedNew 同口径并标注 rankedBasis）。
    """
    seed_ids, seed_urls = _seed_keys(seed_items)
    money_items = [it for it in fresh_items
                   if item_money_keywords(it) or it.get("dealChannel")]
    deduped = _dedupe(money_items, now_ms)
    new_items = [item for _score, item in deduped
                 if _is_new(item, seed_ids, seed_urls)]
    if ranked_ids is None:
        ranked = len(new_items)
        basis = "dedupedNew（未提供榜单集合时同口径）"
    else:
        ranked = sum(1 for item in new_items
                     if str(item.get("id") or "") in ranked_ids)
        basis = "top/stream/discovered 榜单 id 集合"
    return {
        "collected": len(fresh_items),
        "moneyHit": len(money_items),
        "dedupedNew": len(new_items),
        "ranked": ranked,
        "rankedBasis": basis,
        "moneyHitRate": round(len(money_items) / max(1, len(fresh_items)), 4),
        "newRate": round(len(new_items) / max(1, len(money_items)), 4),
    }, new_items


# 职位帖混入项目/信号池（如博客 feed 的 "Senior Revenue Accountant"）：
# 热点榜剔除明显招聘标题，避免 revenue 等词把职位帖顶上榜。
_JOB_TITLE_RE = re.compile(
    r"\b(accountant|bookkeeper|hiring|job opening|we are hiring|now hiring|"
    r"apply now|full[- ]time (role|position)|part[- ]time (role|position))\b"
    r"|招聘|职位空缺|诚聘", re.I)


def _dedupe(items: list, now_ms: float) -> list:
    """按 id 与 url 去重（快源信号与种子项目卡常指向同一原帖）。

    同 url 优先保留项目卡（有证据档/编辑加工），其次热度分高者。
    返回 [(score, item)]。
    """
    best = {}
    for item in items:
        if not isinstance(item, dict) or item.get("kind") not in ("project", "signal"):
            continue
        if not item.get("id") or not item.get("title") or not _item_url(item):
            continue
        if _JOB_TITLE_RE.search(str(item["title"])):
            continue
        score = hot_score(item, now_ms)
        url_key = _item_url(item).split("?")[0].rstrip("/").lower()
        title_key = re.sub(r"[^0-9a-z\u4e00-\u9fff]+", "",
                           str(item["title"]).lower())[:80]
        rank = (1 if item["kind"] == "project" else 0, score)
        # 同帖不同URL参数/转载同标题都算重复（Top4/5同帖问题）
        keys = [k for k in (url_key, f"t:{title_key}" if len(title_key) >= 12 else "") if k]
        if any(k in best and best[k][0] >= rank for k in keys):
            continue
        for k in keys:
            best[k] = (rank, score, item)
    return [(score, item) for _rank, score, item in {id(v[2]): v for v in best.values()}.values()]


PLATFORM_CAP = 15  # 热点榜单平台上限（50 榜），防高频源独占


def rank_hot(items: list, now_ms: float, top_n: int = TOP_N,
             stream_n: int = STREAM_N,
             platform_cap: int = PLATFORM_CAP) -> tuple:
    """从项目/信号条目选热点榜 Top（热度分降序）与实时流（发布时间降序）。

    热点榜单平台最多 platform_cap 条（按比例随 top_n 缩放），
    候选不足填满时放宽上限按分数补齐；实时流不设上限，纯按最新。
    """
    scored = _dedupe(items, now_ms)
    by_score = sorted(
        scored,
        key=lambda pair: (pair[0], parse_iso_ms(pair[1].get("publishedAt")) or 0),
        reverse=True)
    cap = max(1, round(platform_cap * top_n / TOP_N)) if platform_cap else top_n
    picked, deferred, per_platform = [], [], {}
    for score, item in by_score:
        platform = str(item.get("signalPlatform") or item.get("platform") or "")
        if per_platform.get(platform, 0) >= cap:
            deferred.append((score, item))
            continue
        per_platform[platform] = per_platform.get(platform, 0) + 1
        picked.append((score, item))
        if len(picked) >= top_n:
            break
    if len(picked) < top_n:  # 平台太少填不满：按分数补齐
        picked.extend(deferred[:top_n - len(picked)])
        picked.sort(key=lambda pair: pair[0], reverse=True)
    top = [light_item(item, score) for score, item in picked[:top_n]]
    dated = [(score, item) for score, item in scored
             if parse_iso_ms(item.get("publishedAt")) is not None]
    by_time = sorted(
        dated,
        key=lambda pair: (parse_iso_ms(pair[1].get("publishedAt")), pair[0]),
        reverse=True)
    stream = [light_item(item, score) for score, item in by_time[:stream_n]]
    return top, stream


# ------------------------------------------------------------------ 种子读取
def load_seed_items(seed_path) -> list:
    """读现有 data.json 索引（项目卡）+ 信号分片，作为热点种子条目。

    职位/归档分片不进热点层；种子缺失/损坏返回 []（由快源兜底，不报错）。
    """
    seed = Path(seed_path)
    if not seed.exists():
        return []
    try:
        index = json.loads(seed.read_text("utf-8"))
    except (ValueError, OSError):
        return []
    items = [it for it in index.get("items") or []
             if isinstance(it, dict) and it.get("kind") in ("project", "signal")]
    shard_files = [shard.get("file") for shard in index.get("shards") or []
                   if isinstance(shard, dict) and shard.get("kind") == "signal"]
    if not shard_files:  # 旧快照无分片清单时按约定路径兜底
        shard_files = [f"shards/{p.name}"
                       for p in sorted((seed.parent / "shards").glob("signal-*.json"))]
    for name in shard_files:
        shard_path = seed.parent / str(name)
        if not shard_path.exists():
            continue
        try:
            payload = json.loads(shard_path.read_text("utf-8"))
        except (ValueError, OSError):
            continue
        items.extend(it for it in payload.get("items") or []
                     if isinstance(it, dict) and it.get("kind") == "signal")
    return items


# ------------------------------------------------------------------ 快源增量
def _newest(items: list, cap: int) -> list:
    return sorted(items or [],
                  key=lambda it: parse_iso_ms(it.get("publishedAt")) or 0,
                  reverse=True)[:cap]


def _light_signals(source_id: str, deadline: float, per_round: int = 14) -> list:
    """Telegram/YouTube 热点轻量采集：按 10 分钟槽轮换频道子集，
    每频道只取最新 1 页（全量 collect_signals 深翻 5 页曾超 35s
    预算被整源丢弃）。硬截止内并行收集，慢频道记失败不拖死整源。
    """
    from .http_client import call_fetcher, request
    from .rotation import rotate_slice
    from .signals import (TELEGRAM_CHANNELS, YOUTUBE_CHANNELS,
                          parse_telegram_preview, parse_youtube_rss)

    channels = (YOUTUBE_CHANNELS if source_id == "youtube-signals"
                else TELEGRAM_CHANNELS)
    channels, _info = rotate_slice(channels, per_round, label=source_id,
                                   slot=int(time.time() // 600))

    def fetch(channel):
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            raise SourceError("超总预算，频道跳过")
        if source_id == "youtube-signals":
            import urllib.parse as _up
            url = ("https://www.youtube.com/feeds/videos.xml?channel_id="
                   + _up.quote(channel["channelId"]))
            result = call_fetcher(request, url,
                                  allowed_hosts=["www.youtube.com", "youtube.com"],
                                  timeout=min(10.0, remaining), retries=1)
            return parse_youtube_rss(result.text, channel)[:15]
        import urllib.parse as _up
        url = f"https://t.me/s/{_up.quote(channel['username'])}"
        result = call_fetcher(request, url, allowed_hosts=["t.me"],
                              timeout=min(10.0, remaining), retries=1)
        return parse_telegram_preview(result.text, channel)[-30:]

    results, failures = collect_parallel(
        [(channel.get("name") or "channel",
          (lambda channel=channel: fetch(channel))) for channel in channels],
        deadline, max_workers=4)
    items = [item for batch in results.values() for item in batch]
    if not items and failures:
        raise SourceError(f"轻量信号采集全部失败：{'；'.join(failures[:3])}")
    return items


def _default_collectors(budget_seconds: float) -> list:
    """快源规格：(名称, 无参采集函数, 单源超时秒)。复用现有采集但限量限时。

    v0.17：全部快源改轻量模式（HN/GitHub light、TG/YT 频道轮换单页、
    PH 条件请求），内部硬截止 <= 单源超时，避免旧版「超预算返回被
    外层整源丢弃」的 discovered 卡点；新增 GitHub Trending 与
    DEV Community 两个快源。
    """
    from .open_sources import (collect_devto, collect_github,
                               collect_github_trending, collect_hn,
                               collect_producthunt, collect_rsshub,
                               load_rsshub_routes)
    from .rotation import rotate_slice

    def capped(timeout):
        return max(1.0, min(timeout, budget_seconds))

    def deadline_for(timeout):
        return time.monotonic() + capped(timeout)

    specs = [
        ("Hacker News 最新",
         lambda: _newest(collect_hn({"id": "hn-signals"},
                                    budget_seconds=capped(30),
                                    light=True)["items"], 120), 30.0),
        ("Product Hunt 新品",
         lambda: _newest(collect_producthunt(
             {"id": "producthunt-signals"}, cache=_HTTP_CACHE,
             budget_seconds=capped(25))["items"], 50), 25.0),
        ("GitHub 新项目",
         lambda: _newest(collect_github({"id": "github-signals"},
                                        budget_seconds=capped(30),
                                        light=True)["items"], 80), 30.0),
        ("GitHub Trending",
         lambda: _newest(collect_github_trending(
             {"id": "github-trending-signals"}, budget_seconds=capped(35),
             cache=_HTTP_CACHE)["items"], 60), 35.0),
        ("DEV Community",
         lambda: _newest(collect_devto(
             {"id": "devto-signals"}, budget_seconds=capped(40),
             cache=_HTTP_CACHE)["items"], 80), 40.0),
        ("Telegram 最新",
         lambda: _newest(_light_signals("telegram-signals",
                                        deadline_for(35)), 80), 35.0),
        ("YouTube 最新",
         lambda: _newest(_light_signals("youtube-signals",
                                        deadline_for(35)), 80), 35.0),
    ]
    if os.environ.get("RSSHUB_BASE_URL"):
        # 快路由：每 10 分钟轮换 10 条（128 条路由约 2 小时覆盖一轮）
        routes, _info = rotate_slice(load_rsshub_routes(), 10,
                                     slot=int(time.time() // 600))
        specs.append((
            "RSSHub 快路由",
            lambda: _newest(collect_rsshub({"id": "rsshub-signals"}, routes=routes,
                                           budget_seconds=capped(45))["items"], 60),
            45.0))
    else:
        specs.append(("RSSHub 快路由", None, 0.0))  # 未配置 -> skipped
    return specs


LATE_GRACE_SECONDS = 5.0  # 单源超时后宽限：总截止内返回的结果仍采纳


def _run_collectors(specs: list, budget_seconds: float,
                    health: SourceHealth | None = None,
                    now_iso: str | None = None) -> tuple:
    """并行跑快源，严格总预算：到期未完成的源记 timeout 并放弃（守护线程）。

    返回 (增量条目, sources 状态列表, 逐源条目)。单源超时后
    LATE_GRACE_SECONDS 内且未越总截止的结果仍采纳（旧版 0.5s 硬切
    把慢 1 秒的整源结果丢弃）；逐源结果记入健康台账（失败计数/
    退避/延迟），冷却中源跳过并标注 backoff。
    """
    deadline = time.monotonic() + max(0.05, budget_seconds)
    results = {}
    starts = {}

    def worker(name, fn):
        try:
            results[name] = ("ok", fn() or [], time.monotonic())
        except Exception as error:  # 快源失败降级，不阻断热点生成
            results[name] = ("error", error, time.monotonic())

    threads = {}
    for name, fn, _timeout in specs:
        if fn is None:
            results[name] = ("skipped", [], time.monotonic())
            continue
        if health is not None and health.should_skip(name):
            results[name] = ("backoff", [], time.monotonic())
            continue
        starts[name] = time.monotonic()
        thread = threading.Thread(target=worker, args=(name, fn), daemon=True,
                                  name=f"hot-{name}")
        threads[name] = thread
        thread.start()
    for name, _fn, timeout in specs:
        thread = threads.get(name)
        if thread is None:
            continue
        # 单源截止 = 启动时刻 + 单源超时 + 宽限，且不越过总预算截止
        join_until = min(deadline,
                         starts[name] + max(0.05, timeout) + LATE_GRACE_SECONDS)
        thread.join(max(0.0, join_until - time.monotonic()))

    items, sources, per_source = [], [], {}
    for name, _fn, _timeout in specs:
        status, payload, finished = results.get(name, ("timeout", [], None))
        if status in ("ok", "error") and finished is not None and \
                finished - starts[name] > _timeout + LATE_GRACE_SECONDS:
            status = "timeout"  # 超宽限才返回的结果不采纳
        if status == "timeout":
            ms = int(max(0.0, min(deadline, starts.get(name, deadline)
                                  + max(0.05, _timeout)) - starts.get(name, deadline)) * 1000)
            sources.append({"name": name, "status": "timeout", "count": 0, "ms": ms})
            per_source[name] = []
            if health is not None:
                health.record(name, False, latency_ms=ms, timeout=True,
                              error=f"超时（>{_timeout:.0f}s）", now_iso=now_iso)
            log(f"热点快源 {name} 超时（>{_timeout:.0f}s/总预算），保留种子条目")
        elif status == "error":
            ms = int((finished - starts[name]) * 1000)
            sources.append({"name": name, "status": "error", "count": 0, "ms": ms})
            per_source[name] = []
            if health is not None:
                health.record(name, False, latency_ms=ms, error=payload,
                              now_iso=now_iso)
            log(f"热点快源 {name} 失败（{ms}ms）：{payload}；保留种子条目")
        elif status == "skipped":
            sources.append({"name": name, "status": "skipped", "count": 0, "ms": 0})
            per_source[name] = []
            log(f"热点快源 {name} 未配置，跳过")
        elif status == "backoff":
            sources.append({"name": name, "status": "backoff", "count": 0, "ms": 0})
            per_source[name] = []
            log(f"热点快源 {name} 连续失败退避冷却中，本轮跳过（保留种子条目）")
        else:
            ms = int((finished - starts[name]) * 1000)
            items.extend(payload)
            per_source[name] = list(payload)
            sources.append({"name": name, "status": "ok",
                            "count": len(payload), "ms": ms})
            if health is not None:
                health.record(name, True, latency_ms=ms, now_iso=now_iso)
            log(f"热点快源 {name} 完成：{len(payload)} 条，耗时 {ms}ms")
    return items, sources, per_source


# ------------------------------------------------------------------ 羊毛轻量刷新
DEALS_N = 60


def light_deal(item: dict) -> dict:
    """hot.json 羊毛轻量条目：标题/价格/频道/分类/时效/原文链接。"""
    return {
        "id": str(item.get("id") or ""),
        "title": str(item.get("title") or ""),
        "url": _item_url(item),
        "platform": str(item.get("platform") or ""),
        "channel": str(item.get("dealChannel") or ""),
        "category": str(item.get("dealCategory") or ""),
        "priceText": str(item.get("dealPriceText") or ""),
        "price": item.get("dealPrice"),
        "currency": str(item.get("dealCurrency") or ""),
        "mall": str(item.get("dealMall") or ""),
        "author": str(item.get("company") or item.get("subtitle") or ""),
        "publishedAt": item.get("publishedAt") or None,
        "expiresAt": item.get("expiresAt") or None,
        "expiryEstimated": bool(item.get("dealExpiryEstimated")),
    }


def _is_deal(item: dict) -> bool:
    return bool(item.get("dealChannel"))


def _fresh_deals(items: list, now_ms: float) -> list:
    """未过期羊毛按发布时间倒序（过期自动下架，不进 hot.json）。"""
    fresh = []
    for item in items or []:
        if not isinstance(item, dict) or not _is_deal(item):
            continue
        expires_ms = parse_iso_ms(item.get("expiresAt"))
        if expires_ms is not None and expires_ms <= now_ms:
            continue
        if not item.get("title") or not _item_url(item):
            continue
        fresh.append(item)
    fresh.sort(key=lambda it: parse_iso_ms(it.get("publishedAt")) or 0,
               reverse=True)
    return [light_deal(it) for it in fresh[:DEALS_N]]


def _default_deal_collector(budget_seconds: float):
    from .deals_ai import collect_xianbao_light
    return lambda: collect_xianbao_light(
        budget_seconds=max(5.0, min(35.0, budget_seconds)))


# ------------------------------------------------------------------ 生成入口
def build_hot(out_path=None, seed_path=None,
              budget_seconds: float = DEFAULT_BUDGET_SECONDS,
              collectors=None, now_ms: float | None = None,
              deal_collector=None, domestic_collector=None) -> dict:
    """生成 hot.json：种子打分 + 快源增量合并，校验后原子写出。

    collectors 可注入 [(名称, 函数, 超时秒)] 供测试；None 用真实快源，
    [] 表示只用种子。种子与快源都无条目时抛 HotError 且不覆盖旧文件。
    返回 {payload, out, written, elapsedSeconds, seedCount, freshCount}。
    """
    started = time.monotonic()
    global_deadline = started + max(0.05, float(budget_seconds))
    out = Path(out_path) if out_path else ROOT / "docs" / "hot.json"
    seed = Path(seed_path) if seed_path else ROOT / "docs" / "data.json"
    now = now_ms if now_ms is not None else time.time() * 1000
    now_iso = iso_now(now)

    # 健康台账跨轮延续：读上一轮 hot.json 的 freshness 恢复计数/退避
    previous_health = {}
    if out.exists():
        try:
            previous = json.loads(out.read_text("utf-8"))
            for entry in (previous.get("freshness") or {}).get("sources") or []:
                if isinstance(entry, dict) and entry.get("name"):
                    previous_health[entry["name"]] = entry
        except (ValueError, OSError):
            previous_health = {}
    health = SourceHealth(previous_health)

    seed_started = time.monotonic()
    seed_items = load_seed_items(seed)
    seed_ms = int((time.monotonic() - seed_started) * 1000)
    log(f"热点种子 {len(seed_items)} 条（{seed}，{seed_ms}ms），"
        f"快源总预算 {budget_seconds:.0f}s")
    health.record("种子快照", bool(seed_items), latency_ms=seed_ms,
                  error=None if seed_items else "种子缺失", now_iso=now_iso)
    seed_ids, seed_urls = _seed_keys(seed_items)

    specs = _default_collectors(budget_seconds) if collectors is None else collectors
    # v0.16 国内快源并行：目标每轮国内≥1000条，与快源同轮并行。
    # 羊毛优先取国内组线报酷条目（避免与轻量羊毛重复请求同源争用），
    # 国内无羊毛时才跑轻量羊毛刷新兜底。
    domestic_fn = domestic_collector
    if domestic_fn is None and collectors is None:
        try:
            from .domestic_fast import collect_domestic_fast
            # 预算在调用时按全局剩余计算（国内组在海外快源之后运行）
            domestic_fn = lambda: collect_domestic_fast(  # noqa: E731
                budget_seconds=max(30.0, min(
                    240.0, global_deadline - time.monotonic())))
        except Exception:
            domestic_fn = None
    # 先跑海外快源、再跑国内组（v0.17 串行分相）：两组并行时国内
    # ~200 请求挤占全局并发闸门，海外小请求排队超时整源归零
    # （本地实测：并行时 HN/PH/GitHub/TG/YT 全 error，串行后恢复）。
    # 海外快源无争用时约 30s 内完成，国内用剩余预算，总时长可控。
    remaining_budget = max(0.05, global_deadline - time.monotonic())
    fresh_items, sources, per_source = _run_collectors(
        specs, remaining_budget, health=health, now_iso=now_iso)
    domestic_box = {}
    if domestic_fn:
        d_started = time.monotonic()
        try:
            result = domestic_fn()
            if isinstance(result, tuple):
                domestic_box["items"], domestic_box["sources"] = result
            else:
                domestic_box["items"] = result or []
                domestic_box["sources"] = []
            domestic_box["status"] = "ok"
        except Exception as error:
            domestic_box["items"] = []
            domestic_box["sources"] = []
            domestic_box["status"] = "error"
            domestic_box["error"] = error
        domestic_box["ms"] = int((time.monotonic() - d_started) * 1000)
    domestic_items = domestic_box.get("items") or []
    for _it in domestic_items:
        if isinstance(_it, dict):
            _it.setdefault("domestic", True)
    domestic_status = domestic_box.get("status") or ("timeout" if domestic_fn else "skipped")
    health.record("国内快源合计（10分钟）", domestic_status == "ok",
                  latency_ms=domestic_box.get("ms", 0),
                  error=domestic_box.get("error") or (
                      "超时" if domestic_status == "timeout" else None),
                  timeout=domestic_status == "timeout", now_iso=now_iso)
    for _src in domestic_box.get("sources") or []:
        if isinstance(_src, dict) and _src.get("name"):
            name = f"国内·{_src['name']}"
            sources.append({"name": name,
                            "status": _src.get("status") or "ok",
                            "count": int(_src.get("count") or 0),
                            "uniqueCount": int(_src.get("uniqueCount") or 0),
                            "moneyHit": int(_src.get("moneyHit") or 0),
                            "failureCount": int(_src.get("failureCount") or 0),
                            "ms": int(_src.get("ms") or 0)})
            health.record(name, (_src.get("status") or "ok") == "ok",
                          latency_ms=int(_src.get("ms") or 0),
                          error=("；".join(_src.get("failures") or []) or None),
                          timeout=_src.get("status") == "timeout",
                          now_iso=now_iso)
    sources.append({"name": "国内快源合计（10分钟）", "status": domestic_status,
                    "count": len(domestic_items),
                    "ms": domestic_box.get("ms", 0)})
    if domestic_status == "error":
        log(f"国内快源失败：{domestic_box.get('error')}（保留种子/快源）")
    log(f"本轮国内采集 {len(domestic_items)} 条（目标 ≥{DOMESTIC_TARGET}）")
    fresh_items = [*fresh_items, *domestic_items]
    # 逐源漏斗：快源逐源搞钱命中/新增（国内组已带 moneyHit，新增按种子判定）
    for entry in sources:
        batch = per_source.get(entry["name"])
        if batch is not None:
            entry["moneyHit"] = sum(
                1 for it in batch
                if item_money_keywords(it) or it.get("dealChannel"))
            entry["newCount"] = sum(
                1 for it in batch if _is_new(it, seed_ids, seed_urls))
    # 羊毛：国内条目优先，缺失时轻量刷新兜底，再降级种子
    deal_started = time.monotonic()
    deals = _fresh_deals(domestic_items, now)
    deal_status = "ok" if deals else "skipped"
    deal_error = None
    if not deals:
        deal_fn = (_default_deal_collector(budget_seconds)
                   if deal_collector is None else deal_collector)
        if deal_fn and global_deadline - time.monotonic() > 5.0:
            try:
                deal_items = deal_fn() or []
                deals = _fresh_deals(deal_items, now)
                deal_status = "ok" if deals else "error"
                if deals:
                    fresh_items = [*fresh_items, *deal_items]
            except Exception as error:
                deal_status = "error"
                deal_error = error
        elif deal_fn:
            deal_status = "timeout"
    if not deals:  # 种子快照未过期羊毛兜底
        deals = _fresh_deals(seed_items, now)
        if deals and deal_status != "ok":
            deal_status = "seed"
    deal_ms = int((time.monotonic() - deal_started) * 1000)
    sources.append({"name": "线报酷羊毛（10分钟）", "status": deal_status,
                    "count": len(deals), "ms": deal_ms})
    health.record("线报酷羊毛（10分钟）", deal_status in ("ok", "seed"),
                  latency_ms=deal_ms, error=deal_error,
                  timeout=deal_status == "timeout", now_iso=now_iso)
    if deal_status == "error":
        log(f"热点羊毛刷新失败：{deal_error}（降级种子羊毛 {len(deals)} 条）")
    sources.insert(0, {"name": "种子快照",
                       "status": "ok" if seed_items else "error",
                       "count": len(seed_items), "ms": seed_ms})
    # 抓取时间戳：增量条目统一打本轮时刻（已有 fetchedAt 不覆盖）
    for _it in fresh_items:
        if isinstance(_it, dict):
            _it.setdefault("fetchedAt", now_iso)

    top, stream = rank_hot([*seed_items, *fresh_items], now)
    # 本轮新发现：漏斗 dedupedNew（搞钱命中+去重+不在种子中）按热度取前
    funnel, new_items = funnel_counts(fresh_items, seed_items, now)
    _disc_scored = sorted(
        ((hot_score(item, now), item) for item in new_items),
        key=lambda pair: (pair[0],
                          parse_iso_ms(pair[1].get("publishedAt")) or 0),
        reverse=True)
    discovered = [light_item(item, score)
                  for score, item in _disc_scored[:DISCOVERED_N]]
    ranked_ids = ({str(it.get("id") or "") for it in top}
                  | {str(it.get("id") or "") for it in stream}
                  | {str(it.get("id") or "") for it in discovered})
    funnel["ranked"] = sum(1 for item in new_items
                           if str(item.get("id") or "") in ranked_ids)
    funnel["rankedBasis"] = "top/stream/discovered 榜单 id 集合"
    log(f"发现漏斗：采集 {funnel['collected']} → 搞钱命中 {funnel['moneyHit']}"
        f"（{funnel['moneyHitRate']:.1%}）→ 去重后新增 {funnel['dedupedNew']}"
        f" → 入榜 {funnel['ranked']}")
    _by_platform = {}
    for _it in domestic_items:
        if isinstance(_it, dict):
            _name = str(_it.get("signalPlatform") or _it.get("platform") or "国内")
            _by_platform[_name] = _by_platform.get(_name, 0) + 1
    if not top and not stream:
        raise HotError("种子与快源均无可用条目，未覆盖已有 hot.json（保留旧热点）")
    # 新鲜度 SLA：逐源上次成功/延迟分位/超时计数/退避状态
    health_snapshot = health.snapshot()
    freshness_sources = []
    for entry in sources:
        name = entry["name"]
        state = health_snapshot.get(name) or {}
        last_success_ms = parse_iso_ms(state.get("lastSuccessAt"))
        freshness_sources.append({
            "name": name, "status": entry["status"],
            "intervalMinutes": FAST_SOURCE_INTERVALS.get(name, INTERVAL_MINUTES),
            "lastSuccessAt": state.get("lastSuccessAt"),
            "lastAttemptAt": state.get("lastAttemptAt"),
            "attempts": state.get("attempts", 0),
            "successes": state.get("successes", 0),
            "failures": state.get("failures", 0),
            "timeouts": state.get("timeouts", 0),
            "consecutiveFailures": state.get("consecutiveFailures", 0),
            "latencyP50Ms": state.get("latencyP50Ms"),
            "latencyP95Ms": state.get("latencyP95Ms"),
            "latencySamples": state.get("latencySamples", 0),
            "backoffUntilMs": state.get("backoffUntilMs"),
            "staleMinutes": (round((now - last_success_ms) / 60000, 1)
                             if last_success_ms else None),
        })
    payload = {
        "generatedAt": now_iso,
        "intervalMinutes": INTERVAL_MINUTES,
        "note": NOTE,
        "top": top,
        "stream": stream,
        "deals": deals,
        "discovered": discovered,
        "funnel": funnel,
        "freshness": {
            "generatedAt": now_iso,
            "targets": SLA_TARGETS,
            "sources": freshness_sources,
            "httpCache": _HTTP_CACHE.snapshot_stats(),
        },
        "domestic": {"count": len(domestic_items),
                     "target": DOMESTIC_TARGET,
                     "byPlatform": dict(sorted(_by_platform.items(),
                                               key=lambda kv: -kv[1]))},
        "sources": sources,
    }
    serialized = json.dumps(payload, ensure_ascii=False, separators=(",", ":"))
    for needle in ("/home/", "earningrouter-favorites", "earningrouter-profile"):
        if needle in serialized:
            raise HotError(f"hot.json 校验失败：含不应公开的内容 {needle}")
    out.parent.mkdir(parents=True, exist_ok=True)
    tmp_out = out.with_name(f"{out.name}.tmp-{os.getpid()}")
    tmp_out.write_text(serialized + "\n", "utf-8")
    tmp_out.replace(out)
    elapsed = time.monotonic() - started
    log(f"hot.json 已生成：{out}（热点榜 {len(top)} · 实时流 {len(stream)} · "
        f"新发现 {len(discovered)} · 国内 {len(domestic_items)}/{DOMESTIC_TARGET} · "
        f"羊毛 {len(deals)} · 种子 {len(seed_items)} + 快源增量 {len(fresh_items)} · "
        f"总耗时 {elapsed:.1f}s）")
    _HTTP_CACHE.save()
    return {"payload": payload, "out": out, "written": True,
            "elapsedSeconds": elapsed, "seedCount": len(seed_items),
            "freshCount": len(fresh_items), "funnel": funnel}


def print_hot_report(result: dict) -> None:
    payload = result["payload"]
    print(f"热点已生成：{result['out']}（热点榜 {len(payload['top'])} · "
          f"实时流 {len(payload['stream'])} · 新发现 {len(payload.get('discovered') or [])} · "
          f"国内 {(payload.get('domestic') or {}).get('count', 0)}/"
          f"{(payload.get('domestic') or {}).get('target', 1000)} · "
          f"羊毛 {len(payload.get('deals') or [])} · "
          f"种子 {result['seedCount']} 条 + "
          f"快源增量 {result['freshCount']} 条 · 耗时 {result['elapsedSeconds']:.1f}s）")
    funnel = payload.get("funnel") or {}
    if funnel:
        print(f"发现漏斗：采集 {funnel.get('collected')} → 搞钱命中 "
              f"{funnel.get('moneyHit')} → 去重后新增 {funnel.get('dedupedNew')} "
              f"→ 入榜 {funnel.get('ranked')}")
    for source in payload["sources"]:
        extra = ""
        if source.get("moneyHit") is not None:
            extra = f" · 搞钱命中 {source['moneyHit']}"
        if source.get("newCount") is not None:
            extra += f" · 新增 {source['newCount']}"
        print(f"来源：{source['name']} · {source['status']} · "
              f"{source['count']} 条 · {source['ms']}ms{extra}")
