// Freshness badges for real job listings (pure, unit-testable).
// "New" is judged against the previous visit when known, otherwise against a
// short recency window. Platform entries and reference modes never get a
// freshness badge: they are not dated listings.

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
