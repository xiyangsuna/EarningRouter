// 全网比价·最佳价拿下（前端逻辑层，纯函数可单测）。
//
// 数据口径与后端 earningrouter/price_compare.py 一致：到手价 =
// 展示价 − 已核实券（过期剔除、未达门槛不扣）+ 运费；待核实优惠
// 单列不计入最佳价；多维评分缺失维度降权（权重重分配）不编造。
// 静态站读取 ./price.json 快照（后端 build 产出，含 3 个真实商品
// 全链路实测）；本地后端模式可走 /api/price 实时搜索（预留）。
//
// i18n：price.* 词条已并入 src/i18n.ts 主词条表，pt() 委托
// i18n.translate，语言取自全局 useLang；金额/日期走 Intl。
import { formatDateTime, formatNumber, localeOf, translate } from './i18n.ts'
import type { MessageKey, UiLang } from './i18n.ts'

export type PriceLang = UiLang
export { formatDateTime, formatNumber }

// price.* 词条已并入 src/i18n.ts 主词条表（中英键集由 TS 类型强制对齐，
// 覆盖率门禁 scripts/check-i18n.mjs 校验）；pt 为 translate 的薄别名，
// 保持组件调用签名不变。
export type PriceMessageKey = MessageKey

export function pt(lang: PriceLang, key: PriceMessageKey, vars?: Record<string, string | number>): string {
  return translate(lang, key, vars)
}

export function formatMoney(value: number | null | undefined, lang: PriceLang): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return pt(lang, 'price.noData')
  return new Intl.NumberFormat(localeOf(lang), {
    style: 'currency', currency: 'CNY', maximumFractionDigits: 2,
  }).format(value)
}

export function formatPercent(value: number | null | undefined, lang: PriceLang): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return pt(lang, 'price.noData')
  return new Intl.NumberFormat(localeOf(lang), { style: 'percent', maximumFractionDigits: 0 }).format(value)
}

// --- 数据类型（与后端 price.json 对齐） -------------------------------------
export type Coupon = {
  kind: string; label: string; amount: number | null; threshold: number | null
  expiresAt: string | null; verified: boolean; source: string; claimPath: string
}
export type LandedLine = {
  kind: string; label: string; amount: number | null; verified: boolean
  source: string; note?: string; threshold?: number | null; expiresAt?: string | null; claimPath?: string
}
export type Landed = {
  landedPrice: number | null; listPrice: number | null; lines: LandedLine[]
  unverifiedSaving: number; possiblePrice: number | null; note: string
}
export const SCORE_DIMS = ['price', 'sales', 'reviews', 'shop', 'shipping', 'returns'] as const
export type ScoreDim = typeof SCORE_DIMS[number]
export type Score = { dims: Record<ScoreDim, number | null>; total: number | null; coverage: number; weights: Record<ScoreDim, number> }
export type Offer = {
  channel: string; channelName: string; title: string; url: string; image: string
  brand: string; specText: string; listPrice: number | null; price: number | null
  coupons: Coupon[]; shippingFee: number | null; sales: number | null
  reviewCount: number | null; goodRate: number | null; shopName: string
  shopScore: number | null; shipDays: number | null; returnsScore: number | null
  inStock: boolean | null; source: string; fetchedAt: string
  matchScore?: number; landed: Landed; score: Score
}
export type Recommendation = {
  channel: string; channelName: string; landedPrice: number; score: number | null
  title: string; url: string; reasons: string[]
  evidence: { channel: string; landedPrice: number; score: number | null; coverage: number; source: string; fetchedAt: string; url: string; title: string }[]
  cheapestChannel: string; cheapestPrice: number; note: string
}
export type SpecGroup = { specKey: string; label: string; offers: Offer[]; recommendation: Recommendation | null }
export type ChannelInfo = {
  id: string; name: string; status: string; officialApi: string; envKeys: string[]
  searchUrl: string; note: string; configured?: boolean; missingKeys?: string[]
}
export type Comparison = {
  query: { raw: string; keyword: string; url: string; jdSku: string; channelHint: string }
  generatedAt: string; groups: SpecGroup[]; accessories: Offer[]; droppedLowMatch: number
  sources: { name: string; status: string; count: number; ms: number; note: string }[]
  channels: ChannelInfo[]
  coverage: { channelsWithOffers: string[]; channelCount: number; offerCount: number; groupCount: number }
  disclaimer: string
}
export type PriceSnapshot = {
  generatedAt: string; intervalMinutes: number; disclaimer: string
  comparisons: Comparison[]; channels: ChannelInfo[]
  monitorDemo: null | {
    subscription: PriceSubscription; tick: { checked: number; alerts: PriceAlert[]; checkedAt: string }
    history: HistoryPoint[]; alerts: PriceAlert[]; note: string
  }
}

export type PriceWeights = Record<ScoreDim, number> & { priceOnly?: boolean }
export const DEFAULT_WEIGHTS: PriceWeights = { price: 40, sales: 15, reviews: 15, shop: 10, shipping: 10, returns: 10 }

// --- 到手价与评分（后端镜像，权重变化时前端重算） -----------------------------
export function landedPrice(offer: Pick<Offer, 'price' | 'listPrice' | 'coupons' | 'shippingFee' | 'source'>, now = Date.now()): Landed {
  if (offer.price === null || offer.price === undefined) {
    return { landedPrice: null, listPrice: offer.listPrice, lines: [], unverifiedSaving: 0, possiblePrice: null, note: '' }
  }
  const base = offer.price
  const lines: LandedLine[] = [{ kind: 'price', label: 'price', amount: base, verified: true, source: offer.source }]
  if (offer.listPrice && offer.listPrice > base) {
    lines.push({ kind: 'direct_cut', label: 'direct_cut', amount: Math.round((base - offer.listPrice) * 100) / 100, verified: true, source: offer.source })
  }
  let total = base
  let unverifiedSaving = 0
  for (const coupon of offer.coupons ?? []) {
    const expires = coupon.expiresAt ? Date.parse(coupon.expiresAt) : NaN
    const line: LandedLine = {
      kind: coupon.kind, label: coupon.label, amount: null, verified: coupon.verified,
      source: coupon.source, threshold: coupon.threshold, expiresAt: coupon.expiresAt, claimPath: coupon.claimPath,
    }
    if (Number.isFinite(expires) && expires <= now) { line.note = 'expired'; lines.push(line); continue }
    if (coupon.amount === null || coupon.amount === undefined) { line.note = 'unverified_amount'; lines.push(line); continue }
    if (coupon.threshold !== null && coupon.threshold !== undefined && base < coupon.threshold) { line.note = 'below_threshold'; lines.push(line); continue }
    line.amount = -coupon.amount
    if (coupon.verified) { total -= coupon.amount; line.note = 'applied' } else { unverifiedSaving += coupon.amount; line.note = 'unverified' }
    lines.push(line)
  }
  if (offer.shippingFee === null || offer.shippingFee === undefined) {
    lines.push({ kind: 'shipping', label: 'shipping', amount: null, verified: false, source: '', note: 'shipping_unknown' })
  } else {
    total += offer.shippingFee
    lines.push({ kind: 'shipping', label: 'shipping', amount: offer.shippingFee, verified: true, source: offer.source, note: 'applied' })
  }
  const landed = Math.max(0, Math.round(total * 100) / 100)
  return {
    landedPrice: landed, listPrice: offer.listPrice, lines,
    unverifiedSaving: Math.round(unverifiedSaving * 100) / 100,
    possiblePrice: unverifiedSaving ? Math.max(0, Math.round((landed - unverifiedSaving) * 100) / 100) : null,
    note: '',
  }
}

const CHANNEL_POLICY: Record<string, { shipScore: number; returnsScore: number }> = {
  jd: { shipScore: 90, returnsScore: 92 }, tmall: { shipScore: 78, returnsScore: 85 },
  taobao: { shipScore: 70, returnsScore: 75 }, pdd: { shipScore: 68, returnsScore: 80 },
  suning: { shipScore: 82, returnsScore: 84 }, vip: { shipScore: 74, returnsScore: 82 },
  douyin: { shipScore: 66, returnsScore: 72 }, dewu: { shipScore: 64, returnsScore: 70 },
  amazon: { shipScore: 76, returnsScore: 88 },
}

function scale(value: number | null, low: number, high: number): number | null {
  if (value === null || !Number.isFinite(value)) return null
  if (high <= low) return 100
  return Math.round(Math.max(0, Math.min(100, ((value - low) / (high - low)) * 100)) * 10) / 10
}

export function scoreOffers(offers: Offer[], weights: PriceWeights = DEFAULT_WEIGHTS): Offer[] {
  const effective: Record<ScoreDim, number> = weights.priceOnly
    ? { price: 100, sales: 0, reviews: 0, shop: 0, shipping: 0, returns: 0 }
    : { price: weights.price, sales: weights.sales, reviews: weights.reviews, shop: weights.shop, shipping: weights.shipping, returns: weights.returns }
  const prices = offers.map(o => o.landed.landedPrice).filter((v): v is number => v !== null)
  const salesValues = offers.map(o => o.sales).filter((v): v is number => !!v)
  const reviewValues = offers.map(o => o.reviewCount).filter((v): v is number => !!v)
  const scored = offers.map(offer => {
    const landed = offer.landed.landedPrice
    const dims = {} as Record<ScoreDim, number | null>
    dims.price = landed === null ? null
      : prices.length > 1 && Math.max(...prices) > Math.min(...prices)
        ? Math.round(100 * (1 - (landed - Math.min(...prices)) / (Math.max(...prices) - Math.min(...prices))) * 10) / 10
        : 100
    dims.sales = salesValues.length ? scale(offer.sales, 0, Math.max(...salesValues)) : null
    const reviewParts: number[] = []
    if (offer.reviewCount && reviewValues.length) reviewParts.push(scale(offer.reviewCount, 0, Math.max(...reviewValues))!)
    if (offer.goodRate !== null && offer.goodRate !== undefined) reviewParts.push(offer.goodRate > 1 ? offer.goodRate : offer.goodRate * 100)
    dims.reviews = reviewParts.length ? Math.round((reviewParts.reduce((a, b) => a + b, 0) / reviewParts.length) * 10) / 10 : null
    dims.shop = offer.shopScore === null || offer.shopScore === undefined ? null
      : offer.shopScore <= 5 ? Math.round((offer.shopScore / 5) * 1000) / 10 : offer.shopScore
    const policy = CHANNEL_POLICY[offer.channel]
    dims.shipping = offer.shipDays !== null && offer.shipDays !== undefined
      ? scale(-offer.shipDays, -7, 0) : (policy ? policy.shipScore : null)
    dims.returns = offer.returnsScore ?? (policy ? policy.returnsScore : null)
    const available = SCORE_DIMS.filter(d => dims[d] !== null)
    const totalWeight = available.reduce((sum, d) => sum + effective[d], 0)
    const total = totalWeight ? Math.round((available.reduce((sum, d) => sum + dims[d]! * effective[d], 0) / totalWeight) * 10) / 10 : null
    return { ...offer, score: { dims, total, coverage: Math.round((available.length / SCORE_DIMS.length) * 100) / 100, weights: effective } }
  })
  return scored.sort((a, b) => (b.score.total ?? -1) - (a.score.total ?? -1)
    || (a.landed.landedPrice ?? 1e18) - (b.landed.landedPrice ?? 1e18))
}

export function sortByLanded(offers: Offer[]): Offer[] {
  return [...offers].sort((a, b) => (a.landed.landedPrice === null ? 1 : 0) - (b.landed.landedPrice === null ? 1 : 0)
    || (a.landed.landedPrice ?? 1e18) - (b.landed.landedPrice ?? 1e18))
}

export function radarPoints(offer: Offer, radius = 46, center = 60): string {
  return SCORE_DIMS.map((dim, index) => {
    const value = offer.score.dims[dim] ?? 0
    const angle = (Math.PI * 2 * index) / SCORE_DIMS.length - Math.PI / 2
    const r = (value / 100) * radius
    return `${(center + r * Math.cos(angle)).toFixed(1)},${(center + r * Math.sin(angle)).toFixed(1)}`
  }).join(' ')
}

// --- 快照清洗与检索 ---------------------------------------------------------
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
function num(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}
function text(value: unknown, max = 300): string {
  return typeof value === 'string' ? value.trim().slice(0, max) : ''
}
function safeUrl(value: unknown): string {
  const url = text(value, 2000)
  return /^https?:\/\/\S+$/i.test(url) ? url : ''
}

export function normalizeOffer(raw: unknown): Offer | null {
  if (!isRecord(raw)) return null
  const title = text(raw.title)
  if (!title) return null
  const coupons: Coupon[] = (Array.isArray(raw.coupons) ? raw.coupons : []).filter(isRecord).map(c => ({
    kind: text(c.kind, 40) || 'coupon', label: text(c.label, 80), amount: num(c.amount),
    threshold: num(c.threshold), expiresAt: typeof c.expiresAt === 'string' ? c.expiresAt : null,
    verified: c.verified === true, source: text(c.source, 120), claimPath: text(c.claimPath, 160),
  }))
  const base = {
    channel: text(raw.channel, 40) || 'other', channelName: text(raw.channelName, 40),
    title, url: safeUrl(raw.url), image: safeUrl(raw.image), brand: text(raw.brand, 60),
    specText: text(raw.specText, 200), listPrice: num(raw.listPrice), price: num(raw.price),
    coupons, shippingFee: num(raw.shippingFee),
    sales: num(raw.sales), reviewCount: num(raw.reviewCount), goodRate: num(raw.goodRate),
    shopName: text(raw.shopName, 80), shopScore: num(raw.shopScore), shipDays: num(raw.shipDays),
    returnsScore: num(raw.returnsScore), inStock: typeof raw.inStock === 'boolean' ? raw.inStock : null,
    source: text(raw.source, 160), fetchedAt: text(raw.fetchedAt, 64),
    matchScore: num(raw.matchScore) ?? undefined,
  }
  const landed = landedPrice(base)
  const withLanded = { ...base, landed, score: { dims: { price: null, sales: null, reviews: null, shop: null, shipping: null, returns: null }, total: null, coverage: 0, weights: { ...DEFAULT_WEIGHTS } } as Score }
  return withLanded
}

export function normalizeSnapshot(raw: unknown): PriceSnapshot | null {
  if (!isRecord(raw) || !Array.isArray(raw.comparisons)) return null
  const comparisons: Comparison[] = raw.comparisons.filter(isRecord).map(comp => {
    const groups: SpecGroup[] = (Array.isArray(comp.groups) ? comp.groups : []).filter(isRecord).map(group => {
      const offers = (Array.isArray(group.offers) ? group.offers : [])
        .map(normalizeOffer).filter((o): o is Offer => o !== null)
      return {
        specKey: text(group.specKey, 160), label: text(group.label, 120) || text(group.specKey, 60),
        offers: sortByLanded(scoreOffers(offers)),
        recommendation: isRecord(group.recommendation) ? (group.recommendation as unknown as Recommendation) : null,
      }
    }).filter(g => g.offers.length)
    const query = isRecord(comp.query) ? comp.query : {}
    const coverage = isRecord(comp.coverage) ? comp.coverage : {}
    return {
      query: {
        raw: text(query.raw, 200), keyword: text(query.keyword, 100), url: safeUrl(query.url),
        jdSku: text(query.jdSku, 30), channelHint: text(query.channelHint, 30),
      },
      generatedAt: text(comp.generatedAt, 64), groups,
      accessories: (Array.isArray(comp.accessories) ? comp.accessories : []).map(normalizeOffer).filter((o): o is Offer => o !== null),
      droppedLowMatch: num(comp.droppedLowMatch) ?? 0,
      sources: (Array.isArray(comp.sources) ? comp.sources : []).filter(isRecord).map(s => ({
        name: text(s.name, 80), status: text(s.status, 40), count: num(s.count) ?? 0, ms: num(s.ms) ?? 0, note: text(s.note, 200),
      })),
      channels: normalizeChannels(comp.channels),
      coverage: {
        channelsWithOffers: Array.isArray(coverage.channelsWithOffers) ? coverage.channelsWithOffers.map(v => text(v, 40)).filter(Boolean) : [],
        channelCount: num(coverage.channelCount) ?? 0, offerCount: num(coverage.offerCount) ?? 0, groupCount: num(coverage.groupCount) ?? 0,
      },
      disclaimer: text(comp.disclaimer, 200),
    }
  })
  const demo = isRecord(raw.monitorDemo) ? raw.monitorDemo : null
  return {
    generatedAt: text(raw.generatedAt, 64),
    intervalMinutes: num(raw.intervalMinutes) ?? 10,
    disclaimer: text(raw.disclaimer, 200),
    comparisons, channels: normalizeChannels(raw.channels),
    monitorDemo: demo ? {
      subscription: normalizeSubscription(demo.subscription) ?? {
        id: '', query: '', specKey: '', targetPrice: null, dropAlert: true, restockAlert: false,
        channels: [], active: true, createdAt: '', lastCheckedAt: null,
      },
      tick: isRecord(demo.tick) ? {
        checked: num(demo.tick.checked) ?? 0,
        alerts: (Array.isArray(demo.tick.alerts) ? demo.tick.alerts : []).map(normalizeAlert).filter((a): a is PriceAlert => a !== null),
        checkedAt: text(demo.tick.checkedAt, 64),
      } : { checked: 0, alerts: [], checkedAt: '' },
      history: (Array.isArray(demo.history) ? demo.history : []).map(normalizeHistoryPoint).filter((h): h is HistoryPoint => h !== null),
      alerts: (Array.isArray(demo.alerts) ? demo.alerts : []).map(normalizeAlert).filter((a): a is PriceAlert => a !== null),
      note: text(demo.note, 300),
    } : null,
  }
}

function normalizeChannels(value: unknown): ChannelInfo[] {
  return (Array.isArray(value) ? value : []).filter(isRecord).map(c => ({
    id: text(c.id, 40), name: text(c.name, 40), status: text(c.status, 40),
    officialApi: text(c.officialApi, 160),
    envKeys: Array.isArray(c.envKeys) ? c.envKeys.map(v => text(v, 60)).filter(Boolean) : [],
    searchUrl: safeUrl(String(c.searchUrl ?? '').replace('{q}', 'x')) ? text(c.searchUrl, 300) : '',
    note: text(c.note, 300), configured: c.configured === true,
    missingKeys: Array.isArray(c.missingKeys) ? c.missingKeys.map(v => text(v, 60)).filter(Boolean) : [],
  })).filter(c => c.id && c.name)
}

type FetchLike = (url: string, init?: RequestInit) => Promise<{ ok: boolean; status: number; json: () => Promise<unknown> }>

export async function loadPriceSnapshot(fetchFn: FetchLike, now = Date.now()): Promise<PriceSnapshot> {
  const response = await fetchFn(`./price.json?t=${now}`, { cache: 'no-cache' })
  if (!response.ok) throw new Error(`HTTP ${response.status}`)
  const snapshot = normalizeSnapshot(await response.json())
  if (!snapshot) throw new Error('price snapshot shape invalid')
  return snapshot
}

/** 在快照语料内按关键词找最接近的实测对比（静态站检索口径）。 */
export function findComparison(snapshot: PriceSnapshot, keyword: string): Comparison | null {
  const query = keyword.trim().toLocaleLowerCase()
  if (!query) return snapshot.comparisons[0] ?? null
  let best: Comparison | null = null
  let bestScore = 0
  for (const comp of snapshot.comparisons) {
    const haystack = `${comp.query.keyword} ${comp.groups.map(g => g.label).join(' ')}`.toLocaleLowerCase()
    const tokens = query.split(/\s+/).filter(Boolean)
    const hits = tokens.filter(t => haystack.includes(t)).length
    const score = tokens.length ? hits / tokens.length : 0
    if (score > bestScore) { bestScore = score; best = comp }
  }
  return bestScore > 0 ? best : null
}

export function channelSearchUrl(channel: ChannelInfo, keyword: string): string {
  return channel.searchUrl.replace('{q}', encodeURIComponent(keyword))
}

// --- 分享链接参数 -----------------------------------------------------------
export function encodePriceParams(keyword: string, weights: PriceWeights, lang?: PriceLang): string {
  const params = new URLSearchParams()
  params.set('view', 'price')
  if (keyword.trim()) params.set('q', keyword.trim().slice(0, 80))
  if (weights.priceOnly) params.set('w', 'price')
  else if (SCORE_DIMS.some(d => weights[d] !== DEFAULT_WEIGHTS[d])) {
    params.set('w', SCORE_DIMS.map(d => `${d}:${Math.max(0, Math.min(100, Math.round(weights[d])))}`).join(','))
  }
  if (lang) params.set('lang', lang)
  return `?${params.toString()}`
}

export function decodePriceParams(search: string): { keyword: string; weights: PriceWeights } {
  const params = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search)
  const keyword = (params.get('q') ?? '').slice(0, 80)
  const rawWeights = params.get('w') ?? ''
  if (rawWeights === 'price') return { keyword, weights: { ...DEFAULT_WEIGHTS, priceOnly: true } }
  const weights: PriceWeights = { ...DEFAULT_WEIGHTS }
  for (const part of rawWeights.split(',')) {
    const [dim, value] = part.split(':')
    if ((SCORE_DIMS as readonly string[]).includes(dim)) {
      const parsed = Number(value)
      if (Number.isFinite(parsed)) weights[dim as ScoreDim] = Math.max(0, Math.min(100, parsed))
    }
  }
  return { keyword, weights }
}

// --- 本地监控存储 -----------------------------------------------------------
export type PriceSubscription = {
  id: string; query: string; specKey: string; targetPrice: number | null
  dropAlert: boolean; restockAlert: boolean; channels: string[]
  active: boolean; createdAt: string; lastCheckedAt: string | null
}
export type HistoryPoint = {
  channel: string; landedPrice: number | null; inStock: boolean | null
  title: string; url: string; source: string; checkedAt: string
}
export type PriceAlert = {
  id: number; subId: string; kind: 'target' | 'drop' | 'restock'; message: string
  channel: string; landedPrice: number | null; createdAt: string; read: boolean
}
export type PriceMonitorState = {
  subscriptions: PriceSubscription[]; history: Record<string, HistoryPoint[]>
  alerts: PriceAlert[]; pushWebhook: string
}

export const PRICE_MONITOR_KEY = 'earningrouter-price-monitor-v1'
export const PRICE_TICK_MINUTES = 10

function normalizeSubscription(raw: unknown): PriceSubscription | null {
  if (!isRecord(raw)) return null
  const id = text(raw.id, 60)
  const query = text(raw.query, 100)
  if (!id || !query) return null
  return {
    id, query, specKey: text(raw.specKey, 160), targetPrice: num(raw.targetPrice),
    dropAlert: raw.dropAlert !== false, restockAlert: raw.restockAlert === true,
    channels: Array.isArray(raw.channels) ? raw.channels.map(v => text(v, 40)).filter(Boolean) : [],
    active: raw.active !== false, createdAt: text(raw.createdAt, 64),
    lastCheckedAt: typeof raw.lastCheckedAt === 'string' ? raw.lastCheckedAt : null,
  }
}
function normalizeHistoryPoint(raw: unknown): HistoryPoint | null {
  if (!isRecord(raw)) return null
  return {
    channel: text(raw.channel, 40), landedPrice: num(raw.landedPrice),
    inStock: typeof raw.inStock === 'boolean' ? raw.inStock : null,
    title: text(raw.title, 300), url: safeUrl(raw.url), source: text(raw.source, 160),
    checkedAt: text(raw.checkedAt, 64),
  }
}
function normalizeAlert(raw: unknown): PriceAlert | null {
  if (!isRecord(raw)) return null
  const kind = text(raw.kind, 20)
  return {
    id: num(raw.id) ?? 0, subId: text(raw.subId, 60),
    kind: kind === 'target' || kind === 'restock' ? kind : 'drop',
    message: text(raw.message, 400), channel: text(raw.channel, 40),
    landedPrice: num(raw.landedPrice), createdAt: text(raw.createdAt, 64),
    read: raw.read === true,
  }
}

export function emptyMonitorState(): PriceMonitorState {
  return { subscriptions: [], history: {}, alerts: [], pushWebhook: '' }
}

export function parseMonitorState(value: unknown): PriceMonitorState {
  if (!isRecord(value)) return emptyMonitorState()
  const history: Record<string, HistoryPoint[]> = {}
  if (isRecord(value.history)) {
    for (const [key, points] of Object.entries(value.history)) {
      history[key] = (Array.isArray(points) ? points : []).map(normalizeHistoryPoint).filter((h): h is HistoryPoint => h !== null).slice(-500)
    }
  }
  return {
    subscriptions: (Array.isArray(value.subscriptions) ? value.subscriptions : [])
      .map(normalizeSubscription).filter((s): s is PriceSubscription => s !== null).slice(0, 50),
    history,
    alerts: (Array.isArray(value.alerts) ? value.alerts : []).map(normalizeAlert).filter((a): a is PriceAlert => a !== null).slice(0, 100),
    pushWebhook: safeUrl(value.pushWebhook),
  }
}

export function subscriptionId(query: string, targetPrice: number | null): string {
  let hash = 0
  const seed = `${query}|${targetPrice ?? ''}`
  for (let i = 0; i < seed.length; i++) hash = ((hash << 5) - hash + seed.charCodeAt(i)) | 0
  return `sub-${Math.abs(hash).toString(36)}`
}

export function bestPoints(comparison: Comparison): HistoryPoint[] {
  const best = new Map<string, HistoryPoint>()
  for (const group of comparison.groups) {
    for (const offer of group.offers) {
      if (offer.landed.landedPrice === null) continue
      const current = best.get(offer.channel)
      if (!current || offer.landed.landedPrice < (current.landedPrice ?? Infinity)) {
        best.set(offer.channel, {
          channel: offer.channel, landedPrice: offer.landed.landedPrice,
          inStock: offer.inStock, title: offer.title, url: offer.url,
          source: offer.source, checkedAt: offer.fetchedAt,
        })
      }
    }
  }
  return [...best.values()]
}

export function runMonitorTick(
  state: PriceMonitorState,
  comparisons: Comparison[],
  now = new Date(),
): { state: PriceMonitorState; fired: PriceAlert[] } {
  const nowIso = now.toISOString()
  const fired: PriceAlert[] = []
  const subscriptions = state.subscriptions.map(sub => ({ ...sub }))
  const history: Record<string, HistoryPoint[]> = { ...state.history }
  let nextId = Math.max(0, ...state.alerts.map(a => a.id)) + 1
  for (const sub of subscriptions) {
    if (!sub.active) continue
    const comparison = comparisons.find(c => c.query.keyword === sub.query)
      ?? comparisons.find(c => sub.query && c.query.keyword.includes(sub.query))
    if (!comparison) continue
    const previous = history[sub.id] ?? []
    const previousBest = previous.reduce<number | null>((acc, p) =>
      p.landedPrice !== null && (acc === null || p.landedPrice < acc) ? p.landedPrice : acc, null)
    const previousStock = new Map(previous.map(p => [p.channel, p.inStock]))
    let points = bestPoints(comparison).map(p => ({ ...p, checkedAt: nowIso }))
    if (sub.channels.length) points = points.filter(p => sub.channels.includes(p.channel))
    history[sub.id] = [...previous, ...points].slice(-500)
    sub.lastCheckedAt = nowIso
    if (!points.length) continue
    const best = points.reduce((a, b) => ((a.landedPrice ?? Infinity) <= (b.landedPrice ?? Infinity) ? a : b))
    if (best.landedPrice === null) continue
    const push = (kind: PriceAlert['kind'], point: HistoryPoint, message: string) => {
      fired.push({ id: nextId++, subId: sub.id, kind, message, channel: point.channel, landedPrice: point.landedPrice, createdAt: nowIso, read: false })
    }
    if (sub.targetPrice !== null && best.landedPrice <= sub.targetPrice) {
      push('target', best, `${sub.query}: ${best.channel} ${best.landedPrice} <= ${sub.targetPrice}`)
    } else if (sub.dropAlert && previousBest !== null && best.landedPrice < previousBest) {
      push('drop', best, `${sub.query}: ${previousBest} -> ${best.landedPrice} (${best.channel})`)
    }
    if (sub.restockAlert) {
      for (const point of points) {
        if (point.inStock && previousStock.get(point.channel) === false) {
          push('restock', point, `${sub.query}: ${point.channel} restocked`)
        }
      }
    }
  }
  return {
    state: { ...state, subscriptions, history, alerts: [...fired, ...state.alerts].slice(0, 100) },
    fired,
  }
}

export function historySeries(points: HistoryPoint[]): { channel: string; points: { at: string; price: number }[] }[] {
  const byChannel = new Map<string, { at: string; price: number }[]>()
  for (const point of points) {
    if (point.landedPrice === null) continue
    const list = byChannel.get(point.channel) ?? []
    list.push({ at: point.checkedAt, price: point.landedPrice })
    byChannel.set(point.channel, list)
  }
  return [...byChannel.entries()].map(([channel, list]) => ({ channel, points: list }))
}
