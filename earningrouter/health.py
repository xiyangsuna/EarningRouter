"""健康检查载荷（与 Node 版 server/health.mjs 对齐）。"""
from __future__ import annotations

from .textutil import iso_now


def health_payload(snapshot, scheduler=None, now_ms=None) -> dict:
    scheduler = scheduler or {}
    sources = (snapshot or {}).get("sources") or []
    return {
        "status": "ok",
        "service": "earningrouter",
        "time": iso_now(now_ms),
        "stats": (snapshot or {}).get("stats")
                 or {"jobs": 0, "platforms": 0, "connectedFeeds": 0, "checkedPlatforms": 0},
        "sources": {
            "total": len(sources),
            "ready": sum(1 for s in sources if s["status"] == "ready"),
            "limitedOrError": sum(1 for s in sources
                                  if s["status"] in ("limited", "error", "restricted", "blocked")),
            "disabled": sum(1 for s in sources
                            if s.get("disabled") or s["status"] == "disabled"),
        },
        "scheduler": {"running": bool(scheduler.get("running")),
                      "lastTick": scheduler.get("lastTick")},
        "note": "机会信息为公开来源聚合，非收益承诺；投入前请核验资格与风险。",
    }
