// v0.14 薅羊毛专区纯逻辑：识别/时效/筛选/合并 hot.json 羊毛。
// 数据来自 catalog 信号层（dealChannel 字段）+ hot.json 每 10 分钟
// 轻量刷新的 deals；只存标题/价格/链接/日期/来源，回链原文核对。
import type { Opportunity } from './data.ts'
import { translate } from './i18n.ts'
import type { UiLang } from './i18n.ts'

export type DealItem = {
  id: string
  title: string
  url: string
  platform: string
  channel: string
  category: string
  priceText: string
  price: number | null
  currency: string
  mall: string
  author: string
  publishedAt: string | null
  expiresAt: string | null
  expiryEstimated: boolean
  /** catalog 条目 id（能匹配站内详情时），hot 羊毛无对应条目为空 */
  catalogId: string
}

export const DEAL_NOTE = '羊毛时效短：价格、库存与活动规则以原文/商家为准，下单前核对最终付款价；过期自动隐藏，标注「估算过期」为按频道时效推算。拒绝先付费领券、刷单垫付与破解工具。'

export function isDeal(item: Opportunity): boolean {
  return Boolean(item.dealChannel)
}

export function dealFromCatalog(item: Opportunity): DealItem {
  return {
    id: item.id,
    title: item.title,
    url: item.source?.url || '',
    platform: item.platform || '',
    channel: item.dealChannel || '',
    category: item.dealCategory || item.dealChannel || '',
    priceText: item.dealPriceText || '',
    price: typeof item.dealPrice === 'number' ? item.dealPrice : null,
    currency: item.dealCurrency || '',
    mall: item.dealMall || '',
    author: item.company || item.subtitle || '',
    publishedAt: item.publishedAt || null,
    expiresAt: item.expiresAt || null,
    expiryEstimated: Boolean(item.dealExpiryEstimated),
    catalogId: item.id,
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function text(value: unknown, max = 300): string {
  return typeof value === 'string' ? value.trim().slice(0, max) : ''
}

/** 清洗 hot.json deals（后端轻量条目），非法条目丢弃。 */
export function normalizeHotDeals(value: unknown): DealItem[] {
  if (!Array.isArray(value)) return []
  const deals: DealItem[] = []
  for (const raw of value) {
    if (!isRecord(raw)) continue
    const title = text(raw.title, 240)
    const url = text(raw.url, 600)
    if (!title || !/^https:\/\//.test(url)) continue
    deals.push({
      id: text(raw.id, 120) || url,
      title,
      url,
      platform: text(raw.platform, 60),
      channel: text(raw.channel, 60),
      category: text(raw.category, 80),
      priceText: text(raw.priceText, 40),
      price: typeof raw.price === 'number' && raw.price >= 0 ? raw.price : null,
      currency: text(raw.currency, 10),
      mall: text(raw.mall, 60),
      author: text(raw.author, 80),
      publishedAt: typeof raw.publishedAt === 'string' ? raw.publishedAt : null,
      expiresAt: typeof raw.expiresAt === 'string' ? raw.expiresAt : null,
      expiryEstimated: raw.expiryEstimated === true,
      catalogId: '',
    })
  }
  return deals
}

/** 合并 catalog 羊毛与 hot 羊毛：同链接优先 hot（更新鲜），按发布时间倒序。 */
export function mergeDeals(catalogItems: Opportunity[], hotDeals: DealItem[]): DealItem[] {
  const byUrl = new Map<string, DealItem>()
  for (const item of catalogItems) {
    if (!isDeal(item)) continue
    const deal = dealFromCatalog(item)
    if (deal.url) byUrl.set(deal.url.replace(/\/$/, '').toLowerCase(), deal)
  }
  for (const deal of hotDeals) {
    const key = deal.url.replace(/\/$/, '').toLowerCase()
    const existing = byUrl.get(key)
    byUrl.set(key, existing ? { ...deal, catalogId: existing.catalogId } : deal)
  }
  return [...byUrl.values()].sort(
    (a, b) => (Date.parse(b.publishedAt || '') || 0) - (Date.parse(a.publishedAt || '') || 0))
}

export type DealExpiryState = 'active' | 'expiring' | 'expired' | 'unknown'

export function dealExpiryState(deal: DealItem, now: number): DealExpiryState {
  const expires = Date.parse(deal.expiresAt || '')
  if (!Number.isFinite(expires)) return 'unknown'
  if (expires <= now) return 'expired'
  if (expires - now <= 6 * 3600_000) return 'expiring'
  return 'active'
}

export function dealExpiryLabel(deal: DealItem, now: number, lang: UiLang = 'zh'): string {
  const state = dealExpiryState(deal, now)
  if (state === 'expired') return translate(lang, 'deals.expiry.expired')
  if (state === 'unknown') return translate(lang, 'deals.expiry.unknown')
  const expires = Date.parse(deal.expiresAt || '')
  const hours = Math.max(0, Math.round((expires - now) / 3600_000))
  const left = hours >= 48
    ? translate(lang, 'deals.expiry.days', { n: Math.round(hours / 24) })
    : hours >= 1 ? translate(lang, 'deals.expiry.hours', { n: hours }) : translate(lang, 'deals.expiry.underHour')
  const base = translate(lang, state === 'expiring' ? 'deals.expiry.expiring' : 'deals.expiry.active', { left })
  return `${base}${deal.expiryEstimated ? translate(lang, 'deals.expiry.estimated') : ''}`
}

export type DealFilter = {
  channel: string // 'all' 或频道名
  category: string // 'all' 或分类名
  query: string
  showExpired: boolean
  maxPrice: number | null // 人民币价格上限（仅过滤有 CNY 价格的条目）
}

export const defaultDealFilter: DealFilter = {
  channel: 'all', category: 'all', query: '', showExpired: false, maxPrice: null,
}

export function filterDeals(deals: DealItem[], filter: DealFilter, now: number): DealItem[] {
  const query = filter.query.trim().toLocaleLowerCase()
  return deals.filter(deal =>
    (filter.showExpired || dealExpiryState(deal, now) !== 'expired') &&
    (filter.channel === 'all' || deal.channel === filter.channel) &&
    (filter.category === 'all' || deal.category === filter.category) &&
    (filter.maxPrice === null || deal.price === null || deal.currency !== 'CNY' || deal.price <= filter.maxPrice) &&
    (!query || [deal.title, deal.channel, deal.category, deal.platform, deal.mall, deal.author]
      .join(' ').toLocaleLowerCase().includes(query)))
}

export function dealChannels(deals: DealItem[]): { name: string; count: number }[] {
  const counts = new Map<string, number>()
  for (const deal of deals) {
    if (deal.channel) counts.set(deal.channel, (counts.get(deal.channel) || 0) + 1)
  }
  return [...counts.entries()].map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'zh-CN'))
}

export function dealCategories(deals: DealItem[], channel = 'all'): { name: string; count: number }[] {
  const counts = new Map<string, number>()
  for (const deal of deals) {
    if (channel !== 'all' && deal.channel !== channel) continue
    if (deal.category) counts.set(deal.category, (counts.get(deal.category) || 0) + 1)
  }
  return [...counts.entries()].map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'zh-CN'))
}
