import type { Catalog } from './data'

export type CatalogMode = 'local' | 'static'

export type LoadedCatalog = { catalog: Catalog; mode: CatalogMode }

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

/**
 * Validate and normalize a catalog payload from either the local API or the
 * static data.json snapshot. Throws a human-readable error on bad shape so
 * the caller can fall back / show a retry instead of rendering garbage.
 */
export function normalizeCatalog(raw: unknown, mode: CatalogMode): Catalog {
  if (!isRecord(raw)) throw new Error('数据格式不正确（不是对象）')
  if (!Array.isArray(raw.items)) throw new Error('数据格式不正确（缺少 items 列表）')
  const items = raw.items.filter(isRecord)
  if (items.length !== raw.items.length) throw new Error('数据格式不正确（items 中有无效条目）')
  const archived = Array.isArray(raw.archived) ? raw.archived.filter(isRecord) : []
  const sources = Array.isArray(raw.sources) ? raw.sources.filter(isRecord) : []
  const runs = Array.isArray(raw.runs) ? raw.runs.filter(isRecord) : []
  const stats = isRecord(raw.stats) ? raw.stats : {}
  const scheduler = isRecord(raw.scheduler) ? raw.scheduler : {}
  const generatedAt = typeof raw.generatedAt === 'string' && Number.isFinite(Date.parse(raw.generatedAt))
    ? raw.generatedAt
    : new Date(0).toISOString()
  // Static index items omit heavy fields (description/steps/settlement/
  // riskNote) until details.json loads; fill safe defaults so every view
  // renders before/without the lazy payload.
  const fillDefaults = (item: Record<string, unknown>) => ({
    description: typeof item.descriptionExcerpt === 'string' ? item.descriptionExcerpt : '',
    steps: [],
    settlement: '',
    riskNote: '',
    ...item,
  })
  return {
    ...(raw as Catalog),
    items: items.map(fillDefaults) as unknown as Catalog['items'],
    archived: archived.map(fillDefaults) as unknown as Catalog['archived'],
    sources: sources as Catalog['sources'],
    runs: runs as Catalog['runs'],
    generatedAt,
    mode,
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
 * Load the catalog, preferring the local data service and falling back to
 * the static snapshot. Once a mode is known, pass it as preferredMode so
 * the public site does not probe /api/catalog (a guaranteed 404 on GitHub
 * Pages) on every refresh.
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
      // v0.12 分片：索引只含项目卡+平台，职位/信号/归档分片并行拉取合并
      const shardList = Array.isArray(raw.shards) ? raw.shards as { file: string; kind: string }[] : []
      if (shardList.length) {
        const payloads = await Promise.all(shardList.map(async shard => {
          const res = await fetchFn(`./${shard.file}`, { signal, cache: 'no-cache' })
          if (!res.ok) throw new Error(`分片 ${shard.file} HTTP ${res.status}`)
          return { kind: shard.kind, body: await res.json() as { items?: unknown[] } }
        }))
        const items = [...(Array.isArray(raw.items) ? raw.items : [])]
        const archived = [...(Array.isArray(raw.archived) ? raw.archived : [])]
        for (const { kind, body } of payloads) {
          if (kind === 'archived') archived.push(...(body.items ?? []))
          else items.push(...(body.items ?? []))
        }
        raw.items = items
        raw.archived = archived
      }
      const catalog = normalizeCatalog(raw, candidate.mode)
      return { catalog, mode: candidate.mode }
    } catch (error) {
      if (signal?.aborted) throw error
      failures.push(`${candidate.mode === 'local' ? '本地数据服务' : '公网数据文件'}：${error instanceof Error ? error.message : '读取失败'}`)
    }
  }
  throw new Error(`数据暂时读不到（${failures.join('；')}）。请检查网络后重试，真实数据不会用虚构项目填充。`)
}

export type DetailsPayload = {
  generatedAt: string
  details: Record<string, { description?: string; steps?: string[]; settlement?: string; riskNote?: string; detail?: import('./data.ts').ProjectDetail }>
}

/** Merge lazy details into a catalog (pure; returns a new catalog). */
export function mergeDetails(catalog: Catalog, payload: DetailsPayload): Catalog {
  const restore = (item: Catalog['items'][number]) => {
    const detail = payload.details[item.id]
    return detail ? { ...item, ...detail } : item
  }
  return { ...catalog, items: catalog.items.map(restore), archived: catalog.archived.map(restore) }
}

/** Fetch details.json (relative path, sub-path safe) for the static site. */
export async function loadDetails(
  fetchFn: FetchLike,
  { signal }: { signal?: AbortSignal } = {},
): Promise<DetailsPayload> {
  // v0.12 详情分片 details-0..7.json 并行合并；旧版 details.json 兜底
  const files = Array.from({ length: 8 }, (_, i) => `./details-${i}.json`)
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
  if (!response.ok) throw new Error(`详情数据读取失败（HTTP ${response.status}）`)
  const raw = await response.json()
  if (!isRecord(raw) || !isRecord(raw.details)) throw new Error('详情数据格式不正确')
  return {
    generatedAt: typeof raw.generatedAt === 'string' ? raw.generatedAt : '',
    details: raw.details as DetailsPayload['details'],
  }
}

export function catalogModeLabel(mode: CatalogMode | null): string {
  if (mode === 'static') return '公网版 · 每小时自动更新'
  if (mode === 'local') return '本地版 · 本机自动采集'
  return '正在连接数据…'
}
