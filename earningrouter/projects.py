"""真实项目库：把全网信号与精选帖子加工成有出处、可点开原文的项目卡。

v0.8 深度优化（用户批评「单个项目点进去内容太空泛」后的硬标准）：
- 质量门槛：必须有具体项目/方法/机会；新闻资讯、产品测评、求职建议、
  纯观点评论、工具推广、职位帖一律剔除，宁可总数变少；
- 收益宣称：只有原文明确收益表述（金额与收益语境绑定）才保留并标注
  「作者自述，未核验」，价格/成本/礼品预算等金额不误报为收益；
- 每张卡带结构化深度详情 detail：项目是什么/商业模式、作者怎么做到的
  （逐步标注出处）、启动条件、成本与收益结构、时间线、坑与风险、
  第一周行动清单；无依据标「原文未披露」，不编造；
- 精选帖子（data/projects.json 42 条）的深度拆解存 data/project_details.json，
  逐张人工拆解；自动收集卡用结构化模板提炼，信息不足标 infoLevel=limited。
"""
from __future__ import annotations

import hashlib
import json
import time
import re
from collections import Counter
from pathlib import Path

DATA_DIR = Path(__file__).resolve().parent / "data"

from .evidence import (EVIDENCE_TIERS, GROWTH_CHANNELS, OUTCOME_TYPES,
                       REVENUE_BANDS, enrich_project_card)  # noqa: E402
from .money import is_money_post, money_keywords  # noqa: E402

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
PROJECT_PLATFORMS = ["X", "Telegram", "YouTube", "小红书", "抖音", "B站", "知乎",
                     "Hacker News", "Product Hunt", "GitHub", "Reddit", "微博", "即刻", "博客",
                     "Indie Hackers", "Starter Story", "ezindie周刊", "Discord", "微信公众号",
                     # v0.17 扩 HN 之外来源（采集侧新增源同步入项目体系）
                     "DEV Community", "V2EX", "掘金", "CSDN", "51CTO",
                     "36氪", "极客公园", "虎嗅"]

_CATEGORY_RULES = [
    ("跨境电商", r"dropship|shopify|amazon|etsy|ebay|跨境|外贸|独立站|tiktok shop|temu|速卖通|print on demand|t-shirt store|online store|ecom|卖给老外|卖这些给老外"),
    ("AI工具变现", r"\bai\b|chatgpt|claude|gpt|人工智能|智能体|agent|自动化|faceless|ai app|ai video|ai influencer"),
    ("数字产品", r"digital product|notion template|template|ebook|kdp|coloring book|saas|\bapp\b|software|数字产品|模板|电子书"),
    ("内容带货", r"youtube channel|tiktok|instagram|creator|带货|短视频|直播|小红书|抖音|b站|粉丝|涨粉|内容创作|faceless channel|podcast|monetiz"),
    ("实体小生意", r"摆摊|开店|加盟|实体|小吃|市集|零售|奶茶|咖啡店|local business"),
    ("本地服务", r"家教|本地|上门|维修|保洁|摄影|本地服务|同城"),
    ("平台任务", r"paid per task|标注|数据标注|evaluator|annotation|任务|刷单|问卷|survey"),
    ("技能接单", r"freelanc|接单|设计|剪辑|翻译|开发|编程|写作|consult|agency|服务"),
    ("远程工作", r"remote|远程|hiring|招聘|岗位|职位"),
]

_CLICKBAIT = re.compile(r"get rich|rich quick|guaranteed|保证收益|稳赚|躺赚|暴富|一夜|making people rich|lazy .*rich", re.I)
_COURSE_SELL = re.compile(r"my course|join my|free course|报名|课程.*(优惠|名额)|私聊.*课程|sell.*course", re.I)
_TOOLS = ["Claude", "ChatGPT", "Shopify", "Amazon KDP", "Etsy", "TikTok", "YouTube",
          "Notion", "AutoDS", "Higgsfield", "Codex", "Reddit", "Stripe", "Fiverr",
          "Upwork", "Premiere Pro", "Cursor", "Steam", "Payoneer", "Amazon"]

# ---------------------------------------------------------------- 质量门槛
# 剔除规则：(原因, 标题正则)。命中即剔除（除非标题同时有强项目证据且
# 规则标了 soft）。新闻/测评/求职/观点/推广不是项目，点进去学不到做法。
_REJECT_RULES: list[tuple[str, re.Pattern]] = [
    ("新闻资讯", re.compile(
        r"\bai news\b|latest .*updates|insane updates|updates that changed|"
        r"scandal|explained|blowing my mind|blew my mind|employees reveal|"
        r"changes how it counts|updates for 20\d\d|new model|google cooked|"
        r"real steel|robot bees|3d printing in|open space|headphones can hear|"
        r"most realistic.*ai|honest review", re.I)),
    ("产品测评", re.compile(
        r"which should you buy|best cameras?|gift guide|tech gifts|"
        r"camera is|actually 4k|budget light|gimbal shots|camera moves|"
        r"best tech|review of|unboxing|skincare shelf|hydrojug|"
        r"sleeping ear buds|three amazon sales|what are people buying|"
        r"pikachu camera", re.I)),
    ("求职建议", re.compile(
        r"career change|ats playbook|toxic workplace|in-between jobs|"
        r"job search process|work-life wellness|employers love|"
        r"launch your career|pre-pivot|employment gaps|more qualified|"
        r"interview|resume|cover letter", re.I)),
    ("观点评论", re.compile(
        r"why you should never|don't discount|stop discounting|"
        r"stop writing your book|stories beat facts|brand is what|"
        r"why stories|simple phrase|social media is over|"
        r"less than 80% gross margins|never discount|"
        r"personal brand|build a better personal brand|"
        r"only claude ai video editing tutorial", re.I)),
    ("工具推广", re.compile(
        r"meet the ai teammates|ai teammates that bring|jungle scout agents|"
        r"hostinger makes|ai assisted web hosting|scaling roadmap just comment",
        re.I)),
    ("安全提示非项目", re.compile(r"get paid safely|seed phrase|confirm funds landed", re.I)),
    ("直播/频道点评", re.compile(r"live channel reviews|live channel reveiws", re.I)),
]

# 强项目证据：标题里有具体项目/方法/变现动作才保留自动卡。
_STRONG_PROJECT = re.compile(
    r"how (i|to|we) |step.by.step|side hustle|make money|making money|"
    r"\bbuilt\b|\bbuild\b|start(ing)? (a|an|your|my)|income sources|"
    r"\bmrr\b|\barr\b|revenue|/month|per month|a month|"
    r"sell(ing)? (on|this|these)|online store|dropshipping|print on demand|"
    r"coloring books|digital products|t-shirt store|faceless|"
    r"monetization|monetize|grow your sales|product success|"
    r"local business|podcast in|better at youtube|"
    r"教程|实操|复盘|副业|赚钱|变现|接单|月入|赚美金|赚\$|卖给老外|独立站|"
    r"freelancer of the week|tip of the day|sell this with ai|how to win|"
    # v0.17 收益/里程碑表述（IH/DEV/Reddit 标题常见，旧规则漏放）：
    # made/earned/grew/reached + 金额/用户/客户绑定，避免纯观点误放
    r"\b(made|earned|grew|reached|hit|passed)\b[^.]{0,40}(\$|k\b|revenue|mrr|"
    r"customers|users|subscribers|clients|sales|profit)|"
    r"first (sale|paying customer|client|revenue)|paid clients|"
    r"launched (my|our|a|an)|sold (my|our) (app|saas|startup|product|business)|"
    r"acquired|quit (my|his|her) job|full.time income|"
    r"做了个|开发了|上线了|开源了|独立开发|赚了|卖了|第一笔|首单|"
    r"副业收入|被动收入|睡后收入|辞职创业|全职做",
    re.I)

# 技术社区（掘金/CSDN/51CTO/V2EX）更严门槛：必须有搞钱语境，
# 纯技术教程不进项目库（点进去学不到赚钱做法）。
_TECH_MONEY = re.compile(
    r"副业|接单|独立开发|赚钱|变现|月入|收入|赚了|卖了|首单|第一笔|"
    r"freelanc|side hustle|make money|monetiz|revenue|mrr|"
    r"开源.*(收入|变现|赚钱)|做.*(产品|工具).*(卖|收入|赚钱)",
    re.I)


def assess_signal_quality(item: dict) -> tuple[bool, str]:
    """自动信号 -> 项目卡的质量门槛。返回 (保留?, 原因)。"""
    platform = item.get("signalPlatform") or item.get("platform")
    title = (item.get("title") or "").strip()
    author = item.get("company") or item.get("subtitle") or platform or ""
    if not title or not (item.get("source") or {}).get("url"):
        return False, "缺标题或链接"
    if platform == "Telegram":
        if author in ("Remote Jobs by Remote OK", "TalentsForAI Jobs",
                      "Remote Jobs", "RemoteJobs.co.in", "CryptoJobsList | Web3 Jobs",
                      "Remote Rocketship", "YC Jobs", "Remote IT (Inflow)",
                      "Remote Jobs EU"):
            return False, "纯招聘频道归职位"
        for reason, pattern in _REJECT_RULES:
            if pattern.search(title):
                return False, reason
        # 远程工作者频道以职位帖为主：只有工具广告/方法帖才是项目，
        # 家教/剪辑/教师等岗位标题是职位不是项目（详情必然空泛）。
        if author == "远程工作者" and not title.startswith("[广告]"):
            return False, "职位帖非项目"
        if re.search(r"jobs worth your time", title, re.I):
            return False, "职位清单非项目"
        if _STRONG_PROJECT.search(title) or title.startswith("[广告]"):
            return True, "具体机会/方法"
        return False, "无具体项目证据"
    if platform in ("Hacker News", "Product Hunt", "GitHub", "Reddit",
                    "微博", "即刻", "B站", "知乎", "Indie Hackers",
                    "Starter Story", "ezindie周刊", "DEV Community",
                    "36氪", "极客公园", "虎嗅"):
        for reason, pattern in _REJECT_RULES:
            if pattern.search(title):
                return False, reason
        body = f"{title} {item.get('description') or item.get('descriptionExcerpt') or ''}"
        url = (item.get("source") or {}).get("url") or ""
        if platform == "Product Hunt":
            return True, "新品发布项目"
        # Starter Story businesses/stories 是编辑精选的创始人收入案例，
        # 本身即项目证据（blog 资讯帖仍走强证据门）。
        if platform == "Starter Story" and re.search(
                r"/(businesses|stories)/", url):
            return True, "精选创始人案例"
        # IH 产品页是独立开发者产品与收入里程碑案例页。
        if platform == "Indie Hackers" and "/product/" in url:
            return True, "IH 产品案例"
        if _STRONG_PROJECT.search(body) or is_money_post(body):
            return True, "搞钱帖子/具体项目"
        return False, "无具体项目证据"
    if platform in ("V2EX", "掘金", "CSDN", "51CTO"):
        for reason, pattern in _REJECT_RULES:
            if pattern.search(title):
                return False, reason
        body = f"{title} {item.get('description') or item.get('descriptionExcerpt') or ''}"
        if _TECH_MONEY.search(body):
            return True, "技术社区搞钱帖"
        return False, "纯技术帖无搞钱证据"
    # YouTube
    for reason, pattern in _REJECT_RULES:
        if pattern.search(title):
            return False, reason
    if _STRONG_PROJECT.search(title):
        return True, "具体项目/方法"
    return False, "无具体项目证据"


# ---------------------------------------------------------------- 收益宣称
_AMOUNT = re.compile(
    r"(?:\$\s?[\d,]+(?:\.\d+)?\s?(?:k|m|万)?(?:\s?(?:/month|/mo|per month|a month|mrr|/day|per day|a day|/year|per year|arr))?"
    r"|月入\s?[\d,.]+\s?[万kK元]?|年入\s?[\d,.]+\s?[万kK元]?|赚\s?[\d,.]+\s?[万kK元]?"
    r"|收入\s?[\d,.]+\s?[万kK元]+)", re.I)
_REVENUE_CONTEXT = re.compile(
    r"make|makes|made|making|earn|earned|earning|revenue|income|mrr|arr|"
    r"sales|profit|月入|年入|赚|收入|营业额|净利润|毛收入|变现", re.I)
_COST_CONTEXT = re.compile(
    r"pays?|paying|spend|spent|cost|price|under|below|gift|budget|"
    r"for claude|subscription|hosting|买|成本|售价|定价", re.I)
_NEGATED = re.compile(r"no revenue|zero revenue|at \$0|revenue\?", re.I)


def revenue_claim(text: str) -> str | None:
    """只保留与收益语境绑定的金额；价格/成本/预算金额不误报为收益。

    例：'pays $200/month for claude and makes $15k/month' -> $15k/month；
    'Best Tech Gifts Under $100' -> None；'AI News ... $70 m' -> None。
    """
    text = text or ""
    best: tuple[int, str] | None = None
    for match in _AMOUNT.finditer(text):
        claim = match.group(0).strip(" ,")
        if not any(ch.isdigit() for ch in claim):
            continue
        if re.fullmatch(r"\$?\s?0[,.]?", claim):
            continue
        start, end = match.span()
        window = text[max(0, start - 45):min(len(text), end + 30)]
        if _NEGATED.search(window):
            continue
        # 金额紧邻的语境：前 25 字符决定是成本还是收益
        before = text[max(0, start - 25):start]
        if _COST_CONTEXT.search(before) and not _REVENUE_CONTEXT.search(before):
            continue
        if not _REVENUE_CONTEXT.search(window) and not re.search(
                r"/month|/mo|mrr|arr|/day|月入", claim, re.I):
            continue
        score = 0
        if re.search(r"/month|/mo|per month|a month|mrr|arr|月入", claim, re.I):
            score += 3
        if re.search(r"/day|per day|a day", claim, re.I):
            score += 2
        if re.search(r"makes?|earn|revenue|income|赚|收入", window, re.I):
            score += 2
        if best is None or score > best[0]:
            best = (score, re.sub(r"\s+", " ", claim))
    return best[1] if best else None


def classify_project(text: str, fallback: str = "技能接单") -> str:
    low = (text or "").lower()
    for name, pattern in _CATEGORY_RULES:
        if re.search(pattern, low, re.I):
            return name
    return fallback


def risk_for(text: str) -> tuple[str, str]:
    if _CLICKBAIT.search(text or ""):
        return "较高", "含保证收益/暴富类话术，重点核验，勿付费入局"
    if _COURSE_SELL.search(text or ""):
        return "较高", "含卖课/引流话术，先核验主体、退款规则与真实交付"
    if revenue_claim(text):
        return "中等", "收益为作者自述，未经本站核验；先小规模验证再投入"
    return "中等", "作者观点与个案，不代表可复制；核验资格、成本与结算"


# ---------------------------------------------------------------- 深度详情
_CATEGORY_MODEL = {
    "AI工具变现": ("用 AI 工具/产品解决具体问题，靠订阅、点数包或服务费收费，卖给有该痛点的个人或小团队",
                 ["模型/API 调用成本随用量上涨", "同类工具同质化、获客成本高", "平台政策与版权合规"]),
    "跨境电商": ("选品后通过独立站或平台店铺卖给海外消费者，赚售价与进货/广告/物流成本的差价",
               ["广告费吞噬利润、转化不稳定", "退货、关税与物流时效", "侵权选品导致封店"]),
    "内容带货": ("持续产出内容积累粉丝，靠广告商单、带货佣金、打赏或引流到自有产品变现",
               ["前期无收入周期长", "商单诈骗（先付款/刷单）", "平台流量规则变化"]),
    "技能接单": ("把专业技能做成可交付服务，在接单平台或社群获客，按项目/工时收费",
               ["低价内卷与回款周期", "需求变更无书面约定", "平台抽佣与账号规则"]),
    "数字产品": ("做一次可复制交付的数字产品（模板/电子书/工具/游戏），靠销售或订阅反复收费",
               ["做出来没人买（无分发）", "盗版与退款", "标题党收益宣称不可外推"]),
    "本地服务": ("解决身边真实生活需求，靠同城流量与口碑复购，按次或按月收费",
               ["获客依赖点位与口碑积累", "资质证照与食品安全", "人力时间上限"]),
    "实体小生意": ("线下摆摊/小店卖货或服务，赚进货与售价差价，靠点位人流与复购",
                 ["房租/摊位费与损耗", "食品安全与经营合规", "天气与人流波动"]),
    "平台任务": ("在平台接明确交付的任务（标注/评测/问卷等），按任务量结算",
               ["单价低、结算门槛", "押金/刷单类诈骗", "账号封禁丢余额"]),
    "远程工作": ("远程为海外雇主/客户工作或接单，靠工时或项目费收入，时区与英语是门槛",
               ["时区与沟通成本", "收款渠道与税务", "雇主资质核验"]),
}
_CATEGORY_FIRST_WEEK = {
    "AI工具变现": ["第1天：写清目标用户与一个具体痛点，列 3 个竞品及定价",
                 "第2-3天：用 AI 编程/现成工具做最小可用版本，只保留一个核心功能",
                 "第4天：接好收款链接（Stripe/平台支付），定一个可验证的价格",
                 "第5-6天：去目标用户聚集的社区发演示帖，收集真实反馈",
                 "第7天：复盘访问/注册/付费数据，决定继续、调整还是放弃"],
    "跨境电商": ["第1天：选一个轻小、低售后、无侵权风险的品类，查 3 个竞品售价",
               "第2天：算清进货+物流+平台费+广告的单均成本，毛利不够直接换品",
               "第3-4天：上架小批量测款，标题主图对标竞品但不抄袭",
               "第5-6天：小预算测广告或发内容引流，记录点击与转化",
               "第7天：按转化与利润决定补货、改价还是下架止损"],
    "内容带货": ["第1天：定垂类定位与目标人群，拆 5 个对标账号的爆款结构",
               "第2-3天：批量做 3 条内容发布，标题带人群/场景关键词",
               "第4-5天：复盘播放与互动数据，保留表现最好的选题方向",
               "第6天：挂好变现入口（橱窗/商单主页/私域承接），核验合作方资质",
               "第7天：定下周选题表与更新节奏，记录粉丝与收入变化"],
    "技能接单": ["第1天：把技能包装成一个明确交付物，写清范围、周期、价格档位",
               "第2天：在 1-2 个接单平台完善主页与作品集案例",
               "第3-4天：只投申请人数少、雇主评分高且付款已验证的单子",
               "第5-6天：交付第一个小单，书面确认需求、验收与付款节点",
               "第7天：复盘工时与回款，调整报价与筛选标准"],
    "数字产品": ["第1天：找一个具体人群的具体问题，确认已有付费竞品",
               "第2-3天：做出最小版本（模板/电子书/小工具），先能交付再美化",
               "第4天：上架销售页，写清交付内容与退款规则",
               "第5-6天：去目标社区分享制作过程与免费样章引流",
               "第7天：看访问与成交数据，决定迭代方向"],
    "本地服务": ["第1天：走访目标社区/商圈，确认需求与现有供给价格",
               "第2天：定服务范围、定价与预约方式，备齐工具与资质",
               "第3-4天：发同城内容/社群帖获客，先接 3 个体验单",
               "第5-6天：交付并收集评价，沉淀复购与转介绍机制",
               "第7天：算单均工时收入，调整定价或服务半径"],
    "实体小生意": ["第1天：蹲点目标点位不同时段人流，记录竞品品类与价格",
                 "第2天：小批量进货试卖，算清损耗率与保本销量",
                 "第3-4天：出摊实测，记录每时段销量与顾客反馈",
                 "第5-6天：调整品类/价格/赠送策略，清库存控损耗",
                 "第7天：算一周净利润，决定固定点位还是流动模式"],
    "平台任务": ["第1天：只选正规平台注册，核验结算规则与提现门槛",
               "第2-3天：做新手任务摸清单价与审核标准",
               "第4-5天：记录时薪，低于底线立即换任务类型",
               "第6天：申请提现验证到账，确认无押金/垫付要求",
               "第7天：复盘时薪与账号健康度，决定是否继续"],
    "远程工作": ["第1天：定目标岗位与时区可接受范围，准备英文简历/主页",
               "第2天：在远程招聘与接单平台完善档案与作品证据",
               "第3-4天：只投匹配度高、雇主信息可核验的岗位",
               "第5-6天：准备面试与试做交付，书面确认付款方式与周期",
               "第7天：复盘投递转化，补齐最缺的一项技能证据"],
}


def _tools_in(text: str) -> list[str]:
    return [t for t in _TOOLS if re.search(rf"\b{re.escape(t)}\b", text or "", re.I)]


def _detail_for(*, title, author, platform, category, summary, claim,
                origin, curated_detail=None, steps=None):
    """结构化深度详情。curated_detail 为人工拆解（project_details.json），
    缺失时用分类模板+原文可见信息提炼，infoLevel 标 limited。"""
    model, pitfalls = _CATEGORY_MODEL.get(category, _CATEGORY_MODEL["技能接单"])
    tools = _tools_in(f"{title} {summary}")
    if curated_detail:
        detail = dict(curated_detail)
        detail.setdefault("infoLevel", "deep")
        detail.setdefault("relatedIds", [])
        return detail
    how = []
    if origin == "auto" and summary:
        promo = re.compile(r"https?://|free (ebook|course|guide|workshop)|join|"
                           r"subscribe|coupon|discount|点击|加入|免费.*(课程|福利)|"
                           r"限时|活动|注册使用指南|素材库", re.I)
        sentences = []
        for chunk in re.split(r"[\n。！？!?]+", summary):
            chunk = chunk.strip(" -▬►👉✅🔴⭐️#")
            if len(chunk) < 18 or promo.search(chunk):
                continue
            if re.search(r"built|build|makes?|started|sell|using|step|"
                         r"earn|revenue|income|grew|launched|created|"
                         r"分享|做|卖|赚|收入|方法|步骤|产品", chunk, re.I):
                sentences.append(chunk[:180])
        for sentence in sentences[:3]:
            how.append({"step": sentence,
                        "source": f"{platform} 原文摘要（作者自述）"})
    for step in steps or []:
        if step and not step.startswith("未知"):
            how.append({"step": step, "source": f"{platform} 原文可见方法提炼"})
    if not how:
        how = [{"step": f"作者围绕「{title[:60]}」分享了该{category}项目的做法",
                "source": f"{platform} 原文标题/摘要"},
               {"step": "原文可见信息未展开完整步骤，细节需打开原文核对",
                "source": "原文信息有限"}]
    if tools:
        how.append({"step": f"原文提到的工具/渠道：{'、'.join(tools[:4])}",
                    "source": f"{platform} 原文标题/摘要"})
    if len(how) < 2:
        how.append({"step": f"原文摘要：{summary[:120]}" if summary
                    else "原文未展开做法步骤，需打开原文核对",
                    "source": f"{platform} 原文摘要"})
    first_week = [{"day": line.split("：")[0], "action": line.split("：", 1)[1]}
                  for line in _CATEGORY_FIRST_WEEK.get(
                      category, _CATEGORY_FIRST_WEEK["技能接单"])]
    return {
        "oneLiner": (how[0]["step"][:110] if origin == "auto" and how
                     else f"{author} 分享的{category}项目：{title[:80]}"),
        "businessModel": model,
        "howAuthorDid": how[:5],
        "prerequisites": {
            "skills": [category],
            "tools": tools[:4] or ["原文未披露"],
            "accounts": [f"{platform} 账号"] if platform in PROJECT_PLATFORMS else ["原文未披露"],
            "budget": "原文未披露",
        },
        "costRevenue": {
            "startup": "原文未披露",
            "fixed": "原文未披露",
            "incomeSources": [claim] if claim else ["原文未披露"],
        },
        "timeline": [],
        "pitfalls": pitfalls,
        "firstWeek": first_week,
        "infoLevel": "deep" if origin == "curated" else "limited",
        "relatedIds": [],
    }


def _card(*, title, author, platform, url, published_at, category, summary,
          origin, verified_at, budget="unknown", difficulty="未知", tags=None,
          steps=None, claim_override=None, risk_note_override=None,
          curated_detail=None, explicit=None):
    text = f"{title} {summary}"
    risk, risk_note = risk_for(text)
    claim = claim_override if claim_override is not None else revenue_claim(text)
    if risk_note_override:
        risk_note = risk_note_override
        if "高风险" in risk_note_override or "卖课" in risk_note_override:
            risk = "较高"
    detail = _detail_for(title=title, author=author, platform=platform,
                         category=category, summary=summary, claim=claim,
                         origin=origin, curated_detail=curated_detail,
                         steps=steps)
    # 打卡清单 = 第一周行动（与详情 firstWeek 对齐），不再是通用核验话术
    check_steps = [f"{fw['day']}：{fw['action']}" for fw in detail.get("firstWeek") or []]
    keywords = money_keywords(text)
    if origin == "curated" and not keywords:
        keywords = ["搞钱帖子"]  # 精选收录本身即搞钱帖
    digest = hashlib.sha1(url.encode()).hexdigest()[:16]
    card = {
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
        "steps": check_steps,
        "stepSource": ("第一周行动清单为基于原文拆解的复刻建议，作者做法见详情出处标注"
                       if detail.get("infoLevel") == "deep"
                       else "原文信息有限：清单为该分类的通用起步动作，作者做法以原文为准"),
        "detail": detail,
        "source": {"name": f"{platform} 原文 · {author}", "url": url},
        "featured": False,
        "publishedAt": published_at,
        "expiresAt": None,
        "company": author,
        "employmentType": "真实项目",
        "level": "未披露",
        "origin": origin,
        "verifiedAt": verified_at,
        "moneyKeywords": keywords,
        "availability": "listed",
        "sourceStatus": "ready",
    }
    # v0.10 证据分档/收入区间/增长渠道/失败类型/编辑点评
    return enrich_project_card(card, explicit=explicit)


HN_SHARE_CAP = 0.8  # HN 项目卡占比上限（v0.17：93.7% -> ≤80%）


def _card_quality(card: dict) -> float:
    """项目卡质量分（占比平衡时保留高质卡）：搞钱词+收益宣称+证据档。"""
    score = len(card.get("moneyKeywords") or []) * 2.0
    if card.get("revenueClaim"):
        score += 3.0
    score += {"verified": 3.0, "author-claimed": 2.0,
              "unverified": 0.5}.get(card.get("revenueEvidence"), 0.0)
    if card.get("detail", {}).get("infoLevel") == "deep":
        score += 2.0
    return score


def balance_platform_share(cards: list, caps: dict | None = None) -> tuple[list, dict]:
    """单平台占比平衡：超上限平台按质量分保留头部，其余计 cappedOut。

    上限为相对占比（HN ≤80%）：保留数 = 非该平台卡数 × cap/(1-cap)，
    非 HN 卡越多 HN 额度越大，不靠砍总量凑占比。返回 (保留卡, 统计)。
    """
    caps = caps if caps is not None else {"Hacker News": HN_SHARE_CAP}
    stats = {}
    kept = list(cards)
    for platform, cap in caps.items():
        mine = [c for c in kept if c.get("projectPlatform") == platform]
        others = len(kept) - len(mine)
        if not mine or others <= 0:
            continue
        share_before = len(mine) / max(1, len(kept))
        allowance = int(others * cap / (1 - cap))
        if len(mine) <= allowance:
            stats[platform] = {"before": len(mine), "kept": len(mine),
                               "cappedOut": 0,
                               "shareBefore": round(share_before, 4),
                               "shareAfter": round(share_before, 4)}
            continue
        ranked = sorted(mine, key=_card_quality, reverse=True)
        keep_ids = {c["id"] for c in ranked[:allowance]}
        kept = [c for c in kept
                if c.get("projectPlatform") != platform or c["id"] in keep_ids]
        stats[platform] = {
            "before": len(mine), "kept": allowance,
            "cappedOut": len(mine) - allowance,
            "shareBefore": round(share_before, 4),
            "shareAfter": round(allowance / max(1, len(kept)), 4),
        }
    return kept, stats


def derive_projects_from_signals(signals: list[dict], verified_at: str) -> tuple[list[dict], dict]:
    """YouTube/Telegram 自动收集信号 -> 项目卡（经质量门槛）。"""
    cards, seen_titles = [], set()
    stats = {"youtube": 0, "telegram": 0, "open": 0, "skipped": 0, "highRisk": 0,
             "deduped": 0, "rejected": {}}
    rejected: Counter = Counter()
    per_channel: dict[str, int] = {}
    ordered = sorted(signals, key=lambda s: str(s.get("publishedAt") or ""), reverse=True)
    for item in ordered:
        platform = item.get("signalPlatform") or item.get("platform")
        if platform not in PROJECT_PLATFORMS:
            continue
        keep, reason = assess_signal_quality(item)
        if not keep:
            rejected[reason] += 1
            stats["skipped"] += 1
            continue
        url = (item.get("source") or {}).get("url") or ""
        title = (item.get("title") or "").strip()
        author = item.get("company") or item.get("subtitle") or platform
        # 同主题去重：同作者同收益宣称 / 同作者标题前缀相同只留最新一条
        # （外贸麦克同款 $9015、Roberto 多条 Monetization 只留一）
        summary0 = item.get("descriptionExcerpt") or item.get("description") or ""
        claim0 = revenue_claim(f"{title} {summary0}")
        claim_key = re.sub(r"[^0-9kKmM万]+", "", claim0).lower() if claim0 else None
        norm = re.sub(r"[^a-z\u4e00-\u9fff]+", "", title.lower())
        dedupe_key = (author, claim_key) if claim_key else (author, norm[:18])
        if dedupe_key in seen_titles or (author, norm[:18]) in seen_titles:
            stats["deduped"] += 1
            rejected["同主题重复"] += 1
            continue
        cap = 10 if platform == "YouTube" else 15 if platform == "Telegram" else 8
        if per_channel.get(author, 0) >= cap:
            stats["skipped"] += 1
            rejected["同频道超量"] += 1
            continue
        seen_titles.add(dedupe_key)
        seen_titles.add((author, norm[:18]))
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
        stats["youtube" if platform == "YouTube" else "telegram" if platform == "Telegram" else "open"] += 1
    stats["rejected"] = dict(rejected)
    by_platform: Counter = Counter(c["projectPlatform"] for c in cards)
    stats["byPlatformBeforeBalance"] = dict(by_platform)
    cards, balance = balance_platform_share(cards)
    stats["platformBalance"] = balance
    stats["byPlatform"] = dict(Counter(c["projectPlatform"] for c in cards))
    return cards, stats


def _load_curated_details() -> dict:
    path = DATA_DIR / "project_details.json"
    if not path.exists():
        return {}
    try:
        raw = json.loads(path.read_text("utf-8"))
    except (ValueError, OSError):
        return {}
    return raw.get("details") or {}


def load_curated_projects(verified_at: str) -> list[dict]:
    path = DATA_DIR / "projects.json"
    if not path.exists():
        return []
    raw = json.loads(path.read_text("utf-8"))
    details = _load_curated_details()
    cards = []
    for entry in raw.get("projects") or []:
        if not entry.get("url") or not entry.get("title") or not entry.get("author"):
            continue
        category = entry.get("category") or classify_project(
            f"{entry['title']} {entry.get('summary') or ''}")
        if category not in PROJECT_CATEGORIES:
            category = classify_project(f"{entry['title']} {entry.get('summary') or ''}")
        curated_detail = details.get(entry["url"]) or details.get(
            entry["url"].replace("http://", "https://", 1))
        card = _card(
            title=entry["title"], author=entry["author"],
            platform=entry["platform"],
            url=entry["url"].replace("http://", "https://", 1),
            published_at=entry.get("publishedAt"), category=category,
            summary=entry.get("summary") or "", origin="curated",
            verified_at=entry.get("verifiedAt") or verified_at,
            budget=entry.get("budget") or "unknown",
            difficulty=entry.get("difficulty") or "未知",
            tags=entry.get("tags") or [category],
            steps=entry.get("steps"),
            claim_override=entry.get("revenueClaim"),
            risk_note_override=entry.get("riskNote"),
            curated_detail=curated_detail,
            explicit={key: entry.get(key) for key in
                      ("revenueEvidence", "revenueBand", "growthChannels",
                       "outcomeType", "credibilityNote")})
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
                   key=lambda c: (c.get("origin") != "curated",
                                  str(c.get("publishedAt") or "")), reverse=False)
    cards.sort(key=lambda c: str(c.get("publishedAt") or ""), reverse=True)
    # 内容深度增强（可选依赖）：字幕/正文提炼，缺失时降级。
    # 单卡 8s + 总预算 60s 硬限时：可选依赖网络调用无超时参数，
    # 曾是 Actions 整轮卡死的嫌疑点，超时即降级为摘要拆解。
    try:
        import importlib.util
        if (importlib.util.find_spec("youtube_transcript_api")
                or importlib.util.find_spec("trafilatura")):
            from .enrich_content import enrich_project_detail
            from .progress import log
            deadline = time.monotonic() + 60.0
            enriched = 0
            log("内容深度增强开始（单卡 8s / 总预算 60s）")
            for card in cards:
                if enriched >= 30:
                    break
                remaining = deadline - time.monotonic()
                if remaining <= 0:
                    log(f"内容深度增强超总预算，已增强 {enriched} 张，其余降级")
                    break
                if card["projectPlatform"] in ("YouTube", "知乎"):
                    enrich_project_detail(card, timeout=min(8.0, remaining))
                    enriched += 1
            log(f"内容深度增强结束：尝试 {enriched} 张")
    except Exception:
        pass
    # 相关项目：同分类互链，精选优先，最多4个（分类桶预计算，10万级不O(n^2)）
    by_cat: dict = {}
    for c in sorted(cards, key=lambda c: c.get("origin") != "curated"):
        by_cat.setdefault(c["projectCategory"], []).append(c["id"])
    for card in cards:
        card["detail"]["relatedIds"] = [
            rid for rid in by_cat.get(card["projectCategory"], [])
            if rid != card["id"]][:4]
    by_platform: Counter = Counter(c["projectPlatform"] for c in cards)
    by_category: Counter = Counter(c["projectCategory"] for c in cards)
    deep = sum(1 for c in cards if c["detail"].get("infoLevel") == "deep")
    by_evidence: Counter = Counter(c.get("revenueEvidence") for c in cards)
    by_band: Counter = Counter(c.get("revenueBand") for c in cards)
    by_outcome: Counter = Counter(c.get("outcomeType") for c in cards
                                  if c.get("outcomeType"))
    by_channel: Counter = Counter(ch for c in cards
                                  for ch in c.get("growthChannels") or [])
    return cards, {**stats, "curated": len(curated), "total": len(cards),
                   "deep": deep, "limited": len(cards) - deep,
                   "byPlatform": dict(by_platform),
                   "byCategory": dict(by_category),
                   "byEvidence": dict(by_evidence), "byBand": dict(by_band),
                   "byOutcome": dict(by_outcome), "byChannel": dict(by_channel)}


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
        detail = card.get("detail") or {}
        for field in ("oneLiner", "businessModel", "howAuthorDid",
                      "prerequisites", "costRevenue", "pitfalls", "firstWeek"):
            if not detail.get(field):
                problems.append(f"{card.get('id')} 详情缺 {field}")
        if card.get("origin") == "curated" and detail.get("infoLevel") != "deep":
            problems.append(f"{card.get('id')} 精选卡详情未达 deep")
        if len(detail.get("howAuthorDid") or []) < 2:
            problems.append(f"{card.get('id')} 作者做法少于2步")
        if len(detail.get("firstWeek") or []) < 3:
            problems.append(f"{card.get('id')} 第一周清单少于3项")
        if card.get("revenueEvidence") not in EVIDENCE_TIERS:
            problems.append(f"{card.get('id')} 收入证据分档无效")
        if card.get("revenueBand") not in REVENUE_BANDS:
            problems.append(f"{card.get('id')} 收入区间无效")
        if card.get("outcomeType") not in (None, *OUTCOME_TYPES):
            problems.append(f"{card.get('id')} 结果类型无效")
        if any(ch not in GROWTH_CHANNELS
               for ch in card.get("growthChannels") or []):
            problems.append(f"{card.get('id')} 增长渠道不在体系内")
        note = detail.get("credibilityNote") or {}
        if not note.get("trust") or not note.get("doubt"):
            problems.append(f"{card.get('id')} 缺编辑点评可信点/存疑点")
    return problems
