"""v0.12 分批轮换采集：来源规模扩容后单轮只采一部分，每小时轮换。

槽位默认按 UTC 小时 epoch 推导（每小时构建自动前进一格），可用
EARNINGROUTER_ROTATION_SLOT 固定（测试/复现）。轮换采集返回
complete=False，旧快照条目合并保留，几轮后全量覆盖一遍。
"""
from __future__ import annotations

import math
import os
import time

from .progress import log


def rotation_slot(now: float | None = None) -> int:
    raw = os.environ.get("EARNINGROUTER_ROTATION_SLOT")
    if raw not in (None, ""):
        try:
            return int(raw)
        except ValueError:
            pass
    return int((now if now is not None else time.time()) // 3600)


def rotate_slice(items: list, per_round: int, label: str = "",
                 slot: int | None = None) -> tuple[list, dict]:
    """把 items 切成 per_round 大小的片，按槽位取一片。

    返回 (本轮子集, {slot, slices, total, taken, rotated})。
    """
    total = len(items)
    if per_round <= 0 or total <= per_round:
        return list(items), {"slot": 0, "slices": 1, "total": total,
                              "taken": total, "rotated": False}
    slices = math.ceil(total / per_round)
    current = (rotation_slot() if slot is None else slot) % slices
    start = current * per_round
    subset = list(items[start:start + per_round])
    info = {"slot": current, "slices": slices, "total": total,
            "taken": len(subset), "rotated": True}
    if label:
        log(f"{label} 轮换采集：第 {current + 1}/{slices} 片，"
            f"本轮 {len(subset)}/{total}（其余保留旧快照，下轮轮换）")
    return subset, info
