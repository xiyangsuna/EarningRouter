"""生成公网静态数据 docs/data.json + details.json + feed.xml。

与 Node 版 scripts/build-data.mjs 等价：同一采集栈、种子化旧快照保留
失败来源旧条目、职位源每轮刷新（冷却中不强制）、校验通过才原子写出。
"""
from __future__ import annotations

import hashlib
import json
import math
import os
import re
import tempfile
import time
from email.utils import format_datetime
from datetime import datetime, timezone
from pathlib import Path

from .connectors import content_hash
from .http_client import scrub_surrogates
from .discovery import REFERENCE_ITEMS, aggregate_discovery
from .enrich import STALE_JOB_DAYS, is_stale_job, job_age_days
from .evidence import dedupe_project_cards, project_title_core, author_key
from .platforms import PLATFORMS, SOURCES
from .progress import log
from .scheduler import Scheduler
from .store import Store
from .textutil import iso_now, js_len, js_slice, parse_iso_ms
from .weekly import build_weekly_html, select_weekly_top

ROOT = Path(__file__).resolve().parent.parent
DESCRIPTION_LIMIT = 800
ARCHIVED_LIMIT = 200000  # v0.15 历史累积上限20万
EXCERPT_LIMIT = 120
HEAD_PROJECT_LIMIT = 500
SHARD_SIZE = 5000  # 10万级分片：每片5000条懒加载
DETAIL_SHARDS = 8
# 重字段只进详情桶，不进索引/分片。与 Node 版 scripts/build-data.mjs
# DETAIL_FIELDS 逐字段一致（含 v0.17 瘦身新增的 stepSource 与收入备注：
# 仅详情页展示，证据分档/区间推导不依赖它们）。
_DETAIL_FIELDS = ["description", "steps", "settlement", "riskNote", "detail",
                  "summaryZh", "summaryEn", "howToZh", "howToEn", "trackZh",
                  "trackEn", "insightZh", "insightEn", "suitableZh",
                  "suitableEn", "risksZh", "risksEn", "summaryMethod",
                  "contentBasis", "stepSource", "revenueEvidenceNote",
                  "revenueBandNote"]
_SNAPSHOT_ONLY_FIELDS = ["availability", "sourceStatus", "firstSeen", "fetchedAt",
                         "changedAt", "descriptionTruncated"]
_FORBIDDEN = ["/home/", "earningrouter-profile", "earningrouter-tracking",
              "earningrouter-favorites", "earningrouter-presets"]

# 来源可信分层：官方API（平台/ATS 官方公开接口）/ 官方RSS（官方 feed）/
# 聚合API（第三方聚合服务接口）/ 精选人工（人工精选注册表/频道/入口）。
# 显式表优先，未登记来源按 scope 文案启发式兜底。
TRUST_TIERS = ("官方API", "官方RSS", "聚合API", "精选人工")
_TRUST_TIER_BY_SOURCE = {
    "himalayas": "官方API", "jobicy": "官方API", "remotive": "官方API",
    "arbeitnow": "官方API", "workingnomads": "官方API", "v2ex": "官方API",
    "themuse": "官方API", "ats-jobs": "官方API", "hn-signals": "官方API",
    "ai-github": "官方API", "github-signals": "官方API",
    "huggingface-ai": "官方API", "reddit-api-signals": "官方API",
    "youtube-api-signals": "官方API", "x-api-signals": "官方API",
    "weworkremotely": "官方RSS", "youtube-signals": "官方RSS",
    "reddit-signals": "官方RSS", "blog-feeds": "官方RSS",
    "job-feeds": "官方RSS", "deal-feeds": "官方RSS",
    "ai-news": "官方RSS", "producthunt-signals": "官方RSS",
    "remoteok": "聚合API", "xianbao-deals": "聚合API",
    "rsshub-signals": "聚合API",
    "telegram-signals": "精选人工", "ezindie-signals": "精选人工",
    "indiehackers-signals": "精选人工", "starterstory-signals": "精选人工",
}


def source_trust_tier(source: dict) -> str:
    tier = _TRUST_TIER_BY_SOURCE.get(source.get("id"))
    if tier:
        return tier
    if source.get("kind") == "platform" or str(source.get("id") or "").startswith("platform-"):
        return "精选人工"
    scope = f"{source.get('scope') or ''} {source.get('url') or ''}"
    if "RSS" in scope or "feed" in scope.lower() or "Atom" in scope:
        return "官方RSS"
    if "API" in scope:
        return "官方API"
    return "聚合API"


def _quality_stats(items, archived, stale_jobs, projects, sources, stats,
                   now_ms, project_duplicates_removed) -> dict:
    """数据质量报表数据（供文档/前端引用，口径见各字段名）。

    - dedupeRate：去重合并条数 / 去重前职位总数（同源+跨源合计）；
    - jobsOver60dActiveShare：活跃职位中发布超过 60 天占比（过期归档后）；
    - evidenceClaimedShare：项目卡中 verified+author-claimed 占比；
    - byTrustTier：各可信分层的来源数与活跃条目数。
    """
    from collections import Counter
    jobs = [it for it in items if it["kind"] == "job"]
    deduped_removed = stats.get("dedupedRemoved", 0)
    pre_dedupe_jobs = len(jobs) + len(stale_jobs) + deduped_removed
    same_source_merged = 0
    for it in jobs:
        per_source = Counter([it.get("sourceId")]
                             + [e.get("sourceId") for e in it.get("alsoSources") or []])
        same_source_merged += sum(n - 1 for n in per_source.values() if n > 1)
    over60_active = sum(1 for it in jobs
                        if (job_age_days(it, now_ms) or 0) > STALE_JOB_DAYS)
    evidence_counts = Counter(c.get("revenueEvidence") for c in projects)
    band_known = sum(1 for c in projects if c.get("revenueBand") not in (None, "unknown"))
    tier_by_source = {s["id"]: s.get("trustTier") for s in sources}
    by_trust_tier = {tier: {"sources": 0, "items": 0} for tier in TRUST_TIERS}
    for s in sources:
        by_trust_tier[s["trustTier"]]["sources"] += 1
    for it in items:
        tier = tier_by_source.get(it.get("sourceId"))
        if tier is None and it.get("kind") == "project":
            tier = "精选人工" if it.get("origin") == "curated" else "聚合API"
        if tier in by_trust_tier:
            by_trust_tier[tier]["items"] += 1
    residual_project_groups = 0
    seen_keys = Counter()
    for c in projects:
        core = project_title_core(c.get("title"))
        if len(core) >= 8:
            seen_keys[(core, author_key(c.get("author")))] += 1
    residual_project_groups = sum(1 for n in seen_keys.values() if n > 1)
    return {
        "staleDaysThreshold": STALE_JOB_DAYS,
        "jobsActive": len(jobs),
        "jobsArchivedStale": len(stale_jobs),
        "jobsArchivedTotal": len(archived),
        "dedupedRemoved": deduped_removed,
        "dedupedRemovedSameSource": same_source_merged,
        "dedupedRemovedCrossSource": max(0, deduped_removed - same_source_merged),
        "dedupeRate": round(deduped_removed / pre_dedupe_jobs, 4) if pre_dedupe_jobs else 0,
        "jobsOver60dActive": over60_active,
        "jobsOver60dActiveShare": round(over60_active / len(jobs), 4) if jobs else 0,
        "jobsPublishedAtCoverage": round(
            sum(1 for it in jobs if it.get("publishedAt")) / len(jobs), 4) if jobs else 0,
        "jobsFetchedAtCoverage": round(
            sum(1 for it in jobs if it.get("fetchedAt")) / len(jobs), 4) if jobs else 0,
        "projectsTotal": len(projects),
        "projectDuplicatesRemoved": project_duplicates_removed,
        "projectDuplicateGroupsResidual": residual_project_groups,
        "evidenceVerified": evidence_counts.get("verified", 0),
        "evidenceAuthorClaimed": evidence_counts.get("author-claimed", 0),
        "evidenceUnverified": evidence_counts.get("unverified", 0),
        "evidenceClaimedShare": round(
            (evidence_counts.get("verified", 0) + evidence_counts.get("author-claimed", 0))
            / len(projects), 4) if projects else 0,
        "evidenceBandKnownShare": round(band_known / len(projects), 4) if projects else 0,
        "bySource": dict(Counter(it.get("sourceId") for it in items)),
        "byTrustTier": by_trust_tier,
    }


def trim_catalog_for_static(snapshot: dict, description_limit=DESCRIPTION_LIMIT,
                            archived_limit=ARCHIVED_LIMIT) -> dict:
    def scrub(value):
        # 采集正文可能合法含 "/home/" 等子串（如技术博客路径示例），
        # 公网快照统一打断，避免误触发敏感串校验、也防本地路径泄漏。
        if isinstance(value, str):
            for needle in _FORBIDDEN:
                value = value.replace(needle, needle[:-1] + "…/")
            return value
        if isinstance(value, list):
            return [scrub(v) for v in value]
        if isinstance(value, dict):
            return {k: scrub(v) for k, v in value.items()}
        return value

    def trim_item(item):
        copy = scrub(dict(item))
        copy.pop("originalId", None)
        if isinstance(copy.get("description"), str) and js_len(copy["description"]) > description_limit:
            copy["description"] = (js_slice(copy["description"], description_limit)
                                   + "…（公网版节选，完整原文见原始来源）")
            copy["descriptionTruncated"] = True
        return copy

    archived = [trim_item(it) for it in sorted(
        snapshot.get("archived") or [],
        key=lambda it: str(it.get("changedAt") or ""), reverse=True)[:archived_limit]]
    items = [trim_item(it) for it in snapshot.get("items") or []]
    # 数据质量：过期归档（发布 >60 天且来源未再确认的职位移入归档，
    # 保留 publishedAt/fetchedAt/firstSeen/changedAt 供前端新鲜度展示）
    now_ms = parse_iso_ms(snapshot.get("generatedAt")) or time.time() * 1000
    active_items, stale_jobs = [], []
    for it in items:
        if it.get("kind") == "job":
            for field in ("publishedAt", "fetchedAt", "firstSeen", "changedAt"):
                it.setdefault(field, None)
        if is_stale_job(it, now_ms):
            it["availability"] = "expired"
            it["archivedReason"] = f"发布超过{STALE_JOB_DAYS}天且来源未再确认"
            stale_jobs.append(it)
        else:
            active_items.append(it)
    items = active_items
    if stale_jobs:
        archived = sorted([*stale_jobs, *archived],
                          key=lambda it: str(it.get("changedAt") or ""),
                          reverse=True)[:archived_limit]
    # 数据质量：项目卡同题去重（索引层同标题+同作者合并）后重算项目分布
    projects = [it for it in items if it["kind"] == "project"]
    deduped_projects, project_duplicates_removed = dedupe_project_cards(projects)
    if project_duplicates_removed:
        kept_ids = {it["id"] for it in deduped_projects}
        by_id = {it["id"]: it for it in deduped_projects}
        items = [by_id[it["id"]] if it["kind"] == "project" and it["id"] in kept_ids
                 else it for it in items if it["kind"] != "project" or it["id"] in kept_ids]
        projects = deduped_projects
    # v0.16 双语总结：项目卡后端生成（规则/LLM），信号前端规则兜底防膨胀
    try:
        from .summarize import bilingual_summary
        for _it in items:
            if _it.get("kind") == "project" and not _it.get("summaryZh"):
                _summary = dict(bilingual_summary(_it))
                _summary["summaryMethod"] = _summary.pop("method", "rule")
                _it.update(_summary)
    except Exception:
        pass
    stats = snapshot.get("stats") or {}
    sources = [{**{k: v for k, v in s.items() if k != "cache"},
                "trustTier": source_trust_tier(s)}
               for s in snapshot.get("sources") or []]
    quality = _quality_stats(items, archived, stale_jobs, projects, sources,
                             stats, now_ms, project_duplicates_removed)
    from collections import Counter as _Counter
    return {
        "items": items,
        "archived": archived,
        "sources": sources,
        "runs": (snapshot.get("runs") or [])[:25],
        "generatedAt": snapshot["generatedAt"],
        "mode": "static",
        "stats": {
            "jobs": sum(1 for it in items if it["kind"] == "job"),
            "signals": sum(1 for it in items if it["kind"] == "signal"),
            "deals": sum(1 for it in items if it.get("dealChannel")),
            "ai": sum(1 for it in items if it.get("aiSection")),
            "projects": len(projects),
            "projectByPlatform": dict(_Counter(c.get("projectPlatform") for c in projects)),
            "projectByCategory": dict(_Counter(c.get("projectCategory") for c in projects)),
            "projectByEvidence": dict(_Counter(c.get("revenueEvidence") for c in projects)),
            "projectByBand": dict(_Counter(c.get("revenueBand") for c in projects)),
            "projectByOutcome": dict(_Counter(c.get("outcomeType") for c in projects
                                              if c.get("outcomeType"))),
            "projectByChannel": dict(_Counter(ch for c in projects
                                              for ch in c.get("growthChannels") or [])),
            "platforms": sum(1 for it in items if it["kind"] == "platform"),
            "connectedFeeds": stats.get("connectedFeeds", 0),
            "feedTotal": stats.get("feedTotal", 0),
            "checkedPlatforms": stats.get("checkedPlatforms", 0),
            "dedupedRemoved": stats.get("dedupedRemoved", 0),
            "archivedTotal": len(archived),
            "staleArchived": len(stale_jobs),
            "projectDuplicatesRemoved": project_duplicates_removed,
            "domestic": stats.get("domestic", 0),
            "domesticShare": stats.get("domesticShare", 0),
            "quality": quality,
        },
        "discovery": aggregate_discovery([*items, *REFERENCE_ITEMS]),
        "scheduler": {"running": False, "activeSources": [],
                      "lastTick": snapshot["generatedAt"], "mode": "static",
                      "jobIntervalHours": 1, "platformIntervalHours": 24},
    }


def _author_key_of(author) -> str:
    """JS authorKeyOf 镜像（scripts/build-data.mjs slimItem 删除条件）：
    trim → lower → 去全部空白 → 去单个前导 @。与 evidence.author_key
    的区别是后者 lstrip 全部 @，瘦身删除条件以 Node 口径为准。"""
    text = re.sub(r"\s+", "", str(author or "").strip().lower())
    return text[1:] if text.startswith("@") else text


def _slim_item(copy: dict) -> dict:
    """删除前端可无损重建的字段（src/catalog.ts normalizeItems）。

    与 Node 版 slimItem 逐字段对齐：仅当重建对该条目无损时才删。
    - authorKey：等于 authorKeyOf(author) 时删（前端由 author 重建）；
    - source.name：可由 projectPlatform/signalPlatform/platform 推导
      时 source 只留 url（前端按同一优先序重建 name）；
    - url：与 source.url 相同时删（前端由 source.url 重建）；
    - 默认值字段：mark=''、featured=False、metadata/fetchedAt/
      expiresAt=None、descriptionTruncated=False 时删（前端默认补齐）。
    """
    if isinstance(copy.get("author"), str) \
            and copy.get("authorKey") == _author_key_of(copy["author"]):
        copy.pop("authorKey", None)
    source = copy.get("source")
    if isinstance(source, dict):
        derivable = [copy.get(field) for field in
                     ("projectPlatform", "signalPlatform", "platform")
                     if copy.get(field)]
        if source.get("name") in derivable:
            # JS {url: undefined} 序列化时丢弃该键；缺失 url 时同样不写。
            source = {"url": source["url"]} if "url" in source else {}
            copy["source"] = source
        if copy.get("url") and copy.get("url") == source.get("url"):
            copy.pop("url", None)
    if copy.get("mark") == "":
        copy.pop("mark", None)
    if copy.get("featured") is False:
        copy.pop("featured", None)
    for field in ("metadata", "fetchedAt", "expiresAt"):
        if field in copy and copy[field] is None:
            del copy[field]
    if copy.get("descriptionTruncated") is False:
        copy.pop("descriptionTruncated", None)
    return copy


# 首屏项目排序：src/ranking.ts rankDefault 的 Python 镜像（新鲜度
# 7 天半衰期 + 证据分档 + 赚钱关键词 + featured，平台内名次对数惩罚，
# 过期/陈旧沉底）。Node 端 splitStaticCatalog 用它选首屏头 500。
_EVIDENCE_POINTS = {"verified": 18, "author-claimed": 11, "unverified": 4}
_PLATFORM_RANK_PENALTY = 10


def _platform_of(item: dict) -> str:
    return (item.get("projectPlatform") or item.get("signalPlatform")
            or item.get("platform") or "")


def _stamp_of(item: dict) -> float:
    parsed = parse_iso_ms(item.get("publishedAt") or item.get("changedAt") or "")
    return parsed if parsed is not None else 0


def _default_score(item: dict, now_ms: float) -> float:
    stamp = _stamp_of(item)
    if stamp:
        age_days = max(0.0, (now_ms - stamp) / 86_400_000)
        recency = 55 * 0.5 ** (age_days / 7)
    else:
        recency = 6
    evidence = (_EVIDENCE_POINTS.get(item.get("revenueEvidence") or "", 4)
                if item.get("kind") == "project" else 8)
    keywords = item.get("moneyKeywords")
    money = 8 if isinstance(keywords, (list, tuple, str)) and len(keywords) > 0 else 0
    featured = 12 if item.get("featured") else 0
    risk_penalty = 4 if item.get("risk") == "较高" else 0
    return recency + evidence + money + featured - risk_penalty


def _rank_partition(items: list, now_ms: float) -> list:
    scored = [{"item": item, "base": _default_score(item, now_ms),
               "stamp": _stamp_of(item)} for item in items]
    # JS 排序键：base 降序、stamp 降序、id localeCompare 升序。
    # 条目 id 为小写 slug（[a-z0-9-]），码点序与 localeCompare 一致。
    scored.sort(key=lambda e: (-e["base"], -e["stamp"],
                               str(e["item"].get("id") or "")))
    per_platform: dict = {}
    adjusted = []
    for entry in scored:
        platform = _platform_of(entry["item"])
        rank = per_platform.get(platform, 0)
        per_platform[platform] = rank + 1
        adjusted.append({**entry, "score": entry["base"]
                         - _PLATFORM_RANK_PENALTY * math.log2(1 + rank)})
    adjusted.sort(key=lambda e: (-e["score"], -e["stamp"],
                                 str(e["item"].get("id") or "")))
    return [entry["item"] for entry in adjusted]


def rank_default(items: list, now_ms: float) -> list:
    """rankDefault 镜像：非过期分区在前，expired/stale 分区沉底。"""
    fresh = [it for it in items
             if it.get("availability") not in ("expired", "stale")]
    stale = [it for it in items
             if it.get("availability") in ("expired", "stale")]
    return [*_rank_partition(fresh, now_ms), *_rank_partition(stale, now_ms)]


def detail_bucket_for_id(item_id, bucket_count: int = DETAIL_SHARDS) -> int:
    """详情桶路由：sha256(id) 前 8 位十六进制 % 桶数（与 Node/前端一致）。"""
    return int(hashlib.sha256(str(item_id).encode()).hexdigest()[:8], 16) % bucket_count


def split_static_catalog(data: dict, head_project_limit=None, shard_size=None):
    """把完整目录拆成首屏索引 + kind 分片 + 详情桶（Node 版镜像）。

    - 索引（data.json）：平台入口 + 按 rankDefault 排序的项目头
      HEAD_PROJECT_LIMIT 条，首屏只拉索引即可渲染；
    - 分片 shards/<kind>-<n>.json：项目溢出（project）/职位/信号/
      归档，每片 SHARD_SIZE 条，清单顺序与 Node 版一致
      （project → job → signal → archived）；
    - 详情桶 details-<0..7>.json：按 sha256(id) % 8 路由；
    - 每条轻量条目 descriptionExcerpt 截 120 字（JS UTF-16 口径），
      _DETAIL_FIELDS 入详情桶，可推导字段按 _slim_item 删除。
    """
    head_limit = HEAD_PROJECT_LIMIT if head_project_limit is None else head_project_limit
    shard_size = SHARD_SIZE if shard_size is None else shard_size
    details = {}

    def lighten(item):
        copy = dict(item)
        detail = {}
        for field in _DETAIL_FIELDS:
            if field in copy:
                detail[field] = copy.pop(field)
        copy["descriptionExcerpt"] = js_slice(str(detail.get("description") or ""), EXCERPT_LIMIT)
        # 重复长备注在前端以常量呈现，不逐条携带。
        if copy.get("salaryNorm"):
            copy["salaryNorm"] = {k: v for k, v in copy["salaryNorm"].items() if k != "note"}
        if copy.get("riskAssessment"):
            copy["riskAssessment"] = {k: v for k, v in copy["riskAssessment"].items()
                                      if k != "note"}
        copy["hasDetail"] = True
        details[item["id"]] = detail
        return _slim_item(copy)

    light_items = [lighten(it) for it in data.get("items") or []]
    light_archived = [lighten(it) for it in data.get("archived") or []]
    now_ms = parse_iso_ms(data.get("generatedAt")) or time.time() * 1000
    projects = rank_default(
        [it for it in light_items if it.get("kind") == "project"], now_ms)
    head_projects = projects[:head_limit]
    head_ids = {it["id"] for it in head_projects}
    head = [it for it in light_items
            if it.get("kind") == "platform" or it["id"] in head_ids]
    # 首屏项目保持默认排序，平台入口随后（与 Node 版 rankedHead 一致）。
    ranked_head = [*head_projects,
                   *[it for it in head if it.get("kind") == "platform"]]
    pools = (("project", projects[head_limit:]),
             ("job", [it for it in light_items if it.get("kind") == "job"]),
             ("signal", [it for it in light_items if it.get("kind") == "signal"]),
             ("archived", light_archived))
    shards = {}
    manifest = []
    for kind, pool in pools:
        for start in range(0, len(pool), shard_size):
            chunk = pool[start:start + shard_size]
            name = f"shards/{kind}-{start // shard_size}.json"
            shards[name] = {"generatedAt": data["generatedAt"], "kind": kind,
                            "items": chunk}
            manifest.append({"file": name, "kind": kind, "count": len(chunk)})
    detail_shards = {f"details-{i}.json": {} for i in range(DETAIL_SHARDS)}
    for item_id, detail in details.items():
        detail_shards[f"details-{detail_bucket_for_id(item_id)}.json"][item_id] = detail
    index = {**data, "items": ranked_head, "archived": [],
             "shards": manifest,
             "detailsFiles": sorted(detail_shards),
             "detailsFile": "details.json"}
    return index, {"generatedAt": data["generatedAt"], "mode": "static-details",
                   "details": details, "shards": shards,
                   "detailShards": detail_shards}


def merge_static_details(index, details_payload):
    if not index:
        return index
    details = (details_payload or {}).get("details") or {}
    restore = lambda item: {**item, **details.get(item["id"], {})}
    return {**index,
            "items": [restore(it) for it in index.get("items") or []],
            "archived": [restore(it) for it in index.get("archived") or []]}


def merge_shards(index, shard_payloads):
    """把分片条目并回索引（种子读取用）。"""
    if not index:
        return index
    items = list(index.get("items") or [])
    archived = list(index.get("archived") or [])
    for payload in shard_payloads or []:
        if not isinstance(payload, dict):
            continue
        if payload.get("kind") == "archived":
            archived.extend(payload.get("items") or [])
        else:
            items.extend(payload.get("items") or [])
    return {**index, "items": items, "archived": archived}


def validate_static_catalog(data) -> dict:
    problems = []
    if not isinstance(data, dict):
        problems.append("不是对象")
    else:
        if not isinstance(data.get("items"), list):
            problems.append("缺少 items 列表")
        if not isinstance(data.get("sources"), list):
            problems.append("缺少 sources 列表")
        if not isinstance(data.get("archived"), list):
            problems.append("缺少 archived 列表")
        if data.get("mode") != "static":
            problems.append("mode 不是 'static'")
        if parse_iso_ms(data.get("generatedAt")) is None:
            problems.append("generatedAt 无效")
        platforms_count = sum(1 for it in data.get("items") or []
                              if isinstance(it, dict) and it.get("kind") == "platform")
        if platforms_count == 0:
            problems.append("平台入口为 0，拒绝覆盖已有数据")
        ids = set()
        for item in [*(data.get("items") or []), *(data.get("archived") or [])]:
            if not isinstance(item, dict) or not isinstance(item.get("id"), str) \
                    or not isinstance(item.get("sourceId"), str):
                problems.append("存在缺少 id/sourceId 的条目")
                break
            if item["id"] in ids:
                problems.append(f"条目 id 重复：{item['id']}")
                break
            ids.add(item["id"])
        serialized = json.dumps(data, ensure_ascii=False)
        for needle in _FORBIDDEN:
            if needle in serialized:
                problems.append(f"含不应公开的内容：{needle}")
    if problems:
        raise ValueError(f"静态数据校验失败：{'；'.join(problems)}")
    return data


def seed_store_from_catalog(store: Store, previous) -> dict:
    if not isinstance(previous, dict):
        return {"items": 0, "sources": 0}
    seeded_sources = 0
    for source in previous.get("sources") or []:
        if not isinstance(source, dict) or not isinstance(source.get("id"), str) \
                or not store.source(source["id"]):
            continue
        store.set_state(source["id"], {
            "status": "pending" if source.get("status") == "running"
                      else (source.get("status") or "pending"),
            "error": source.get("error"),
            "lastAttempt": source.get("lastAttempt"),
            "lastSuccess": source.get("lastSuccess"),
            "nextRun": source.get("nextRun"),
            "count": source.get("count") or 0,
            "complete": bool(source.get("complete")),
            "totalAvailable": source.get("totalAvailable"),
            "cache": {},
        })
        seeded_sources += 1
    seeded_items = 0

    def seed_items(items, active):
        nonlocal seeded_items
        for raw in items or []:
            if not isinstance(raw, dict) or not isinstance(raw.get("id"), str) \
                    or not isinstance(raw.get("sourceId"), str) \
                    or not store.source(raw["sourceId"]):
                continue
            if raw.get("kind") == "job" and not isinstance((raw.get("source") or {}).get("url"), str):
                continue
            # 清洗孤代理字符（JS 截断残留）：避免 json.dumps 写出非法 UTF-8
            document = scrub_surrogates(
                {k: v for k, v in raw.items() if k not in _SNAPSHOT_ONLY_FIELDS})
            now = iso_now()
            store.db.execute(
                """INSERT INTO items VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                   ON CONFLICT(id) DO UPDATE SET document=excluded.document,
                   hash=excluded.hash, fetched_at=excluded.fetched_at,
                   changed_at=excluded.changed_at, active=excluded.active""",
                (raw["id"], raw["sourceId"], json.dumps(document, ensure_ascii=False),
                 content_hash(document), raw.get("firstSeen") or now,
                 raw.get("fetchedAt"), raw.get("changedAt") or now, active))
            seeded_items += 1

    seed_items(previous.get("items"), 1)
    seed_items(previous.get("archived"), 0)
    store.db.commit()
    return {"items": seeded_items, "sources": seeded_sources}


def prepare_due_sources(store: Store, now_ms: float | None = None) -> int:
    now = now_ms if now_ms is not None else time.time() * 1000
    forced = 0
    for source in store.sources():
        if source.get("disabled") or source["kind"] == "platform":
            continue
        next_run = parse_iso_ms(source.get("nextRun"))
        cooling = source["status"] == "limited" and next_run and next_run > now
        if cooling:
            continue
        store.set_state(source["id"], {"nextRun": "1970-01-01T00:00:00.000Z"})
        forced += 1
    return forced


def _read_previous(seed_path: Path):
    if seed_path and seed_path.exists():
        try:
            index = json.loads(seed_path.read_text("utf-8"))
            shard_payloads = []
            for shard in index.get("shards") or []:
                shard_path = seed_path.parent / shard.get("file", "")
                if shard_path.exists():
                    try:
                        shard_payloads.append(
                            json.loads(shard_path.read_text("utf-8")))
                    except (ValueError, OSError):
                        pass
            index = merge_shards(index, shard_payloads)
            details = {}
            for name in index.get("detailsFiles") or ["details.json"]:
                details_path = seed_path.parent / name
                if details_path.exists():
                    try:
                        details.update(json.loads(
                            details_path.read_text("utf-8")).get("details") or {})
                    except (ValueError, OSError):
                        pass
            if details:
                return merge_static_details(index, {"details": details})
            return index
        except (ValueError, OSError):
            pass
    local_db = ROOT / "data" / "earningrouter.sqlite"
    if local_db.exists():
        store = Store(str(local_db), SOURCES, PLATFORMS)
        try:
            return store.snapshot()
        finally:
            store.close()
    return None


def _xml_escape(value) -> str:
    return (str(value or "").replace("&", "&amp;").replace("<", "&lt;")
            .replace(">", "&gt;").replace('"', "&quot;"))


def _rfc822(iso: str) -> str:
    ms = parse_iso_ms(iso) or 0
    return format_datetime(datetime.fromtimestamp(ms / 1000, tz=timezone.utc), usegmt=True)


def build_feed_xml(data: dict, limit: int = 50, weekly_cards=None) -> str:
    weekly_top = select_weekly_top(
        weekly_cards if weekly_cards is not None else
        [it for it in data.get("items") or [] if it.get("kind") == "project"])
    weekly_item = ""
    if weekly_top:
        titles = "；".join(it["title"] for it in weekly_top)
        weekly_item = f"""    <item>
      <title>{_xml_escape("[盈路周刊] 本周搞钱帖子 Top 10")}</title>
      <link>https://xiyangsuna.github.io/EarningRouter/weekly.html</link>
      <guid isPermaLink="false">earningrouter-weekly-{_xml_escape(str(data['generatedAt'])[:10])}</guid>
      <pubDate>{_rfc822(data['generatedAt'])}</pubDate>
      <description>{_xml_escape(f"本周精选：{titles}。中文解读、收入证据分档与原帖链接见周刊页，非收益承诺。")}</description>
    </item>
"""
    entries = sorted(
        [it for it in data.get("items") or []
         if it.get("kind") in ("job", "signal", "project") and (it.get("source") or {}).get("url")],
        key=lambda it: str(it.get("publishedAt") or it.get("changedAt") or ""), reverse=True,
    )[:limit]
    items = "\n".join(
        f"""    <item>
      <title>{_xml_escape(f"[{'真实项目' if it['kind'] == 'project' else '全网信号' if it['kind'] == 'signal' else '真实招募'}] {it['title']}")}</title>
      <link>{_xml_escape(it['source']['url'])}</link>
      <guid isPermaLink="false">{_xml_escape(it['id'])}</guid>
      <pubDate>{_rfc822(it.get('publishedAt') or it.get('changedAt') or data['generatedAt'])}</pubDate>
      <description>{_xml_escape(f"{it['platform']} · {it.get('subtitle') or ''}。{str(it.get('descriptionExcerpt') or it.get('description') or '')[:300]}（盈路聚合，来源声明，非收益承诺）")}</description>
    </item>""" for it in entries)
    return f"""<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0">
  <channel>
    <title>盈路 EarningRouter · 每日新机会与全网信号</title>
    <link>https://xiyangsuna.github.io/EarningRouter/</link>
    <description>公开来源聚合的赚钱机会与全网信号（YouTube/Telegram 等），每小时更新，非收益承诺。</description>
    <language>zh-CN</language>
    <lastBuildDate>{_rfc822(data['generatedAt'])}</lastBuildDate>
{weekly_item}{items}
  </channel>
</rss>
"""


def build_data(out_path=None, seed_path=None, hot_budget: float = 60.0) -> dict:
    out = Path(out_path) if out_path else ROOT / "docs" / "data.json"
    seed = Path(seed_path) if seed_path else out
    previous = _read_previous(seed)
    tmp_dir = Path(tempfile.mkdtemp(prefix="earningrouter-build-"))
    store = Store(str(tmp_dir / "catalog.sqlite"), SOURCES, PLATFORMS)
    try:
        seeded = seed_store_from_catalog(store, previous)
        forced = prepare_due_sources(store)
        log(f"种子条目 {seeded['items']}，强制刷新来源 {forced} 个，开始采集")
        Scheduler(store, PLATFORMS).tick()
        log("采集结束，生成快照（含项目库加工）")
        full = validate_static_catalog(trim_catalog_for_static(store.snapshot()))
        log("快照生成完成，校验并写出 docs 数据")
        data, details = split_static_catalog(full)
        validate_static_catalog(data)
        details_serialized = json.dumps({"generatedAt": data["generatedAt"], "mode": "static-details", "details": {}, "detailsFiles": data.get("detailsFiles")}, ensure_ascii=False, separators=(",", ":"))  # v0.12 详情已分片，details.json 仅兼容桩
        for needle in _FORBIDDEN:
            if needle in details_serialized:
                raise ValueError(f"静态详情校验失败：含不应公开的内容：{needle}")
        out.parent.mkdir(parents=True, exist_ok=True)
        details_out = out.parent / "details.json"
        tmp_out = out.with_name(f"{out.name}.tmp-{os.getpid()}")
        tmp_details = details_out.with_name(f"{details_out.name}.tmp-{os.getpid()}")
        (out.parent / "feed.xml").write_text(
            build_feed_xml(data, weekly_cards=full["items"]), "utf-8")
        (out.parent / "weekly.html").write_text(
            build_weekly_html(full["items"], full["generatedAt"]), "utf-8")
        tmp_details.write_text(details_serialized + "\n", "utf-8")
        tmp_out.write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")) + "\n",
                           "utf-8")
        # v0.12 分片写出（先写分片再换索引，避免索引指向缺失分片）
        import shutil as _shutil
        shards_dir = out.parent / "shards"
        if shards_dir.exists():
            _shutil.rmtree(shards_dir)
        shards_dir.mkdir(parents=True, exist_ok=True)
        for name, payload in (details.get("shards") or {}).items():
            serialized = json.dumps(payload, ensure_ascii=False, separators=(",", ":"))
            for needle in _FORBIDDEN:
                if needle in serialized:
                    raise ValueError(f"分片校验失败：{name} 含不应公开的内容")
            (out.parent / name).write_text(serialized + "\n", "utf-8")
        for name, bucket in (details.get("detailShards") or {}).items():
            (out.parent / name).write_text(json.dumps(
                {"generatedAt": data["generatedAt"], "mode": "static-details",
                 "details": bucket}, ensure_ascii=False,
                separators=(",", ":")) + "\n", "utf-8")
        tmp_details.replace(details_out)
        tmp_out.replace(out)
        # v0.13 全量成功后顺带刷新热点层（种子即刚写出的新快照）；
        # 热点失败不阻断全量，旧 hot.json 原样保留。
        hot_result = None
        if hot_budget and hot_budget > 0:
            try:
                from .hot import build_hot
                hot_result = build_hot(out.parent / "hot.json", seed_path=out,
                                       budget_seconds=hot_budget)
            except Exception as error:
                log(f"热点 hot.json 生成失败（不阻断全量，保留旧热点）：{error}")
        return {"data": data, "details": details, "seeded": seeded,
                "forced": forced, "out": out, "detailsOut": details_out,
                "hot": hot_result}
    finally:
        store.close()
        import shutil as _sh
        _sh.rmtree(tmp_dir, ignore_errors=True)


def print_build_report(result: dict) -> None:
    data, details = result["data"], result["details"]
    size = len(json.dumps(data, ensure_ascii=False, separators=(",", ":")).encode())
    details_size = len(json.dumps(details, ensure_ascii=False, separators=(",", ":")).encode())
    ready = sum(1 for s in data["sources"] if s["status"] == "ready")
    print(f"公网数据已生成：{result['out']} 首屏索引（{size / 1024:.0f} KiB）"
          f"+ details.json 详情懒加载（{details_size / 1024:.0f} KiB）")
    stats = data["stats"]
    print(f"条目 {len(data['items'])}（真实项目卡 {stats.get('projects', 0)} · 真实职位 {stats['jobs']} · 全网信号 {stats['signals']} · "
          f"平台入口 {stats['platforms']} · 已归档 {len(data['archived'])} · "
          f"跨源去重合并 {stats['dedupedRemoved']} 条），来源就绪 {ready}/{len(data['sources'])}，"
          f"种子条目 {result['seeded']['items']}，本轮强制刷新职位源 {result['forced']} 个")
    for source in data["sources"]:
        if source["kind"] != "platform":
            health = source.get("health") or {}
            print(f"来源：{source['name']} · {source['status']} · {source['count']} 条 · "
                  f"健康度 {health.get('score', '—')}（{health.get('label', '')}）")
    risk_counts = {"low": 0, "medium": 0, "high": 0}
    for item in data["items"]:
        if item.get("riskAssessment"):
            risk_counts[item["riskAssessment"]["level"]] += 1
    print(f"防骗风险分布（启发式）：低 {risk_counts['low']} · 中 {risk_counts['medium']} · 高 {risk_counts['high']}")
    quality = stats.get("quality") or {}
    if quality:
        print(f"数据质量：去重合并 {quality.get('dedupedRemoved', 0)} 条"
              f"（同源 {quality.get('dedupedRemovedSameSource', 0)} · 跨源 {quality.get('dedupedRemovedCrossSource', 0)}，"
              f"去重率 {quality.get('dedupeRate', 0):.1%}）· 过期归档 {quality.get('jobsArchivedStale', 0)} 条"
              f"（活跃 >60 天占比 {quality.get('jobsOver60dActiveShare', 0):.1%}）· "
              f"项目同题合并 {quality.get('projectDuplicatesRemoved', 0)} 条 · "
              f"证据覆盖（已验证+作者自述）{quality.get('evidenceClaimedShare', 0):.1%}")
    if stats["jobs"] == 0:
        print("注意：本轮真实职位为 0（网络或来源限制），已如实输出，未用虚构数据填充。")
    for source in data["sources"]:
        if source["status"] not in ("ready", "disabled"):
            print(f"来源未就绪：{source['name']} · {source['status']}"
                  f"{' · ' + source['error'] if source.get('error') else ''}（保留旧快照条目）")
