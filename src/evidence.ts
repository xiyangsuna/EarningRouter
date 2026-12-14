// v0.10 借鉴头部站（前端）：收入证据三档、收入区间、增长渠道、失败案例、
// 作者时间线、周刊 Top 10。字段主要由后端 earningrouter/evidence.py 生成；
// 这里的推导是旧快照/用户导入卡的兜底，规则与后端保持一致（保守不误判）。
import type { Opportunity } from './data.ts'
import { translate } from './i18n.ts'
import type { UiLang } from './i18n.ts'

export type RevenueEvidence = 'verified' | 'author-claimed' | 'unverified'
export type RevenueBand = 'zero' | 'lt1k' | '1k-10k' | 'gt10k' | 'unknown'
export type OutcomeType = 'failure' | 'zero-revenue' | 'retrospective'

export const EVIDENCE_NAMES: Record<RevenueEvidence, string> = {
  verified: '已验证收入', 'author-claimed': '作者自述', unverified: '未核验',
}
export const BAND_NAMES: Record<RevenueBand, string> = {
  zero: '零收入', lt1k: '<$1k/月', '1k-10k': '$1k–10k/月', gt10k: '$10k+/月', unknown: '收入区间未知',
}
export const OUTCOME_NAMES: Record<OutcomeType, string> = {
  failure: '失败/关闭', 'zero-revenue': '零收入', retrospective: '复盘',
}
export const GROWTH_CHANNELS = ['SEO', 'X', 'Reddit', 'YouTube', '短视频', '联盟营销', '社区', '付费广告', '应用商店', 'Product Hunt', 'Hacker News', '电商平台', '邮件通讯', '线下/同城'] as const

const VERIFIED_RE = /TrustMRR[^，。；]{0,32}(同步|公开合计|验证)|支付(数据)?验证|Stripe\s*(验证|流水核验|后台核验)|后台流水(核验|验证)|官方数据核验|payment[- ]verified|verified revenue/i
const SECOND_HAND_RE = /转述|过期快照|引用页|文中(称|举例)|举例|嘉宾被称/
const EXAMPLE_RE = /示例|测算|估算|案例口径|页面口径|观点性|预期话术|非作者收入|非个人(账目|收入)|市场区间|无金额证据|金额未公开|未公开金额|无具体金额|利润率/

export function deriveEvidence(claim: string | null | undefined, lang: UiLang = 'zh'): { tier: RevenueEvidence; note: string } {
  const text = claim || ''
  if (text && VERIFIED_RE.test(text) && !SECOND_HAND_RE.test(text)) {
    return { tier: 'verified', note: translate(lang, 'evidence.note.verified') }
  }
  if (!text) return { tier: 'unverified', note: translate(lang, 'evidence.note.noClaim') }
  if (EXAMPLE_RE.test(text)) return { tier: 'unverified', note: translate(lang, 'evidence.note.example') }
  if (SECOND_HAND_RE.test(text) && !text.includes('作者自述')) {
    return { tier: 'unverified', note: translate(lang, 'evidence.note.secondHand') }
  }
  if (/作者自述|自述|宣称|截图|MRR|ARR|月入|收入|赚|变现|revenue|income/i.test(text)) {
    return { tier: 'author-claimed', note: translate(lang, 'evidence.note.authorClaimed') }
  }
  return { tier: 'unverified', note: translate(lang, 'evidence.note.unclear') }
}

const HARD_NO_CONVERT = /预期|可能月入|做得好月入|转述|举例|文中称|观点性|案例口径|测算|示例|币种未注明|未注明周期|周期未注明|非利润|收入示例|标题宣称.*简介称/
const SOFT_NO_CONVERT = /累计|总收入|总计|首\s?\d+\s?天|\d+\s?小时|\/\s?\d+\s?天|要价|售价|\/单|每单|\/小时|时薪/
const MONTHLY_RE = /MRR|\/mo\b|\/month|per month|a month|月入|每月|月收入|月总收入|月均|\/月|近\s?30\s?天|近四周|monthly/i
const ANNUAL_RE = /ARR|\/year|per year|年入|年收入|\/年|年约挣|一年挣/i
const DAILY_RE = /\/day|per day|a day|日入|每天|日销|\/天/i
const FX_TO_USD: Record<string, number> = { USD: 1, CNY: 1 / 7.2, EUR: 7.8 / 7.2, GBP: 9.1 / 7.2 }

export function parseMonthlyRevenueUSD(claim: string | null | undefined, context = '', lang: UiLang = 'zh'): { value: number | null; note: string } {
  const text = (claim || '').trim()
  const haystack = `${text} ${context}`
  if (!text) return { value: null, note: translate(lang, 'evidence.band.noAmount') }
  if (/零收入|zero revenue|收入为\s?0|没赚到钱|无收入|没有收入/i.test(text) && !/\$[1-9]/.test(text)) {
    return { value: 0, note: translate(lang, 'evidence.band.zero') }
  }
  if (HARD_NO_CONVERT.test(text)) return { value: null, note: translate(lang, 'evidence.band.hardNoConvert') }
  if (SOFT_NO_CONVERT.test(text) && !/MRR|月入|月收入|月总收入|\/月|\/mo\b/i.test(text)) {
    return { value: null, note: translate(lang, 'evidence.band.softNoConvert') }
  }
  const amountRe = /(\$|£|€|¥|￥|人民币|美元|美金)?\s*([\d,]+(?:\.\d+)?)\s*([kKmMwW](?![a-zA-Z])|万)?\s*(美元|美金|元|人民币)?/g
  let best: { score: number; value: number; note: string } | null = null
  for (const match of text.matchAll(amountRe)) {
    const [, curBefore, numRaw, multRaw, curAfter] = match
    if (/^20\d\d$/.test(numRaw)) continue
    let num = Number(numRaw.replace(/,/g, ''))
    const mult = (multRaw || '').toLowerCase()
    if (mult === 'k') num *= 1000
    else if (mult === 'm') num *= 1_000_000
    else if (mult === '万' || mult === 'w') num *= 10_000
    const cur = curBefore || curAfter || ''
    let currency = ''
    if (cur === '$' || cur === '美元' || cur === '美金') currency = 'USD'
    else if (cur === '£') currency = 'GBP'
    else if (cur === '€') currency = 'EUR'
    else if (['¥', '￥', '人民币', '元'].includes(cur)) currency = 'CNY'
    else if (/美金|美元|USD/.test(haystack)) currency = 'USD'
    else if ((mult === '万' || mult === 'w') && /月入|人民币|元/.test(haystack)) currency = 'CNY'
    if (!currency) continue
    const usd = num * FX_TO_USD[currency]
    const start = match.index ?? 0
    const window = text.slice(Math.max(0, start - 30), start + match[0].length + 30)
    let candidate: { score: number; value: number; note: string } | null = null
    if (MONTHLY_RE.test(window)) candidate = { score: 3, value: usd, note: translate(lang, 'evidence.band.monthly') }
    else if (ANNUAL_RE.test(window)) candidate = { score: 2, value: usd / 12, note: translate(lang, 'evidence.band.annual') }
    else if (DAILY_RE.test(window)) candidate = { score: 1, value: usd * 30, note: translate(lang, 'evidence.band.daily') }
    if (candidate && (!best || candidate.score > best.score)) best = candidate
  }
  if (!best) return { value: null, note: translate(lang, 'evidence.band.unknown') }
  return { value: Math.round(best.value * 100) / 100, note: best.note }
}

export function revenueBandOf(monthlyUSD: number | null | undefined): RevenueBand {
  if (monthlyUSD === null || monthlyUSD === undefined) return 'unknown'
  if (monthlyUSD <= 0) return 'zero'
  if (monthlyUSD < 1000) return 'lt1k'
  if (monthlyUSD <= 10000) return '1k-10k'
  return 'gt10k'
}

const CHANNEL_RULES: [string, RegExp][] = [
  ['SEO', /\bSEO\b|搜索引擎|谷歌排名|google ranking|organic search|关键词排名/i],
  ['X', /build in public|公开构建|在\s?X\s?(上|发帖|推广|增长)|推文|twitter|tweet/i],
  ['Reddit', /reddit/i],
  ['YouTube', /youtube|油管|频道订阅|视频广告收入|adsense/i],
  ['短视频', /tiktok|抖音|快手|短视频|reels|shorts|小红书笔记|直播带货/i],
  ['联盟营销', /affiliate|联盟营销|佣金推广|带货佣金|分销佣金/i],
  ['社区', /社区获客|社群运营|在社区|discord 社区|telegram 群|微信群|indie hackers|论坛发帖|community building/i],
  ['付费广告', /付费广告|投广告|广告投放|facebook ads|google ads|meta ads|信息流广告|投流/i],
  ['应用商店', /app store|google play|应用商店|小程序|chrome (web )?store|插件商店/i],
  ['Product Hunt', /product hunt/i],
  ['Hacker News', /hacker news|show hn|hn 首页/i],
  ['电商平台', /shopify|etsy|amazon|亚马逊|ebay|独立站|闲鱼|淘宝|拼多多|跨境电商|tiktok shop/i],
  ['邮件通讯', /newsletter|邮件通讯|邮件列表|订阅通讯|substack/i],
  ['线下/同城', /摆摊|线下|同城|市集|夜市|实体店|门店|本地获客|探店/i],
]

export function extractGrowthChannels(text: string): string[] {
  return CHANNEL_RULES.filter(([, pattern]) => pattern.test(text || '')).map(([name]) => name).slice(0, 6)
}

export function deriveOutcome(title: string, summary: string, claim: string | null | undefined): OutcomeType | null {
  const text = `${title} ${summary} ${claim || ''}`
  if (/失败|关闭了|关停|shut down|shutdown|死了|放弃了|亏损|亏了|翻车|倒闭|failed|failure|post-?mortem|graveyard|没做起来|做不起来/i.test(`${title} ${claim || ''}`)
    || /shut down|shutdown|关停|倒闭|关闭了/i.test(summary)) return 'failure'
  if (/零收入|zero revenue|没赚到钱|无收入|没有收入|基本无收入|50%\s?项目零收入|\$0\s*MRR|没有付费用户|无人付费|nobody (used|paid)|zero users|没有用户/i.test(text)
    && !/从\s?\$?0|from \$0|from zero|从零.*到/i.test(text)) {
    return /复盘|回顾|教训|lessons|后几个|后来.*收入|合计可/i.test(text) ? 'retrospective' : 'zero-revenue'
  }
  if (/复盘|回顾|教训|lessons|what i got wrong|踩坑|血泪|post-?mortem/i.test(text)) return 'retrospective'
  return null
}

export function authorKeyOf(author: string | null | undefined): string {
  return (author || '').trim().toLowerCase().replace(/\s+/g, '').replace(/^@/, '')
}

/** 项目卡的 v0.10 字段：优先后端生成值，缺失时前端推导兜底。 */
export function projectEvidence(item: Opportunity, lang: UiLang = 'zh'): {
  tier: RevenueEvidence; tierNote: string; band: RevenueBand; bandNote: string
  monthlyUSD: number | null; channels: string[]; outcome: OutcomeType | null
} {
  const context = `${item.title} ${item.description || item.descriptionExcerpt || ''}`
  const derived = deriveEvidence(item.revenueClaim, lang)
  const parsed = parseMonthlyRevenueUSD(item.revenueClaim, context, lang)
  const monthlyUSD = item.monthlyRevenueUSD !== undefined ? item.monthlyRevenueUSD : parsed.value
  return {
    tier: item.revenueEvidence || derived.tier,
    tierNote: item.revenueEvidenceNote || derived.note,
    band: item.revenueBand || revenueBandOf(monthlyUSD),
    bandNote: item.revenueBandNote || parsed.note,
    monthlyUSD,
    channels: item.growthChannels?.length ? item.growthChannels : extractGrowthChannels(context),
    outcome: item.outcomeType !== undefined ? item.outcomeType : deriveOutcome(item.title, item.description || '', item.revenueClaim),
  }
}

// --- 作者时间线 -------------------------------------------------------------
export type AuthorTimeline = {
  author: string
  items: Opportunity[]
  platforms: string[]
  latestAt: string | null
  active: boolean // 最近 90 天内有新卡 = 持续更新中
}

export function authorTimeline(items: Opportunity[], author: string, now = Date.now()): AuthorTimeline {
  const key = authorKeyOf(author)
  const mine = items
    .filter(item => item.kind === 'project' && (item.authorKey || authorKeyOf(item.author)) === key)
    .sort((a, b) => (Date.parse(b.publishedAt || b.verifiedAt || '') || 0) - (Date.parse(a.publishedAt || a.verifiedAt || '') || 0))
  const latest = mine.map(item => item.publishedAt || item.verifiedAt || '').filter(Boolean).sort().at(-1) || null
  return {
    author: mine[0]?.author || author,
    items: mine,
    platforms: [...new Set(mine.map(item => item.projectPlatform || item.platform))],
    latestAt: latest,
    active: latest !== null && now - Date.parse(latest) <= 90 * 86_400_000,
  }
}

// --- 周刊 Top 10（与后端 weekly.py 同规则） ----------------------------------
const EVIDENCE_SCORE: Record<RevenueEvidence, number> = { verified: 30, 'author-claimed': 18, unverified: 6 }

export function weeklyScore(item: Opportunity, now = Date.now()): number {
  const ev = projectEvidence(item)
  let score = EVIDENCE_SCORE[ev.tier]
  score += item.detail?.infoLevel === 'deep' ? 14 : 4
  if (ev.outcome === 'failure' || ev.outcome === 'zero-revenue') score += 8
  const stamp = Date.parse(item.publishedAt || '')
  if (Number.isFinite(stamp)) score += Math.max(0, 40 - Math.max(0, (now - stamp) / 86_400_000) * 0.8)
  const verified = Date.parse(item.verifiedAt || '')
  if (Number.isFinite(verified) && now - verified <= 7 * 86_400_000) score += 5
  if (item.moneyKeywords?.length) score += 6
  if (item.origin === 'auto') score -= 6
  if (item.risk === '较高') score -= 15
  return score
}

export function weeklyTop10(items: Opportunity[], limit = 10, now = Date.now()): Opportunity[] {
  const pool = items.filter(item => item.kind === 'project' && ((item.moneyKeywords?.length ?? 0) > 0 || item.revenueClaim) && !item.title.startsWith('[广告]'))
  const ranked = [...pool].sort((a, b) => weeklyScore(b, now) - weeklyScore(a, now))
  const picked: Opportunity[] = []
  const perPlatform = new Map<string, number>()
  const authors = new Set<string>()
  for (const item of ranked) {
    const author = item.authorKey || authorKeyOf(item.author)
    const platform = item.projectPlatform || item.platform
    if (authors.has(author) || (perPlatform.get(platform) || 0) >= 2) continue
    picked.push(item)
    authors.add(author)
    perPlatform.set(platform, (perPlatform.get(platform) || 0) + 1)
    if (picked.length >= limit) break
  }
  return picked
}
