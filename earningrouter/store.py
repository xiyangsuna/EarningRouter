"""SQLite 存储（schema 与 Node 版 server/store.mjs 完全兼容，可共用同一 DB 文件）。"""
from __future__ import annotations

import json
import sqlite3
import time

from .connectors import content_hash, platform_item
from .enrich import dedupe_jobs, enrich_item, source_health
from .projects import build_project_library
from .textutil import iso_now, parse_iso_ms

DOMESTIC_PLATFORMS = {
    "B站", "知乎", "微博", "小红书", "抖音", "即刻", "V2EX", "掘金", "少数派",
    "36氪", "虎嗅", "钛媒体", "雷锋网", "品玩", "爱范儿", "极客公园", "线报酷",
    "什么值得买", "豆瓣", "酷安", "贴吧", "微信公众号", "ezindie周刊", "博客",
    "电鸭社区", "开源中国", "IT之家", "创业邦", "人人都是产品经理", "简书",
    "AIbase", "量子位", "抖店", "小宇宙",
}


def domestic_count(items) -> int:
    """国内数据条数：国内平台项目/信号 + 羊毛 + CN 地区职位。"""
    n = 0
    for it in items:
        platform = it.get("projectPlatform") or it.get("signalPlatform") or it.get("platform")
        if platform in DOMESTIC_PLATFORMS or it.get("dealChannel") or it.get("region") == "CN":
            n += 1
    return n


ARCHIVED_LIMIT = 200000  # v0.15 历史累积上限20万（10万目标）


class Store:
    def __init__(self, filename: str, definitions, platforms=()):
        self.db = sqlite3.connect(filename, check_same_thread=False)
        self.db.row_factory = sqlite3.Row
        self.db.executescript(
            """PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;
            CREATE TABLE IF NOT EXISTS sources (id TEXT PRIMARY KEY, definition TEXT NOT NULL, state TEXT NOT NULL);
            CREATE TABLE IF NOT EXISTS items (id TEXT PRIMARY KEY, source_id TEXT NOT NULL, document TEXT NOT NULL, hash TEXT NOT NULL, first_seen TEXT NOT NULL, fetched_at TEXT, changed_at TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1);
            CREATE INDEX IF NOT EXISTS items_source ON items(source_id);
            CREATE TABLE IF NOT EXISTS runs (id INTEGER PRIMARY KEY AUTOINCREMENT, source_id TEXT NOT NULL, started_at TEXT NOT NULL, finished_at TEXT NOT NULL, status TEXT NOT NULL, count INTEGER NOT NULL, message TEXT);"""
        )
        for source in definitions:
            state = {"status": "disabled" if source.get("disabled") else "pending",
                     "error": source.get("reason"), "lastAttempt": None,
                     "lastSuccess": None,
                     "nextRun": None if source.get("disabled") else "1970-01-01T00:00:00.000Z",
                     "count": 0, "complete": False, "cache": {}}
            self.db.execute(
                "INSERT INTO sources VALUES (?, ?, ?) "
                "ON CONFLICT(id) DO UPDATE SET definition=excluded.definition",
                (source["id"], json.dumps(source, ensure_ascii=False),
                 json.dumps(state, ensure_ascii=False)))
        now = iso_now()
        for platform in platforms:
            item = platform_item(platform)
            self.db.execute(
                "INSERT INTO items VALUES (?, ?, ?, ?, ?, ?, ?, 1) ON CONFLICT(id) DO NOTHING",
                (item["id"], item["sourceId"], json.dumps(item, ensure_ascii=False),
                 content_hash(item), now, None, now))
        self.db.commit()

    def source(self, source_id: str):
        row = self.db.execute("SELECT * FROM sources WHERE id=?", (source_id,)).fetchone()
        if not row:
            return None
        return {**json.loads(row["definition"]), **json.loads(row["state"])}

    def sources(self) -> list:
        return [{**json.loads(row["definition"]), **json.loads(row["state"])}
                for row in self.db.execute("SELECT * FROM sources").fetchall()]

    def set_state(self, source_id: str, change: dict):
        row = self.db.execute("SELECT state FROM sources WHERE id=?", (source_id,)).fetchone()
        state = {**json.loads(row["state"]), **change}
        self.db.execute("UPDATE sources SET state=? WHERE id=?",
                        (json.dumps(state, ensure_ascii=False), source_id))
        self.db.commit()

    def start(self, source_id: str, now: str):
        self.set_state(source_id, {"status": "running", "lastAttempt": now, "error": None})

    def succeed(self, source: dict, result: dict, now: str):
        try:
            self.db.execute("BEGIN IMMEDIATE")
            if result.get("metadata"):
                row = self.db.execute("SELECT document FROM items WHERE id=?",
                                      (source["id"],)).fetchone()
                item = json.loads(row["document"])
                result = {**result, "items": [{**item, "metadata": result["metadata"]}]}
            if not result.get("notModified"):
                if result.get("complete") and source.get("kind") != "platform":
                    self.db.execute("UPDATE items SET active=0 WHERE source_id=?", (source["id"],))
                for item in result.get("items") or []:
                    self.db.execute(
                        """INSERT INTO items VALUES (?, ?, ?, ?, ?, ?, ?, 1)
                           ON CONFLICT(id) DO UPDATE SET document=excluded.document,
                           fetched_at=excluded.fetched_at,
                           changed_at=CASE WHEN items.hash<>excluded.hash
                                           THEN excluded.changed_at ELSE items.changed_at END,
                           hash=excluded.hash, active=1""",
                        (item["id"], source["id"], json.dumps(item, ensure_ascii=False),
                         content_hash(item), now, now, now))
            else:
                self.db.execute("UPDATE items SET fetched_at=? WHERE source_id=?",
                                (now, source["id"]))
            count = self.db.execute(
                "SELECT COUNT(*) AS count FROM items WHERE source_id=? AND active=1",
                (source["id"],)).fetchone()["count"]
            next_run = iso_now(parse_iso_ms(now) + source["intervalMs"])
            state = {"status": "ready", "lastSuccess": now, "error": None,
                     "nextRun": next_run, "count": count,
                     "complete": bool(result.get("complete") or result.get("notModified")),
                     "totalAvailable": result.get("totalAvailable"),
                     "rotation": result.get("rotation"),
                     "cache": result.get("cache") or source.get("cache") or {}}
            row = self.db.execute("SELECT state FROM sources WHERE id=?", (source["id"],)).fetchone()
            merged = {**json.loads(row["state"]), **state}
            self.db.execute("UPDATE sources SET state=? WHERE id=?",
                            (json.dumps(merged, ensure_ascii=False), source["id"]))
            self._log(source["id"], source.get("lastAttempt") or now, now, "ready", count, None)
            self.db.commit()
        except Exception:
            self.db.rollback()
            raise

    def fail(self, source: dict, error, now: str):
        next_ms = max(parse_iso_ms(now) + source["intervalMs"],
                      getattr(error, "retry_after", None) or 0)
        message = str(error)[:400]
        self.set_state(source["id"], {
            "status": getattr(error, "status", "error"), "error": message,
            "nextRun": iso_now(next_ms)})
        self._log(source["id"], source.get("lastAttempt") or now, now,
                  getattr(error, "status", "error"), source.get("count") or 0, message)
        self.db.commit()

    def _log(self, source_id, start, finish, status, count, message):
        self.db.execute(
            "INSERT INTO runs(source_id,started_at,finished_at,status,count,message) "
            "VALUES (?,?,?,?,?,?)", (source_id, start, finish, status, count, message))
        self.db.execute(
            "DELETE FROM runs WHERE id NOT IN (SELECT id FROM runs ORDER BY id DESC LIMIT 500)")

    def recover(self):
        for source in self.sources():
            if source["status"] == "running":
                self.set_state(source["id"], {"status": "pending",
                                              "error": "上次采集中断，等待重新检查。"})

    def snapshot(self, now_ms: float | None = None) -> dict:
        now = now_ms if now_ms is not None else time.time() * 1000
        states = {s["id"]: s for s in self.sources()}
        items = []
        for row in self.db.execute("SELECT * FROM items").fetchall():
            item = json.loads(row["document"])
            source = states[row["source_id"]]
            expires = parse_iso_ms(item.get("expiresAt"))
            expired = expires is not None and expires <= now
            last_success = parse_iso_ms(source.get("lastSuccess"))
            stale = bool(last_success and (
                source["status"] not in ("ready", "running")
                or last_success + source["intervalMs"] * 2 < now))
            items.append({**item, "firstSeen": row["first_seen"],
                          "fetchedAt": row["fetched_at"], "changedAt": row["changed_at"],
                          "availability": ("expired" if expired or not row["active"]
                                           else "stale" if stale
                                           else "entry" if item["kind"] == "platform"
                                           else "listed"),
                          "sourceStatus": source["status"]})
        enriched = [enrich_item(item) for item in items]
        sources = []
        for source in states.values():
            count = sum(1 for item in enriched
                        if item["sourceId"] == source["id"]
                        and item["availability"] != "expired"
                        and (item["kind"] != "platform" or item.get("fetchedAt")))
            with_count = {**source, "count": count}
            sources.append({**with_count, "health": source_health(with_count, now)})
        by_url: dict = {}
        archive_all = []
        for item in enriched:
            if item["availability"] == "expired":
                archive_all.append(item)
                continue
            key = item["source"]["url"] if item["kind"] == "job" else item["id"]
            prior = by_url.get(key)
            if not prior or str(item.get("fetchedAt") or "") > str(prior.get("fetchedAt") or ""):
                by_url[key] = item
        deduped = dedupe_jobs(list(by_url.values()))
        # 真实项目库：信号加工 + 精选帖子，每张卡带原文链接（见 projects.py）
        project_cards, project_stats = build_project_library(
            deduped["items"], iso_now(now)[:10])
        deduped = {**deduped, "items": [*deduped["items"], *project_cards]}
        archive = sorted(archive_all, key=lambda it: str(it.get("changedAt") or ""),
                         reverse=True)[:ARCHIVED_LIMIT]
        feed_sources = [s for s in sources if s["kind"] == "jobs"]
        runs = [{"sourceId": r["sourceId"], "finishedAt": r["finishedAt"],
                 "status": r["status"], "count": r["count"], "message": r["message"]}
                for r in self.db.execute(
                    "SELECT source_id AS sourceId, finished_at AS finishedAt, status, "
                    "count, message FROM runs ORDER BY id DESC LIMIT 25").fetchall()]
        return {
            "items": deduped["items"], "archived": archive, "sources": sources,
            "runs": runs, "generatedAt": iso_now(now),
            "stats": {
                "jobs": sum(1 for it in deduped["items"] if it["kind"] == "job"),
                "signals": sum(1 for it in deduped["items"] if it["kind"] == "signal"),
                "deals": sum(1 for it in deduped["items"] if it.get("dealChannel")),
                "ai": sum(1 for it in deduped["items"] if it.get("aiSection")),
                "projects": project_stats["total"],
                "projectByPlatform": project_stats["byPlatform"],
                "projectByCategory": project_stats["byCategory"],
                "projectByEvidence": project_stats.get("byEvidence", {}),
                "projectByBand": project_stats.get("byBand", {}),
                "projectByOutcome": project_stats.get("byOutcome", {}),
                "projectByChannel": project_stats.get("byChannel", {}),
                "platforms": sum(1 for it in enriched if it["kind"] == "platform"),
                "connectedFeeds": sum(1 for s in feed_sources if s.get("lastSuccess")),
                "feedTotal": sum(1 for s in feed_sources if not s.get("disabled")),
                "checkedPlatforms": sum(1 for s in sources
                                        if s["kind"] == "platform" and s.get("lastSuccess")),
                "dedupedRemoved": deduped["removed"],
                "archivedTotal": len(archive_all),
                "domestic": domestic_count(deduped["items"]),
                "domesticShare": round(domestic_count(deduped["items"]) / max(1, len(deduped["items"])), 4),
            },
        }

    def close(self):
        self.db.close()
