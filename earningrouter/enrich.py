"""纯业务逻辑：薪资标准化、技能提取、防骗评分、跨源去重、来源健康。

与 Node 版 server/enrich.mjs 逐项对齐。全部为启发式并在 UI 标注；
汇率是固定参考值（非实时），原始币种/周期始终保留。
"""
from __future__ import annotations

import math
import re
import time

from .textutil import parse_iso_ms

FX_TO_CNY = {
    "CNY": 1, "USD": 7.2, "EUR": 7.8, "GBP": 9.1, "CAD": 5.2, "AUD": 4.7,
    "NZD": 4.3, "CHF": 8.1, "JPY": 0.048, "HKD": 0.92, "SGD": 5.4, "PLN": 1.8,
    "INR": 0.086, "BRL": 1.4, "MXN": 0.42, "ZAR": 0.4, "AED": 1.96,
    "SEK": 0.69, "NOK": 0.67, "DKK": 1.05, "CZK": 0.31, "RON": 1.57,
    "HUF": 0.02, "PHP": 0.124, "IDR": 0.00045,
}
FX_NOTE = "按固定参考汇率折算（非实时汇率）：USD≈¥7.2、EUR≈¥7.8、GBP≈¥9.1；时薪按每月 160 小时、周薪按每月 4.33 周折算，仅供横向比较。"

_PERIOD_TO_MONTHLY = {
    "hourly": 160, "hour": 160, "daily": 21, "day": 21, "weekly": 4.33,
    "week": 4.33, "fortnightly": 2.17, "monthly": 1, "month": 1,
    "annual": 1 / 12, "yearly": 1 / 12, "year": 1 / 12,
}


def _round10(value: float) -> int:
    # JS Math.round 是四舍五入（.5 向上），Python round 是银行家舍入，需对齐
    return math.floor(value / 10 + 0.5) * 10


def normalize_salary(salary):
    """结构化薪资 -> 约月薪 CNY 区间；币种/周期未披露返回 None，不猜测。"""
    if not salary or (not salary.get("min") and not salary.get("max")):
        return None
    currency = str(salary.get("currency") or "").upper()
    period = str(salary.get("period") or "").lower()
    fx = FX_TO_CNY.get(currency)
    factor = _PERIOD_TO_MONTHLY.get(period)
    if not fx or not factor:
        return None

    def convert(value):
        if not isinstance(value, (int, float)) or isinstance(value, bool) or value <= 0:
            return None
        converted = _round10(value * fx * factor)
        return converted if converted >= 100 else None

    min_monthly = convert(salary.get("min"))
    max_monthly = convert(salary.get("max"))
    if not min_monthly and not max_monthly:
        return None
    return {"minMonthlyCNY": min_monthly, "maxMonthlyCNY": max_monthly,
            "currency": currency, "period": period, "note": FX_NOTE}


_CURRENCY_SYMBOLS = {"$": "USD", "€": "EUR", "£": "GBP", "¥": "CNY", "￥": "CNY"}


def parse_salary_text(text, assume_cny_monthly: bool = False):
    """解析自由文本薪资，如 "$14 - $20/hour"、"15-25k"（需显式 opt-in）。"""
    if not isinstance(text, str) or not text.strip():
        return None
    raw = text.strip()
    period = ""
    if re.search(r"hour|小时|时薪|/h\b", raw, re.I):
        period = "hourly"
    elif re.search(r"day|天|日薪", raw, re.I):
        period = "daily"
    elif re.search(r"week|周", raw, re.I):
        period = "weekly"
    elif re.search(r"month|月", raw, re.I):
        period = "monthly"
    elif re.search(r"year|annual|annum|年", raw, re.I):
        period = "annual"
    currency = ""
    symbol = re.search(r"[$€£¥￥]", raw)
    if symbol:
        currency = _CURRENCY_SYMBOLS[symbol.group(0)]
    code = re.search(r"\b(USD|EUR|GBP|CNY|RMB|CAD|AUD|PLN|INR|JPY|HKD|SGD)\b", raw, re.I)
    if code:
        currency = "CNY" if code.group(1).upper() == "RMB" else code.group(1).upper()
    numbers = []
    for match in re.finditer(r"(\d[\d,]*(?:\.\d+)?)\s*(k|K|万)?", raw):
        value = float(match.group(1).replace(",", ""))
        if not math.isfinite(value) or value <= 0:
            continue
        numbers.append(value * 10000 if match.group(2) == "万"
                       else value * 1000 if match.group(2) else value)
    if not numbers or len(numbers) > 4:
        return None
    if not currency and not period:
        if not assume_cny_monthly or not re.search(r"\dk", raw, re.I):
            return None
        currency, period = "CNY", "monthly"
    if not currency:
        currency = "CNY" if period and re.search(r"月|年|天|小时", raw) else ""
    if not period:
        period = "monthly" if currency == "CNY" else "annual"
    lo, hi = min(numbers), max(numbers)
    # 与 JS Number 一致：整数不带小数
    clean = lambda v: int(v) if float(v).is_integer() else v
    return {"min": clean(lo), "max": clean(hi if hi > lo else lo),
            "currency": currency, "period": period, "raw": raw[:80]}


SKILL_DICTIONARY = {
    "React": ["react", "reactjs", "react.js"],
    "Vue": ["vue", "vuejs", "vue.js", "vue3"],
    "Angular": ["angular"],
    "TypeScript": ["typescript"],
    "JavaScript": ["javascript"],
    "Node": ["node", "nodejs", "node.js"],
    "Python": ["python"],
    "Java": ["java"],
    "Go": ["golang", "go developer", "go engineer", "go语言"],
    "Rust": ["rust"],
    "PHP": ["php", "laravel"],
    "Ruby": ["ruby", "rails"],
    "Swift": ["swift", "ios"],
    "Kotlin": ["kotlin", "android"],
    "SQL": ["sql", "mysql", "postgresql", "postgres"],
    "AWS": ["aws", "amazon web services"],
    "Docker": ["docker", "kubernetes", "k8s"],
    "机器学习": ["machine learning", "ml engineer", "机器学习", "深度学习", "deep learning"],
    "数据分析": ["data analysis", "data analyst", "数据分析", "数据挖掘"],
    "产品经理": ["product manager", "product management", "产品经理"],
    "平面设计": ["graphic design", "visual design", "平面设计", "视觉设计"],
    "UI/UX 设计": ["ui/ux", "ux design", "ui design", "product design", "交互设计"],
    "视频剪辑": ["video editing", "video editor", "视频剪辑", "剪辑"],
    "内容写作": ["content writing", "copywriting", "technical writing", "文案", "写作"],
    "市场营销": ["marketing", "growth marketing", "seo", "市场营销", "运营推广"],
    "客户服务": ["customer support", "customer service", "客户服务", "客服"],
    "销售": ["sales representative", "sales manager", "sales executive",
             "account executive", "销售代表", "销售经理", "销售顾问"],
    "翻译": ["translation", "translator", "localization", "翻译", "本地化"],
    "教学": ["teaching", "tutor", "teacher", "教学", "教师"],
    "财务会计": ["accounting", "bookkeeping", "financial analyst", "会计", "出纳"],
    "人力资源": ["human resources manager", "hr manager", "talent acquisition",
                 "recruiter", "人力资源经理", "招聘专员", "招聘经理"],
    "项目管理": ["project management", "project manager", "项目管理"],
    "编程": ["software engineer", "software developer", "full stack", "full-stack",
             "backend", "frontend", "front-end", "back-end", "编程", "开发工程师",
             "前端", "后端", "全栈"],
}

_ALIAS_TO_CANONICAL = {}
for _canonical, _aliases in SKILL_DICTIONARY.items():
    _ALIAS_TO_CANONICAL[_canonical.lower()] = _canonical
    for _alias in _aliases:
        _ALIAS_TO_CANONICAL[_alias.lower()] = _canonical


def canonical_skill(skill) -> str:
    if not isinstance(skill, str):
        return ""
    return _ALIAS_TO_CANONICAL.get(skill.strip().lower(), skill.strip())


def _alias_pattern(alias: str) -> re.Pattern:
    escaped = re.escape(alias)
    if all(ord(c) < 128 for c in alias):
        return re.compile(rf"(?<![a-z0-9]){escaped}(?![a-z0-9])", re.I)
    return re.compile(escaped)


# 每技能一个合并正则预编译：snapshot 对数千条职位做技能提取，
# 逐别名现编译+逐个 search 会让本地 API 慢到十几秒。
def _combined_skill_pattern(aliases) -> re.Pattern:
    parts = []
    for alias in aliases:
        escaped = re.escape(alias)
        if all(ord(c) < 128 for c in alias):
            parts.append(rf"(?<![a-z0-9]){escaped}(?![a-z0-9])")
        else:
            parts.append(escaped)
    return re.compile("|".join(parts), re.I)


_SKILL_PATTERNS = [(canonical, _combined_skill_pattern(aliases),
                    tuple(alias.lower() for alias in aliases))
                   for canonical, aliases in SKILL_DICTIONARY.items()]


def extract_skills(text, source_tags=(), limit: int = 10) -> list:
    found, seen = [], set()

    def push(skill):
        canonical = canonical_skill(skill)
        if canonical and canonical.lower() not in seen:
            seen.add(canonical.lower())
            found.append(canonical)

    for tag in source_tags or []:
        if isinstance(tag, str):
            push(tag)
    haystack = str(text or "")
    haystack_lower = haystack.lower()
    for canonical, pattern, aliases_lower in _SKILL_PATTERNS:
        if len(found) >= limit:
            break
        if canonical.lower() in seen:
            continue
        # 子串预筛（C 速度）后再正则确认词边界，避免长文本逐技能全扫
        if any(alias in haystack_lower for alias in aliases_lower) \
                and pattern.search(haystack):
            push(canonical)
    return found[:limit]


_RISK_RULES = [
    (45, "描述出现入职/接单前付费信号（押金、培训费、保证金、垫付等）",
     r"押金|保证金|解锁费|刷单|垫付|先交钱|入职费|(?:先|交|付|收取)[^，。]{0,6}培训费|pay (a |the )?(fee|deposit|training)[^.]*(to start|before (starting|training|work))|required to pay[^.]*(fee|deposit)|upfront (fee|payment) (required|to start)"),
    (45, "出现代收转账/跑分/出租账户等涉嫌违法信号",
     r"代收|跑分|出租(银行卡|支付账户|支付宝|微信)|money mule|receive (and|&) forward (money|funds|payments)"),
    (35, "出现保证收益/稳赚类承诺话术",
     r"保证收益|稳赚|日入过千|月入过万.*(保证|轻松|无门槛)|guaranteed income|easy money|get rich quick"),
    (25, "要求提供验证码、共享屏幕或下载不明 App",
     r"验证码|共享屏幕|screen ?share.*(bank|password)|verification code.*(send|share)"),
    (20, "只留个人聊天账号联系、未披露公司主体",
     r"(加|联系).{0,6}(微信|qq|telegram|whatsapp).{0,12}(详聊|咨询|报名)|contact (me )?(on|via) (telegram|whatsapp)"),
]


def assess_risk(item) -> dict:
    """启发式防骗评估：标记文本信号，非雇主定性。"""
    text = f"{item.get('title') or ''}\n{item.get('description') or ''}"
    reasons, score = [], 0
    for points, reason, pattern in _RISK_RULES:
        if re.search(pattern, text, re.I):
            score += points
            reasons.append(reason)
    company = str(item.get("company") or "").strip()
    if item.get("kind") == "job" and (not company or re.search(r"发布者|unknown|未披露", company, re.I)):
        score += 15
        reasons.append("未披露可核验的公司主体（仅发布者账号），申请前先核验主体与合同")
    if item.get("kind") == "job" and len(str(item.get("description") or "").strip()) < 120:
        score += 10
        reasons.append("职位描述过短，工作内容与结算方式不明确")
    monthly = (item.get("salaryNorm") or {}).get("maxMonthlyCNY")
    if isinstance(monthly, (int, float)) and monthly > 200000:
        score += 20
        reasons.append("声明薪资折算月薪异常高（>¥200,000），核验是否为真实岗位与币种周期")
    level = "high" if score >= 45 else "medium" if score >= 20 else "low"
    return {"level": level, "score": score, "reasons": reasons,
            "note": "启发式风险提示，非雇主定性；出现红旗先停下核验主体、合同与结算方式。"}


def _normalize_key_part(value) -> str:
    text = str(value or "").lower()
    text = re.sub(r"\b(senior|junior|lead|staff|principal|remote|full[-_ ]?time|part[-_ ]?time|contract)\b", " ", text)
    text = re.sub(r"[^a-z0-9\u4e00-\u9fff]+", " ", text)
    return re.sub(r"\s+", " ", text.strip())


def dedupe_jobs(items):
    """跨来源同公司同标题合并，保留全部来源链接 alsoSources。"""
    groups: dict[str, list] = {}
    passthrough = []
    for item in items:
        if item.get("kind") != "job":
            passthrough.append(item)
            continue
        key = f"{_normalize_key_part(item.get('company'))}|{_normalize_key_part(item.get('title'))}"
        if not key.replace("|", "").strip():
            passthrough.append(item)
            continue
        groups.setdefault(key, []).append(item)
    removed = 0
    merged = []

    def richness(item):
        return (len(str(item.get("description") or ""))
                + (500 if item.get("salaryNorm") else 0)
                + len(item.get("skills") or []) * 50)

    for group in groups.values():
        by_source: dict[str, list] = {}
        for item in group:
            by_source.setdefault(item.get("sourceId"), []).append(item)
        if len(by_source) == 1:
            merged.extend(group)
            continue
        representatives = []
        for lst in by_source.values():
            ordered = sorted(lst, key=richness, reverse=True)
            representatives.append(ordered[0])
            merged.extend(ordered[1:])
        removed += len(representatives) - 1
        ordered = sorted(representatives, key=richness, reverse=True)
        primary = dict(ordered[0])
        primary["alsoSources"] = [
            {"sourceId": it.get("sourceId"),
             "name": (it.get("source") or {}).get("name") or it.get("platform"),
             "url": (it.get("source") or {}).get("url")}
            for it in representatives if it.get("id") != primary.get("id")
        ]
        primary["alsoSources"] = [e for e in primary["alsoSources"] if e["url"]]
        skills = []
        for it in representatives:
            for skill in it.get("skills") or []:
                if skill not in skills:
                    skills.append(skill)
        primary["skills"] = skills[:10]
        published = sorted(it["publishedAt"] for it in representatives if it.get("publishedAt"))
        if published:
            primary["publishedAt"] = published[-1]
        if not primary.get("salaryNorm"):
            with_salary = next((it for it in representatives if it.get("salaryNorm")), None)
            if with_salary:
                primary["salary"] = with_salary.get("salary")
                primary["salaryNorm"] = with_salary.get("salaryNorm")
        merged.append(primary)
    return {"items": merged + passthrough, "removed": removed}


def source_health(source, now_ms: float | None = None) -> dict:
    now = now_ms if now_ms is not None else time.time() * 1000
    if source.get("disabled") or source.get("status") == "disabled":
        return {"score": 0, "label": "未启用",
                "note": source.get("error") or "该来源未启用采集，未绕过访问限制。"}
    score = 0
    status = source.get("status")
    if status == "ready":
        score += 50
    elif status in ("running", "pending"):
        score += 25
    elif status == "limited":
        score += 15
    last_success = parse_iso_ms(source.get("lastSuccess"))
    if last_success is not None:
        age_hours = (now - last_success) / 3600000
        score += 30 if age_hours <= 2 else 22 if age_hours <= 26 else 12 if age_hours <= 72 else 4
    if (source.get("count") or 0) > 0:
        score += 10
    if source.get("complete"):
        score += 10
    score = min(100, score)
    if not source.get("lastSuccess") and status in ("pending", "running"):
        return {"score": score, "label": "待检查", "note": "新来源尚未完成首次采集。"}
    label = "健康" if score >= 80 else "可用" if score >= 55 else "受限" if score >= 30 else "异常"
    note = {"健康": "最近采集成功且数据新鲜。",
            "可用": "可采集，但覆盖或新鲜度有限。",
            "受限": "受限流/访问限制影响，保留旧快照并冷却。",
            "异常": "多次失败或长期未成功，数据可能过期。"}[label]
    return {"score": score, "label": label, "note": note}


EMPLOYMENT_TYPES = ["全职", "兼职", "合同制", "自由职业", "实习", "远程", "未披露"]
LEVELS = ["入门", "中级", "高级", "专家/负责人", "未披露"]


def normalize_employment_type(raw) -> str:
    text = str(raw or "").strip()
    if not text or re.search(r"未披露|unknown", text, re.I):
        return "未披露"
    if re.search(r"兼职|part[-_ ]?time|teilzeit|minijob", text, re.I):
        return "兼职"
    if re.search(r"实习|intern(ship)?|praktikum|werkstudent", text, re.I):
        return "实习"
    if re.search(r"自由职业|freelance|self[- ]?employed", text, re.I):
        return "自由职业"
    if re.search(r"全职|full[-_ ]?time|vollzeit|permanent|unbefristet", text, re.I):
        return "全职"
    if re.search(r"合同|contract|(?<!un)befristet|temporary|temp\b", text, re.I):
        return "合同制"
    if re.search(r"远程|remote", text, re.I):
        return "远程"
    return "未披露"


def normalize_level(raw) -> str:
    text = str(raw or "").strip()
    if not text or re.search(r"未披露|unknown", text, re.I):
        return "未披露"
    if re.search(r"principal|staff|lead|head|director|vp|chief|负责人|专家|总监", text, re.I):
        return "专家/负责人"
    if re.search(r"senior|sr\.?|高级|资深", text, re.I):
        return "高级"
    if re.search(r"junior|jr\.?|entry|入门|初级|助理", text, re.I):
        return "入门"
    if re.search(r"mid|intermediate|中级", text, re.I):
        return "中级"
    return "未披露"


_SIGNAL_RISK_RULES = [
    (40, "出现保证收益/稳赚/躺赚类承诺话术（卖课割韭菜常见）",
     r"保证收益|稳赚|躺赚|日入过千|月入过万|guaranteed (income|profit)|get rich quick|easy money"),
    (30, "出现付费课程/社群强引流信号（限时名额、老师带单、私域催付）",
     r"限时名额|老师带单|带你赚钱|付费(课程|社群|圈子).{0,10}(报名|加入|名额)|私信.{0,6}(报名|领取|加入)|加(我)?(微信|v信).{0,10}(领取|报名|带你)"),
    (35, "出现刷单/垫付/代收转账等涉嫌违法信号",
     r"刷单|垫付|代收|跑分|出租(银行卡|支付账户)"),
    (20, "出现收益截图式宣传（截图不可核验，不代表真实收入）",
     r"收益截图|到账截图|提现截图|晒收益"),
]


def assess_signal_risk(item) -> dict:
    text = f"{item.get('title') or ''}\n{item.get('description') or ''}"
    reasons, score = [], 0
    for points, reason, pattern in _SIGNAL_RISK_RULES:
        if re.search(pattern, text, re.I):
            score += points
            reasons.append(reason)
    level = "high" if score >= 40 else "medium" if score >= 20 else "low"
    return {"level": level, "score": score, "reasons": reasons,
            "note": "启发式风险提示，非作者定性；卖课/引流内容先核验主体、合同与退款规则。"}


def enrich_item(item) -> dict:
    """富集单条职位/信号（幂等，返回副本）。"""
    if item.get("kind") == "signal":
        return {**item, "riskAssessment": assess_signal_risk(item)}
    if item.get("kind") != "job":
        return item
    skills = extract_skills(f"{item.get('title')} {item.get('description') or ''}",
                            item.get("skills") or [])
    salary_norm = item.get("salaryNorm") or normalize_salary(item.get("salary"))
    employment_raw = item.get("employmentTypeRaw", item.get("employmentType"))
    level_raw = item.get("levelRaw", item.get("level"))
    enriched = {
        **item, "skills": skills, "salaryNorm": salary_norm,
        "employmentTypeRaw": employment_raw, "levelRaw": level_raw,
        "employmentType": normalize_employment_type(employment_raw),
        "level": normalize_level(level_raw),
    }
    enriched["riskAssessment"] = assess_risk(enriched)
    return enriched
