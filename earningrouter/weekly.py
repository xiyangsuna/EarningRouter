"""v0.10 周刊：每周 Top 10 搞钱帖子（学 ezindie 人工精选形态，自动排序）。

排序 = 新近度 + 证据强度 + 详情完整度，平台多样性封顶（每平台最多 2 条、
每作者最多 1 条），避免榜单被单一来源刷屏。每条给中文解读（详情一句话
+ 编辑点评可信点）与原帖链接；收益口径如实标注，不承诺收益。
生成 docs/weekly.html 静态页，并作为一条条目进 feed.xml。
"""
from __future__ import annotations

import html
from datetime import datetime, timezone

from .evidence import EVIDENCE_NAMES, OUTCOME_NAMES, REVENUE_BAND_NAMES
from .textutil import parse_iso_ms

_EVIDENCE_SCORE = {"verified": 30, "author-claimed": 18, "unverified": 6}


def weekly_score(card: dict, now_ms: float) -> float:
    score = _EVIDENCE_SCORE.get(card.get("revenueEvidence"), 6)
    detail = card.get("detail") or {}
    score += 14 if detail.get("infoLevel") == "deep" else 4
    if card.get("outcomeType") in ("failure", "zero-revenue"):
        score += 8  # 失败案例进周刊，防幸存者偏差
    published = parse_iso_ms(card.get("publishedAt"))
    if published:
        age_days = max(0.0, (now_ms - published) / 86_400_000)
        score += max(0.0, 40.0 - age_days * 0.8)  # 50 天后新近分归零
    verified = parse_iso_ms(card.get("verifiedAt"))
    if verified and now_ms - verified <= 7 * 86_400_000:
        score += 5  # 近期核验收录小额加分，不冒充发布时间
    if card.get("moneyKeywords"):
        score += 6
    if card.get("origin") == "auto":
        score -= 6  # 自动卡质量参差，周刊优先精选核验帖
    if card.get("risk") == "较高":
        score -= 15  # 卖课/引流类不进周刊推荐位
    return score


def select_weekly_top(cards: list[dict], limit: int = 10,
                      now_ms: float | None = None) -> list[dict]:
    """搞钱帖子中选 Top N：同作者 1 条、同平台最多 2 条。"""
    now = now_ms if now_ms is not None else datetime.now(timezone.utc).timestamp() * 1000
    pool = [c for c in cards if c.get("kind") == "project"
            and (c.get("moneyKeywords") or c.get("revenueClaim"))
            and not str(c.get("title") or "").startswith("[广告]")]
    ranked = sorted(pool, key=lambda c: weekly_score(c, now), reverse=True)
    picked, per_platform, authors = [], {}, set()
    for card in ranked:
        author = card.get("authorKey") or card.get("author") or ""
        platform = card.get("projectPlatform") or card.get("platform") or ""
        if author in authors or per_platform.get(platform, 0) >= 2:
            continue
        picked.append(card)
        authors.add(author)
        per_platform[platform] = per_platform.get(platform, 0) + 1
        if len(picked) >= limit:
            break
    return picked


def _esc(value) -> str:
    return html.escape(str(value or ""), quote=True)


def build_weekly_html(cards: list[dict], generated_at: str,
                      now_ms: float | None = None) -> str:
    top = select_weekly_top(cards, now_ms=now_ms)
    date = str(generated_at or "")[:10]
    entries = []
    for index, card in enumerate(top, 1):
        detail = card.get("detail") or {}
        note = detail.get("credibilityNote") or {}
        reading = detail.get("oneLiner") or card.get("descriptionExcerpt") \
            or card.get("description") or ""
        badges = " · ".join(filter(None, [
            EVIDENCE_NAMES.get(card.get("revenueEvidence"), ""),
            REVENUE_BAND_NAMES.get(card.get("revenueBand"), ""),
            OUTCOME_NAMES.get(card.get("outcomeType") or "", ""),
            "、".join(card.get("growthChannels") or []),
        ]))
        entries.append(f"""    <article>
      <h2>{index}. {_esc(card.get('title'))}</h2>
      <p class="meta">{_esc(card.get('projectPlatform'))} · {_esc(card.get('author'))} · {_esc(str(card.get('publishedAt') or '')[:10] or '日期未标注')} · {_esc(badges)}</p>
      <p>{_esc(reading)}</p>
      {f'<p class="note">{_esc(note.get("trust"))} {_esc(note.get("doubt"))}</p>' if note else ''}
      <p class="claim">收益口径：{_esc(card.get('revenue') or '原文未披露')}</p>
      <p><a href="{_esc((card.get('source') or {}).get('url'))}" target="_blank" rel="noopener noreferrer">查看原帖（{_esc(card.get('author'))}）</a>
      · <a href="./?money=1#project/{_esc(card.get('id'))}">盈路详情拆解</a></p>
    </article>""")
    body = "\n".join(entries) or "    <p>本期暂无符合条件的搞钱帖子。</p>"
    return f"""<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>盈路周刊 · 本周搞钱帖子 Top 10（{_esc(date)}）</title>
<meta name="description" content="盈路每周精选 10 条搞钱帖子：中文解读、收入证据分档、编辑点评与原帖链接。收益为作者自述或同步证据，非收益承诺。">
<link rel="alternate" type="application/rss+xml" title="盈路 RSS" href="./feed.xml">
<style>
body{{font-family:system-ui,-apple-system,"PingFang SC","Microsoft YaHei",sans-serif;max-width:760px;margin:0 auto;padding:24px 18px 48px;line-height:1.75;color:#22312a;background:#fcfdfb}}
h1{{font-size:28px;line-height:1.3}} article{{border-top:1px solid #e2e9e3;padding:18px 0}}
h2{{font-size:19px;line-height:1.45;margin:0 0 6px}} .meta{{color:#789379;font-size:13px;margin:0 0 8px}}
.note{{background:#f3f7f3;border-radius:8px;padding:10px 12px;font-size:14px}}
.claim{{color:#8a6d1f;font-size:14px}} a{{color:#286e4c}} footer{{color:#789379;font-size:13px;border-top:1px solid #e2e9e3;padding-top:16px}}
</style>
</head>
<body>
<header>
<p><a href="./">← 盈路 EarningRouter</a></p>
<h1>本周搞钱帖子 Top 10</h1>
<p>生成于 {_esc(date)} · 按新近度、收入证据强度与拆解完整度排序（同平台最多 2 条），含失败/零收入案例防幸存者偏差。收益口径逐条标注，非收益承诺。</p>
</header>
<main>
{body}
</main>
<footer>盈路 EarningRouter · <a href="./?money=1">全部搞钱帖子</a> · <a href="./feed.xml">RSS 订阅</a> · 原帖是唯一一手来源，细节以原文为准。</footer>
</body>
</html>
"""
