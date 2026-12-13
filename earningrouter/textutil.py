"""文本工具：HTML 转纯文本、时间戳规范化（与 Node 版 connectors.mjs 对齐）。"""
from __future__ import annotations

import re
from datetime import datetime, timezone
from email.utils import parsedate_to_datetime
from html.parser import HTMLParser

_SKIP_TAGS = {"script", "style", "noscript"}
_BLOCK_TAGS = {"br", "p", "li", "h1", "h2", "h3", "h4"}


class _TextExtractor(HTMLParser):
    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.parts: list[str] = []
        self._skip_depth = 0

    def handle_starttag(self, tag, attrs):
        if tag in _SKIP_TAGS:
            self._skip_depth += 1
        elif tag in _BLOCK_TAGS and not self._skip_depth:
            self.parts.append("\n")

    def handle_endtag(self, tag):
        if tag in _SKIP_TAGS and self._skip_depth:
            self._skip_depth -= 1
        elif tag in _BLOCK_TAGS and not self._skip_depth:
            self.parts.append("\n")

    def handle_data(self, data):
        if not self._skip_depth:
            self.parts.append(data)


def js_len(text: str) -> int:
    """JS String.length（UTF-16 码元数）。"""
    return len(text.encode("utf-16-le")) // 2


def js_slice(text: str, limit: int) -> str:
    """JS String.slice(0, limit)（按 UTF-16 码元截断，不拆代理对）。"""
    if js_len(text) <= limit:
        return text
    out, used = [], 0
    for char in text:
        width = 2 if ord(char) > 0xFFFF else 1
        if used + width > limit:
            break
        out.append(char)
        used += width
    return "".join(out)


def plain_text(value, limit: int = 20000) -> str:
    """HTML/文本 -> 纯文本。非字符串返回 ''（与 Node 版一致）。"""
    if not isinstance(value, str):
        return ""
    parser = _TextExtractor()
    try:
        parser.feed(js_slice(value, 200000))
        parser.close()
    except Exception:
        text = re.sub(r"<[^>]+>", " ", js_slice(value, 200000))
    else:
        text = "".join(parser.parts)
    text = re.sub(r"[ \t]+", " ", text)
    text = re.sub(r"\n\s*\n", "\n", text)
    return js_slice(text.strip(), limit)


def timestamp(value, naive_tz=None) -> str | None:
    """任意时间表示 -> ISO8601 UTC 字符串；异常值返回 None，绝不抛错。"""
    ms = None
    if isinstance(value, bool):
        return None
    if isinstance(value, (int, float)):
        if value != value or value in (float("inf"), float("-inf")):
            return None
        ms = value * 1000 if abs(value) < 1e12 else value
    elif isinstance(value, str) and value.strip():
        text = value.strip()
        dt = None
        try:
            dt = datetime.fromisoformat(text.replace("Z", "+00:00"))
        except ValueError:
            try:
                dt = parsedate_to_datetime(text)
            except (TypeError, ValueError):
                dt = None
        if dt is None:
            return None
        if dt.tzinfo is None:
            # 国内源常给无时区北京时间，调用方传 naive_tz=+08 避免未来8小时
            dt = dt.replace(tzinfo=naive_tz or timezone.utc)
        ms = dt.timestamp() * 1000
    else:
        return None
    if ms is None or abs(ms) > 8.64e15:
        return None
    try:
        dt = datetime.fromtimestamp(ms / 1000, tz=timezone.utc)
    except (OverflowError, OSError, ValueError):
        return None
    # JS Date.toISOString(): 毫秒三位 + Z
    return dt.strftime("%Y-%m-%dT%H:%M:%S.") + f"{dt.microsecond // 1000:03d}Z"


def iso_now(now_ms: float | None = None) -> str:
    import time

    return timestamp((now_ms if now_ms is not None else time.time() * 1000) / 1000) or ""


def parse_iso_ms(value) -> float | None:
    """ISO 字符串 -> epoch 毫秒；无效返回 None。"""
    if not isinstance(value, str) or not value:
        return None
    try:
        dt = datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError:
        try:
            dt = parsedate_to_datetime(value)
        except (TypeError, ValueError):
            return None
    if dt is None:
        return None
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt.timestamp() * 1000
