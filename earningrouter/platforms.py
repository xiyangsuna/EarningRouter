"""平台入口与来源注册表（数据在 data/platforms.json，与 Node 版同步）。"""
from __future__ import annotations

import json
from pathlib import Path

from .open_sources import OPEN_SOURCES
from .signals import SIGNAL_SOURCES

_DATA = json.loads((Path(__file__).parent / "data" / "platforms.json").read_text("utf-8"))

PLATFORMS = _DATA["platforms"]
FEED_SOURCES = _DATA["feedSources"]

SOURCES = [
    *FEED_SOURCES,
    *SIGNAL_SOURCES,
    *OPEN_SOURCES,
    *[{"id": item["id"], "name": item["platform"], "url": item["url"], "docs": item["url"],
       "intervalMs": 24 * 3600000, "kind": "platform",
       "scope": "官方入驻 / 变现入口元数据，不是现有订单",
       "attribution": item["orderAccess"]} for item in PLATFORMS],
]
