// v0.13 热点（前端）：hot.json 结构清洗、热度分镜像与本地兜底。
//
// 后端每 10 分钟由 GitHub Actions 生成 docs/hot.json：
//   { generatedAt, intervalMinutes: 10, note,
//     top:    [{ id, title, url, platform, kind, publishedAt, score,
//                moneyKeywords, evidence, author }],
//     stream: [同 top，按发布时间倒序],
//     sources: [{ name, status, count, ms }] }
// 静态站部署在 /EarningRouter/ 子路径下，hot.json 必须用相对路径
// ./hot.json 读取（与 catalog.ts 的 ./data.json 同理），并带时间戳 +
// cache: 'no-cache' 防旧缓存——热点文件小、更新勤，宁可每次真拉。
//
// hot.json 读取失败（本地版未生成、部署未就绪、网络问题）时不空白：
// 用已加载的 catalog 条目按同一套热度分在本地打分兜底，界面明确
// 标注「本地兜底」，不冒充实时热点。
import type { Opportunity } from './data.ts'
import { normalizeHotDeals } from './deals.ts'
import type { DealItem } from './deals.ts'
import { projectEvidence } from './evidence.ts'
import { clockTimeLabel, codedError, relativeTimeLabel, translate } from './i18n.ts'
import type { UiLang } from './i18n.ts'

export type HotItem = {
  id: string
  title: string
  url: string // 原文链接（http/https）；无有效链接时为空串
  platform: string
  kind: string // project | signal | job | platform | reference | 后端新类型原样保留
  publishedAt: string | null
  score: number // 热度分 0–100
  moneyKeywords: string[]
  evidence: string // verified | author-claimed | unverified | ''（未知/无）
  author: string
  // v0.16 双语总结（后端规则/LLM 生成，旧 hot.json 缺失时前端兜底）
  summaryZh?: string; summaryEn?: string
  howToZh?: string[]; howToEn?: string[]
  trackZh?: string; trackEn?: string
  insightZh?: string; insightEn?: string
  suitableZh?: string; suitableEn?: string
  risksZh?: string; risksEn?: string
  summaryMethod?: string; contentBasis?: string
  domestic?: boolean
}

export type HotSource = { name: string; status: string; count: number; ms: number }

export type HotPayload = {
  generatedAt: string
  intervalMinutes: number
  note: string
  top: HotItem[]
  stream: HotItem[]
  sources: HotSource[]
  /** v0.14 羊毛轻量条目（10 分钟轮次刷新），旧 hot.json 无此字段为空。 */
  deals: DealItem[]
  /** v0.16 本轮新发现赚钱帖（带双语总结），旧 hot.json 为空。 */
  discovered: HotItem[]
  /** v0.16 本轮国内采集统计（目标每10分钟≥1000条）。 */
  domestic: { count: number; target: number; byPlatform: Record<string, number> }
  /** true = hot.json 读取失败后用本地 catalog 打分的兜底榜，非实时数据。 */
  fallback: boolean
}

export const HOT_INTERVAL_MINUTES = 10
export const HOT_UPDATE_NOTE = '每10分钟更新（GitHub Actions 定时，实际可能延迟数分钟）'

export const HOT_KIND_NAMES: Record<string, string> = {
  project: '真实项目', signal: '全网信号', job: '招募', platform: '平台入口', reference: '参考模式',
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function text(value: unknown, max = 300): string {
  return typeof value === 'string' ? value.trim().slice(0, max) : ''
}

function safeUrl(value: unknown): string {
  const url = text(value, 2000)
  return /^https?:\/\/\S+$/i.test(url) ? url : ''
}

function isoOrNull(value: unknown): string | null {
  const raw = text(value, 64)
  return raw && Number.isFinite(Date.parse(raw)) ? raw : null
}

/** evidence 可能是三档字符串，也可能是 { tier } / { label } 对象，统一成字符串。 */
function evidenceText(value: unknown): string {
  if (typeof value === 'string') return text(value, 40)
  if (isRecord(value)) return text(value.tier ?? value.level ?? value.label ?? value.name, 40)
  return ''
}

function normalizeHotItem(raw: unknown): HotItem | null {
  if (!isRecord(raw)) return null
  const title = text(raw.title, 300)
  const id = text(raw.id, 200)
  const url = safeUrl(raw.url)
  // 没标题、或既没 id（站内详情）也没原文链接的条目点不开，直接丢弃。
  if (!title || (!id && !url)) return null
  const score = typeof raw.score === 'number' && Number.isFinite(raw.score)
    ? Math.min(100, Math.max(0, raw.score))
    : 0
  const moneyKeywords = Array.isArray(raw.moneyKeywords)
    ? [...new Set(raw.moneyKeywords.map(entry => text(entry, 40)).filter(Boolean))].slice(0, 8)
    : []
  return {
    id,
    title,
    url,
    platform: text(raw.platform, 60),
    kind: text(raw.kind, 40),
    publishedAt: isoOrNull(raw.publishedAt),
    score,
    moneyKeywords,
    evidence: evidenceText(raw.evidence),
    author: text(raw.author, 120),
    summaryZh: text(raw.summaryZh, 600) || undefined,
    summaryEn: text(raw.summaryEn, 600) || undefined,
    howToZh: Array.isArray(raw.howToZh) ? raw.howToZh.map(v => text(v, 300)).filter(Boolean).slice(0, 6) : undefined,
    howToEn: Array.isArray(raw.howToEn) ? raw.howToEn.map(v => text(v, 300)).filter(Boolean).slice(0, 6) : undefined,
    trackZh: text(raw.trackZh, 80) || undefined,
    trackEn: text(raw.trackEn, 80) || undefined,
    insightZh: text(raw.insightZh, 600) || undefined,
    insightEn: text(raw.insightEn, 600) || undefined,
    suitableZh: text(raw.suitableZh, 300) || undefined,
    suitableEn: text(raw.suitableEn, 300) || undefined,
    risksZh: text(raw.risksZh, 300) || undefined,
    risksEn: text(raw.risksEn, 300) || undefined,
    summaryMethod: text(raw.summaryMethod ?? raw.method, 40) || undefined,
    contentBasis: text(raw.contentBasis, 40) || undefined,
    domestic: raw.domestic === true,
  }
}

/**
 * Validate/normalize a hot.json payload. Returns null on bad shape so the
 * caller can fall back to local scoring instead of rendering garbage.
 * An empty-but-well-formed payload (top/stream both empty) is returned
 * as-is: that is an honest "本轮无热点", not a load failure.
 */
export function normalizeHotPayload(raw: unknown): HotPayload | null {
  if (!isRecord(raw)) return null
  if (!Array.isArray(raw.top) && !Array.isArray(raw.stream)) return null
  const clean = (value: unknown, limit: number) =>
    (Array.isArray(value) ? value : [])
      .map(normalizeHotItem)
      .filter((item): item is HotItem => item !== null)
      .slice(0, limit)
  const generatedAt = isoOrNull(raw.generatedAt)
  const interval = typeof raw.intervalMinutes === 'number' && Number.isFinite(raw.intervalMinutes) && raw.intervalMinutes > 0
    ? Math.round(raw.intervalMinutes)
    : HOT_INTERVAL_MINUTES
  return {
    generatedAt: generatedAt ?? new Date(0).toISOString(),
    intervalMinutes: interval,
    note: text(raw.note, 300),
    top: clean(raw.top, 50),
    stream: clean(raw.stream, 200),
    sources: (Array.isArray(raw.sources) ? raw.sources : [])
      .filter(isRecord)
      .map(source => ({
        name: text(source.name, 80),
        status: text(source.status, 40),
        count: typeof source.count === 'number' && Number.isFinite(source.count) ? Math.max(0, Math.round(source.count)) : 0,
        ms: typeof source.ms === 'number' && Number.isFinite(source.ms) ? Math.max(0, Math.round(source.ms)) : 0,
      }))
      .filter(source => source.name)
      .slice(0, 40),
    deals: normalizeHotDeals(raw.deals).slice(0, 80),
    discovered: clean(raw.discovered, 300),
    domestic: (() => {
      const d = isRecord(raw.domestic) ? raw.domestic : {}
      const byPlatform: Record<string, number> = {}
      if (isRecord(d.byPlatform)) for (const [k, v] of Object.entries(d.byPlatform)) {
        if (typeof v === 'number' && Number.isFinite(v)) byPlatform[text(k, 60)] = Math.max(0, Math.round(v))
      }
      return {
        count: typeof d.count === 'number' && Number.isFinite(d.count) ? Math.max(0, Math.round(d.count)) : 0,
        target: typeof d.target === 'number' && Number.isFinite(d.target) ? Math.max(0, Math.round(d.target)) : 1000,
        byPlatform,
      }
    })(),
    fallback: false,
  }
}

// --- 热度分（与后端 earningrouter/hot.py 同一口径的镜像，0–100） ------------
// 新近度 40（48 小时半衰期）+ 来源权重 0–15（X精选15/HN14/PH13/GitHub12/
// Telegram11/YouTube等10/Reddit9/博客8/未知6）+ 搞钱关键词 0–30
// （命中 0/1/2/3/>=4 个 = 0/15/22/27/30）+ 收入证据 15/9/3。
// 无发布时间新近度 0，不给精选目录/参考模式蹭热点分。
export const HOT_EVIDENCE_SCORE: Record<string, number> = {
  verified: 15, 'author-claimed': 9, unverified: 3,
}
export const HOT_SOURCE_WEIGHT: Record<string, number> = {
  x: 15, twitter: 15, 'hacker news': 14, hn: 14, 'product hunt': 13,
  github: 12, 'indie hackers': 12, 'ezindie周刊': 12,
  telegram: 11, 'starter story': 11,
  youtube: 10, 'b站': 10, bilibili: 10, '知乎': 10, '小红书': 10,
  '抖音': 10, '微博': 10, '即刻': 10, '微信公众号': 10, discord: 10,
  reddit: 9, v2ex: 9, '博客': 8, rsshub: 8,
}
const HOT_MONEY_SCORES = [0, 15, 22, 27, 30]

export function hotScore(
  item: { publishedAt?: string | null; moneyKeywords?: string[]; evidence?: string; kind?: string; platform?: string },
  now = Date.now(),
): number {
  const stamp = Date.parse(item.publishedAt || '')
  const ageHours = Number.isFinite(stamp) ? Math.max(0, (now - stamp) / 3_600_000) : Number.POSITIVE_INFINITY
  const recency = Number.isFinite(ageHours) ? 40 * 0.5 ** (ageHours / 48) : 0
  const money = HOT_MONEY_SCORES[Math.min(4, item.moneyKeywords?.length ?? 0)]
  const evidence = HOT_EVIDENCE_SCORE[item.evidence || ''] ?? 0
  const source = HOT_SOURCE_WEIGHT[(item.platform || '').trim().toLocaleLowerCase()] ?? 6
  return Math.round(Math.min(100, Math.max(0, recency + money + evidence + source)) * 10) / 10
}

// 搞钱关键词镜像 earningrouter/money.py 的 MONEY_KEYWORDS，仅供本地兜底
// 给未标注 moneyKeywords 的 catalog 条目补标；后端标注优先。
export const HOT_MONEY_KEYWORDS = [
  '搞钱', '副业', '赚钱', '接单', '变现', '月入', '年入', '日入',
  '兼职', '带货', '摆摊', '开店', '跨境', '独立开发', '被动收入',
  '自由职业', '远程工作', '收入复盘', '创业', '卖课', '知识付费',
  'side hustle', 'make money', 'making money', 'make money online',
  'indie hacker', 'revenue', 'mrr', 'arr', 'build in public',
  'passive income', 'freelance', 'monetize', 'monetization',
  'first dollar', 'first paying', 'paying customers', 'profitable',
  'bootstrapped', 'solo founder', 'micro saas', 'microsaas',
  'digital product', 'dropshipping', 'print on demand', 'etsy shop',
  'youtube channel', 'faceless', 'affiliate', 'newsletter revenue',
]

export function moneyKeywordsOf(textValue: string): string[] {
  const haystack = (textValue || '').toLocaleLowerCase()
  return HOT_MONEY_KEYWORDS.filter(keyword => {
    if (/^[a-z ]+$/.test(keyword)) {
      return new RegExp(`(?<![a-z])${keyword.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![a-z])`).test(haystack)
    }
    return haystack.includes(keyword)
  })
}

/**
 * Platform-diversity calibration for the hot Top list (v0.17 retest):
 * raw scores cluster in a narrow band, so one prolific platform can
 * fill the list on volume alone. Greedy MMR re-ranking keeps the
 * displayed score untouched but discounts repeats of an already-picked
 * platform (8 points per doubling), so the Top 50 mixes platforms
 * while staying score-led. Stream (time order) is not calibrated.
 */
export const HOT_PLATFORM_PENALTY = 8

export function calibrateHotTop(items: HotItem[], penalty = HOT_PLATFORM_PENALTY): HotItem[] {
  const remaining = [...items]
  const picked: HotItem[] = []
  const perPlatform = new Map<string, number>()
  while (remaining.length) {
    let bestIndex = 0
    let bestValue = Number.NEGATIVE_INFINITY
    for (let i = 0; i < remaining.length; i++) {
      const item = remaining[i]
      const repeats = perPlatform.get(item.platform || '') ?? 0
      const value = item.score - penalty * Math.log2(1 + repeats)
      if (value > bestValue) { bestValue = value; bestIndex = i }
    }
    const [next] = remaining.splice(bestIndex, 1)
    picked.push(next)
    perPlatform.set(next.platform || '', (perPlatform.get(next.platform || '') ?? 0) + 1)
  }
  return picked
}

function catalogItemToHot(item: Opportunity, now: number): HotItem {
  const moneyKeywords = item.moneyKeywords?.length
    ? item.moneyKeywords.slice(0, 8)
    : moneyKeywordsOf(`${item.title} ${item.subtitle} ${item.descriptionExcerpt || item.description || ''}`)
  const evidence = item.kind === 'project' ? projectEvidence(item).tier : ''
  const hot: HotItem = {
    id: item.id,
    title: item.title,
    url: safeUrl(item.source?.url),
    platform: item.projectPlatform || item.signalPlatform || item.platform,
    kind: item.kind,
    publishedAt: isoOrNull(item.publishedAt),
    score: 0,
    moneyKeywords,
    evidence,
    author: item.author || item.company || '',
  }
  hot.score = hotScore(hot, now)
  return hot
}

/**
 * Local fallback when hot.json cannot be loaded: rank already-loaded
 * catalog items with the mirrored hot score. Only money-keyword project
 * cards and signals qualify — jobs (tens of thousands, "Revenue" in
 * titles), reference patterns and directory entries would drown the
 * 搞钱热点口径; expired/stale snapshots and ad-labelled cards are out too.
 */
export function fallbackHot(
  items: Opportunity[],
  { now = Date.now(), generatedAt, topLimit = 20, streamLimit = 50, lang = 'zh' }: {
    now?: number; generatedAt?: string; topLimit?: number; streamLimit?: number; lang?: UiLang
  } = {},
): HotPayload {
  const pool = items
    .filter(item =>
      (item.kind === 'project' || item.kind === 'signal') &&
      item.origin !== 'directory' &&
      item.availability !== 'expired' && item.availability !== 'stale' &&
      !item.title.startsWith('[广告]'))
    .map(item => catalogItemToHot(item, now))
    .filter(item => (item.id || item.url) && item.moneyKeywords.length > 0)
  // 同一帖子可能同时以项目卡和信号入池（同标题），只留热度分高的一条。
  const seenTitles = new Set<string>()
  const deduped = [...pool].sort((a, b) => b.score - a.score).filter(item => {
    const key = item.title.toLocaleLowerCase().replace(/\s+/g, ' ')
    if (seenTitles.has(key)) return false
    seenTitles.add(key)
    return true
  })
  const byScore = [...deduped].sort((a, b) =>
    b.score - a.score ||
    (Date.parse(b.publishedAt || '') || 0) - (Date.parse(a.publishedAt || '') || 0))
  const byTime = [...deduped]
    .filter(item => item.publishedAt)
    .sort((a, b) => (Date.parse(b.publishedAt || '') || 0) - (Date.parse(a.publishedAt || '') || 0))
  return {
    generatedAt: isoOrNull(generatedAt) ?? new Date(now).toISOString(),
    intervalMinutes: HOT_INTERVAL_MINUTES,
    note: translate(lang, 'hot.fallbackPayloadNote'),
    top: calibrateHotTop(byScore.slice(0, Math.max(topLimit, topLimit * 2))).slice(0, topLimit),
    stream: byTime.slice(0, streamLimit),
    sources: [],
    deals: [],
    discovered: [],
    domestic: { count: 0, target: 1000, byPlatform: {} },
    fallback: true,
  }
}

// --- 加载与时间文案 -----------------------------------------------------------

type FetchLike = (url: string, init?: RequestInit) => Promise<{
  ok: boolean
  status: number
  json: () => Promise<unknown>
}>

/**
 * Fetch ./hot.json (relative: sub-path safe) with a cache-busting
 * timestamp + no-cache, so a 10-minute-old CDN/browser copy never
 * masquerades as the latest round. Throws on HTTP/shape errors.
 */
export async function loadHot(
  fetchFn: FetchLike,
  { signal, now = Date.now() }: { signal?: AbortSignal; now?: number } = {},
): Promise<HotPayload> {
  const response = await fetchFn(`./hot.json?t=${now}`, { signal, cache: 'no-cache' })
  if (!response.ok) throw codedError('error.hotHttp', { status: response.status })
  const payload = normalizeHotPayload(await response.json())
  if (!payload) throw codedError('error.hotShape')
  return payload
}

/** 「刚刚 / 12分钟前 / 3小时前 / 2天前」，更旧或未来时间回退到日期。 */
export function relativeHotTime(value: string | null | undefined, now = Date.now(), lang: UiLang = 'zh'): string {
  return relativeTimeLabel(value, now, lang)
}

/** 导航/热点条用的紧凑更新时间，如 17:32；跨天带月日。 */
export function hotClockTime(value: string | null | undefined, now = Date.now(), lang: UiLang = 'zh'): string {
  return clockTimeLabel(value, now, lang)
}
