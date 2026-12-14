"""双语总结（v0.16）：给任意条目生成中英总结/怎么做/赛道/见解。

设计原则（与全站口径一致）：
- 规则+模板为默认且零依赖、纯函数可测：只引用原文已有信息，
  收益数字只原样引用 revenueClaim 或原文片段并标注证据档位，
  绝不编造收益、步骤出处或「已核验」结论；
- 英文版用模板句式 + 保留原标题；原文摘录本身是英文时才引用摘录，
  中文摘录不做机器硬译，英文只给结构化要点；
- 视频平台（YouTube/B站/抖音）无字幕时 contentBasis='title-only'，
  总结明确标注「仅标题摘要」，且不拿简介冒充视频内容；
- LLM 为可选增强：仅当环境变量 EARNINGROUTER_LLM_API_KEY 存在时
  才调用 OpenAI 兼容 chat completions（EARNINGROUTER_LLM_BASE_URL /
  EARNINGROUTER_LLM_MODEL 可选）；超时/报错/返回不合法/出现原文
  没有的金额数字时，一律降级回规则版。默认无 key 不发任何请求。

字段兼容说明：本项目条目的 ``subtitle`` 是作者行（如
「Starter Story · YouTube」），不是字幕。因此字幕优先取
transcript/subtitleText/captions 等字段；``subtitle`` 仅当长度
足够长（>=120 字）时才视为字幕文本，短作者行不会被误用。
"""
from __future__ import annotations

import json
import os
import re
import urllib.request

__all__ = ["bilingual_summary", "summarize_items", "classify_track",
           "content_basis", "llm_configured", "TRACKS",
           "SUMMARY_KEYS", "LLM_ENV_KEYS"]

SUMMARY_KEYS = ("summaryZh", "summaryEn", "howToZh", "howToEn",
                "trackZh", "trackEn", "insightZh", "insightEn",
                "suitableZh", "suitableEn", "risksZh", "risksEn",
                "method", "contentBasis")

LLM_ENV_KEYS = ("EARNINGROUTER_LLM_API_KEY", "EARNINGROUTER_LLM_BASE_URL",
                "EARNINGROUTER_LLM_MODEL")
_LLM_DEFAULT_BASE_URL = "https://api.openai.com/v1"
_LLM_DEFAULT_MODEL = "gpt-4o-mini"
_LLM_DEFAULT_TIMEOUT = 15.0

_VIDEO_PLATFORMS = ("youtube", "b站", "bilibili", "哔哩哔哩", "抖音", "douyin")
_TRANSCRIPT_FIELDS = ("transcript", "transcriptText", "subtitleText",
                      "captions", "captionText", "subtitles")
_BODY_FIELDS = ("fullText", "bodyText", "articleText", "contentText", "body")
_DESC_FIELDS = ("description", "descriptionExcerpt", "summary",
                "excerpt", "content")
_SUBTITLE_MIN_CHARS = 120  # subtitle 短于此视为作者行，不是字幕

# ---------------------------------------------------------------- 赛道表
# 每条赛道：中英名、关键词正则、适合谁（中英）、主要风险（中英）、
# 通用起步步骤（中英各 4 步；原文有具体做法时排在前面，模板补齐）。
TRACKS = [
    {
        "zh": "AI工具", "en": "AI tools",
        "pattern": r"\bai\b|chatgpt|claude|gpt|人工智能|智能体|agent|自动化|大模型|提示词|prompt|ai工具|ai应用|ai app|faceless",
        "suitableZh": "会用 AI 工具、愿意做小产品并快速验证付费意愿的人",
        "suitableEn": "People comfortable with AI tools who can ship a small product and test willingness to pay fast",
        "risksZh": "工具与模型迭代快、同质化竞争、平台政策与 API 成本变化",
        "risksEn": "Fast model churn, copycat competition, platform policy and API cost changes",
        "howZh": ["锁定一个具体人群的具体痛点，先确认已有付费竞品",
                  "用 AI 工具/现成组件做最小可用版本，只保留一个核心功能",
                  "接好收款链接并定一个可验证的价格，找首批真实用户试用",
                  "看注册与付费数据决定迭代、换人群还是止损"],
        "howEn": ["Pick one concrete pain point for one concrete audience; confirm paid competitors exist",
                  "Build a minimal version with AI tools, keeping a single core feature",
                  "Add a payment link, set a testable price, and get first real users",
                  "Decide from signup/payment data whether to iterate, pivot, or stop"],
    },
    {
        "zh": "内容带货", "en": "Content & affiliate commerce",
        "pattern": r"带货|短视频|直播|小红书|抖音|b站|粉丝|涨粉|内容创作|橱窗|佣金|affiliate|creator|monetiz|youtube channel|tiktok|instagram|podcast|faceless channel|newsletter",
        "suitableZh": "能持续产出内容、愿意露脸或做垂类账号并复盘数据的人",
        "suitableEn": "Creators who can publish consistently in a niche and review their metrics",
        "risksZh": "流量波动与平台规则、选品售后、商单与佣金结算不确定",
        "risksEn": "Traffic volatility, platform rules, product after-sales, and uncertain commission settlement",
        "howZh": ["定垂类定位与目标人群，拆 5 个对标账号的爆款结构",
                  "批量做 3 条内容发布，标题带人群/场景关键词",
                  "复盘播放与互动数据，保留表现最好的选题方向",
                  "挂好变现入口（橱窗/商单/联盟链接），核验合作方资质后放量"],
        "howEn": ["Choose a niche and audience; break down 5 comparable accounts' hit formats",
                  "Publish 3 pieces of content with audience/scenario keywords in titles",
                  "Review views and engagement; keep the best-performing topics",
                  "Add monetization links (shop/brand deals/affiliate) after verifying partners"],
    },
    {
        "zh": "跨境电商", "en": "Cross-border e-commerce",
        "pattern": r"跨境|外贸|独立站|dropship|shopify|amazon|etsy|ebay|tiktok shop|temu|速卖通|print on demand|卖给老外|ecom|online store|亚马逊",
        "suitableZh": "能处理选品、物流与海外平台规则，接受先小批量测款的人",
        "suitableEn": "Sellers who can handle sourcing, logistics, and overseas marketplace rules, starting with small test batches",
        "risksZh": "侵权与封店、物流与退货成本、广告费与汇率波动",
        "risksEn": "IP complaints and account bans, logistics/returns costs, ad spend and FX swings",
        "howZh": ["选轻小、低售后、无侵权风险的品类，查 3 个竞品售价",
                  "算清进货+物流+平台费+广告的单均成本，毛利不够直接换品",
                  "小批量上架测款，标题主图对标竞品但不抄袭",
                  "小预算测广告或内容引流，按转化与利润决定补货或下架"],
        "howEn": ["Pick a light, low-return, low-IP-risk product; check 3 competitors' prices",
                  "Cost out sourcing + shipping + platform fees + ads per order; drop thin-margin items",
                  "List a small test batch with original titles/images benchmarked on competitors",
                  "Test ads/content on a small budget; restock or delist based on conversion and profit"],
    },
    {
        "zh": "技能接单", "en": "Freelance services",
        "pattern": r"接单|freelanc|fiverr|upwork|设计|剪辑|翻译|开发|编程|写作|consult|agency|外包|私单|陪跑|咨询服务",
        "suitableZh": "有一项可交付技能（设计/开发/剪辑/写作等）、能按期交付的人",
        "suitableEn": "People with one deliverable skill (design, dev, editing, writing) who can hit deadlines",
        "risksZh": "低价竞争、需求反复与拖欠、平台抽成与封号丢余额",
        "risksEn": "Price competition, scope creep and late payment, platform fees and account bans",
        "howZh": ["把技能包装成一个明确交付物，写清范围、周期与价格档位",
                  "在 1-2 个接单平台完善主页与作品集案例",
                  "只投申请人数少、雇主评分高且付款已验证的单子",
                  "交付前书面确认需求、验收与付款节点，先收定金再开工"],
        "howEn": ["Package your skill as one clear deliverable with scope, timeline, and price tiers",
                  "Complete your profile and portfolio on 1-2 freelance platforms",
                  "Apply only to low-competition, high-rated, payment-verified clients",
                  "Confirm scope, acceptance, and payment milestones in writing; take a deposit first"],
    },
    {
        "zh": "数字产品", "en": "Digital products",
        "pattern": r"数字产品|模板|电子书|digital product|notion template|template|ebook|kdp|coloring book|saas|软件|插件|课程产品|知识付费|卖课",
        "suitableZh": "能把经验/技能做成模板、电子书或小工具并持续迭代的人",
        "suitableEn": "People who can package expertise into templates, ebooks, or small tools and keep iterating",
        "risksZh": "盗版与退款、获客依赖平台流量、做出来没人买",
        "risksEn": "Piracy and refunds, traffic dependence, and building something nobody buys",
        "howZh": ["找一个具体人群的具体问题，确认已有付费竞品",
                  "做出最小版本（模板/电子书/小工具），先能交付再美化",
                  "上架销售页，写清交付内容、适用人群与退款规则",
                  "去目标社区分享制作过程与免费样章引流，看成交再迭代"],
        "howEn": ["Find a specific problem for a specific audience; confirm paid alternatives exist",
                  "Build the smallest sellable version (template/ebook/tool) before polishing",
                  "Publish a sales page stating deliverables, audience, and refund terms",
                  "Share the build process and a free sample in target communities; iterate on sales"],
    },
    {
        "zh": "本地服务", "en": "Local services",
        "pattern": r"本地|同城|上门|家教|维修|保洁|摄影|摆摊|开店|加盟|实体|小吃|市集|奶茶|咖啡店|local business|线下",
        "suitableZh": "在本地有时间/手艺/点位资源，能线下交付并积累口碑的人",
        "suitableEn": "People with local time, craft, or location resources who can deliver offline and build reputation",
        "risksZh": "点位与房租成本、资质证照与食品安全、人力时间上限",
        "risksEn": "Rent/location costs, permits and food-safety rules, and your own hours as the ceiling",
        "howZh": ["走访目标社区/商圈，确认需求与现有供给价格",
                  "定服务范围、定价与预约方式，备齐工具与资质",
                  "发同城内容/社群帖获客，先接 3 个体验单收集评价",
                  "算单均工时收入，调整定价、服务半径或营业时段"],
        "howEn": ["Walk the target neighborhood to confirm demand and going prices",
                  "Define service scope, pricing, and booking; prepare tools and permits",
                  "Post local content/community ads and take 3 trial orders for reviews",
                  "Compute income per hour and adjust pricing, radius, or hours"],
    },
    {
        "zh": "羊毛省钱", "en": "Deals & savings",
        "pattern": r"羊毛|优惠|折扣|限免|免费领|领券|薅|好价|秒杀|deal|discount|coupon|freebie|giveaway|限时免费",
        "suitableZh": "愿意花几分钟核对活动规则、只买本来就需要的东西的人",
        "suitableEn": "People willing to spend a few minutes checking terms and only buying what they already need",
        "risksZh": "活动过期/库存售罄、凑单反被多花钱、推广链接与先付费领券骗局",
        "risksEn": "Expired offers, overspending to hit thresholds, affiliate links, and pay-first coupon scams",
        "howZh": ["打开原文核对活动规则、适用范围与截止时间",
                  "领取优惠券/确认限免资格，不下载来路不明的工具",
                  "下单前核对最终付款价与商家资质，不为凑单多买",
                  "不需要的东西再便宜也跳过，省钱的前提是不乱花"],
        "howEn": ["Open the original post and check the offer terms, scope, and deadline",
                  "Claim the coupon or confirm free eligibility; avoid sketchy downloads",
                  "Verify the final checkout price and seller before paying; don't overspend for thresholds",
                  "Skip anything you don't need — saving only counts if you don't overspend"],
    },
    {
        "zh": "远程工作", "en": "Remote work",
        "pattern": r"远程|remote|hiring|招聘|岗位|职位|在家办公|work from home|时薪|兼职|part-time|part time",
        "suitableZh": "能远程交付、接受时区协作并核验雇主资质的人",
        "suitableEn": "People who can deliver remotely across time zones and verify employers before starting",
        "risksZh": "雇主资质与拖欠工资、时区与沟通成本、收款与税务合规",
        "risksEn": "Unverified employers and unpaid wages, time-zone overhead, payment and tax compliance",
        "howZh": ["定目标岗位与可接受时区，准备中英简历/主页与作品证据",
                  "在远程招聘与接单平台完善档案，只投信息可核验的岗位",
                  "面试/试做前书面确认付款方式、周期与试用期条款",
                  "拒绝先交押金/培训费/设备费的「雇主」，那是诈骗信号"],
        "howEn": ["Pick target roles and acceptable time zones; prepare bilingual resume and work samples",
                  "Complete profiles on remote-job platforms; apply only to verifiable employers",
                  "Confirm pay method, cycle, and trial terms in writing before starting",
                  "Reject any 'employer' asking for deposits or training fees — that's a scam signal"],
    },
    {
        "zh": "平台任务", "en": "Platform tasks",
        "pattern": r"平台任务|标注|数据标注|evaluator|annotation|问卷|survey|刷单|任务平台|paid per task",
        "suitableZh": "想用碎片时间换小额收入、能接受低单价并核验结算的人",
        "suitableEn": "People trading spare time for small payouts who will verify settlement first",
        "risksZh": "单价低、提现门槛、押金/刷单垫付诈骗、封号丢余额",
        "risksEn": "Low per-task pay, withdrawal thresholds, deposit/task scams, and banned-account balance loss",
        "howZh": ["只选正规平台注册，核验结算规则与提现门槛",
                  "做新手任务摸清单价与审核标准，记录实际时薪",
                  "尽快申请一次小额提现验证到账，确认无押金/垫付要求",
                  "时薪低于自己的底线就换任务类型或放弃"],
        "howEn": ["Register only on legitimate platforms; check settlement and withdrawal rules",
                  "Do starter tasks to learn per-task pay and review standards; track hourly rate",
                  "Withdraw a small amount early to verify payout; never pay deposits or advance funds",
                  "Switch task types or quit if the hourly rate is below your floor"],
    },
]

_FALLBACK_TRACK = {
    "zh": "其他机会", "en": "Other opportunities", "pattern": r"$^",
    "suitableZh": "愿意先打开原文核对细节、再小成本试错的人",
    "suitableEn": "People willing to read the original first and test with a small budget",
    "risksZh": "原文信息有限，收益与可复刻性均未核验",
    "risksEn": "Limited source detail; earnings and replicability are unverified",
    "howZh": ["打开原文确认这到底是项目、岗位还是资讯，剔除纯观点内容",
              "核对作者身份、发布时间与是否有可验证的交付/收款证据",
              "用最小成本复刻一个环节，记录真实投入与产出",
              "数据不支持就止损，不因沉没成本追加投入"],
    "howEn": ["Open the original and confirm whether it is a project, a job, or just commentary",
              "Check the author's identity, post date, and any verifiable delivery/payment evidence",
              "Replicate one step at minimal cost and record real input vs output",
              "Stop if the numbers don't support it; don't chase sunk costs"],
}

# 显式分类字段 -> 赛道（projectCategory 中文名 / category 代码 / 常见别名）
_CATEGORY_TO_TRACK = {
    "ai工具变现": "AI工具", "ai工具": "AI工具", "ai搞钱": "AI工具",
    "内容带货": "内容带货", "content": "内容带货",
    "跨境电商": "跨境电商", "跨境": "跨境电商", "commerce": "跨境电商",
    "技能接单": "技能接单", "接单": "技能接单", "freelance": "技能接单",
    "数字产品": "数字产品",
    "本地服务": "本地服务", "实体小生意": "本地服务", "local": "本地服务",
    "retail": "本地服务",
    "羊毛省钱": "羊毛省钱", "薅羊毛": "羊毛省钱", "deal": "羊毛省钱",
    "deals": "羊毛省钱",
    "远程工作": "远程工作", "remote": "远程工作",
    "平台任务": "平台任务", "tasks": "平台任务",
    # category 代码 digital 同时覆盖 AI工具/数字产品，太粗，不直接定赛道，
    # 交给关键词判定；无关键词时落到数字产品（见 classify_track）。
}
_TRACK_BY_ZH = {t["zh"]: t for t in TRACKS}

_RED_FLAGS = [
    (re.compile(r"稳赚|躺赚|暴富|一夜暴富|保证收益|保底收益|guaranteed|get rich|rich quick", re.I),
     "出现「稳赚/保证收益」类话术", "uses 'guaranteed income' style claims"),
    (re.compile(r"报名|私聊.*课程|限时名额|join my|my course|sell.*course|付费进群|交学费", re.I),
     "带卖课/付费社群导向", "funnels toward a paid course/community"),
    (re.compile(r"押金|垫付|刷单|先交费|培训费|设备费", re.I),
     "涉及押金/垫付类要求", "involves deposit or advance-payment requests"),
    (re.compile(r"日入过万|月入百万|轻松月入|无脑赚钱", re.I),
     "收益宣称明显夸张", "earnings claims look exaggerated"),
]

_TOOLS = ["Claude", "ChatGPT", "Shopify", "Amazon KDP", "Etsy", "TikTok",
          "YouTube", "Notion", "Stripe", "Fiverr", "Upwork", "Cursor",
          "Premiere Pro", "Payoneer", "Amazon", "小红书", "抖音", "B站",
          "微信", "闲鱼", "淘宝", "拼多多"]

_MONEY_SNIPPET_RE = re.compile(
    r"[^。；;.!?\n]{0,24}(?:\$|¥|￥|月入|年入|日入|MRR|ARR|revenue|income|赚了|收入)"
    r"[^。；;.!?\n]{0,36}", re.I)
_AMOUNT_RE = re.compile(r"[\$¥￥]?\s*(\d[\d,]*(?:\.\d+)?)\s*(?:k|K|万|w|W)?")


# ---------------------------------------------------------------- 基础工具
def _clean(value, limit: int = 4000) -> str:
    if not isinstance(value, str):
        return ""
    text = re.sub(r"<[^>]+>", " ", value)
    text = re.sub(r"https?://\S+", " ", text)
    text = re.sub(r"[*_`#>]+", " ", text)
    return re.sub(r"\s+", " ", text).strip()[:limit]


def _first(item: dict, fields) -> str:
    for field in fields:
        text = _clean(item.get(field))
        if text:
            return text
    return ""


def _platform(item: dict) -> str:
    platform = _clean(item.get("platform") or item.get("projectPlatform")
                      or item.get("signalPlatform"), 60)
    if not platform and isinstance(item.get("source"), dict):
        platform = _clean(str(item["source"].get("name") or "").split("·")[0], 60)
    return platform


def _is_video_platform(platform: str) -> bool:
    lowered = platform.lower()
    return any(name in lowered for name in _VIDEO_PLATFORMS)


def _transcript(item: dict) -> str:
    text = _first(item, _TRANSCRIPT_FIELDS)
    if text:
        return text
    subtitle = _clean(item.get("subtitle"))
    # 本项目 subtitle 是作者行；只有足够长才可能是真字幕文本。
    return subtitle if len(subtitle) >= _SUBTITLE_MIN_CHARS else ""


def _description(item: dict) -> str:
    return _first(item, _DESC_FIELDS)


def _body(item: dict) -> str:
    return _first(item, _BODY_FIELDS)


def content_basis(item: dict) -> str:
    """内容依据：subtitle / full / excerpt / title-only。"""
    if not isinstance(item, dict):
        return "title-only"
    if _transcript(item):
        return "subtitle"
    if _is_video_platform(_platform(item)):
        # 视频无字幕：简介不等于视频内容，按仅标题摘要处理。
        return "title-only"
    body = _body(item)
    desc = _description(item)
    detail = item.get("detail") if isinstance(item.get("detail"), dict) else {}
    if len(body) >= 200 or len(desc) >= 600 or detail.get("infoLevel") == "deep":
        return "full"
    if len(desc) >= 20 or body:
        return "excerpt"
    return "title-only"


def _basis_text(item: dict, basis: str) -> str:
    """按 contentBasis 取可用正文；title-only 时不偷用简介。"""
    if basis == "subtitle":
        return _transcript(item)
    if basis == "full":
        return _body(item) or _description(item)
    if basis == "excerpt":
        return _description(item) or _body(item)
    return ""


def _keywords(item: dict) -> list[str]:
    raw = item.get("moneyKeywords")
    if isinstance(raw, (list, tuple)):
        return [_clean(str(k), 40) for k in raw if _clean(str(k), 40)][:8]
    if isinstance(raw, str) and raw.strip():
        return [_clean(raw, 40)]
    return []


def _is_deal(item: dict) -> bool:
    return any(item.get(k) not in (None, "", False) for k in
               ("dealPriceText", "dealChannel", "dealMall", "dealCategory")) \
        or item.get("dealPrice") is not None


def classify_track(item: dict) -> tuple[str, str]:
    """返回 (trackZh, trackEn)。显式分类优先，其次关键词加权判定。"""
    track = _track_for(item)
    return track["zh"], track["en"]


def _track_for(item: dict) -> dict:
    if _is_deal(item):
        return _TRACK_BY_ZH["羊毛省钱"]
    for field in ("projectCategory", "category", "signalTopic",
                  "dealCategory", "aiSection", "track"):
        value = _clean(item.get(field), 40).lower()
        if value in _CATEGORY_TO_TRACK:
            return _TRACK_BY_ZH[_CATEGORY_TO_TRACK[value]]
    title = _clean(item.get("title"))
    haystack = " ".join([title, _description(item), _transcript(item)[:800],
                         " ".join(_keywords(item)),
                         _clean(item.get("category"), 40)])
    best, best_score = None, 0
    for track in TRACKS:
        pattern = re.compile(track["pattern"], re.I)
        score = 3 * len(pattern.findall(title)) + len(pattern.findall(haystack))
        if score > best_score:
            best, best_score = track, score
    if best is not None:
        return best
    if _clean(item.get("category"), 40).lower() == "digital":
        return _TRACK_BY_ZH["数字产品"]
    return _FALLBACK_TRACK


def _evidence(item: dict) -> tuple[str, str]:
    """返回 (tier, note)：verified / author-claimed / unverified。"""
    tier = _clean(item.get("revenueEvidence") or item.get("evidenceTier")
                  or item.get("evidence"), 40).lower()
    note = _clean(item.get("revenueEvidenceNote") or item.get("evidenceNote"), 200)
    if tier not in ("verified", "author-claimed", "unverified"):
        tier = "author-claimed" if _claim(item) else "unverified"
    return tier, note


def _claim(item: dict) -> str:
    """收益宣称：只引用原文（revenueClaim 优先，其次原文金额片段）。"""
    claim = _clean(item.get("revenueClaim") or item.get("claim"), 160)
    if claim:
        return claim
    revenue = _clean(item.get("revenue"), 160)
    # revenue 字段也可能是结算说明（如「按平台规则结算」），
    # 只有带数字或明确收益词时才算收益宣称。
    if revenue and re.search(r"\d", revenue) and re.search(
            r"\$|¥|￥|月入|年入|日入|MRR|ARR|收入|赚|revenue|income",
            revenue, re.I):
        return re.sub(r"^作者自述[:：]\s*", "", revenue)
    text = f"{_clean(item.get('title'))} {_description(item)}"
    match = _MONEY_SNIPPET_RE.search(text)
    if match and re.search(r"\d", match.group(0)):
        return match.group(0).strip(" ，,、：:")[:120]
    return ""


def _sentences(text: str, limit: int = 2, max_chars: int = 150) -> str:
    parts = [p.strip(" -▬►👉✅🔴⭐️#") for p in
             re.split(r"[。！？!?\n]+", text or "")]
    parts = [p for p in parts if len(p) >= 8]
    picked = "。".join(parts[:limit])
    if len(picked) > max_chars:
        picked = picked[:max_chars].rstrip("，,、 ") + "…"
    return picked


def _mostly_ascii(text: str) -> bool:
    if not text:
        return False
    ascii_chars = sum(1 for c in text if ord(c) < 128)
    return ascii_chars / len(text) > 0.85


def _red_flags(text: str) -> list[tuple[str, str]]:
    return [(zh, en) for pattern, zh, en in _RED_FLAGS if pattern.search(text or "")]


def _tools_in(text: str) -> list[str]:
    return [t for t in _TOOLS
            if re.search(rf"(?<![A-Za-z]){re.escape(t)}(?![A-Za-z])", text or "", re.I)]


def _detail_steps(item: dict) -> list[str]:
    detail = item.get("detail") if isinstance(item.get("detail"), dict) else {}
    steps = []
    for entry in detail.get("howAuthorDid") or []:
        step = _clean(entry.get("step"), 180) if isinstance(entry, dict) \
            else _clean(entry, 180)
        if step and not step.startswith("未知"):
            steps.append(step)
    if not steps and isinstance(item.get("steps"), (list, tuple)):
        steps = [_clean(s, 180) for s in item["steps"] if _clean(s, 180)]
    return steps[:4]


def _method_sentences(text: str) -> list[str]:
    """从正文摘录/字幕里挑带做法动词的句子（原样引用，不改写成事实）。"""
    pattern = re.compile(
        r"built|build|started|sell|using|step|earn|revenue|launched|created|"
        r"做|卖|赚|收入|方法|步骤|上架|接单|引流|变现|复盘", re.I)
    promo = re.compile(r"subscribe|join|coupon|discount|点击|加入|免费|限时|关注我", re.I)
    picked = []
    for chunk in re.split(r"[。！？!?\n]+", text or ""):
        chunk = chunk.strip(" -▬►👉✅🔴⭐️#")
        if 12 <= len(chunk) <= 160 and pattern.search(chunk) and not promo.search(chunk):
            picked.append(chunk)
        if len(picked) >= 2:
            break
    return picked


# ---------------------------------------------------------------- 规则版
def _rule_summary(item: dict) -> dict:
    title = _clean(item.get("title") or item.get("name"), 200) or "（无标题）"
    platform = _platform(item) or "未知平台"
    platform_en = platform if _mostly_ascii(platform) else {
        "小红书": "Xiaohongshu", "抖音": "Douyin", "B站": "Bilibili",
        "知乎": "Zhihu", "微博": "Weibo", "即刻": "Jike",
        "微信公众号": "WeChat", "博客": "a blog",
    }.get(platform, platform)
    basis = content_basis(item)
    body = _basis_text(item, basis)
    track = _track_for(item)
    claim = _claim(item)
    tier, tier_note = _evidence(item)
    keywords = _keywords(item)
    flags = _red_flags(f"{title} {_description(item)}")
    deal = _is_deal(item)
    author = _clean(item.get("author") or item.get("company"), 60)
    tools = _tools_in(f"{title} {body}")

    # ---- 中文总结
    zh_parts = []
    if basis == "title-only" and _is_video_platform(platform):
        zh_parts.append(f"（仅标题摘要，未获取字幕）{platform}视频《{title}》，"
                        f"按标题归入{track['zh']}赛道，视频具体做法需打开原文确认。")
    else:
        head = f"{platform}的{track['zh']}内容：《{title}》"
        if author and author != platform:
            head += f"（作者/来源：{author}）"
        zh_parts.append(head + "。")
        excerpt = _sentences(body)
        if excerpt and excerpt not in title:
            label = "字幕要点" if basis == "subtitle" else "原文摘录"
            zh_parts.append(f"{label}：{excerpt}。")
        elif basis == "title-only":
            zh_parts.append("原文只有标题信息，细节需打开原文核对。")
    if deal:
        deal_bits = [b for b in (
            _clean(item.get("dealMall"), 60),
            _clean(item.get("dealPriceText"), 40)
            or (f"{item.get('dealPrice'):g} {item.get('dealCurrency') or ''}".strip()
                if isinstance(item.get("dealPrice"), (int, float)) else ""),
            _clean(item.get("dealChannel"), 60)) if b]
        if deal_bits:
            zh_parts.append("优惠信息（原文）：" + " · ".join(deal_bits) + "。")
        expiry = _clean(item.get("expiresAt"), 40)
        if expiry:
            estimated = "（预估）" if item.get("dealExpiryEstimated") else ""
            zh_parts.append(f"截止时间{estimated}：{expiry}，下单前核对是否仍有效。")
    if claim and not deal:
        tier_zh = {"verified": "有支付/后台证据支撑",
                   "author-claimed": "作者自述，未核验",
                   "unverified": "未核验"}[tier]
        zh_parts.append(f"收益宣称（{tier_zh}）：{claim}。")
    elif not deal:
        zh_parts.append("原文未披露可核验的收益数字。")
    if keywords:
        zh_parts.append("命中关键词：" + "、".join(keywords[:5]) + "。")
    summary_zh = "".join(zh_parts)

    # ---- 英文总结（模板句式 + 保留原标题；英文摘录才原样引用）
    en_parts = []
    if basis == "title-only" and _is_video_platform(platform):
        en_parts.append(
            f"(Title-only summary; no transcript available) A {track['en']} "
            f"video from {platform_en}: \"{title}\". Watch the original for "
            f"the actual method.")
    else:
        en_parts.append(f"A {track['en']} post from {platform_en}: \"{title}\".")
        excerpt = _sentences(body)
        if excerpt and _mostly_ascii(excerpt):
            label = "Transcript excerpt" if basis == "subtitle" else "Excerpt"
            en_parts.append(f"{label}: {excerpt}.")
        elif basis == "title-only":
            en_parts.append("Only the title is available; open the original for details.")
        elif excerpt:
            en_parts.append("The source text is in Chinese; see the Chinese "
                            "summary for the excerpt.")
    if deal:
        deal_bits = [b for b in (_clean(item.get("dealMall"), 60),
                                 _clean(item.get("dealPriceText"), 40)) if b]
        if deal_bits:
            en_parts.append("Deal info from the source: "
                            + " · ".join(deal_bits) + ".")
        expiry = _clean(item.get("expiresAt"), 40)
        if expiry:
            en_parts.append(f"Listed expiry: {expiry}; verify before ordering.")
    if claim and not deal:
        tier_en = {"verified": "backed by payment/backend evidence",
                   "author-claimed": "author-claimed, not independently verified",
                   "unverified": "unverified"}[tier]
        en_parts.append(f"Earnings claim ({tier_en}): {claim}.")
    elif not deal:
        en_parts.append("No verifiable earnings figure is disclosed in the source.")
    if keywords:
        en_parts.append("Matched keywords: " + ", ".join(keywords[:5]) + ".")
    summary_en = " ".join(en_parts)

    # ---- 怎么做：原文步骤优先，赛道模板补齐；英文同理（英文原文步骤优先）
    detail_steps = _detail_steps(item)
    method = _method_sentences(body)
    how_zh: list[str] = []
    for step in detail_steps:
        if not _mostly_ascii(step):
            how_zh.append(f"原文做法：{step}")
    for sentence in method:
        if not _mostly_ascii(sentence) and len(how_zh) < 2:
            how_zh.append(f"原文提到：{sentence}")
    if basis == "title-only" and _is_video_platform(platform):
        how_zh.insert(0, "先打开原视频确认具体做法（本条只有标题信息，未获取字幕）")
    if tools:
        how_zh.append("原文提到的工具/渠道：" + "、".join(tools[:4]))
    for step in track["howZh"]:
        if len(how_zh) >= 5:
            break
        how_zh.append(("通用起步：" if detail_steps or method else "") + step)
    how_zh = how_zh[:5]

    how_en: list[str] = []
    for step in detail_steps:
        if _mostly_ascii(step):
            how_en.append(f"From the source: {step}")
    for sentence in method:
        if _mostly_ascii(sentence) and len(how_en) < 2:
            how_en.append(f"The source mentions: {sentence}")
    if basis == "title-only" and _is_video_platform(platform):
        how_en.insert(0, "Watch the original video first to confirm the method "
                         "(title-only entry, no transcript)")
    if tools:
        how_en.append("Tools/channels mentioned: " + ", ".join(tools[:4]))
    for step in track["howEn"]:
        if len(how_en) >= 5:
            break
        how_en.append(("Generic starting point: " if detail_steps or method
                       else "") + step)
    how_en = how_en[:5]

    # ---- 见解：可信/存疑 + 依据
    outcome = _clean(item.get("outcomeType"), 40).lower()
    if deal:
        insight_zh = ("这是省钱/限免信息而非赚钱项目：价值取决于你是否本来就需要，"
                      "且活动时效短，必须以原文与最终付款价为准。")
        insight_en = ("This is a savings/deal item, not an income project: it only "
                      "helps if you already need it, and offers expire fast — "
                      "trust the original post and final checkout price.")
    elif tier == "verified":
        insight_zh = ("可信度相对较高：收益数字有支付/后台证据支撑"
                      + (f"（{tier_note}）" if tier_note else "")
                      + "；但仍是毛收入口径，不等于利润，也不保证可复刻。")
        insight_en = ("Relatively credible: the earnings figure is backed by "
                      "payment/backend evidence; still gross revenue, not profit, "
                      "and not a guarantee you can replicate it.")
    elif tier == "author-claimed":
        insight_zh = ("存疑看待：收益为作者自述，未经独立审计，截图与帖文都可造假；"
                      "做法本身可参考，数字不要当可复刻结果。")
        insight_en = ("Treat with skepticism: earnings are author-claimed without "
                      "independent audit; the method may be worth studying, but "
                      "don't treat the numbers as replicable results.")
    else:
        insight_zh = ("信息有限：原文没有可核验的收入证据，先看做法是否具体、"
                      "交付与收款路径是否说得清，再决定是否投入时间。")
        insight_en = ("Limited information: no verifiable income evidence in the "
                      "source; judge whether the method, deliverable, and payment "
                      "path are concrete before investing time.")
    if outcome in ("failure", "zero-revenue", "retrospective"):
        insight_zh += "这条属于失败/零收入/复盘类内容，教训价值往往高于成功案例。"
        insight_en += (" This is a failure/zero-revenue/retrospective post — "
                       "often more instructive than success stories.")
    if flags:
        insight_zh += "红旗信号：" + "；".join(zh for zh, _ in flags) + "。"
        insight_en += " Red flags: " + "; ".join(en for _, en in flags) + "."
    if basis == "title-only":
        insight_zh += "本条只有标题级信息，结论强度最低。"
        insight_en += " Title-level information only, so confidence is lowest."

    # ---- 适合谁 / 风险
    suitable_zh, suitable_en = track["suitableZh"], track["suitableEn"]
    difficulty = _clean(item.get("difficulty"), 40)
    budget = _clean(item.get("budget"), 40)
    if difficulty and difficulty != "未知":
        suitable_zh += f"（条目标注难度：{difficulty}）"
    if budget and budget.lower() != "unknown":
        suitable_zh += f"（条目标注预算：{budget}）"
    risks_zh, risks_en = track["risksZh"], track["risksEn"]
    risk_note = _clean(item.get("riskNote"), 200)
    if risk_note:
        risks_zh += "；" + risk_note
    if flags:
        risks_zh += "；另注意：" + "；".join(zh for zh, _ in flags)
        risks_en += "; also note: " + "; ".join(en for _, en in flags)

    return {
        "summaryZh": summary_zh,
        "summaryEn": summary_en,
        "howToZh": how_zh,
        "howToEn": how_en,
        "trackZh": track["zh"],
        "trackEn": track["en"],
        "insightZh": insight_zh,
        "insightEn": insight_en,
        "suitableZh": suitable_zh,
        "suitableEn": suitable_en,
        "risksZh": risks_zh,
        "risksEn": risks_en,
        "method": "rule",
        "contentBasis": basis,
    }


# ---------------------------------------------------------------- LLM 增强
def llm_configured(env=None) -> bool:
    """是否配置了 LLM key（env 为映射时只看该映射，便于测试隔离）。"""
    source = os.environ if env is None else env
    return bool(str(source.get("EARNINGROUTER_LLM_API_KEY") or "").strip())


def _amounts(text: str) -> set[str]:
    return {m.group(1).replace(",", "") for m in _AMOUNT_RE.finditer(text or "")
            if m.group(1)}


def _llm_prompt(item: dict, rule: dict) -> str:
    payload = {
        "title": _clean(item.get("title"), 200),
        "platform": _platform(item),
        "category": _clean(item.get("projectCategory")
                           or item.get("category"), 60),
        "moneyKeywords": _keywords(item),
        "revenueClaim": _claim(item),
        "evidenceTier": _evidence(item)[0],
        "contentBasis": rule["contentBasis"],
        "text": _basis_text(item, rule["contentBasis"])[:4000],
        "deal": {k: item.get(k) for k in
                 ("dealPriceText", "dealMall", "dealChannel", "expiresAt")
                 if item.get(k) not in (None, "")},
    }
    return (
        "你是盈路 EarningRouter 的双语编辑。基于下面条目 JSON 生成中英双语总结，"
        "只输出一个 JSON 对象，不要解释。键：summaryZh, summaryEn, howToZh(字符串数组), "
        "howToEn(字符串数组), trackZh, trackEn, insightZh, insightEn, suitableZh, "
        "suitableEn, risksZh, risksEn。硬规则：不编造收益数字，金额只能引用原文已有"
        "信息并标注作者自述/未核验；contentBasis 为 title-only 时必须在总结中标注"
        "仅标题摘要；英文保留原标题；赛道从 AI工具/内容带货/跨境电商/技能接单/"
        "数字产品/本地服务/羊毛省钱/远程工作/平台任务/其他机会 中选。\n"
        + json.dumps(payload, ensure_ascii=False))


def _default_transport(url: str, headers: dict, payload: dict,
                       timeout: float) -> dict:
    request = urllib.request.Request(
        url, data=json.dumps(payload).encode("utf-8"), headers=headers,
        method="POST")
    with urllib.request.urlopen(request, timeout=timeout) as response:
        return json.loads(response.read().decode("utf-8"))


def _llm_summary(item: dict, rule: dict, env, transport,
                 timeout: float) -> dict | None:
    """调用 LLM 并校验；任何失败返回 None，由调用方降级规则版。"""
    api_key = str(env.get("EARNINGROUTER_LLM_API_KEY") or "").strip()
    if not api_key:
        return None
    base_url = str(env.get("EARNINGROUTER_LLM_BASE_URL")
                   or _LLM_DEFAULT_BASE_URL).rstrip("/")
    model = str(env.get("EARNINGROUTER_LLM_MODEL")
                or _LLM_DEFAULT_MODEL).strip()
    payload = {
        "model": model,
        "messages": [
            {"role": "system",
             "content": "You output only valid JSON. Never invent earnings."},
            {"role": "user", "content": _llm_prompt(item, rule)},
        ],
        "temperature": 0.2,
        "response_format": {"type": "json_object"},
    }
    headers = {"Content-Type": "application/json",
               "Authorization": f"Bearer {api_key}"}
    try:
        response = (transport or _default_transport)(
            f"{base_url}/chat/completions", headers, payload, timeout)
        content = response["choices"][0]["message"]["content"]
        if isinstance(content, list):  # 部分兼容实现返回分段数组
            content = "".join(str(part.get("text") or "")
                              for part in content if isinstance(part, dict))
        text = str(content).strip()
        text = re.sub(r"^```(?:json)?\s*|\s*```$", "", text)
        data = json.loads(text)
    except Exception:
        return None
    if not isinstance(data, dict):
        return None

    merged = dict(rule)
    for key in ("summaryZh", "summaryEn", "trackZh", "trackEn", "insightZh",
                "insightEn", "suitableZh", "suitableEn", "risksZh", "risksEn"):
        value = data.get(key)
        if isinstance(value, str) and value.strip():
            merged[key] = value.strip()[:1200]
    for key in ("howToZh", "howToEn"):
        value = data.get(key)
        if isinstance(value, list):
            steps = [str(s).strip()[:300] for s in value
                     if isinstance(s, str) and s.strip()]
            if steps:
                merged[key] = steps[:6]
    if merged["summaryZh"] == rule["summaryZh"] \
            and merged["summaryEn"] == rule["summaryEn"]:
        return None  # LLM 没产出可用总结，视为失败降级

    # 防编造：LLM 总结里出现的金额数字必须能在原文中找到。
    source_text = " ".join([
        _clean(item.get("title")), _description(item), _transcript(item),
        _claim(item), _clean(item.get("dealPriceText"), 40),
        str(item.get("dealPrice") or "")])
    allowed = _amounts(source_text)
    for key in ("summaryZh", "summaryEn"):
        invented = {a for a in _amounts(merged[key])
                    if a not in allowed and float(a) >= 100}
        if invented:
            return None
    merged["method"] = "llm"
    merged["contentBasis"] = rule["contentBasis"]  # 依据等级不许 LLM 抬高
    return merged


# ---------------------------------------------------------------- 对外接口
def bilingual_summary(item: dict, *, env=None, transport=None,
                      timeout: float = _LLM_DEFAULT_TIMEOUT,
                      use_llm: bool = True) -> dict:
    """条目 -> 双语总结 dict（键见 SUMMARY_KEYS）。

    纯函数：不修改 item；无 LLM key 时零网络。env 传入映射时只从
    该映射读 LLM 配置（测试隔离）；transport 可注入以便单测 mock
    OpenAI 兼容接口，签名 (url, headers, payload, timeout) -> dict。
    """
    if not isinstance(item, dict):
        item = {}
    rule = _rule_summary(item)
    if not use_llm:
        return rule
    source_env = os.environ if env is None else env
    if not llm_configured(source_env):
        return rule
    return _llm_summary(item, rule, source_env, transport, timeout) or rule


def summarize_items(items, **kwargs) -> list[dict]:
    """批量版：逐条 bilingual_summary（kwargs 同上）。"""
    return [bilingual_summary(item, **kwargs) for item in items or []]
