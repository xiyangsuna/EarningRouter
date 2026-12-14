"""商机发现聚合（与前端 src/discovery.ts 的 aggregateDiscovery 对齐）。

基于本站已收集真实数据的主题聚合；趋势标签是启发式判断，非市场调研。
主题定义在 data/discovery_themes.json，与前端保持同步。
"""
from __future__ import annotations

import json
import math
import re
import time
from pathlib import Path

from .textutil import parse_iso_ms, timestamp

DISCOVERY_THEMES = json.loads(
    (Path(__file__).parent / "data" / "discovery_themes.json").read_text("utf-8"))
REFERENCE_ITEMS = json.loads(
    (Path(__file__).parent / "data" / "reference.json").read_text("utf-8"))

_DAY = 86400000


def _matches_theme(item: dict, theme: dict) -> bool:
    if item.get("signalTopic") and item["signalTopic"] in theme["topics"]:
        return True
    if item.get("category") == theme["category"] and item.get("kind") in ("platform", "reference"):
        return True
    haystack = " ".join([
        item.get("title") or "", item.get("subtitle") or "", item.get("platform") or "",
        "" if item.get("kind") == "job" else (item.get("description") or item.get("descriptionExcerpt") or ""),
        *(item.get("skills") or []),
    ]).lower()
    for keyword in theme["keywords"]:
        needle = keyword.lower()
        if re.fullmatch(r"[a-z0-9]+", needle) and len(needle) <= 3:
            if re.search(rf"(?<![a-z0-9]){re.escape(needle)}(?![a-z0-9])", haystack):
                return True
        elif needle in haystack:
            return True
    return False


def _mode(values, fallback):
    counts: dict = {}
    for value in values:
        counts[value] = counts.get(value, 0) + 1
    if not counts:
        return fallback
    # JS: [...counts].sort((a,b)=>b[1]-a[1]) 稳定排序，平局取先出现者
    return max(counts.items(), key=lambda kv: kv[1])[0]


def aggregate_discovery(items, now_ms: float | None = None) -> list:
    now = now_ms if now_ms is not None else time.time() * 1000
    results = []
    for theme in DISCOVERY_THEMES:
        matched = [it for it in items
                   if it.get("availability") != "expired" and _matches_theme(it, theme)]
        dated = [t for t in (parse_iso_ms(it.get("publishedAt")) for it in matched)
                 if t is not None]
        recent7 = sum(1 for t in dated if t >= now - 7 * _DAY)
        recent30 = sum(1 for t in dated if t >= now - 30 * _DAY)
        # 新鲜度（v0.17）：按抓取时间戳统计近 1 小时/24 小时新抓条目，
        # 供前端展示主题数据新鲜度（无 fetchedAt 时回退发布时间）。
        fetched = [t for t in (parse_iso_ms(it.get("fetchedAt")
                                            or it.get("publishedAt"))
                               for it in matched) if t is not None]
        fresh1h = sum(1 for t in fetched if t >= now - 3600000)
        fresh24h = sum(1 for t in fetched if t >= now - _DAY)
        latest = max(dated) if dated else None
        if len(matched) < 5:
            trend = "样本少"
            trend_note = f"本站仅收集到 {len(matched)} 条相关证据，样本不足以判断趋势。"
        elif recent7 >= 3 and recent30 > 0 and recent7 / recent30 >= 0.4:
            trend = "近期升温"
            trend_note = (f"近 7 天新增 {recent7} 条，占近 30 天 {recent30} 条的 "
                          f"{math.floor(recent7 / recent30 * 100 + 0.5)}%（本站收集数据启发式，非市场调研）。")
        elif recent30 >= 3 and dated and recent30 / len(dated) >= 0.6:
            trend = "新兴"
            trend_note = (f"相关证据大多出现在近 30 天（{recent30}/{len(dated)} 条有发布时间），"
                          "可能是新兴方向（启发式判断）。")
        else:
            trend = "稳定"
            trend_note = f"证据持续出现，近 30 天 {recent30} 条，未见明显加速（本站收集数据启发式）。"
        references = [it for it in matched if it.get("kind") == "reference"]
        evidence = [
            {"id": it["id"], "kind": it["kind"], "title": it["title"],
             "platform": it["platform"], "publishedAt": it.get("publishedAt")}
            for it in sorted(matched, key=lambda it: str(it.get("publishedAt") or ""),
                             reverse=True)[:12]
        ]
        channels = []
        for it in matched:
            if it["platform"] not in channels:
                channels.append(it["platform"])
        results.append({
            "theme": theme,
            "counts": {
                "signals": sum(1 for it in matched if it.get("kind") == "signal"),
                "projects": sum(1 for it in matched if it.get("kind") == "project"),
                "jobs": sum(1 for it in matched if it.get("kind") == "job"),
                "platforms": sum(1 for it in matched if it.get("kind") == "platform"),
                "references": len(references),
                "total": len(matched),
            },
            "channels": channels[:12],
            "channelCount": len(channels),
            "latestAt": timestamp(latest / 1000) if latest else None,
            "recent7": recent7, "recent30": recent30,
            "fresh1h": fresh1h, "fresh24h": fresh24h,
            "trend": trend, "trendNote": trend_note,
            "budget": _mode([it["budget"] for it in references], "unknown") if references else "unknown",
            "difficulty": _mode([it["difficulty"] for it in references], "未知") if references else "未知",
            "risk": _mode([it["risk"] for it in references], "未知") if references else "未知",
            "evidence": evidence,
        })
    return sorted(results, key=lambda r: r["counts"]["total"], reverse=True)
