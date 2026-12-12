"""搞钱关键词矩阵：全来源定向筛选具体搞钱帖子/项目。

中英文关键词应用于 HN / Product Hunt / GitHub / RSSHub / 现有信号源，
命中关键词随条目标注（moneyKeywords），前端「搞钱帖子」视图据此聚合。
"""
from __future__ import annotations

import re

MONEY_KEYWORDS = [
    # 中文
    "搞钱", "副业", "赚钱", "接单", "变现", "月入", "年入", "日入",
    "兼职", "带货", "摆摊", "开店", "跨境", "独立开发", "被动收入",
    "自由职业", "远程工作", "收入复盘", "创业", "卖课", "知识付费",
    # 英文
    "side hustle", "make money", "making money", "make money online",
    "indie hacker", "revenue", "mrr", "arr", "build in public",
    "passive income", "freelance", "monetize", "monetization",
    "first dollar", "first paying", "paying customers", "profitable",
    "bootstrapped", "solo founder", "micro saas", "microsaas",
    "digital product", "dropshipping", "print on demand", "etsy shop",
    "youtube channel", "faceless", "affiliate", "newsletter revenue",
]

_PATTERNS = []
for _kw in MONEY_KEYWORDS:
    if re.fullmatch(r"[a-z ]+", _kw):
        _PATTERNS.append((_kw, re.compile(rf"(?<![a-z]){re.escape(_kw)}(?![a-z])", re.I)))
    else:
        _PATTERNS.append((_kw, re.compile(re.escape(_kw))))


def money_keywords(text: str) -> list[str]:
    """返回命中的搞钱关键词（去重、保序）。"""
    haystack = text or ""
    return [kw for kw, pattern in _PATTERNS if pattern.search(haystack)]


def is_money_post(text: str) -> bool:
    return bool(money_keywords(text))
