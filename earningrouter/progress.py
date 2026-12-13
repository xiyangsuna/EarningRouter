"""采集进度日志：每来源开始/完成/耗时，flush 输出便于 Actions 定位卡点。"""
from __future__ import annotations

import os
import time

_START = time.monotonic()


def log(message: str) -> None:
    if os.environ.get("EARNINGROUTER_QUIET"):
        return
    print(f"[collect +{time.monotonic() - _START:7.1f}s] {message}", flush=True)


def env_seconds(name: str, default: float) -> float:
    try:
        value = float(os.environ.get(name) or default)
    except ValueError:
        return default
    return value if value > 0 else default
