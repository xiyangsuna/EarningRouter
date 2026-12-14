// 全网信号层（前端纯逻辑）：精选目录、关键词直达搜索、用户链接导入。
//
// 合规边界：X / 小红书 / 抖音 / B站 / 知乎无公开数据接口，本站不抓取
// 其内容，只提供经核验的精选账号目录（官方主页链接）与官方关键词搜索
// 直达入口。YouTube / Telegram 信号由服务端自动收集（origin: 'auto'）。
// 用户导入只保存用户粘贴的链接与自填标题/备注，不抓取链接内容。
import type { Opportunity } from './data.ts'
import { codedError, translate } from './i18n.ts'
import type { UiLang } from './i18n.ts'

export type DirectoryAccount = {
  platform: string // X | 小红书 | 抖音 | B站 | 知乎
  name: string
  handle: string
  url: string
  // profile = 官方主页直链；search = 站内按账号名搜索直达（小红书/抖音/知乎
  // 主页为不透明 ID 且搜索引擎不索引，不编造直链，UI 明确标注）
  entryType: 'profile' | 'search'
  topic: string
  intro: string
  introEn?: string
}

// 精选账号目录：逐个核验真实存在后收录，宁缺毋滥。
export const directoryAccounts: DirectoryAccount[] = [
  // X（主页直链，逐个核验 200）
  { platform: 'X', name: 'Pieter Levels', handle: '@levelsio', url: 'https://x.com/levelsio', entryType: 'profile', topic: '远程工作', intro: 'Nomad List、Remote OK 作者，公开晒收入的 build-in-public 代表', introEn: 'Creator of Nomad List and Remote OK; a build-in-public icon who shares revenue openly' },
  { platform: 'X', name: 'Marc Lou', handle: '@marclou', url: 'https://x.com/marclou', entryType: 'profile', topic: 'AI变现', intro: 'ShipFast 等多产品组合，公开 MRR 的独立开发者', introEn: 'Indie maker behind ShipFast and a multi-product portfolio; shares MRR publicly' },
  { platform: 'X', name: 'Tony Dinh', handle: '@tdinh_me', url: 'https://x.com/tdinh_me', entryType: 'profile', topic: '副业', intro: 'TypingMind 等多款盈利独立应用，透明公开收入', introEn: 'Indie developer of TypingMind and other profitable apps; transparent about revenue' },
  { platform: 'X', name: 'Indie Hackers', handle: '@IndieHackers', url: 'https://x.com/IndieHackers', entryType: 'profile', topic: '副业', intro: '独立创业者社区官方号，分享他人赚钱案例', introEn: 'Official account of the indie founders community; shares other people’s money-making cases' },
  { platform: 'X', name: 'Daniel Vassallo', handle: '@dvassallo', url: 'https://x.com/dvassallo', entryType: 'profile', topic: '自由职业', intro: '「small bets」多元小收入、独立谋生路线倡导者', introEn: 'Advocate of "small bets": multiple small income streams and independent livelihood' },
  // 小红书（站内搜账号名直达）
  { platform: '小红书', name: '董洁', handle: '董洁', url: 'https://www.xiaohongshu.com/search_result/?keyword=%E8%91%A3%E6%B4%81', entryType: 'search', topic: '内容创作', intro: '小红书买手电商头部主播，慢直播带货代表', introEn: 'Top Xiaohongshu buyer-commerce host; known for slow livestream selling' },
  { platform: '小红书', name: '章小蕙', handle: '章小蕙', url: 'https://www.xiaohongshu.com/search_result/?keyword=%E7%AB%A0%E5%B0%8F%E8%95%99', entryType: 'search', topic: '内容创作', intro: '小红书买手电商头部，小众高客单路线', introEn: 'Top Xiaohongshu buyer-commerce host with a niche, high-ticket approach' },
  { platform: '小红书', name: 'Tina自媒体', handle: 'Tina自媒体', url: 'https://www.xiaohongshu.com/search_result/?keyword=Tina%E8%87%AA%E5%AA%92%E4%BD%93', entryType: 'search', topic: '副业', intro: '前电视记者转小红书知识博主，个人 IP 与自媒体写作', introEn: 'Former TV journalist turned Xiaohongshu knowledge creator; personal branding and media writing' },
  { platform: '小红书', name: '是玖钥', handle: '是玖钥', url: 'https://www.xiaohongshu.com/search_result/?keyword=%E6%98%AF%E7%8E%96%E9%92%A5', entryType: 'search', topic: '内容创作', intro: '养生赛道博主，接广与买手直播变现样本', introEn: 'Wellness-track creator; a sample of ad deals and buyer-livestream monetization' },
  { platform: '小红书', name: '留学圈懂旺', handle: '留学圈懂旺', url: 'https://www.xiaohongshu.com/search_result/?keyword=%E7%95%99%E5%AD%A6%E5%9C%88%E6%87%82%E6%97%BA', entryType: 'search', topic: '自由职业', intro: '留学辅导垂直号，专栏课与咨询陪跑变现', introEn: 'Study-abroad coaching vertical account monetizing via column courses and consulting' },
  // 抖音（站内搜账号名直达）
  { platform: '抖音', name: '与辉同行', handle: '与辉同行', url: 'https://www.douyin.com/search/%E4%B8%8E%E8%BE%89%E5%90%8C%E8%A1%8C?type=user', entryType: 'search', topic: '内容创作', intro: '董宇辉独立直播间，图书、文旅与农产品带货', introEn: 'Dong Yuhui’s independent livestream room for books, cultural tourism and farm products' },
  { platform: '抖音', name: '东方甄选', handle: '东方甄选', url: 'https://www.douyin.com/search/%E4%B8%9C%E6%96%B9%E7%94%84%E9%80%89?type=user', entryType: 'search', topic: '内容创作', intro: '新东方旗下农产品直播带货，知识型带货样本', introEn: 'New Oriental’s farm-product livestream commerce; a knowledge-driven selling sample' },
  { platform: '抖音', name: '刘润', handle: '刘润', url: 'https://www.douyin.com/search/%E5%88%98%E6%B6%A6?type=user', entryType: 'search', topic: '本地生意', intro: '商业顾问，短视频讲商业模式', introEn: 'Business consultant explaining business models in short videos' },
  { platform: '抖音', name: '交个朋友直播间', handle: '交个朋友直播间', url: 'https://www.douyin.com/search/%E4%BA%A4%E4%B8%AA%E6%9C%8B%E5%8F%8B%E7%9B%B4%E6%92%AD%E9%97%B4?type=user', entryType: 'search', topic: '跨境电商', intro: '罗永浩创办的团队化直播带货间', introEn: 'Team-run livestream commerce room founded by Luo Yonghao' },
  // B站（主页直链，UID 经标题核验）
  { platform: 'B站', name: '硬核的半佛仙人', handle: 'UID 37663924', url: 'https://space.bilibili.com/37663924', entryType: 'profile', topic: '副业', intro: '解读商业模式、骗局与消费陷阱，副业避坑', introEn: 'Breaks down business models, scams and consumer traps; side-hustle pitfalls' },
  { platform: 'B站', name: '影视飓风', handle: 'UID 946974', url: 'https://space.bilibili.com/946974', entryType: 'profile', topic: '内容创作', intro: '头部影视/数码创作团队，内容创业样本', introEn: 'Leading film/digital creation team; a content-entrepreneurship sample' },
  { platform: 'B站', name: '巫师财经', handle: 'UID 472747194', url: 'https://space.bilibili.com/472747194', entryType: 'profile', topic: '副业', intro: '投行视角拆行业与资本运作，观点需甄别', introEn: 'Industry and capital analysis from an investment-banking lens; views need scrutiny' },
  { platform: 'B站', name: '36氪', handle: 'UID 90183256', url: 'https://space.bilibili.com/90183256', entryType: 'profile', topic: 'AI变现', intro: '36氪官方号，创投与商业动态', introEn: 'Official 36Kr account; venture and business news' },
  { platform: 'B站', name: '小Lin说', handle: '小Lin说', url: 'https://search.bilibili.com/upuser?keyword=%E5%B0%8FLin%E8%AF%B4', entryType: 'search', topic: '副业', intro: '前投行分析师，宏观经济与商业模式科普', introEn: 'Former investment-bank analyst explaining macroeconomics and business models' },
  // 知乎（站内搜人直达）
  { platform: '知乎', name: '半佛仙人', handle: '半佛仙人', url: 'https://www.zhihu.com/search?type=people&q=%E5%8D%8A%E4%BD%9B%E4%BB%99%E4%BA%BA', entryType: 'search', topic: '副业', intro: '风控背景大 V，科普骗局与投资坑', introEn: 'Risk-control veteran and top creator explaining scams and investment traps' },
  { platform: '知乎', name: '李开复', handle: '李开复', url: 'https://www.zhihu.com/search?type=people&q=%E6%9D%8E%E5%BC%80%E5%A4%8D', entryType: 'search', topic: 'AI变现', intro: '创新工场董事长，谈创业与 AI', introEn: 'Chairman of Sinovation Ventures, on startups and AI' },
  { platform: '知乎', name: '张佳玮', handle: '张佳玮', url: 'https://www.zhihu.com/search?type=people&q=%E5%BC%A0%E4%BD%B3%E7%8E%AE', entryType: 'search', topic: '自由职业', intro: '靠稿费为生的自由撰稿人样本', introEn: 'A sample of a freelance writer living on writing fees' },
  { platform: '知乎', name: '方小小', handle: '方小小', url: 'https://www.zhihu.com/search?type=people&q=%E6%96%B9%E5%B0%8F%E5%B0%8F', entryType: 'search', topic: '副业', intro: '自由职业者，分享知乎变现路径', introEn: 'Freelancer sharing Zhihu monetization paths' },
]

export const SIGNAL_KEYWORDS = ['副业', '远程工作', '跨境电商', 'AI变现', '自由职业', '兼职接单'] as const

/** Official keyword-search URL per platform (jump-out, no scraping). */
export function keywordSearchUrl(platform: string, keyword: string): string {
  const q = encodeURIComponent(keyword)
  switch (platform) {
    case 'X': return `https://x.com/search?q=${q}&f=live`
    case '小红书': return `https://www.xiaohongshu.com/search_result/?keyword=${q}`
    case '抖音': return `https://www.douyin.com/search/${q}`
    case 'B站': return `https://search.bilibili.com/all?keyword=${q}`
    case '知乎': return `https://www.zhihu.com/search?q=${q}&type=content`
    case 'YouTube': return `https://www.youtube.com/results?search_query=${q}`
    case 'Telegram': return `https://t.me/s/${q}`
    default: return `https://www.google.com/search?q=${q}`
  }
}

export const DIRECTORY_PLATFORMS = ['X', '小红书', '抖音', 'B站', '知乎'] as const

const topicCategory: Record<string, Opportunity['category']> = {
  '副业': 'tasks', '远程工作': 'freelance', '跨境电商': 'commerce',
  'AI变现': 'digital', '自由职业': 'freelance', '内容创作': 'content', '本地生意': 'local',
}
const colors: Record<string, string> = {
  freelance: '#e9f4ef', digital: '#f0ebfa', commerce: '#fff1e7', content: '#fff0f1',
  local: '#eaf2ff', retail: '#f7efe3', rental: '#e8f5f3', tasks: '#eef0f6',
}
const slug = (value: string) => value.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')

function baseSignal(partial: Partial<Opportunity> & Pick<Opportunity, 'id' | 'title' | 'subtitle' | 'platform' | 'signalTopic' | 'origin'>, lang: UiLang = 'zh'): Opportunity {
  const category = topicCategory[partial.signalTopic || ''] || 'content'
  return {
    description: '', category, mark: '', color: colors[category], mode: 'online',
    budget: 'unknown', regions: ['global'], difficulty: '未知',
    skills: partial.signalTopic ? [partial.signalTopic] : [],
    revenue: translate(lang, 'import.signalRevenue'),
    settlement: translate(lang, 'import.signalSettlement'),
    risk: '中等',
    riskNote: translate(lang, 'import.signalRiskNote'),
    steps: [
      translate(lang, 'import.signalStep1'),
      translate(lang, 'import.signalStep2'),
      translate(lang, 'import.signalStep3'),
      translate(lang, 'import.signalStep4'),
    ],
    featured: false, kind: 'signal', signalPlatform: partial.platform,
    locationText: translate(lang, 'import.signalLocation'),
    ...partial,
  } as Opportunity
}

/** Directory accounts as signal items (origin: 'directory'). */
export function directoryItems(accounts: DirectoryAccount[] = directoryAccounts, lang: UiLang = 'zh'): Opportunity[] {
  return accounts.map(account => baseSignal({
    id: `directory-${slug(account.platform)}-${slug(account.handle)}`,
    title: translate(lang, 'import.directoryTitle', { name: account.name, platform: account.platform }),
    subtitle: account.handle,
    description: translate(lang, account.entryType === 'search' ? 'import.directoryDescSearch' : 'import.directoryDescProfile', {
      intro: lang === 'en' ? account.introEn || account.intro : account.intro,
    }),
    platform: account.platform,
    signalTopic: account.topic,
    origin: 'directory',
    sourceId: `directory-${slug(account.platform)}`,
    source: {
      name: translate(lang, account.entryType === 'search' ? 'import.directorySourceSearch' : 'import.directorySourceProfile', {
        platform: account.platform, name: account.name,
      }),
      url: account.url,
    },
    company: account.name,
    publishedAt: null,
  }, lang))
}

// --- user link import -------------------------------------------------------

export type ImportedSignal = {
  id: string
  url: string
  title: string
  note: string
  topic: string
  tags: string[]
  addedAt: string
}

export const MAX_IMPORTED_SIGNALS = 200

const PLATFORM_HOSTS: [RegExp, string][] = [
  [/(^|\.)x\.com$|(^|\.)twitter\.com$/, 'X'],
  [/(^|\.)youtube\.com$|(^|\.)youtu\.be$/, 'YouTube'],
  [/(^|\.)xiaohongshu\.com$|(^|\.)xhslink\.com$/, '小红书'],
  [/(^|\.)douyin\.com$|(^|\.)iesdouyin\.com$/, '抖音'],
  [/(^|\.)bilibili\.com$|(^|\.)b23\.tv$/, 'B站'],
  [/(^|\.)zhihu\.com$/, '知乎'],
  [/(^|\.)t\.me$|(^|\.)telegram\.me$/, 'Telegram'],
  [/(^|\.)weixin\.qq\.com$/, '微信'],
  [/(^|\.)v2ex\.com$/, 'V2EX'],
]

/** Detect the platform of a user-pasted link. Returns null for bad URLs. */
export function detectSignalPlatform(rawUrl: string): { platform: string; url: string } | null {
  let url: URL
  try { url = new URL(String(rawUrl || '').trim()) } catch { return null }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null
  const host = url.hostname.toLowerCase()
  for (const [pattern, platform] of PLATFORM_HOSTS) {
    if (pattern.test(host)) return { platform, url: url.href }
  }
  return { platform: '其他', url: url.href }
}

function hashId(text: string): string {
  let hash = 5381
  for (let i = 0; i < text.length; i++) hash = ((hash << 5) + hash + text.charCodeAt(i)) >>> 0
  return hash.toString(36)
}

/** Create an imported signal record from user input (no content fetching). */
export function createImportedSignal(
  input: { url: string; title?: string; note?: string; topic?: string; tags?: string[] },
  now = new Date(),
): ImportedSignal {
  const detected = detectSignalPlatform(input.url)
  if (!detected) throw codedError('error.linkInvalid')
  return {
    id: `imported-${hashId(detected.url)}`,
    url: detected.url,
    title: (input.title || '').trim().slice(0, 160),
    note: (input.note || '').trim().slice(0, 500),
    topic: input.topic && topicCategory[input.topic] ? input.topic : '副业',
    tags: (input.tags || []).map(tag => tag.trim().slice(0, 24)).filter(Boolean).slice(0, 8),
    addedAt: now.toISOString(),
  }
}

export function parseImportedSignals(value: unknown): ImportedSignal[] {
  if (!Array.isArray(value)) return []
  const result: ImportedSignal[] = []
  const seen = new Set<string>()
  for (const entry of value) {
    if (!entry || typeof entry !== 'object') continue
    const raw = entry as Record<string, unknown>
    if (typeof raw.url !== 'string') continue
    try {
      const signal = createImportedSignal({
        url: raw.url,
        title: typeof raw.title === 'string' ? raw.title : '',
        note: typeof raw.note === 'string' ? raw.note : '',
        topic: typeof raw.topic === 'string' ? raw.topic : '',
        tags: Array.isArray(raw.tags) ? raw.tags.filter((t): t is string => typeof t === 'string') : [],
      }, typeof raw.addedAt === 'string' && Number.isFinite(Date.parse(raw.addedAt)) ? new Date(raw.addedAt) : new Date())
      if (seen.has(signal.id)) continue
      seen.add(signal.id)
      result.push(signal)
    } catch { /* skip invalid entry */ }
    if (result.length >= MAX_IMPORTED_SIGNALS) break
  }
  return result
}

/** Imported signals as opportunity items (origin: 'imported'). */
export function importedItems(signals: ImportedSignal[], lang: UiLang = 'zh'): Opportunity[] {
  return signals.map(signal => {
    const detected = detectSignalPlatform(signal.url)
    const platform = detected?.platform || translate(lang, 'import.otherPlatform')
    return baseSignal({
      id: signal.id,
      title: signal.title || translate(lang, 'import.signalTitle', { platform }),
      subtitle: translate(lang, 'import.signalSubtitle', { platform }),
      description: signal.note || translate(lang, 'import.signalDesc'),
      platform,
      signalTopic: signal.topic,
      origin: 'imported',
      sourceId: 'imported',
      source: { name: translate(lang, 'import.signalSource', { platform }), url: signal.url },
      company: platform,
      skills: [signal.topic, ...signal.tags],
      publishedAt: signal.addedAt,
    }, lang)
  })
}
