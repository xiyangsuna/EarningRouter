import type { Catalog } from './data'
import { sha256Hex } from './sha256.ts'
import { codedError, translate } from './i18n.ts'
import type { UiLang } from './i18n.ts'

export type CatalogMode = 'local' | 'static'

export type ShardRef = { file: string; kind: string; count?: number }

export type LoadedCatalog = { catalog: Catalog; mode: CatalogMode; shards: ShardRef[] }

type FetchLike = (url: string, init?: RequestInit) => Promise<{
  ok: boolean
  status: number
  json: () => Promise<unknown>
}>

const CANDIDATES: { mode: CatalogMode; url: string }[] = [
  { mode: 'local', url: '/api/catalog' },
  // Relative on purpose: the public site lives under the /EarningRouter/
  // sub-path on GitHub Pages, so an absolute /data.json would 404 there.
  { mode: 'static', url: './data.json' },
]

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function numberOr(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback
}

function textOr(value: unknown, fallback: string): string {
  return typeof value === 'string' ? value : fallback
}

/** Mirror of evidence.authorKeyOf (kept local to avoid an import cycle). */
function authorKeyOf(author: unknown): string {
  return typeof author === 'string'
    ? author.trim().toLowerCase().replace(/\s+/g, '').replace(/^@/, '')
    : ''
}

export function sanitizeShards(raw: unknown): ShardRef[] {
  if (!Array.isArray(raw)) return []
  const shards: ShardRef[] = []
  for (const entry of raw) {
    if (!isRecord(entry)) continue
    const file = typeof entry.file === 'string' ? entry.file.replace(/^\.\//, '') : ''
    const kind = typeof entry.kind === 'string' ? entry.kind : ''
    // Shard files are same-origin static JSON under shards/; reject
    // anything else so a corrupt manifest cannot point the loader at
    // arbitrary URLs.
    if (!kind || !/^shards\/[a-z]+-\d+\.json$/.test(file)) continue
    shards.push({
      file,
      kind,
      count: typeof entry.count === 'number' && Number.isFinite(entry.count) ? entry.count : undefined,
    })
  }
  return shards
}

export function kindsInManifest(shards: ShardRef[]): string[] {
  return [...new Set(shards.map(shard => shard.kind))]
}

/**
 * Fill safe defaults for light index/shard items and reconstruct
 * fields the slimmed static payload drops when they are derivable
 * (authorKey, source.name, url, mark, featured, …). Full items from
 * the local API pass through unchanged in practice.
 */
export function normalizeItems(rawItems: unknown[]): Catalog['items'] {
  return rawItems.filter(isRecord).map(item => {
    const source = isRecord(item.source)
      ? {
          name: textOr(item.source.name, '') || textOr(item.projectPlatform, '') || textOr(item.signalPlatform, '') || textOr(item.platform, ''),
          url: textOr(item.source.url, ''),
        }
      : item.source
    return {
      description: typeof item.descriptionExcerpt === 'string' ? item.descriptionExcerpt : '',
      steps: [],
      settlement: '',
      riskNote: '',
      subtitle: '',
      mark: '',
      color: '#e9f4ef',
      featured: false,
      skills: [],
      regions: ['unknown'],
      budget: 'unknown',
      difficulty: '未知',
      risk: '中等',
      revenue: '',
      mode: 'online',
      platform: '',
      ...item,
      ...(source !== undefined ? { source } : {}),
      ...(typeof item.url !== 'string' && isRecord(source) && source.url ? { url: source.url } : {}),
      ...(typeof item.authorKey !== 'string' && typeof item.author === 'string'
        ? { authorKey: authorKeyOf(item.author) }
        : {}),
    } as unknown as Catalog['items'][number]
  })
}

/**
 * Validate and normalize a catalog payload from either the local API or the
 * static data.json snapshot. Throws a human-readable error on bad shape so
 * the caller can fall back / show a retry instead of rendering garbage.
 *
 * v0.17: the static index only carries the first-screen head
 * (platforms + top projects) plus a shard manifest. Job/signal/
 * archived/project-overflow shards are NOT fetched here; the app
 * lazy-loads them per view via loadShardItems.
 */
export function normalizeCatalog(raw: unknown, mode: CatalogMode): Catalog {
  if (!isRecord(raw)) throw codedError('error.catalogNotObject')
  if (!Array.isArray(raw.items)) throw codedError('error.catalogNoItems')
  const items = raw.items.filter(isRecord)
  if (items.length !== raw.items.length) throw codedError('error.catalogBadItems')
  const archived = Array.isArray(raw.archived) ? raw.archived.filter(isRecord) : []
  const sources = Array.isArray(raw.sources) ? raw.sources.filter(isRecord) : []
  const runs = Array.isArray(raw.runs) ? raw.runs.filter(isRecord) : []
  const stats = isRecord(raw.stats) ? raw.stats : {}
  const scheduler = isRecord(raw.scheduler) ? raw.scheduler : {}
  const generatedAt = typeof raw.generatedAt === 'string' && Number.isFinite(Date.parse(raw.generatedAt))
    ? raw.generatedAt
    : new Date(0).toISOString()
  return {
    ...(raw as Catalog),
    items: normalizeItems(items),
    archived: normalizeItems(archived),
    sources: sources as Catalog['sources'],
    runs: runs as Catalog['runs'],
    generatedAt,
    mode,
    shards: sanitizeShards(raw.shards),
    detailsFiles: Array.isArray(raw.detailsFiles)
      ? raw.detailsFiles.filter((name): name is string => typeof name === 'string' && /^details-\d+\.json$/.test(name))
      : undefined,
    stats: {
      jobs: numberOr(stats.jobs, items.filter(item => item.kind === 'job').length),
      projects: numberOr(stats.projects, items.filter(item => item.kind === 'project').length),
      projectByPlatform: isRecord(stats.projectByPlatform) ? stats.projectByPlatform as Record<string, number> : undefined,
      projectByCategory: isRecord(stats.projectByCategory) ? stats.projectByCategory as Record<string, number> : undefined,
      projectByEvidence: isRecord(stats.projectByEvidence) ? stats.projectByEvidence as Record<string, number> : undefined,
      projectByBand: isRecord(stats.projectByBand) ? stats.projectByBand as Record<string, number> : undefined,
      projectByOutcome: isRecord(stats.projectByOutcome) ? stats.projectByOutcome as Record<string, number> : undefined,
      projectByChannel: isRecord(stats.projectByChannel) ? stats.projectByChannel as Record<string, number> : undefined,
      signals: numberOr(stats.signals, items.filter(item => item.kind === 'signal').length),
      deals: numberOr(stats.deals, items.filter(item => item.dealChannel).length),
      ai: numberOr(stats.ai, items.filter(item => item.aiSection).length),
      platforms: numberOr(stats.platforms, items.filter(item => item.kind === 'platform').length),
      connectedFeeds: numberOr(stats.connectedFeeds, 0),
      feedTotal: numberOr(stats.feedTotal, 0),
      checkedPlatforms: numberOr(stats.checkedPlatforms, 0),
      dedupedRemoved: numberOr(stats.dedupedRemoved, 0),
      archivedTotal: numberOr(stats.archivedTotal, archived.length),
    },
    scheduler: {
      running: scheduler.running === true,
      activeSources: Array.isArray(scheduler.activeSources)
        ? scheduler.activeSources.filter((id): id is string => typeof id === 'string')
        : [],
      lastTick: typeof scheduler.lastTick === 'string' ? scheduler.lastTick : null,
      mode,
      jobIntervalHours: numberOr(scheduler.jobIntervalHours, mode === 'static' ? 1 : 6),
      platformIntervalHours: numberOr(scheduler.platformIntervalHours, 24),
    },
  }
}

/**
 * Load the catalog index, preferring the local data service and
 * falling back to the static snapshot. Shards named in the static
 * manifest are deliberately not fetched here (first screen renders
 * from the index + hot.json); use loadShardItems per view. Once a
 * mode is known, pass it as preferredMode so the public site does
 * not probe /api/catalog (a guaranteed 404 on GitHub Pages) on
 * every refresh.
 */
export async function loadCatalog(
  fetchFn: FetchLike,
  { preferredMode, signal }: { preferredMode?: CatalogMode | null; signal?: AbortSignal } = {},
): Promise<LoadedCatalog> {
  const candidates = preferredMode
    ? CANDIDATES.filter(candidate => candidate.mode === preferredMode)
    : CANDIDATES
  const failures: string[] = []
  for (const candidate of candidates) {
    try {
      const response = await fetchFn(candidate.url, {
        signal,
        cache: candidate.mode === 'static' ? 'no-cache' : 'no-store',
      })
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      const raw = await response.json() as Record<string, unknown>
      const catalog = normalizeCatalog(raw, candidate.mode)
      return { catalog, mode: candidate.mode, shards: catalog.shards ?? [] }
    } catch (error) {
      if (signal?.aborted) throw error
      failures.push(`${translate('zh', candidate.mode === 'local' ? 'error.catalogLocal' : 'error.catalogStatic')}：${error instanceof Error ? error.message : translate('zh', 'error.catalogReadFailed')}`)
    }
  }
  throw codedError('error.catalogUnavailable', { failures: failures.join('；') })
}

/** Fetch one catalog shard (relative path, sub-path safe). */
export async function loadShardItems(
  fetchFn: FetchLike,
  shard: ShardRef,
  { signal }: { signal?: AbortSignal } = {},
): Promise<Catalog['items']> {
  const response = await fetchFn(`./${shard.file}`, { signal, cache: 'no-cache' })
  if (!response.ok) throw codedError('error.shardHttp', { file: shard.file, status: response.status })
  const body = await response.json()
  if (!isRecord(body) || !Array.isArray(body.items)) throw codedError('error.shardShape', { file: shard.file })
  return normalizeItems(body.items)
}

/** Merge shard items into a catalog (pure; dedupes by id). */
export function mergeShardItems(catalog: Catalog, kind: string, items: Catalog['items']): Catalog {
  const seen = new Set([...catalog.items, ...catalog.archived].map(item => item.id))
  const fresh = items.filter(item => !seen.has(item.id))
  if (!fresh.length) return catalog
  return kind === 'archived'
    ? { ...catalog, archived: [...catalog.archived, ...fresh] }
    : { ...catalog, items: [...catalog.items, ...fresh] }
}

export type DetailRecord = {
  description?: string
  steps?: string[]
  settlement?: string
  riskNote?: string
  stepSource?: string
  revenueEvidenceNote?: string
  revenueBandNote?: string
  detail?: import('./data.ts').ProjectDetail
  [field: string]: unknown
}

export type DetailsPayload = {
  generatedAt: string
  details: Record<string, DetailRecord>
}

/** Merge lazy details into a catalog (pure; returns a new catalog). */
export function mergeDetails(catalog: Catalog, payload: DetailsPayload): Catalog {
  const restore = (item: Catalog['items'][number]) => {
    const detail = payload.details[item.id]
    return detail ? { ...item, ...detail } : item
  }
  return { ...catalog, items: catalog.items.map(restore), archived: catalog.archived.map(restore) }
}

export const DETAIL_BUCKET_COUNT = 8

/**
 * Detail bucket for an item id: sha256(id) first 8 hex digits mod
 * bucketCount — identical to earningrouter/build_data.py and
 * scripts/build-data.mjs, so opening one detail fetches exactly one
 * details-N.json (~3.2MB gzip) instead of all eight (~26MB).
 */
export function detailBucketForId(id: string, bucketCount = DETAIL_BUCKET_COUNT): number {
  return parseInt(sha256Hex(id).slice(0, 8), 16) % bucketCount
}

/**
 * Async bucket routing preferring the platform WebCrypto
 * implementation (crypto.subtle); the synchronous port above is the
 * fallback for non-secure origins where subtle is unavailable
 * (e.g. http:// LAN previews) and for Node unit tests.
 */
export async function detailBucketForIdAsync(id: string, bucketCount = DETAIL_BUCKET_COUNT): Promise<number> {
  const subtle = globalThis.crypto?.subtle
  if (subtle) {
    try {
      const digest = await subtle.digest('SHA-256', new TextEncoder().encode(id))
      const hex = [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, '0')).join('')
      return parseInt(hex.slice(0, 8), 16) % bucketCount
    } catch { /* fall through to the synchronous port */ }
  }
  return detailBucketForId(id, bucketCount)
}

export type DetailLoader = {
  loadForId: (id: string) => Promise<DetailRecord | null>
  loadForIds: (ids: string[]) => Promise<DetailsPayload>
  loadedBuckets: () => number[]
}

/**
 * Per-bucket cached detail loader. Each bucket file is fetched at
 * most once per loader instance; the legacy single details.json is
 * only consulted when a bucket file is missing or malformed.
 */
export function createDetailLoader(
  fetchFn: FetchLike,
  { bucketCount = DETAIL_BUCKET_COUNT, detailsFiles }: { bucketCount?: number; detailsFiles?: string[] } = {},
): DetailLoader {
  const bucketCache = new Map<number, Promise<Record<string, DetailRecord>>>()
  let legacyCache: Promise<Record<string, DetailRecord>> | null = null

  const bucketFile = (bucket: number) => {
    const named = detailsFiles?.find(name => name === `details-${bucket}.json`)
    return `./${named ?? `details-${bucket}.json`}`
  }

  const loadLegacy = (): Promise<Record<string, DetailRecord>> => {
    legacyCache ??= (async () => {
      try {
        const response = await fetchFn('./details.json', { cache: 'no-cache' })
        if (!response.ok) return {}
        const raw = await response.json()
        return isRecord(raw) && isRecord(raw.details)
          ? raw.details as Record<string, DetailRecord>
          : {}
      } catch { return {} }
    })()
    return legacyCache
  }

  const loadBucket = (bucket: number): Promise<Record<string, DetailRecord>> => {
    let cached = bucketCache.get(bucket)
    if (!cached) {
      cached = (async () => {
        try {
          const response = await fetchFn(bucketFile(bucket), { cache: 'no-cache' })
          if (response.ok) {
            const raw = await response.json()
            if (isRecord(raw) && isRecord(raw.details)) {
              return raw.details as Record<string, DetailRecord>
            }
          }
        } catch { /* fall through to the legacy payload */ }
        return loadLegacy()
      })()
      bucketCache.set(bucket, cached)
    }
    return cached
  }

  return {
    async loadForId(id: string): Promise<DetailRecord | null> {
      const details = await loadBucket(await detailBucketForIdAsync(id, bucketCount))
      return details[id] ?? null
    },
    async loadForIds(ids: string[]): Promise<DetailsPayload> {
      const buckets = [...new Set(await Promise.all(ids.map(id => detailBucketForIdAsync(id, bucketCount))))]
      const payloads = await Promise.all(buckets.map(loadBucket))
      const details: Record<string, DetailRecord> = {}
      for (const payload of payloads) Object.assign(details, payload)
      return { generatedAt: '', details }
    },
    loadedBuckets: () => [...bucketCache.keys()],
  }
}

/**
 * Fetch every detail bucket merged (legacy bulk path, kept for
 * compatibility; the app uses createDetailLoader per item).
 */
export async function loadDetails(
  fetchFn: FetchLike,
  { signal }: { signal?: AbortSignal } = {},
): Promise<DetailsPayload> {
  const files = Array.from({ length: DETAIL_BUCKET_COUNT }, (_, i) => `./details-${i}.json`)
  const payloads = await Promise.all(files.map(async file => {
    try {
      const res = await fetchFn(file, { signal, cache: 'no-cache' })
      if (!res.ok) return null
      const body = await res.json()
      return isRecord(body) && isRecord(body.details) ? body : null
    } catch { return null }
  }))
  const found = payloads.filter(Boolean) as Record<string, unknown>[]
  if (found.length) {
    const details: Record<string, unknown> = {}
    for (const body of found) Object.assign(details, body.details as object)
    return {
      generatedAt: typeof found[0].generatedAt === 'string' ? found[0].generatedAt : '',
      details: details as DetailsPayload['details'],
    }
  }
  const response = await fetchFn('./details.json', { signal, cache: 'no-cache' })
  if (!response.ok) throw codedError('error.detailsHttp', { status: response.status })
  const raw = await response.json()
  if (!isRecord(raw) || !isRecord(raw.details)) throw codedError('error.detailsShape')
  return {
    generatedAt: typeof raw.generatedAt === 'string' ? raw.generatedAt : '',
    details: raw.details as DetailsPayload['details'],
  }
}

export function catalogModeLabel(mode: CatalogMode | null, lang: UiLang = 'zh'): string {
  if (mode === 'static') return translate(lang, 'error.catalogModeStatic')
  if (mode === 'local') return translate(lang, 'error.catalogModeLocal')
  return translate(lang, 'error.catalogModeConnecting')
}
