"""生成公网静态数据 docs/data.json + details.json + feed.xml。

与 Node 版 scripts/build-data.mjs 等价：同一采集栈、种子化旧快照保留
失败来源旧条目、职位源每轮刷新（冷却中不强制）、校验通过才原子写出。
"""
from __future__ import annotations

import json
import os
import tempfile
import time
from email.utils import format_datetime
from datetime import datetime, timezone
from pathlib import Path

from .connectors import content_hash
from .discovery import REFERENCE_ITEMS, aggregate_discovery
from .platforms import PLATFORMS, SOURCES
from .progress import log
from .scheduler import Scheduler
from .store import Store
from .textutil import iso_now, js_len, js_slice, parse_iso_ms
from .weekly import build_weekly_html, select_weekly_top

ROOT = Path(__file__).resolve().parent.parent
DESCRIPTION_LIMIT = 800
ARCHIVED_LIMIT = 200000  # v0.15 历史累积上限20万
EXCERPT_LIMIT = 160
SHARD_SIZE = 5000  # 10万级分片：每片5000条懒加载
DETAIL_SHARDS = 8
_DETAIL_FIELDS = ["description", "steps", "settlement", "riskNote", "detail",
                  "summaryZh", "summaryEn", "howToZh", "howToEn", "trackZh",
                  "trackEn", "insightZh", "insightEn", "suitableZh",
                  "suitableEn", "risksZh", "risksEn", "summaryMethod",
                  "contentBasis"]
_SNAPSHOT_ONLY_FIELDS = ["availability", "sourceStatus", "firstSeen", "fetchedAt",
                         "changedAt", "descriptionTruncated"]
_FORBIDDEN = ["/home/", "earningrouter-profile", "earningrouter-tracking",
              "earningrouter-favorites", "earningrouter-presets"]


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
    return {
        "items": items,
        "archived": archived,
        "sources": [{k: v for k, v in s.items() if k != "cache"}
                    for s in snapshot.get("sources") or []],
        "runs": (snapshot.get("runs") or [])[:25],
        "generatedAt": snapshot["generatedAt"],
        "mode": "static",
        "stats": {
            "jobs": sum(1 for it in items if it["kind"] == "job"),
            "signals": sum(1 for it in items if it["kind"] == "signal"),
            "deals": sum(1 for it in items if it.get("dealChannel")),
            "ai": sum(1 for it in items if it.get("aiSection")),
            "projects": sum(1 for it in items if it["kind"] == "project"),
            "projectByPlatform": stats.get("projectByPlatform", {}),
            "projectByCategory": stats.get("projectByCategory", {}),
            "projectByEvidence": stats.get("projectByEvidence", {}),
            "projectByBand": stats.get("projectByBand", {}),
            "projectByOutcome": stats.get("projectByOutcome", {}),
            "projectByChannel": stats.get("projectByChannel", {}),
            "platforms": sum(1 for it in items if it["kind"] == "platform"),
            "connectedFeeds": stats.get("connectedFeeds", 0),
            "feedTotal": stats.get("feedTotal", 0),
            "checkedPlatforms": stats.get("checkedPlatforms", 0),
            "dedupedRemoved": stats.get("dedupedRemoved", 0),
            "archivedTotal": stats.get("archivedTotal", len(archived)),
            "domestic": stats.get("domestic", 0),
            "domesticShare": stats.get("domesticShare", 0),
        },
        "discovery": aggregate_discovery([*items, *REFERENCE_ITEMS]),
        "scheduler": {"running": False, "activeSources": [],
                      "lastTick": snapshot["generatedAt"], "mode": "static",
                      "jobIntervalHours": 1, "platformIntervalHours": 24},
    }


def split_static_catalog(data: dict):
    details = {}

    def lighten(item):
        copy = dict(item)
        detail = {}
        for field in _DETAIL_FIELDS:
            if field in copy:
                detail[field] = copy.pop(field)
        copy["descriptionExcerpt"] = js_slice(str(detail.get("description") or ""), EXCERPT_LIMIT)
        if copy.get("salaryNorm"):
            copy["salaryNorm"] = {k: v for k, v in copy["salaryNorm"].items() if k != "note"}
        if copy.get("riskAssessment"):
            copy["riskAssessment"] = {k: v for k, v in copy["riskAssessment"].items()
                                      if k != "note"}
        copy["hasDetail"] = True
        details[item["id"]] = detail
        return copy

    light_items = [lighten(it) for it in data.get("items") or []]
    light_archived = [lighten(it) for it in data.get("archived") or []]
    # v0.12 分片：索引只留项目卡+平台入口（首屏），职位/信号/归档分片懒加载
    head = [it for it in light_items if it["kind"] in ("project", "platform")]
    shards = {}
    manifest = []
    for kind, pool in (("job", [it for it in light_items if it["kind"] == "job"]),
                       ("signal", [it for it in light_items if it["kind"] == "signal"]),
                       ("archived", light_archived)):
        for start in range(0, len(pool), SHARD_SIZE):
            chunk = pool[start:start + SHARD_SIZE]
            name = f"shards/{kind}-{start // SHARD_SIZE}.json"
            shards[name] = {"generatedAt": data["generatedAt"], "kind": kind,
                            "items": chunk}
            manifest.append({"file": name, "kind": kind, "count": len(chunk)})
    # 详情按 id 哈希分 8 片
    import hashlib as _hl
    detail_shards = {f"details-{i}.json": {} for i in range(DETAIL_SHARDS)}
    for item_id, detail in details.items():
        bucket = int(_hl.sha256(item_id.encode()).hexdigest()[:8], 16) % DETAIL_SHARDS
        detail_shards[f"details-{bucket}.json"][item_id] = detail
    index = {**data, "items": head, "archived": [],
             "shards": manifest,
             "detailsFiles": sorted(detail_shards),
             "detailsFile": "details-0.json"}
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
            document = {k: v for k, v in raw.items() if k not in _SNAPSHOT_ONLY_FIELDS}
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
    if stats["jobs"] == 0:
        print("注意：本轮真实职位为 0（网络或来源限制），已如实输出，未用虚构数据填充。")
    for source in data["sources"]:
        if source["status"] not in ("ready", "disabled"):
            print(f"来源未就绪：{source['name']} · {source['status']}"
                  f"{' · ' + source['error'] if source.get('error') else ''}（保留旧快照条目）")
