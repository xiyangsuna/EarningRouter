"""v0.10 借鉴头部站：收入证据分档、收入区间、增长渠道、失败案例与编辑点评。

借鉴 Indie Hackers（自述 vs Stripe 验证分档）、TrustMRR（支付数据验证）、
Starter Story（收入区间/启动成本筛选）、ezindie（编辑点评带质疑）。

保守原则（不误判）：
- verified 只给有支付/后台/官方同步证据的宣称（如 TrustMRR 同步），
  仅仅提到 Stripe 作为收款工具、截图、转述过期快照都不算验证；
- 收入区间只解析口径明确的月收入（MRR/月入/ARR 折算/近30天/日入折算），
  累计收入、爆发期（48 小时/首 49 天）、时薪、预期话术、他人转述、
  币种未注明一律归「未知」并标注原因，不硬折算；
- 增长渠道只从原文可见文本提取，提不到就不标，不按平台想当然。
"""
from __future__ import annotations

import re
import warnings

# 借用评估（铁律：成熟开源优先）：
# - scrapinghub/price-parser（BSD-3，0.4.0/2025-02）覆盖西文价格与币种
#   符号提取，以可选适配借用为币种兜底；它不识别「美金/澳元/万」等
#   中文金额语义，也不做周期口径判定，故中文收入逻辑仍为薄自研层；
# - Ailln/cn2an（MIT，活跃维护）覆盖中文数字→阿拉伯数字转换，以可选
#   适配借用处理「净利润二万」类中文数字金额；范围数字（两三万）其
#   转换会失败并告警，适配层捕获后保持未转换（保守不猜）；
# - 未安装可选依赖时全部走下方正则兜底，零依赖主链路不变。启用方式：
#   把 price-parser、cn2an 加入 requirements-optional.txt（见汇报）。
try:
    from price_parser import Price as _PriceParser
except Exception:
    _PriceParser = None
try:
    import cn2an as _cn2an
except Exception:
    _cn2an = None

EVIDENCE_TIERS = ("verified", "author-claimed", "unverified")
EVIDENCE_NAMES = {
    "verified": "已验证收入",
    "author-claimed": "作者自述",
    "unverified": "未核验",
}
REVENUE_BANDS = ("zero", "lt1k", "1k-10k", "gt10k", "unknown")
REVENUE_BAND_NAMES = {
    "zero": "零收入",
    "lt1k": "<$1k/月",
    "1k-10k": "$1k–10k/月",
    "gt10k": "$10k+/月",
    "unknown": "收入区间未知",
}
GROWTH_CHANNELS = (
    "SEO", "X", "Reddit", "YouTube", "短视频", "联盟营销", "社区",
    "付费广告", "应用商店", "Product Hunt", "Hacker News",
    "电商平台", "邮件通讯", "线下/同城",
)
OUTCOME_TYPES = ("failure", "zero-revenue", "retrospective")
OUTCOME_NAMES = {
    "failure": "失败/关闭",
    "zero-revenue": "零收入",
    "retrospective": "复盘",
}

# 固定参考汇率（与 enrich.FX_TO_CNY 一致，非实时，仅供区间归类）
_FX_TO_USD = {"USD": 1.0, "CNY": 1 / 7.2, "EUR": 7.8 / 7.2, "GBP": 9.1 / 7.2,
              "AUD": 4.7 / 7.2, "HKD": 0.92 / 7.2}

# ---------------------------------------------------------------- 证据分档
_VERIFIED_RE = re.compile(
    r"TrustMRR[^，。；]{0,32}(同步|公开合计|验证)|支付(数据)?验证|"
    r"Stripe\s*(验证|流水核验|后台核验)|后台流水(核验|验证)|官方数据核验|"
    r"payment[- ]verified|verified revenue", re.I)
# 转述/过期/引用页口径：即使提到 TrustMRR 也降回自述/未核验
_SECOND_HAND_RE = re.compile(r"转述|过期快照|引用页|文中(称|举例)|举例|他人|嘉宾被称")
_EXAMPLE_RE = re.compile(
    r"示例|测算|估算|案例口径|页面口径|观点性|预期话术|非作者收入|非个人(账目|收入)|"
    r"市场区间|无金额证据|金额未公开|未公开金额|无具体金额|标题宣称.*无|利润率")
_CLAIM_RE = re.compile(r"作者自述|自述|宣称|截图|MRR|ARR|月入|收入|赚|变现|revenue|income", re.I)
# 中文收入表述扩充（保守口径）：强表述（自带周期/口径语义）可直接判自述；
# 弱表述（利润/流水/回本等）须同句带金额数字才判，避免把方法论泛谈误判为收入宣称。
_CN_STRONG_CLAIM_RE = re.compile(
    r"月流水|月营收|月销售额|月销量|月净利润|月纯利润|月利润|月到手|月毛收入|月GMV|"
    r"日流水|日销售额|年流水|年营收|年销售额|净利润|纯利润|到手收入|"
    r"实际到手|到账收入|月赚|月挣|每月赚|每月挣|月均收入|月均流水", re.I)
_CN_WEAK_CLAIM_RE = re.compile(r"流水|营收|销售额|毛收入|毛利|利润|到手|回本|盈利|GMV|月销|日销", re.I)
_CN_AMOUNT_NEAR_RE = re.compile(r"[\d][\d,]*(?:\.\d+)?\s*(?:万|k|K|元|块|美元|美金|刀)?")


def _cn_claim_hit(text: str) -> str | None:
    """返回命中的中文收入表述（强表述或弱表述+近邻金额），无命中返回 None。"""
    strong = _CN_STRONG_CLAIM_RE.search(text or "")
    if strong:
        return strong.group(0)
    for weak in _CN_WEAK_CLAIM_RE.finditer(text or ""):
        window = text[max(0, weak.start() - 16):weak.end() + 16]
        if _CN_AMOUNT_NEAR_RE.search(window):
            return weak.group(0)
    return None


def derive_evidence(claim: str | None, *, origin: str = "auto",
                    explicit: str | None = None) -> tuple[str, str]:
    """返回 (tier, 说明)。explicit 为精选数据显式标注，优先采用。"""
    if explicit in EVIDENCE_TIERS:
        return explicit, {
            "verified": "精选收录时显式标注：有支付/后台/官方同步证据（见收益宣称出处）",
            "author-claimed": "精选收录时显式标注：作者自述，未经独立审计",
            "unverified": "精选收录时显式标注：无可核验的收入证据",
        }[explicit]
    text = claim or ""
    if text and _VERIFIED_RE.search(text) and not _SECOND_HAND_RE.search(text):
        return "verified", "收益数字有支付/后台同步证据（如 TrustMRR 同步），非仅作者截图；仍为毛收入口径，不等于利润"
    if not text:
        return "unverified", "原文未披露收入金额，无可核验的收入证据"
    if _EXAMPLE_RE.search(text):
        return "unverified", "金额为示例/测算/案例或观点口径，不是作者个人账目，未核验"
    if _SECOND_HAND_RE.search(text) and "作者自述" not in text:
        return "unverified", "金额为转述/引用他人说法，未核验到一手账目"
    if _CLAIM_RE.search(text):
        return "author-claimed", "作者自述收入，未经独立审计；截图与帖文都可造假，勿当可复刻结果"
    cn_hit = _cn_claim_hit(text)
    if cn_hit:
        return "author-claimed", f"作者自述收入（含中文收入表述「{cn_hit}」），未经独立审计；流水/销售额为毛口径，不等于利润"
    return "unverified", "收益表述不明确，未核验"


# ---------------------------------------------------------------- 收入区间
_AMOUNT_RE = re.compile(
    r"(?P<cur>\$|£|€|¥|￥|人民币|美元|美金)?\s*"
    r"(?P<num>[\d,]+(?:\.\d+)?)\s*"
    r"(?P<mult>[kKmMwW](?![a-zA-Z])|万)?\s*"
    r"(?P<unit>美元|美金|澳元|港元|元|人民币|块)?")
_PERIOD_MONTHLY = re.compile(
    r"MRR|/mo\b|/month|per month|a month|月入|每月|月收入|月总收入|月均|/月|近\s?30\s?天|近四周|monthly|"
    r"月流水|月营收|月销售额|月净利润|月纯利润|月利润|月到手|月毛收入|月GMV|月销|月卖|月赚|月挣|每月流水|每月到手", re.I)
_PERIOD_ANNUAL = re.compile(
    r"ARR|/year|per year|年入|年收入|/年|AdSense/年|年约挣|一年挣|年流水|年营收|年销售额|年净利润|年到手", re.I)
_PERIOD_DAILY = re.compile(r"/day|per day|a day|日入|每天|日销|/天|日流水|日销售额|日均流水|日到手", re.I)
# 毛口径表述：折算月收入时须在标注中明示非利润
_GROSS_RE = re.compile(r"流水|销售额|营收|GMV|毛收入|毛利|月销|日销", re.I)
# 中文语境币种推定：中文收入名词 + 万/元/块金额时推定人民币（标注推定，未核验币种）
_CN_CURRENCY_CONTEXT_RE = re.compile(
    r"月入|月流水|月营收|月销售额|净利润|纯利润|到手|营收|销售额|流水|月赚|月挣|人民币|元|块", re.I)
# 这些口径不折算月收入：累计/爆发期/时薪/单均/预期/他人转述
_HARD_NO_CONVERT_RE = re.compile(
    r"预期|可能月入|做得好月入|转述|举例|文中称|观点性|案例口径|测算|示例|"
    r"币种未注明|未注明周期|周期未注明|非利润|收入示例|标题宣称.*简介称")
_NO_CONVERT_RE = re.compile(
    r"累计|总收入|总计|首\s?\d+\s?天|\d+\s?小时|/\s?\d+\s?天|要价|售价|/单|每单|"
    r"/小时|时薪")
_ZERO_RE = re.compile(
    r"零收入|zero revenue|revenue (so far )?(is )?zero|收入为\s?0|赚了\s?0|没赚到钱|"
    r"无收入|没有收入|\$0(\.00)?\s*(MRR|revenue|收入)?(?![\d-])|0\s?收入", re.I)


def _amount_usd(match: re.Match, context: str,
                cn_converted: bool = False) -> tuple[float | None, bool]:
    """返回 (USD 金额, 币种是否推定)。币种不明且无中文语境依据时不猜。"""
    num = float(match.group("num").replace(",", ""))
    mult = (match.group("mult") or "").lower()
    if mult == "k":
        num *= 1_000
    elif mult == "m":
        num *= 1_000_000
    elif mult in ("万", "w"):
        num *= 10_000
    cur = match.group("cur") or match.group("unit") or ""
    inferred = False
    if cur in ("$", "美元", "美金"):
        currency = "USD"
    elif cur == "£":
        currency = "GBP"
    elif cur == "€":
        currency = "EUR"
    elif cur == "澳元":
        currency = "AUD"
    elif cur == "港元":
        currency = "HKD"
    elif cur in ("¥", "￥", "人民币", "元", "块"):
        currency = "CNY"
    elif re.search(r"澳元|AUD", context):
        currency = "AUD"
    elif re.search(r"美金|美元|USD", context):
        currency = "USD"
    elif (mult in ("万", "w") or cn_converted) and _CN_CURRENCY_CONTEXT_RE.search(context):
        # 币种缺省标注：中文收入语境下「3万」推定人民币，标注中明示推定
        currency = "CNY"
        inferred = True
    else:
        # 可选借用 price-parser 兜底西文币种符号（如 ₽/zł 等长尾符号）
        if _PriceParser is not None:
            try:
                parsed = _PriceParser.fromstring(match.group(0), currency_hint=context)
                symbol_map = {"$": "USD", "€": "EUR", "£": "GBP",
                              "¥": "CNY", "￥": "CNY"}
                currency = symbol_map.get(parsed.currency or "")
                if currency and parsed.amount is not None:
                    return float(parsed.amount) * _FX_TO_USD[currency], False
            except Exception:
                pass
        return None, False  # 币种不明不猜
    return num * _FX_TO_USD[currency], inferred


_CN_NUMERAL_RE = re.compile(r"[一二两三四五六七八九十百千万亿]")


def parse_monthly_revenue_usd(claim: str | None,
                              context: str = "") -> tuple[float | None, str]:
    """保守解析月收入（USD）。无法确定口径返回 (None, 原因)。"""
    text = (claim or "").strip()
    cn_converted = False
    if _cn2an is not None and text and _CN_NUMERAL_RE.search(text):
        try:
            with warnings.catch_warnings():
                warnings.simplefilter("ignore")
                transformed = _cn2an.transform(text, "cn2an")
            if transformed != text and re.search(r"\d", transformed):
                text = transformed
                cn_converted = True
        except Exception:
            pass
    haystack = f"{text} {context or ''}"
    if not text:
        if _ZERO_RE.search(haystack):
            return 0.0, "原文明确零收入"
        return None, "原文未披露收入金额"
    if _ZERO_RE.search(text) and not re.search(r"\$[1-9]", text):
        return 0.0, "原文明确零收入"
    if _HARD_NO_CONVERT_RE.search(text):
        return None, "预期/转述/示例/币种或周期未注明等口径，不折算月收入"
    if _NO_CONVERT_RE.search(text):
        # 例外：同一宣称里另有明确 MRR/月入口径时以该口径为准
        # （如「MRR $3,918；近30天 $12,037」「$600 MRR；累计$38,584」）
        if not re.search(r"MRR|月入|月收入|月总收入|/月|/mo\b|月流水|月营收|月销售额|月净利润|月到手", text, re.I):
            return None, "累计/爆发期/时薪等口径，不折算月收入"
    # 找带周期口径的金额：周期词须出现在金额前后 30 字符内；
    # 同句多金额时按「周期口径等级 > 周期词与金额距离」选最贴合者，
    # 避免日均金额被邻近的月口径词误吞（如「日均销售额800、月销售额25000」）
    def _period_distance(pattern, start, end):
        best_dist = None
        for hit in pattern.finditer(text):
            if hit.end() < start - 30 or hit.start() > end + 30:
                continue
            dist = max(start - hit.end(), hit.start() - end, 0)
            if best_dist is None or dist < best_dist:
                best_dist = dist
        return best_dist

    best: tuple[tuple, float, str] | None = None
    for match in _AMOUNT_RE.finditer(text):
        if not any(ch.isdigit() for ch in match.group(0)):
            continue
        start, end = match.span()
        window = text[max(0, start - 30):min(len(text), end + 30)]
        # 金额本身是日期/年份/订阅数等噪音时跳过
        if re.fullmatch(r"20\d\d", match.group("num")):
            continue
        if re.search(r"付费订阅|粉丝|用户|订单", window) and \
                not _PERIOD_MONTHLY.search(window):
            continue
        usd, inferred = _amount_usd(match, haystack, cn_converted=cn_converted)
        if usd is None:
            continue
        suffix = "；币种未注明，按中文金额语境推定人民币折算（推定，未核验币种）" if inferred else ""
        if cn_converted:
            suffix += "；中文数字经 cn2an 转换"
        gross = "；流水/销售额为毛口径，非利润" if _GROSS_RE.search(window) else ""
        candidates = []
        dist_m = _period_distance(_PERIOD_MONTHLY, start, end)
        if dist_m is not None:
            candidates.append((3, dist_m, usd,
                               f"按月收入/MRR 口径归类（固定参考汇率）{gross}{suffix}"))
        dist_a = _period_distance(_PERIOD_ANNUAL, start, end)
        if dist_a is not None:
            candidates.append((2, dist_a, usd / 12,
                               f"按年收入/ARR 折算月均（固定参考汇率）{gross}{suffix}"))
        dist_d = _period_distance(_PERIOD_DAILY, start, end)
        if dist_d is not None:
            candidates.append((1, dist_d, usd * 30,
                               f"按日收入×30 折算月均，仅供区间归类{gross}{suffix}"))
        if not candidates:
            continue
        score, dist, value, note = min(candidates, key=lambda c: (-c[0], c[1]))
        rank = (score, -dist)
        if best is None or rank > best[0]:
            best = (rank, value, note)
    if best is None:
        return None, "金额周期或币种不明确，不折算月收入"
    return round(best[1], 2), best[2]


def revenue_band(monthly_usd: float | None) -> str:
    if monthly_usd is None:
        return "unknown"
    if monthly_usd <= 0:
        return "zero"
    if monthly_usd < 1000:
        return "lt1k"
    if monthly_usd <= 10000:
        return "1k-10k"
    return "gt10k"


# ---------------------------------------------------------------- 增长渠道
_CHANNEL_RULES: list[tuple[str, re.Pattern]] = [
    ("SEO", re.compile(r"\bSEO\b|搜索引擎|谷歌排名|google ranking|organic search|关键词排名", re.I)),
    ("X", re.compile(r"build in public|公开构建|在\s?X\s?(上|发帖|推广|增长)|推文|twitter|tweet", re.I)),
    ("Reddit", re.compile(r"reddit", re.I)),
    ("YouTube", re.compile(r"youtube|油管|频道订阅|视频广告收入|adsense", re.I)),
    ("短视频", re.compile(r"tiktok|抖音|快手|短视频|reels|shorts|小红书笔记|直播带货", re.I)),
    ("联盟营销", re.compile(r"affiliate|联盟营销|佣金推广|带货佣金|分销佣金", re.I)),
    ("社区", re.compile(r"社区获客|社群运营|在社区|discord 社区|telegram 群|微信群|indie hackers|论坛发帖|community building", re.I)),
    ("付费广告", re.compile(r"付费广告|投广告|广告投放|facebook ads|google ads|meta ads|信息流广告|投流", re.I)),
    ("应用商店", re.compile(r"app store|google play|应用商店|小程序|chrome (web )?store|插件商店", re.I)),
    ("Product Hunt", re.compile(r"product hunt", re.I)),
    ("Hacker News", re.compile(r"hacker news|show hn|hn 首页", re.I)),
    ("电商平台", re.compile(r"shopify|etsy|amazon|亚马逊|ebay|独立站|闲鱼|淘宝|拼多多|跨境电商|tiktok shop", re.I)),
    ("邮件通讯", re.compile(r"newsletter|邮件通讯|邮件列表|订阅通讯|substack", re.I)),
    ("线下/同城", re.compile(r"摆摊|线下|同城|市集|夜市|实体店|门店|本地获客|探店", re.I)),
]


def extract_growth_channels(text: str, explicit: list | None = None) -> list[str]:
    channels: list[str] = []
    for channel in explicit or []:
        if channel in GROWTH_CHANNELS and channel not in channels:
            channels.append(channel)
    for channel, pattern in _CHANNEL_RULES:
        if channel not in channels and pattern.search(text or ""):
            channels.append(channel)
    return channels[:6]


# ---------------------------------------------------------------- 失败/复盘
_FAILURE_RE = re.compile(
    r"失败|关闭了|关停|shut down|shutdown|死了|放弃了|亏损|亏了|翻车|倒闭|"
    r"failed|failure|post-?mortem|graveyard|没做起来|做不起来", re.I)
_ZERO_OUTCOME_RE = re.compile(
    r"零收入|zero revenue|revenue (so far )?(is )?zero|没赚到钱|无收入|没有收入|"
    r"基本无收入|前期.*无收入|50%\s?项目零收入|一半.*零收入|\$0\s*MRR|0\s?个付费|"
    r"没有付费用户|无人付费|nobody (used|paid)|zero users|没有用户", re.I)
_RETRO_RE = re.compile(r"复盘|回顾|教训|lessons|what i got wrong|踩坑|血泪|post-?mortem", re.I)
# 从 $0 起步的成功叙事不是零收入案例
_FROM_ZERO_RE = re.compile(r"从\s?\$?0|from \$0|from zero|从零.*到|0\s?到\s?\$?\d", re.I)


def derive_outcome(title: str, summary: str, claim: str | None,
                   explicit: str | None = None) -> str | None:
    if explicit in OUTCOME_TYPES:
        return explicit
    text = f"{title} {summary} {claim or ''}"
    if _FAILURE_RE.search(f"{title} {claim or ''}") or re.search(
            r"shut down|shutdown|关停|倒闭|关闭了", summary, re.I):
        return "failure"
    if _ZERO_OUTCOME_RE.search(text) and not _FROM_ZERO_RE.search(text):
        if _RETRO_RE.search(text) or re.search(r"后几个|后来.*收入|合计可", text):
            return "retrospective"
        return "zero-revenue"
    if _RETRO_RE.search(text):
        return "retrospective"
    return None


# ---------------------------------------------------------------- 编辑点评
def credibility_note(*, title: str, author: str, platform: str,
                     claim: str | None, evidence: str, origin: str,
                     info_level: str, published_at: str | None,
                     outcome: str | None, risk: str,
                     explicit: dict | None = None) -> dict:
    """可信点/存疑点各一句，基于已有证据字段撰写，不编造新事实。"""
    if isinstance(explicit, dict) and explicit.get("trust") and explicit.get("doubt"):
        return {"trust": str(explicit["trust"])[:240],
                "doubt": str(explicit["doubt"])[:240]}
    if evidence == "verified":
        trust = "可信点：收益数字有支付/后台同步证据（见宣称出处），不是只有一张可 P 的截图。"
    elif outcome in ("failure", "zero-revenue"):
        trust = "可信点：作者公开承认失败/零收入，与只晒成功案例的帖子相比，动机上更少夸大。"
    elif origin == "curated" and info_level == "deep":
        trust = f"可信点：{platform} 原帖链接、作者与核验日期齐全，拆解逐条标注出处，可回原文对照。"
    elif claim:
        trust = f"可信点：{platform} 原文可点开核对，收益宣称带具体金额与口径，不是空喊口号。"
    else:
        trust = f"可信点：{platform} 原文可点开核对，作者未用收益数字做标题党。"
    if evidence == "verified":
        doubt = "存疑点：同步数字多为毛收入口径，未扣退款、平台分成与成本，且会随时间变化，不等于利润。"
    elif not claim:
        doubt = "存疑点：原文未披露收入金额，无法判断这条路实际赚不赚钱，只能当方法参考。"
    elif re.search(r"转述|引用|过期", claim):
        doubt = "存疑点：金额为转述/引用口径，未核验到一手账目，数字可能已过期或被加工。"
    elif re.search(r"累计|总收入|48\s?小时|首\s?\d+\s?天", claim):
        doubt = "存疑点：金额是累计或爆发期口径，不能当月收入外推，爆发后能否持续未知。"
    elif risk == "较高":
        doubt = "存疑点：含卖课/引流或保证收益类话术，收益宣称有营销动机，先核验主体与退款规则。"
    elif info_level == "limited":
        doubt = "存疑点：原文信息有限，收益为作者自述未审计，成本与获客细节未披露，不可直接外推。"
    else:
        doubt = "存疑点：收益为作者自述，未经独立审计；个案结果受时机、存量流量与成本口径影响，不代表可复刻。"
    if published_at and str(published_at)[:4].isdigit() and int(str(published_at)[:4]) <= 2024:
        doubt = doubt.rstrip("。") + f"；且帖子发布于 {str(published_at)[:10]}，平台规则与竞争格局可能已变。"
    return {"trust": trust, "doubt": doubt}


def author_key(author: str | None) -> str:
    """作者归一化键：同一作者多卡串联用。"""
    text = re.sub(r"\s+", "", (author or "").strip().lower())
    return text.lstrip("@")


# 上下文兜底扫描：revenueClaim 提取层漏掉的中文收入表述（标题/正文直述）。
# 保守门槛：收入名词与金额须近邻（≤16 字），且窗口内无提问/预期/示例/转述标记。
_CN_CONTEXT_CLAIM_RE = re.compile(
    r"(?:月流水|月营收|月销售额|月净利润|月纯利润|月到手|月毛收入|月GMV|月入|月赚|月挣|"
    r"净利润|纯利润|实际到手|日流水|日销售额|年流水|年营收|年销售额|年净利润)"
    r"[^，。；！？?]{0,16}?[\d][\d,]*(?:\.\d+)?\s*(?:万|k|K|元|块|美元|美金)?"
    r"|[\d][\d,]*(?:\.\d+)?\s*(?:万|元|块)[^，。；！？?]{0,8}?"
    r"(?:月流水|月入|净利润|到手|月销售额|月营收)", re.I)
_CN_CONTEXT_BLOCK_RE = re.compile(
    r"多少|如何|怎么|怎样|求助|请问|能不能|可以吗|预期|目标|争取|希望|计划|示例|测算|估算|"
    r"转述|举例|听说|据说|别人|他人|嘉宾|卖课|保证|稳赚|躺赚|轻松|无门槛|零基础")


def _cn_context_claim(context: str) -> str | None:
    for match in _CN_CONTEXT_CLAIM_RE.finditer(context or ""):
        window = context[max(0, match.start() - 24):match.end() + 24]
        if _CN_CONTEXT_BLOCK_RE.search(window):
            continue
        if _EXAMPLE_RE.search(window) or _SECOND_HAND_RE.search(window):
            continue
        return match.group(0).strip()[:48]
    return None


def enrich_project_card(card: dict, *, explicit: dict | None = None) -> dict:
    """给项目卡补 v0.10 字段（原地修改并返回）。explicit 为精选条目显式标注。"""
    explicit = explicit or {}
    claim = card.get("revenueClaim")
    detail = card.get("detail") or {}
    detail_text = " ".join([
        str(detail.get("oneLiner") or ""), str(detail.get("businessModel") or ""),
        " ".join(str(s.get("step") or "") for s in detail.get("howAuthorDid") or []),
    ])
    context = f"{card.get('title') or ''} {card.get('description') or ''} {detail_text}"
    evidence, evidence_note = derive_evidence(
        claim, origin=card.get("origin") or "auto",
        explicit=explicit.get("revenueEvidence"))
    monthly_usd, band_note = parse_monthly_revenue_usd(claim, context)
    if evidence == "unverified" and not explicit.get("revenueEvidence"):
        snippet = _cn_context_claim(context)
        if snippet:
            evidence = "author-claimed"
            evidence_note = (f"标题/正文含中文收入表述「{snippet}」，按作者自述标注，"
                             "未经独立审计；流水/销售额为毛口径，不等于利润")
            if not claim:
                card["revenueClaim"] = snippet
                claim = snippet
            if monthly_usd is None:
                monthly_usd, band_note = parse_monthly_revenue_usd(snippet, context)
    if explicit.get("revenueBand") in REVENUE_BANDS:
        band_note = "精选收录时显式标注收入区间（口径见收益宣称）"
    outcome = derive_outcome(card.get("title") or "", card.get("description") or "",
                             claim, explicit=explicit.get("outcomeType"))
    card["revenueEvidence"] = evidence
    card["revenueEvidenceNote"] = evidence_note
    card["monthlyRevenueUSD"] = monthly_usd
    card["revenueBand"] = explicit.get("revenueBand") if explicit.get("revenueBand") in REVENUE_BANDS else revenue_band(monthly_usd)
    card["revenueBandNote"] = band_note
    card["growthChannels"] = extract_growth_channels(
        context, explicit=explicit.get("growthChannels"))
    card["outcomeType"] = outcome
    card["authorKey"] = author_key(card.get("author"))
    if isinstance(card.get("detail"), dict):
        card["detail"]["credibilityNote"] = credibility_note(
            title=card.get("title") or "", author=card.get("author") or "",
            platform=card.get("projectPlatform") or card.get("platform") or "",
            claim=claim, evidence=evidence, origin=card.get("origin") or "auto",
            info_level=detail.get("infoLevel") or "limited",
            published_at=card.get("publishedAt"), outcome=outcome,
            risk=card.get("risk") or "中等",
            explicit=explicit.get("credibilityNote"))
    return card


# ------------------------------------------------------------ 项目卡同题去重（索引层）
_HN_PREFIX_RE = re.compile(r"^(show hn|ask hn|tell hn|launch hn)\s*[:：]\s*", re.I)


def project_title_core(title: str | None) -> str:
    """项目卡标题归一化键：去 HN 前缀、标点与空白，只留字母数字与汉字。"""
    text = _HN_PREFIX_RE.sub("", str(title or "").strip())
    return re.sub(r"[^a-z0-9\u4e00-\u9fff]+", "", text.lower())


def _project_url_key(url: str | None) -> str:
    """原文链接归一化键：忽略协议/www/尾斜杠与追踪参数，保留内容标识参数。

    HN 保留 item id、YouTube 保留 v= 等标识参数，避免把同域名不同
    内容（如 youtube.com/watch 的不同视频）误判为同一帖。
    """
    text = str(url or "").strip().lower()
    text = re.sub(r"^https?://", "", text)
    text = re.sub(r"^www\.", "", text)
    text = text.split("#", 1)[0]
    if "?" in text:
        base, query = text.split("?", 1)
        kept = [pair for pair in query.split("&") if pair
                and not pair.startswith(("utm_", "ref=", "ref_", "fbclid", "gclid"))]
        text = base + ("?" + "&".join(sorted(kept)) if kept else "")
    return text.rstrip("/")


def _project_richness(card: dict):
    detail = card.get("detail") or {}
    return (1 if card.get("origin") == "curated" else 0,
            1 if detail.get("infoLevel") == "deep" else 0,
            len(str(card.get("description") or card.get("descriptionExcerpt") or "")),
            1 if card.get("revenueClaim") else 0,
            str(card.get("publishedAt") or ""))


def dedupe_project_cards(cards: list) -> tuple[list, int]:
    """同标题+同作者（或同标题+同原文链接）的项目卡合并为一张。

    标题用 project_title_core（去 HN 前缀/标点），作者用 author_key；
    标题核心过短（<8 字，如裸「Show HN」）不参与合并，避免误并不同帖。
    保留最丰富者（精选 > deep > 正文长 > 有收益宣称 > 较新），其余
    链接入 alsoSources 并标 mergedCount。返回 (去重后列表, 合并条数)。
    """
    groups: dict[tuple, list] = {}
    order: list[tuple] = []
    by_core_url: dict[tuple, tuple] = {}
    passthrough = []
    for card in cards:
        core = project_title_core(card.get("title"))
        if len(core) < 8:
            passthrough.append(card)
            continue
        key = (core, author_key(card.get("author")))
        url_key = _project_url_key((card.get("source") or {}).get("url"))
        # 同标题+同链接视为同帖（作者拼写变体），并入已有同链接组
        if url_key and (core, url_key) in by_core_url:
            groups[by_core_url[(core, url_key)]].append(card)
            continue
        if key not in groups:
            groups[key] = []
            order.append(key)
        groups[key].append(card)
        if url_key:
            by_core_url.setdefault((core, url_key), key)
    merged_cards = []
    removed = 0
    for key in order:
        group = groups[key]
        if len(group) == 1:
            merged_cards.append(group[0])
            continue
        removed += len(group) - 1
        ranked = sorted(group, key=_project_richness, reverse=True)
        primary = dict(ranked[0])
        primary["alsoSources"] = [
            {"name": (c.get("source") or {}).get("name"),
             "url": (c.get("source") or {}).get("url"),
             "author": c.get("author")}
            for c in ranked[1:] if (c.get("source") or {}).get("url")
        ]
        primary["mergedCount"] = len(group) - 1
        merged_cards.append(primary)
    return merged_cards + passthrough, removed
