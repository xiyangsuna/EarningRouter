"""内容深度增强（可选依赖，缺失/被限时降级，不影响主链路）。

- youtube-transcript-api (MIT)：给 YouTube 项目卡补字幕全文拆解要点
- trafilatura (Apache-2.0)：给知乎/博客/Substack/Medium 精选链接补正文提炼

零依赖原则的例外：两库均为可选依赖（requirements-optional.txt），
未安装时函数返回 None，详情维持现有摘要并标注信息有限。
"""
from __future__ import annotations

import re
import threading

from .textutil import plain_text


def _with_timeout(fn, timeout: float):
    """可选依赖的网络调用无超时参数时，用守护线程硬限时，超时降级 None。"""
    box = {}

    def work():
        try:
            box["value"] = fn()
        except BaseException:  # noqa: BLE001
            box["value"] = None

    thread = threading.Thread(target=work, daemon=True)
    thread.start()
    thread.join(max(0.05, timeout))
    return None if thread.is_alive() else box.get("value")


def youtube_transcript_text(video_id: str, max_chars: int = 6000,
                            timeout: float = 8.0) -> str | None:
    """取字幕全文（自动字幕优先中文/英文）；不可用/超时返回 None。"""
    return _with_timeout(lambda: _youtube_transcript_text(video_id, max_chars),
                         timeout)


def _youtube_transcript_text(video_id: str, max_chars: int = 6000) -> str | None:
    try:
        from youtube_transcript_api import YouTubeTranscriptApi
    except ImportError:
        return None
    try:
        api = YouTubeTranscriptApi()
        try:
            fetched = api.fetch(video_id, languages=["zh-Hans", "zh", "en"])
            snippets = fetched.snippets
            text = " ".join(s.text for s in snippets)
        except AttributeError:
            # 旧版 API
            rows = YouTubeTranscriptApi.get_transcript(
                video_id, languages=["zh-Hans", "zh", "en"])
            text = " ".join(row.get("text", "") for row in rows)
    except Exception:
        return None
    text = plain_text(text, max_chars)
    return text or None


def article_text(url: str, max_chars: int = 6000,
                 timeout: float = 8.0) -> str | None:
    """trafilatura 提取公开文章正文；不可用/超时返回 None。"""
    return _with_timeout(lambda: _article_text(url, max_chars), timeout)


def _article_text(url: str, max_chars: int = 6000) -> str | None:
    try:
        import trafilatura
    except ImportError:
        return None
    try:
        downloaded = trafilatura.fetch_url(url)
        if not downloaded:
            return None
        extracted = trafilatura.extract(downloaded)
    except Exception:
        return None
    text = plain_text(extracted, max_chars)
    return text or None


def transcript_key_points(text: str, limit: int = 4) -> list[str]:
    """从字幕/正文里挑含做法/收益语境的句子作为拆解要点（启发式）。"""
    if not text:
        return []
    pattern = re.compile(
        r"make|made|earn|revenue|income|mrr|sell|built|build|start|step|"
        r"赚钱|收入|月入|变现|接单|卖|做|方法|步骤|成本|利润", re.I)
    points = []
    for chunk in re.split(r"(?<=[。！？.!?])\s+|\n+", text):
        chunk = chunk.strip()
        if 25 <= len(chunk) <= 220 and pattern.search(chunk):
            points.append(chunk)
        if len(points) >= limit:
            break
    return points


def enrich_project_detail(card: dict, timeout: float = 8.0) -> dict:
    """给单张项目卡补字幕/正文要点（可选依赖可用时）。原地修改并返回。"""
    detail = card.get("detail") or {}
    url = (card.get("source") or {}).get("url") or ""
    platform = card.get("projectPlatform")
    text = None
    source_label = ""
    if platform == "YouTube":
        match = re.search(r"(?:v=|shorts/|youtu\.be/)([A-Za-z0-9_-]{6,})", url)
        if match:
            text = youtube_transcript_text(match.group(1), timeout=timeout)
            source_label = "YouTube 字幕全文提炼（作者自述）"
    elif platform in ("知乎", "博客/RSS", "Medium", "Substack"):
        text = article_text(url, timeout=timeout)
        source_label = f"{platform} 正文提炼（作者自述）"
    if not text:
        return card
    points = transcript_key_points(text)
    if not points:
        return card
    how = detail.get("howAuthorDid") or []
    existing = {entry.get("step") for entry in how}
    for point in points:
        if point not in existing:
            how.append({"step": point, "source": source_label})
    detail["howAuthorDid"] = how[:8]
    detail["contentEnriched"] = source_label
    if detail.get("infoLevel") == "limited" and len(how) >= 4:
        detail["infoLevel"] = "deep"
    card["detail"] = detail
    return card
