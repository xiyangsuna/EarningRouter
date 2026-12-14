// v0.14 AI 搞钱专区纯逻辑：四栏归类（AI新产品/可复刻应用/开源变现
// 项目/每日情报）+ 聚合现有 AI 项目卡 + 人工入口玩法卡。
// 后端条目带 aiSection 字段；现有项目卡/信号按分类与关键词推断归栏。
import type { Opportunity } from './data.ts'

export type AiSection = 'product' | 'replicable' | 'opensource' | 'news'

export const AI_SECTIONS: { id: AiSection | 'all'; name: string; hint: string }[] = [
  { id: 'all', name: '全部', hint: 'AI 新产品、可复刻应用、开源变现项目与每日情报聚合' },
  { id: 'product', name: 'AI新产品', hint: 'Product Hunt AI 每日新品，先看需求与定价再谈复刻' },
  { id: 'replicable', name: '可复刻应用', hint: 'Hugging Face 热榜模型/Space，需求已验证的原型参考，商用先核对许可' },
  { id: 'opensource', name: '开源变现项目', hint: 'GitHub AI 变现开源项目，star 不代表收入，看商业模式与许可' },
  { id: 'news', name: '每日情报', hint: 'The Rundown / Ben\'s Bites / TLDR AI / 量子位，只存标题链接回链原文' },
]

export const AI_SECTION_NAMES: Record<AiSection, string> = {
  product: 'AI新产品', replicable: '可复刻应用', opensource: '开源变现项目', news: '每日情报',
}

const AI_TEXT = /\bai\b|chatgpt|claude|gpt|人工智能|智能体|大模型|提示词|prompt|llm|agent|自动化工作流|ai工具|ai应用|ai视频|ai副业/i

export function isAiItem(item: Opportunity): boolean {
  if (item.aiSection) return true
  if (item.projectCategory === 'AI工具变现') return true
  if (item.signalTopic === 'AI变现') return true
  if (item.kind === 'project' && AI_TEXT.test(`${item.title} ${item.descriptionExcerpt || item.description || ''}`)) return true
  return false
}

export function aiSectionOf(item: Opportunity): AiSection {
  if (item.aiSection && item.aiSection in AI_SECTION_NAMES) return item.aiSection
  const platform = item.projectPlatform || item.signalPlatform || item.platform || ''
  if (platform === 'Product Hunt') return 'product'
  if (platform === 'Hugging Face') return 'replicable'
  if (platform === 'GitHub') return 'opensource'
  if (item.kind === 'project') return 'opensource'
  return 'news'
}

/** AI新产品去重：PH项目卡与ai-news信号同产品只留一条（优先项目卡）。 */
export function dedupeAiItems(items: Opportunity[]): Opportunity[] {
  const best = new Map<string, Opportunity>()
  for (const item of items) {
    const titleKey = item.title.toLocaleLowerCase().replace(/[^0-9a-z\u4e00-\u9fff]+/g, '').slice(0, 80)
    const urlKey = (item.source?.url || '').split('?')[0].replace(/\/$/, '').toLocaleLowerCase()
    const plat = (item.projectPlatform || item.signalPlatform || item.platform || '').toLocaleLowerCase()
    const keys = [urlKey, titleKey.length >= 12 ? `t:${plat}:${titleKey}` : '', `id:${item.id}`].filter(Boolean)
    const rank = item.kind === 'project' ? 1 : 0
    if (keys.some(k => { const e = best.get(k); return e && (e.kind === 'project' ? 1 : 0) >= rank })) continue
    for (const k of keys) best.set(k, item)
  }
  return [...new Map([...best.values()].map(i => [i.id, i])).values()]
}

export function filterAiItems(items: Opportunity[], section: AiSection | 'all', query: string): Opportunity[] {
  const search = query.trim().toLocaleLowerCase()
  const result = dedupeAiItems(items).filter(item =>
    isAiItem(item) &&
    (section === 'all' || aiSectionOf(item) === section) &&
    (!search || [item.title, item.subtitle, item.platform, item.descriptionExcerpt || '']
      .join(' ').toLocaleLowerCase().includes(search)))
  return result.sort(
    (a, b) => (Date.parse(b.publishedAt || b.changedAt || '') || 0)
      - (Date.parse(a.publishedAt || a.changedAt || '') || 0))
}

export function aiSectionCounts(items: Opportunity[]): Record<AiSection | 'all', number> {
  const counts: Record<AiSection | 'all', number> = {
    all: 0, product: 0, replicable: 0, opensource: 0, news: 0,
  }
  for (const item of dedupeAiItems(items)) {
    if (!isAiItem(item)) continue
    counts.all += 1
    counts[aiSectionOf(item)] += 1
  }
  return counts
}

/** 人工入口玩法卡：无官方接口的平台只做入口+玩法说明，不抓取内容。 */
export type AiPlaybookCard = {
  name: string
  nameEn?: string
  url: string
  group: string
  groupEn?: string
  play: string
  playEn?: string
  caution: string
  cautionEn?: string
}

export const AI_PLAYBOOK_CARDS: AiPlaybookCard[] = [
  {
    name: 'FutureTools / There\'s An AI For That', url: 'https://futuretools.io/',
    group: 'AI工具目录',
    play: '按分类找已被验证需求的 AI 工具方向，挑细分场景做中文版/垂直版，先验证付费意愿再开发。',
    groupEn: 'AI tool directories',
    playEn: 'Browse validated AI tool directions by category; pick a niche scenario for a localized/vertical version and validate willingness to pay before building.',
    caution: '目录站无官方接口，本站不抓取；工具收入数据多为宣传，勿当可复刻结果。',
    cautionEn: 'Directories have no official API and we do not scrape them; tool revenue figures are mostly promotional — do not treat them as replicable results.',
  },
  {
    name: 'AIbase / AI工具集', url: 'https://www.aibase.com/',
    group: 'AI工具目录',
    play: '看国内 AI 产品动态与融资/流量信号，找本土化机会与分发渠道。',
    groupEn: 'AI tool directories',
    playEn: 'Track domestic AI product moves and funding/traffic signals to find localization opportunities and distribution channels.',
    caution: '站点明示禁止转载，本站只做入口；信息以原站为准。',
    cautionEn: 'The site explicitly prohibits reposting; we only link to it. Trust the original site.',
  },
  {
    name: 'Fiverr AI 服务', url: 'https://www.fiverr.com/categories/programming-tech/ai-services',
    group: 'AI接单',
    play: '把 AI 自动化/聊天机器人/提示词服务打包成标准化 gig，靠评价与交付速度接单。',
    groupEn: 'AI gigs',
    playEn: 'Package AI automation/chatbot/prompt services as standardized gigs; win orders on reviews and delivery speed.',
    caution: '平台禁止自动化抓取与站外交易；收入取决于评价积累，新手期订单不稳定。',
    cautionEn: 'The platform bans automated scraping and off-platform deals; income depends on review accumulation and orders are unstable early on.',
  },
  {
    name: '猪八戒网', url: 'https://www.zbj.com/',
    group: 'AI接单',
    play: '国内企业 AI 落地需求（客服、文案、设计）接单入口，先小单验证交付与回款。',
    groupEn: 'AI gigs',
    playEn: 'Entry point for domestic enterprise AI implementation gigs (support, copy, design); validate delivery and payment with small orders first.',
    caution: '核验雇主资质与合同，拒绝先交保证金/刷单类任务。',
    cautionEn: 'Verify employer credentials and contracts; refuse upfront deposits and brush-order tasks.',
  },
  {
    name: 'PromptBase 卖提示词', url: 'https://promptbase.com/',
    group: '提示词市场',
    play: '把验证过的提示词上架出售（公开规则：起价 $2.99、平台抽成约 20%），靠销量与评分积累。',
    nameEn: 'PromptBase (sell prompts)',
    groupEn: 'Prompt marketplaces',
    playEn: 'List validated prompts for sale (public rules: from $2.99, ~20% platform fee); build up sales and ratings.',
    caution: '无官方 API，本站不抓取；提示词易被复制，收入高度不确定。',
    cautionEn: 'No official API and we do not scrape it; prompts are easily copied and income is highly uncertain.',
  },
  {
    name: '扣子 / Poe 智能体分成', url: 'https://www.coze.cn/',
    group: '智能体平台',
    play: '搭建垂直场景智能体（客服/写作/学习助手），靠平台分成或订阅变现，先验证真实使用量。',
    nameEn: 'Coze / Poe agent revenue share',
    groupEn: 'Agent platforms',
    playEn: 'Build vertical agents (support/writing/study assistants) and monetize via platform revenue share or subscriptions; validate real usage first.',
    caution: '分成规则与内容政策以平台为准，调用量宣传不等于收入。',
    cautionEn: 'Revenue-share rules and content policies are platform-defined; promoted usage numbers are not income.',
  },
]
