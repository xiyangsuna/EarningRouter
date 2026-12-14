// Freshness badges for real job listings (pure, unit-testable).
// "New" is judged against the previous visit when known, otherwise against a
// short recency window. Platform entries and reference modes never get a
// freshness badge: they are not dated listings.

import { translate } from './i18n.ts'
import type { UiLang } from './i18n.ts'

export type FreshnessItem = {
  kind: string
  publishedAt?: string | null
  firstSeen?: string | null
  changedAt?: string | null
  availability?: string
}

export type Freshness = 'new' | 'updated' | null

const DAY_MS = 86400000
export const NEW_WINDOW_DAYS = 3
export const UPDATED_WINDOW_DAYS = 7
// Tolerate small clock skew between source timestamps and the local clock.
const FUTURE_SKEW_MS = DAY_MS

function timeOf(value?: string | null): number | null {
  if (!value) return null
  const parsed = Date.parse(value)
  return Number.isFinite(parsed) ? parsed : null
}

export function freshnessOf(item: FreshnessItem, lastVisit: number | null, now: number): Freshness {
  if (item.kind !== 'job' && item.kind !== 'signal') return null
  if (item.availability === 'expired' || item.availability === 'stale') return null
  const published = timeOf(item.publishedAt) ?? timeOf(item.firstSeen)
  const changed = timeOf(item.changedAt)
  const sinceVisit = (time: number | null) =>
    time !== null && lastVisit !== null && time > lastVisit && time <= now + FUTURE_SKEW_MS
  const withinDays = (time: number | null, days: number) =>
    time !== null && time >= now - days * DAY_MS && time <= now + FUTURE_SKEW_MS

  if (sinceVisit(published) || (lastVisit === null && withinDays(published, NEW_WINDOW_DAYS))) return 'new'
  if (sinceVisit(changed) || (lastVisit === null && withinDays(changed, UPDATED_WINDOW_DAYS))) return 'updated'
  return null
}

export const FRESHNESS_LABELS: Record<'new' | 'updated', string> = {
  new: '新发布',
  updated: '最近更新',
}

// Expired / stale-snapshot items sort below fresh ones by default and can be
// hidden with one toggle.
export function isStaleOrExpired(item: { availability?: string }): boolean {
  return item.availability === 'expired' || item.availability === 'stale'
}

// --- 数据新鲜度展示（v0.17）-------------------------------------------------
// The freshness bar shows, per source, when collection last succeeded
// and how far behind its own cadence it is. Missing timestamps degrade
// to "未标注" instead of pretending to be fresh.

export type SourceFreshnessState = 'fresh' | 'aging' | 'stale' | 'unknown'

export type SourceFreshness = {
  state: SourceFreshnessState
  lagMs: number | null
  label: string
}

export function relativeAge(ms: number, lang: UiLang = 'zh'): string {
  if (!Number.isFinite(ms) || ms < 0) return translate(lang, 'freshness.justNow')
  const minutes = Math.floor(ms / 60_000)
  if (minutes < 1) return translate(lang, 'freshness.justNow')
  if (minutes < 60) return translate(lang, 'freshness.minutesAgo', { n: minutes })
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return translate(lang, 'freshness.hoursAgo', { n: hours })
  return translate(lang, 'freshness.daysAgo', { n: Math.floor(hours / 24) })
}

export function sourceFreshness(
  source: { lastSuccess?: string | null; intervalMs?: number; status?: string },
  now = Date.now(),
  lang: UiLang = 'zh',
): SourceFreshness {
  const stamp = timeOf(source.lastSuccess)
  if (stamp === null) return { state: 'unknown', lagMs: null, label: translate(lang, 'freshness.noSuccess') }
  const lagMs = Math.max(0, now - stamp)
  const interval = typeof source.intervalMs === 'number' && source.intervalMs > 0
    ? source.intervalMs
    : DAY_MS
  const state: SourceFreshnessState = lagMs <= interval * 1.5
    ? 'fresh'
    : lagMs <= interval * 4
      ? 'aging'
      : 'stale'
  const suffix = state === 'fresh'
    ? translate(lang, 'freshness.withinCycle')
    : state === 'aging' ? translate(lang, 'freshness.slightLag') : translate(lang, 'freshness.bigLag')
  return { state, lagMs, label: translate(lang, 'freshness.successLabel', { age: relativeAge(lagMs, lang), suffix }) }
}

export function catalogAgeLabel(generatedAt: string | null | undefined, now = Date.now(), lang: UiLang = 'zh'): string {
  const stamp = timeOf(generatedAt)
  if (stamp === null) return translate(lang, 'freshness.catalogAgeUnknown')
  return translate(lang, 'freshness.catalogAge', { age: relativeAge(Math.max(0, now - stamp), lang) })
}
