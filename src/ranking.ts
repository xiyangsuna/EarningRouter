// Default ("featured") ranking: freshness-weighted with platform
// diversity, pure and unit-testable.
//
// Before v0.17 the default sort was `featured` only (no item is
// featured in practice), so the first screen was raw data order and
// Hacker News — 94% of the project pool — filled most of it. The
// default rank now scores recency (7-day half-life), revenue-evidence
// tier, money keywords and the featured flag, then applies a
// per-platform rank penalty so later same-platform items sink
// progressively and other platforms surface on the first screen.
// Expired/stale snapshots always partition below current items
// (same口径 as freshness.ts isStaleOrExpired).
import { isStaleOrExpired } from './freshness.ts'

export type RankableItem = {
  id?: string
  kind?: string
  featured?: boolean
  publishedAt?: string | null
  changedAt?: string | null
  availability?: string
  projectPlatform?: string
  signalPlatform?: string
  platform?: string
  moneyKeywords?: string[]
  revenueEvidence?: string
  risk?: string
}

export function platformOf(item: RankableItem): string {
  return item.projectPlatform || item.signalPlatform || item.platform || ''
}

function stampOf(item: RankableItem): number {
  const stamp = Date.parse(item.publishedAt || item.changedAt || '')
  return Number.isFinite(stamp) ? stamp : 0
}

const EVIDENCE_POINTS: Record<string, number> = {
  verified: 18, 'author-claimed': 11, unverified: 4,
}

export function defaultScore(item: RankableItem, now = Date.now()): number {
  const stamp = stampOf(item)
  const ageDays = stamp ? Math.max(0, (now - stamp) / 86_400_000) : Number.POSITIVE_INFINITY
  const recency = Number.isFinite(ageDays) ? 55 * 0.5 ** (ageDays / 7) : 6
  const evidence = item.kind === 'project'
    ? (EVIDENCE_POINTS[item.revenueEvidence || ''] ?? 4)
    : 8
  const money = (item.moneyKeywords?.length ?? 0) > 0 ? 8 : 0
  const featured = item.featured ? 12 : 0
  const riskPenalty = item.risk === '较高' ? 4 : 0
  return recency + evidence + money + featured - riskPenalty
}

/** Penalty for the n-th item (0-based) of the same platform. */
export const PLATFORM_RANK_PENALTY = 10

function rankPartition<T extends RankableItem>(items: T[], now: number): T[] {
  const scored = items.map(item => ({ item, base: defaultScore(item, now), stamp: stampOf(item) }))
  scored.sort((a, b) => b.base - a.base || b.stamp - a.stamp || String(a.item.id).localeCompare(String(b.item.id)))
  const perPlatform = new Map<string, number>()
  const adjusted = scored.map(entry => {
    const platform = platformOf(entry.item)
    const rank = perPlatform.get(platform) ?? 0
    perPlatform.set(platform, rank + 1)
    return { ...entry, score: entry.base - PLATFORM_RANK_PENALTY * Math.log2(1 + rank) }
  })
  adjusted.sort((a, b) => b.score - a.score || b.stamp - a.stamp || String(a.item.id).localeCompare(String(b.item.id)))
  return adjusted.map(entry => entry.item)
}

export function rankDefault<T extends RankableItem>(items: T[], now = Date.now()): T[] {
  const fresh = items.filter(item => !isStaleOrExpired(item))
  const stale = items.filter(item => isStaleOrExpired(item))
  return [...rankPartition(fresh, now), ...rankPartition(stale, now)]
}

/** Share of one platform within the first n items (0–1). */
export function platformShare(items: RankableItem[], platform: string, n: number): number {
  const head = items.slice(0, Math.max(0, n))
  if (!head.length) return 0
  return head.filter(item => platformOf(item) === platform).length / head.length
}
