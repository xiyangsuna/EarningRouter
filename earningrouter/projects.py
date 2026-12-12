"""真实项目库：把全网信号与精选帖子加工成有出处、可点开原文的项目卡。

原则（用户批评「项目不够真实、怎么做要有帖子链接」后的硬标准）：
- 每张卡必须有原始帖子/视频链接、作者/账号、平台、发布时间、分类；
- 「怎么做」步骤提炼自原文标题/摘要可见信息并标注出处，原文没说的标未知；
- 收益数字一律标注「作者自述，未核验」；卖课/保证收益类标注高风险；
- 精选帖子（X/小红书/抖音/B站/知乎）存 data/projects.json，逐条公开核验后收录，
  核验不了的不放，绝不编造链接。
"""
from __future__ import annotations

import hashlib
import json
import re
from pathlib import Path

DATA_DIR = Path(__file__).resolve().parent / "data"

# 细分类体系（项目库主分类）-> 现有 8 大类映射（兼容旧筛选/匹配）
PROJECT_CATEGORIES = {
    "AI工具变现": "digital",
    "跨境电商": "commerce",
    "内容带货": "content",
    "技能接单": "freelance",
    "数字产品": "digital",
    "本地服务": "local",
    "实体小生意": "retail",
    "平台任务": "tasks",
    "远程工作": "freelance",
}
PROJECT_PLATFORMS = ["X", "Telegram", "YouTube", "小红书", "抖音", "B站", "知乎"]

_CATEGORY_RULES = [
    ("跨境电商", r"dropship|shopify|amazon|etsy|ebay|跨境|外贸|独立站|tiktok shop|temu|速卖通|print on demand|t-shirt store|online store|ecom"),
    ("AI工具变现", r"\bai\b|chatgpt|claude|gpt|人工智能|智能体|agent|自动化|faceless|ai app|ai video|ai influencer"),
    ("数字产品", r"digital product|notion template|template|ebook|kdp|coloring book|course|saas|app\b|software|数字产品|模板|电子书"),
    ("内容带货", r"youtube channel|tiktok|instagram|creator|带货|短视频|直播|小红书|抖音|b站|粉丝|涨粉|内容创作|faceless channel"),
    ("实体小生意", r"摆摊|开店|加盟|实体|小吃|市集|零售|奶茶|咖啡店"),
    ("本地服务", r"家教|本地|上门|维修|保洁|摄影|本地服务|同城"),
    ("平台任务", r"paid per task|标注|数据标注|evaluator|annotation|任务|刷单|问卷|survey"),
    ("技能接单", r"freelanc|接单|设计|剪辑|翻译|开发|编程|写作|consult|agency|服务"),
    ("远程工作", r"remote|远程|hiring|招聘|岗位|职位"),
]

_PROJECT_KEYWORDS = re.compile(
    r"how (i|to|we)|step.by.step|side hustle|make money|making money|built|build|start|"
    r"income|revenue|mrr|/month|per month|business|store|app|channel|教程|实操|复盘|副业|赚钱|变现|接单|项目|月入|收益|课程",
    re.I)
_CLICKBAIT = re.compile(r"get rich|rich quick|guaranteed|保证收益|稳赚|躺赚|暴富|一夜|月入过万.*保证", re.I)
_COURSE_SELL = re.compile(r"my course|join my|free course|报名|课程.*(优惠|名额)|私聊.*课程|sell.*course", re.I)
_REVENUE = re.compile(
    r"(\$\s?[\d,]+(?:\.\d+)?\s?(?:k|m|万)?\s?(?:/month|/mo|per month|a month|mrr|/day|per day|a day|/year|per year)?"
    r"|月入\s?[\d,.]+\s?[万kK]?|年入\s?[\d,.]+\s?[万kK]?|收入\s?[\d,.]+\s?[万kK元]?)", re.I)
_TOOLS = ["Claude", "ChatGPT", "Shopify", "Amazon KDP", "Etsy", "TikTok", "YouTube",
          "Notion", "AutoDS", "Higgsfield", "Codex", "Reddit", "X", "Fiverr", "Upwork"]


def classify_project(text: str, fallback: str = "技能接单") -> str:
    low = (text or "").lower()
    for name, pattern in _CATEGORY_RULES:
        if re.search(pattern, low, re.I):
            return name
    return fallback


def revenue_claim(text: str) -> str | None:
    match = _REVENUE.search(text or "")
    if not match:
        return None
    claim = match.group(1).strip()
    return claim if any(ch.isdigit() for ch in claim) else None


def risk_for(text: str) -> tuple[str, str]:
    if _CLICKBAIT.search(text or ""):
        return "较高", "含保证收益/暴富类话术，重点核验，勿付费入局"
    if _COURSE_SELL.search(text or ""):
        return "较高", "含卖课/引流话术，先核验主体、退款规则与真实交付"
    if revenue_claim(text):
        return "中等", "收益为作者自述，未经本站核验；先小规模验证再投入"
    return "中等", "作者观点与个案，不代表可复制；核验资格、成本与结算"


def _steps_from(text: str, platform: str) -> list[str]:
    tools = [t for t in _TOOLS if re.search(rf"\b{re.escape(t)}\b", text or "", re.I)]
    steps = [f"打开原文链接，核对作者的方法、条件与时间背景（出处：{platform} 原帖/原视频）"]
    if tools:
        steps.append(f"原文提到的工具/渠道：{'、'.join(tools[:4])}，先确认你所在地区可用与费用")
    else:
        steps.append("原文未明确工具清单（未知），从原文评论/简介里核对所需工具与账号资格")
    steps.append("用最小成本复刻一遍核心动作（一个产品/一条内容/一次交付），记录工时与真实回款")
    steps.append("验证有真实需求后再放大；出现付费解锁、押金、代收转账立即停下核验")
    return steps


def _card(*, title, author, platform, url, published_at, category, summary,
          origin, verified_at, budget="unknown", difficulty="未知", tags=None):
    text = f"{title} {summary}"
    risk, risk_note = risk_for(text)
    claim = revenue_claim(text)
    digest = hashlib.sha1(url.encode()).hexdigest()[:16]
    return {
        "id": f"project-{digest}",
        "sourceId": "project-library",
        "kind": "project",
        "title": title.strip()[:160],
        "subtitle": f"{author} · {platform}",
        "description": summary.strip()[:1200] or "原文摘要未提供，请打开原始链接查看。",
        "category": PROJECT_CATEGORIES.get(category, "tasks"),
        "projectCategory": category,
        "projectPlatform": platform,
        "platform": platform,
        "author": author,
        "mark": platform[:1],
        "color": "#eef6f0",
        "mode": "offline" if category in ("本地服务", "实体小生意") else "online",
        "budget": budget,
        "difficulty": difficulty,
        "regions": ["global"],
        "locationText": "以原文地区与资格为准，需自行核验",
        "skills": tags or [category],
        "revenue": f"作者自述：{claim}（未核验）" if claim else "原文未披露收益（未知）",
        "revenueClaim": claim,
        "settlement": "以原文平台结算规则为准；本站不经手资金，不承诺收益",
        "risk": risk,
        "riskNote": risk_note,
        "steps": _steps_from(text, platform),
        "stepSource": f"步骤提炼自{platform}原文标题/摘要可见信息，细节以原文为准",
        "source": {"name": f"{platform} 原文 · {author}", "url": url},
        "featured": False,
        "publishedAt": published_at,
        "expiresAt": None,
        "company": author,
        "employmentType": "真实项目",
        "level": "未披露",
        "origin": origin,
        "verifiedAt": verified_at,
        "availability": "listed",
        "sourceStatus": "ready",
    }


def _is_project_signal(item: dict) -> bool:
    text = f"{item.get('title') or ''} {item.get('descriptionExcerpt') or item.get('description') or ''}"
    return bool(_PROJECT_KEYWORDS.search(text))


def derive_projects_from_signals(signals: list[dict], verified_at: str) -> tuple[list[dict], dict]:
    """YouTube/Telegram 自动收集信号 -> 项目卡。返回 (cards, 统计)。"""
    cards, seen_titles = [], set()
    stats = {"youtube": 0, "telegram": 0, "skipped": 0, "highRisk": 0, "deduped": 0}
    per_channel: dict[str, int] = {}
    ordered = sorted(signals, key=lambda s: str(s.get("publishedAt") or ""), reverse=True)
    for item in ordered:
        platform = item.get("signalPlatform") or item.get("platform")
        if platform not in ("YouTube", "Telegram"):
            continue
        url = (item.get("source") or {}).get("url") or ""
        title = (item.get("title") or "").strip()
        author0 = item.get("company") or item.get("subtitle") or platform
        # Telegram 纯招聘频道归职位，不重复做项目卡；其余频道的具体机会/方法提炼成卡
        if platform == "Telegram" and author0 in ("Remote Jobs by Remote OK", "TalentsForAI Jobs"):
            stats["skipped"] += 1
            continue
        tg_project = platform == "Telegram" and bool(re.search(
            r"tip of the day|how to win|sell this|jobs worth|freelancer of|广告|家教|翻译|剪辑|策划|教师|画师|客服|本地化|推广|标注|顾问|开发",
            title, re.I)) and not title.startswith("[远程工作]")
        if not url or not title or not (_is_project_signal(item) or tg_project):
            stats["skipped"] += 1
            continue
        # 同频道同主题去重（Starter Story 同一人多条只留最新一条）
        author = item.get("company") or item.get("subtitle") or platform
        dedupe_key = re.sub(r"[^a-z0-9\u4e00-\u9fff]+", "", title.lower())[:40]
        if dedupe_key in seen_titles:
            stats["deduped"] += 1
            continue
        cap = 10 if platform == "YouTube" else 15
        if per_channel.get(author, 0) >= cap:
            stats["skipped"] += 1
            continue
        seen_titles.add(dedupe_key)
        per_channel[author] = per_channel.get(author, 0) + 1
        summary = item.get("descriptionExcerpt") or item.get("description") or ""
        category = classify_project(f"{title} {summary} {item.get('signalTopic') or ''}")
        card = _card(title=title, author=author, platform=platform, url=url,
                     published_at=item.get("publishedAt"), category=category,
                     summary=summary, origin="auto", verified_at=verified_at,
                     tags=[category, item.get("signalTopic") or platform])
        if card["risk"] == "较高":
            stats["highRisk"] += 1
        cards.append(card)
        stats["youtube" if platform == "YouTube" else "telegram"] += 1
    return cards, stats


def load_curated_projects(verified_at: str) -> list[dict]:
    path = DATA_DIR / "projects.json"
    if not path.exists():
        return []
    raw = json.loads(path.read_text("utf-8"))
    cards = []
    for entry in raw.get("projects") or []:
        if not entry.get("url") or not entry.get("title") or not entry.get("author"):
            continue
        category = entry.get("category") or classify_project(
            f"{entry['title']} {entry.get('summary') or ''}")
        if category not in PROJECT_CATEGORIES:
            category = classify_project(f"{entry['title']} {entry.get('summary') or ''}")
        card = _card(
            title=entry["title"], author=entry["author"],
            platform=entry["platform"],
            url=entry["url"].replace("http://", "https://", 1),
            published_at=entry.get("publishedAt"), category=category,
            summary=entry.get("summary") or "", origin="curated",
            verified_at=entry.get("verifiedAt") or verified_at,
            budget=entry.get("budget") or "unknown",
            difficulty=entry.get("difficulty") or "未知",
            tags=entry.get("tags") or [category])
        if entry.get("steps"):
            card["steps"] = entry["steps"]
            card["stepSource"] = "步骤提炼自原文可见方法，细节以原文为准"
        if entry.get("revenueClaim"):
            card["revenueClaim"] = entry["revenueClaim"]
            card["revenue"] = f"作者自述：{entry['revenueClaim']}（未核验）"
        if entry.get("riskNote"):
            card["riskNote"] = entry["riskNote"]
        cards.append(card)
    return cards


def build_project_library(items: list[dict], verified_at: str) -> tuple[list[dict], dict]:
    signals = [it for it in items if it.get("kind") == "signal"]
    derived, stats = derive_projects_from_signals(signals, verified_at)
    curated = load_curated_projects(verified_at)
    by_url = {}
    for card in [*curated, *derived]:
        by_url.setdefault(card["source"]["url"], card)
    cards = sorted(by_url.values(),
                   key=lambda c: str(c.get("publishedAt") or ""), reverse=True)
    by_platform: dict[str, int] = {}
    by_category: dict[str, int] = {}
    for card in cards:
        by_platform[card["projectPlatform"]] = by_platform.get(card["projectPlatform"], 0) + 1
        by_category[card["projectCategory"]] = by_category.get(card["projectCategory"], 0) + 1
    return cards, {**stats, "curated": len(curated), "total": len(cards),
                   "byPlatform": by_platform, "byCategory": by_category}


def validate_project_cards(cards: list[dict]) -> list[str]:
    problems = []
    for card in cards:
        url = (card.get("source") or {}).get("url") or ""
        if not url.startswith("https://"):
            problems.append(f"{card.get('id')} 缺真实原文链接")
        if card.get("projectPlatform") not in PROJECT_PLATFORMS:
            problems.append(f"{card.get('id')} 平台不在体系内")
        if card.get("projectCategory") not in PROJECT_CATEGORIES:
            problems.append(f"{card.get('id')} 分类不在体系内")
        if not card.get("author") or not card.get("steps"):
            problems.append(f"{card.get('id')} 缺作者/步骤")
    return problems
