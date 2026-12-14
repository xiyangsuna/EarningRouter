#!/usr/bin/env node
// Generate docs/data.json for the public GitHub Pages site.
//
// Reuses the exact same collection stack as the local server
// (server/connectors.mjs + platforms.mjs + store.mjs + scheduler.mjs), so
// robots.txt, rate-limit cooldowns, SSRF allowlists and the
// no-login/no-captcha boundary are identical. The previous snapshot
// (docs/data.json, or the local SQLite DB on first run) seeds the store,
// so a source that fails this round keeps its last good items instead of
// disappearing, and platform entries are only re-checked when due (24h).
// Job feeds are refreshed every run (the workflow runs hourly), except
// sources in 429/blocked cooldown, which are respected.
import { existsSync } from 'node:fs'
import { mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { gzipSync } from 'node:zlib'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { contentHash } from '../server/connectors.mjs'
import { platforms, sources } from '../server/platforms.mjs'
import { Scheduler } from '../server/scheduler.mjs'
import { Store } from '../server/store.mjs'
import { aggregateDiscovery } from '../src/discovery.ts'
import { opportunities as referenceSeeds } from '../src/data.ts'
import { rankDefault } from '../src/ranking.ts'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
export const DESCRIPTION_LIMIT = 1500
export const ARCHIVED_LIMIT = 300

const SNAPSHOT_ONLY_FIELDS = ['availability', 'sourceStatus', 'firstSeen', 'fetchedAt', 'changedAt', 'descriptionTruncated']

/** Trim a store snapshot into the public static payload. Pure function. */
export function trimCatalogForStatic(snapshot, { descriptionLimit = DESCRIPTION_LIMIT, archivedLimit = ARCHIVED_LIMIT } = {}) {
  const trimItem = (item) => {
    const copy = { ...item }
    delete copy.originalId
    if (typeof copy.description === 'string' && copy.description.length > descriptionLimit) {
      copy.description = `${copy.description.slice(0, descriptionLimit)}…（公网版节选，完整原文见原始来源）`
      copy.descriptionTruncated = true
    }
    return copy
  }
  const archived = [...(snapshot.archived || [])]
    .sort((a, b) => String(b.changedAt || '').localeCompare(String(a.changedAt || '')))
    .slice(0, archivedLimit)
    .map(trimItem)
  const items = (snapshot.items || []).map(trimItem)
  return {
    items,
    archived,
    // cache holds etag/last-modified validators; keep them out of the
    // public file (also keeps the committed diff smaller).
    sources: (snapshot.sources || []).map(({ cache, ...source }) => source),
    runs: (snapshot.runs || []).slice(0, 25),
    generatedAt: snapshot.generatedAt,
    mode: 'static',
    stats: {
      jobs: items.filter(item => item.kind === 'job').length,
      signals: items.filter(item => item.kind === 'signal').length,
      platforms: items.filter(item => item.kind === 'platform').length,
      connectedFeeds: snapshot.stats?.connectedFeeds ?? 0,
      feedTotal: snapshot.stats?.feedTotal ?? 0,
      checkedPlatforms: snapshot.stats?.checkedPlatforms ?? 0,
      dedupedRemoved: snapshot.stats?.dedupedRemoved ?? 0,
      archivedTotal: snapshot.stats?.archivedTotal ?? archived.length,
    },
    // 商机发现聚合：由本轮真实收集数据计算（启发式趋势，非市场调研）
    discovery: aggregateDiscovery([...items, ...referenceSeeds]),
    scheduler: {
      running: false,
      activeSources: [],
      lastTick: snapshot.generatedAt,
      mode: 'static',
      jobIntervalHours: 1,
      platformIntervalHours: 24,
    },
  }
}

export const EXCERPT_LIMIT = 120
export const HEAD_PROJECT_LIMIT = 500
export const SHARD_SIZE = 5000
export const DETAIL_SHARDS = 8
// Heavy per-item fields live in the detail buckets, not the index or
// shards. Mirrors earningrouter/build_data.py _DETAIL_FIELDS plus the
// v0.17 slimming additions (stepSource / revenue notes are only shown
// in the detail view; evidence tier/band derivation does not need
// them, see src/evidence.ts projectEvidence fallbacks).
const DETAIL_FIELDS = ['description', 'steps', 'settlement', 'riskNote', 'detail',
  'summaryZh', 'summaryEn', 'howToZh', 'howToEn', 'trackZh', 'trackEn',
  'insightZh', 'insightEn', 'suitableZh', 'suitableEn', 'risksZh', 'risksEn',
  'summaryMethod', 'contentBasis', 'stepSource', 'revenueEvidenceNote',
  'revenueBandNote']

/** Mirror of src/evidence.ts authorKeyOf (drop condition only). */
function authorKeyOf(author) {
  return String(author || '').trim().toLowerCase().replace(/\s+/g, '').replace(/^@/, '')
}

/**
 * Drop fields the frontend reconstructs exactly (src/catalog.ts
 * normalizeItems): derivable keys and default-valued fields. Only
 * drops when reconstruction is lossless for that item.
 */
function slimItem(copy) {
  if (typeof copy.author === 'string' && copy.authorKey === authorKeyOf(copy.author)) delete copy.authorKey
  if (copy.source && typeof copy.source === 'object') {
    const derivable = [copy.projectPlatform, copy.signalPlatform, copy.platform].filter(Boolean)
    if (derivable.includes(copy.source.name)) {
      copy.source = { url: copy.source.url }
    }
    if (copy.url && copy.url === copy.source.url) delete copy.url
  }
  if (copy.mark === '') delete copy.mark
  if (copy.featured === false) delete copy.featured
  if (copy.metadata === null) delete copy.metadata
  if (copy.fetchedAt === null) delete copy.fetchedAt
  if (copy.expiresAt === null) delete copy.expiresAt
  if (copy.descriptionTruncated === false) delete copy.descriptionTruncated
  return copy
}

/** Per-field serialized byte totals for a list of items (report). */
export function fieldByteReport(items) {
  const totals = new Map()
  for (const item of items || []) {
    for (const [field, value] of Object.entries(item || {})) {
      const bytes = Buffer.byteLength(JSON.stringify({ [field]: value }))
      totals.set(field, (totals.get(field) || 0) + bytes)
    }
  }
  return [...totals.entries()]
    .map(([field, bytes]) => ({ field, bytes }))
    .sort((a, b) => b.bytes - a.bytes)
}

export function detailBucketForId(id, bucketCount = DETAIL_SHARDS) {
  return parseInt(createHash('sha256').update(String(id)).digest('hex').slice(0, 8), 16) % bucketCount
}

/**
 * Split the trimmed catalog into:
 * - a light first-screen index (data.json): platform entries + the
 *   top HEAD_PROJECT_LIMIT projects by the frontend default rank
 *   (freshness-weighted, platform-diverse), so the first screen
 *   renders from index + hot.json alone;
 * - kind shards (shards/project-N.json, job-N, signal-N,
 *   archived-N) lazy-loaded per view;
 * - detail buckets (details-0..7.json) routed by sha256(id) % 8, so
 *   opening one detail fetches exactly one bucket.
 * Search still works on title/skills/excerpt before shards/details
 * load. Return shape keeps { index, details } for compatibility and
 * adds { shards, detailShards } payloads keyed by file name.
 */
export function splitStaticCatalog(data, { headProjectLimit = HEAD_PROJECT_LIMIT, shardSize = SHARD_SIZE } = {}) {
  const details = {}
  const lighten = (item) => {
    const copy = { ...item }
    const detail = {}
    for (const field of DETAIL_FIELDS) {
      if (copy[field] !== undefined) detail[field] = copy[field]
      delete copy[field]
    }
    copy.descriptionExcerpt = String(detail.description || '').slice(0, EXCERPT_LIMIT)
    // Repeated long notes live in the frontend as constants, not per item.
    if (copy.salaryNorm) { copy.salaryNorm = { ...copy.salaryNorm }; delete copy.salaryNorm.note }
    if (copy.riskAssessment) { copy.riskAssessment = { ...copy.riskAssessment }; delete copy.riskAssessment.note }
    copy.hasDetail = true
    details[item.id] = detail
    return slimItem(copy)
  }
  const lightItems = (data.items || []).map(lighten)
  const lightArchived = (data.archived || []).map(lighten)
  const now = Date.parse(data.generatedAt) || Date.now()
  const projects = rankDefault(lightItems.filter(item => item.kind === 'project'), now)
  const headProjects = projects.slice(0, headProjectLimit)
  const headIds = new Set(headProjects.map(item => item.id))
  const head = lightItems.filter(item => item.kind === 'platform' || headIds.has(item.id))
  // Keep head projects in default-rank order for a stable first screen.
  const rankedHead = [...headProjects, ...head.filter(item => item.kind === 'platform')]
  const pools = [
    ['project', projects.slice(headProjectLimit)],
    ['job', lightItems.filter(item => item.kind === 'job')],
    ['signal', lightItems.filter(item => item.kind === 'signal')],
    ['archived', lightArchived],
  ]
  const shards = {}
  const manifest = []
  for (const [kind, pool] of pools) {
    for (let start = 0; start < pool.length; start += shardSize) {
      const chunk = pool.slice(start, start + shardSize)
      const name = `shards/${kind}-${start / shardSize}.json`
      shards[name] = { generatedAt: data.generatedAt, kind, items: chunk }
      manifest.push({ file: name, kind, count: chunk.length })
    }
  }
  const detailShards = {}
  for (let bucket = 0; bucket < DETAIL_SHARDS; bucket++) {
    detailShards[`details-${bucket}.json`] = { generatedAt: data.generatedAt, mode: 'static-details', details: {} }
  }
  for (const [id, detail] of Object.entries(details)) {
    detailShards[`details-${detailBucketForId(id)}.json`].details[id] = detail
  }
  const index = {
    ...data,
    items: rankedHead,
    archived: [],
    shards: manifest,
    detailsFiles: Object.keys(detailShards).sort(),
    detailsFile: 'details.json',
  }
  return {
    index,
    details: { generatedAt: data.generatedAt, mode: 'static-details', details },
    shards,
    detailShards,
  }
}

/** Merge shard payloads back into an index (seeding / re-splitting). */
export function mergeShards(index, shardPayloads) {
  if (!index) return index
  const items = [...(index.items || [])]
  const archived = [...(index.archived || [])]
  for (const payload of shardPayloads || []) {
    if (!payload || typeof payload !== 'object') continue
    if (payload.kind === 'archived') archived.push(...(payload.items || []))
    else items.push(...(payload.items || []))
  }
  return { ...index, items, archived }
}

/** Merge a light index + details payload back into full items (seeding). */
export function mergeStaticDetails(index, detailsPayload) {
  if (!index || !detailsPayload?.details) return index
  const restore = item => ({ ...item, ...(detailsPayload.details[item.id] || {}) })
  return {
    ...index,
    items: (index.items || []).map(restore),
    archived: (index.archived || []).map(restore),
  }
}

const FORBIDDEN = ['/home/', 'earningrouter-profile', 'earningrouter-tracking', 'earningrouter-favorites', 'earningrouter-presets']

/** Validate the static payload before it may replace docs/data.json. */
export function validateStaticCatalog(data) {
  const problems = []
  if (!data || typeof data !== 'object' || Array.isArray(data)) problems.push('不是对象')
  else {
    if (!Array.isArray(data.items)) problems.push('缺少 items 列表')
    if (!Array.isArray(data.sources)) problems.push('缺少 sources 列表')
    if (!Array.isArray(data.archived)) problems.push('缺少 archived 列表')
    if (data.mode !== 'static') problems.push("mode 不是 'static'")
    if (!Number.isFinite(Date.parse(data.generatedAt))) problems.push('generatedAt 无效')
    const platformsCount = Array.isArray(data.items) ? data.items.filter(item => item?.kind === 'platform').length : 0
    if (platformsCount === 0) problems.push('平台入口为 0，拒绝覆盖已有数据')
    const ids = new Set()
    for (const item of [...(data.items || []), ...(data.archived || [])]) {
      if (!item || typeof item.id !== 'string' || typeof item.sourceId !== 'string') { problems.push('存在缺少 id/sourceId 的条目'); break }
      if (ids.has(item.id)) { problems.push(`条目 id 重复：${item.id}`); break }
      ids.add(item.id)
    }
    const serialized = JSON.stringify(data)
    for (const needle of FORBIDDEN) if (serialized.includes(needle)) problems.push(`含不应公开的内容：${needle}`)
  }
  if (problems.length) throw new Error(`静态数据校验失败：${problems.join('；')}`)
  return data
}

/**
 * Seed a fresh store from the previous public snapshot so failed sources
 * keep their last good items and platform checks respect their 24h due
 * time across ephemeral CI runs.
 */
export function seedStoreFromCatalog(store, previous) {
  if (!previous || typeof previous !== 'object') return { items: 0, sources: 0 }
  let seededSources = 0
  for (const source of previous.sources || []) {
    if (!source || typeof source.id !== 'string' || !store.source(source.id)) continue
    store.setState(source.id, {
      status: source.status === 'running' ? 'pending' : (source.status || 'pending'),
      error: source.error ?? null,
      lastAttempt: source.lastAttempt ?? null,
      lastSuccess: source.lastSuccess ?? null,
      nextRun: source.nextRun ?? null,
      count: source.count || 0,
      complete: Boolean(source.complete),
      totalAvailable: source.totalAvailable ?? null,
      cache: {},
    })
    seededSources++
  }
  const insert = store.db.prepare(`INSERT INTO items VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET document=excluded.document, hash=excluded.hash,
    fetched_at=excluded.fetched_at, changed_at=excluded.changed_at, active=excluded.active`)
  let seededItems = 0
  const seedItems = (list, active) => {
    for (const raw of list || []) {
      if (!raw || typeof raw.id !== 'string' || typeof raw.sourceId !== 'string' || !store.source(raw.sourceId)) continue
      if (raw.kind === 'job' && typeof raw.source?.url !== 'string') continue // snapshot dedupe keys jobs by source URL
      const document = { ...raw }
      for (const field of SNAPSHOT_ONLY_FIELDS) delete document[field]
      const now = new Date().toISOString()
      insert.run(
        raw.id, raw.sourceId, JSON.stringify(document), contentHash(document),
        raw.firstSeen || now, raw.fetchedAt ?? null, raw.changedAt || now, active,
      )
      seededItems++
    }
  }
  seedItems(previous.items, 1)
  seedItems(previous.archived, 0)
  return { items: seededItems, sources: seededSources }
}

/**
 * Job feeds refresh every hourly run; platform entries only when due.
 * Sources in rate-limit / blocked cooldown are never forced.
 */
export function prepareDueSources(store, now = Date.now()) {
  let forced = 0
  for (const source of store.sources()) {
    if (source.disabled || source.kind === 'platform') continue
    const coolingDown = ['limited', 'blocked'].includes(source.status)
      && source.nextRun && Date.parse(source.nextRun) > now
    if (coolingDown) continue
    store.setState(source.id, { nextRun: new Date(0).toISOString() })
    forced++
  }
  return forced
}

async function readStaticSnapshot(seedPath) {
  const index = JSON.parse(await readFile(seedPath, 'utf8'))
  const dir = path.dirname(seedPath)
  const shardPayloads = []
  for (const shard of index.shards || []) {
    const shardPath = path.join(dir, shard.file || '')
    if (existsSync(shardPath)) {
      try { shardPayloads.push(JSON.parse(await readFile(shardPath, 'utf8'))) } catch { /* keep going */ }
    }
  }
  const merged = mergeShards(index, shardPayloads)
  const details = {}
  const detailFiles = Array.isArray(index.detailsFiles) && index.detailsFiles.length
    ? index.detailsFiles
    : ['details.json']
  for (const name of detailFiles) {
    const detailsPath = path.join(dir, name)
    if (existsSync(detailsPath)) {
      try { Object.assign(details, JSON.parse(await readFile(detailsPath, 'utf8')).details || {}) } catch { /* keep going */ }
    }
  }
  return Object.keys(details).length
    ? mergeStaticDetails(merged, { details })
    : merged
}

async function readPrevious(seedPath) {
  if (seedPath && existsSync(seedPath)) {
    try {
      return await readStaticSnapshot(seedPath)
    } catch { /* fall through to local DB */ }
  }
  // First local run: seed from the existing local collection DB if present.
  const localDb = path.join(root, 'data', 'earningrouter.sqlite')
  if (existsSync(localDb)) {
    const store = new Store(localDb, sources, platforms)
    try { return store.snapshot() } finally { store.close() }
  }
  return null
}

const xmlEscape = value => String(value || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

/** Own RSS feed: latest jobs + signals, static-generated each build. Pure. */
export function buildFeedXml(data, { limit = 50 } = {}) {
  const entries = [...(data.items || [])]
    .filter(item => (item.kind === 'job' || item.kind === 'signal') && item.source?.url)
    .sort((a, b) => String(b.publishedAt || b.changedAt || '').localeCompare(String(a.publishedAt || a.changedAt || '')))
    .slice(0, limit)
  const items = entries.map(item => `    <item>
      <title>${xmlEscape(`[${item.kind === 'signal' ? '全网信号' : '真实招募'}] ${item.title}`)}</title>
      <link>${xmlEscape(item.source.url)}</link>
      <guid isPermaLink="false">${xmlEscape(item.id)}</guid>
      <pubDate>${new Date(item.publishedAt || item.changedAt || data.generatedAt).toUTCString()}</pubDate>
      <description>${xmlEscape(`${item.platform} · ${item.subtitle || ''}。${String(item.descriptionExcerpt || item.description || '').slice(0, 300)}（盈路聚合，来源声明，非收益承诺）`)}</description>
    </item>`).join('\n')
  return `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0">
  <channel>
    <title>盈路 EarningRouter · 每日新机会与全网信号</title>
    <link>https://xiyangsuna.github.io/EarningRouter/</link>
    <description>公开来源聚合的赚钱机会与全网信号（YouTube/Telegram 等），每小时更新，非收益承诺。</description>
    <language>zh-CN</language>
    <lastBuildDate>${new Date(data.generatedAt).toUTCString()}</lastBuildDate>
${items}
  </channel>
</rss>
`
}

export async function buildData({ outPath, seedPath } = {}) {
  const out = outPath || path.join(root, 'docs', 'data.json')
  const seed = seedPath || out
  const previous = await readPrevious(seed)
  const tmpDir = await mkdir(path.join(os.tmpdir(), `earningrouter-build-${process.pid}`), { recursive: true })
    .then(() => path.join(os.tmpdir(), `earningrouter-build-${process.pid}`))
  const store = new Store(path.join(tmpDir, 'catalog.sqlite'), sources, platforms)
  try {
    const seeded = seedStoreFromCatalog(store, previous)
    const forced = prepareDueSources(store)
    const scheduler = new Scheduler(store, platforms)
    await scheduler.tick()
    const full = validateStaticCatalog(trimCatalogForStatic(store.snapshot()))
    const { index: data, details, shards, detailShards } = splitStaticCatalog(full)
    validateStaticCatalog(data)
    const detailsSerialized = JSON.stringify(details)
    for (const needle of FORBIDDEN) {
      if (detailsSerialized.includes(needle)) throw new Error(`静态详情校验失败：含不应公开的内容：${needle}`)
    }
    const outDir = path.dirname(out)
    await mkdir(path.join(outDir, 'shards'), { recursive: true })
    const detailsOut = path.join(outDir, 'details.json')
    const tmpOut = `${out}.tmp-${process.pid}`
    await writeFile(path.join(outDir, 'feed.xml'), buildFeedXml(mergeShards(data, Object.values(shards))), 'utf8')
    // Shards + detail buckets first, index last: a reader mid-deploy
    // never sees a manifest pointing at not-yet-written files.
    for (const [name, payload] of Object.entries(shards)) {
      await writeFile(path.join(outDir, name), `${JSON.stringify(payload)}\n`, 'utf8')
    }
    for (const [name, payload] of Object.entries(detailShards)) {
      await writeFile(path.join(outDir, name), `${JSON.stringify(payload)}\n`, 'utf8')
    }
    const pointer = {
      generatedAt: data.generatedAt,
      mode: 'static-details',
      details: {},
      detailsFiles: Object.keys(detailShards).sort(),
    }
    await writeFile(detailsOut, `${JSON.stringify(pointer)}\n`, 'utf8')
    await writeFile(tmpOut, `${JSON.stringify(data)}\n`, 'utf8')
    await rename(tmpOut, out)
    return { data, details, shards, detailShards, seeded, forced, out, detailsOut }
  } finally {
    store.close()
  }
}

function gzipBytes(text) {
  return gzipSync(Buffer.from(text)).length
}

function printFieldReport(label, items) {
  console.log(`字段级字节报表（${label}，条目 ${items.length}）：`)
  for (const { field, bytes } of fieldByteReport(items).slice(0, 20)) {
    console.log(`  ${field}: ${(bytes / 1048576).toFixed(2)} MiB`)
  }
}

/**
 * Re-split an existing static snapshot in place with the current
 * slimming rules (head index + kind shards + detail buckets) and
 * print before/after sizes plus the field-level byte report. Used
 * to slim a snapshot produced by an older builder without a full
 * re-collection round.
 *
 * Memory-bounded: shards and detail buckets are processed one file
 * at a time (the full snapshot is ~400MB of JSON; loading it whole
 * OOMs small CI/VM cells). Idempotent: safe to re-run after a
 * partial run, because light items keep their excerpt prefix and
 * moved detail fields merge into the buckets.
 */
export async function slimExisting(dir) {
  const dataPath = path.join(dir, 'data.json')
  const beforeText = await readFile(dataPath, 'utf8')
  const beforeIndex = JSON.parse(beforeText)
  const generatedAt = beforeIndex.generatedAt
  const movedByBucket = Array.from({ length: DETAIL_SHARDS }, () => new Map())
  const feedCandidates = []
  const processItem = (item) => {
    const copy = { ...item }
    const detail = {}
    for (const field of DETAIL_FIELDS) {
      if (copy[field] !== undefined) detail[field] = copy[field]
      delete copy[field]
    }
    if (Object.keys(detail).length) {
      const bucket = movedByBucket[detailBucketForId(copy.id)]
      bucket.set(copy.id, { ...bucket.get(copy.id), ...detail })
    }
    // Existing excerpts are description prefixes, so slicing to the
    // new limit is exact; full items recompute from description.
    copy.descriptionExcerpt = String(detail.description || copy.descriptionExcerpt || '').slice(0, EXCERPT_LIMIT)
    if (copy.salaryNorm) { copy.salaryNorm = { ...copy.salaryNorm }; delete copy.salaryNorm.note }
    if (copy.riskAssessment) { copy.riskAssessment = { ...copy.riskAssessment }; delete copy.riskAssessment.note }
    copy.hasDetail = true
    const slim = slimItem(copy)
    if ((slim.kind === 'job' || slim.kind === 'signal') && slim.source?.url) {
      feedCandidates.push({
        kind: slim.kind, id: slim.id, title: slim.title, platform: slim.platform,
        subtitle: slim.subtitle, publishedAt: slim.publishedAt, changedAt: slim.changedAt,
        descriptionExcerpt: slim.descriptionExcerpt, source: { url: slim.source.url },
      })
    }
    return slim
  }

  const shardsDir = path.join(dir, 'shards')
  await mkdir(shardsDir, { recursive: true })
  const oldManifest = Array.isArray(beforeIndex.shards) ? beforeIndex.shards : []
  const manifest = []
  const inlinePools = { job: [], signal: [], archived: [] }
  const projectsById = new Map()
  const platforms = []
  for (const raw of beforeIndex.items || []) {
    const item = processItem(raw)
    if (item.kind === 'project') projectsById.set(item.id, item)
    else if (item.kind === 'platform') platforms.push(item)
    else if (inlinePools[item.kind]) inlinePools[item.kind].push(item)
  }
  for (const raw of beforeIndex.archived || []) inlinePools.archived.push(processItem(raw))

  // Existing kind shards: rewrite in place, one file at a time.
  const shardCounters = {}
  for (const shard of oldManifest) {
    const shardPath = path.join(dir, shard.file || '')
    if (!existsSync(shardPath)) continue
    const payload = JSON.parse(await readFile(shardPath, 'utf8'))
    const items = (payload.items || []).map(processItem)
    if (shard.kind === 'project') {
      for (const item of items) if (!projectsById.has(item.id)) projectsById.set(item.id, item)
      continue
    }
    await writeFile(shardPath, `${JSON.stringify({ generatedAt, kind: shard.kind, items })}\n`, 'utf8')
    manifest.push({ file: shard.file, kind: shard.kind, count: items.length })
    shardCounters[shard.kind] = (shardCounters[shard.kind] || 0) + 1
  }
  // Inline job/signal/archived items (old single-file format) become shards.
  for (const [kind, pool] of Object.entries(inlinePools)) {
    for (let start = 0; start < pool.length; start += SHARD_SIZE) {
      const chunk = pool.slice(start, start + SHARD_SIZE)
      const name = `shards/${kind}-${shardCounters[kind] || 0}.json`
      shardCounters[kind] = (shardCounters[kind] || 0) + 1
      await writeFile(path.join(dir, name), `${JSON.stringify({ generatedAt, kind, items: chunk })}\n`, 'utf8')
      manifest.push({ file: name, kind, count: chunk.length })
    }
  }
  // Projects: head 500 by default rank stay in the index, overflow shards.
  const now = Date.parse(generatedAt) || Date.now()
  const rankedProjects = rankDefault([...projectsById.values()], now)
  const headProjects = rankedProjects.slice(0, HEAD_PROJECT_LIMIT)
  const overflow = rankedProjects.slice(HEAD_PROJECT_LIMIT)
  const projectShardNames = []
  for (let start = 0; start < overflow.length; start += SHARD_SIZE) {
    const chunk = overflow.slice(start, start + SHARD_SIZE)
    const name = `shards/project-${start / SHARD_SIZE}.json`
    await writeFile(path.join(dir, name), `${JSON.stringify({ generatedAt, kind: 'project', items: chunk })}\n`, 'utf8')
    projectShardNames.push(name)
    manifest.push({ file: name, kind: 'project', count: chunk.length })
  }
  for (const entry of await readdir(shardsDir)) {
    if (/^project-\d+\.json$/.test(entry) && !projectShardNames.includes(`shards/${entry}`)) {
      await rm(path.join(shardsDir, entry))
    }
  }
  // Detail buckets: merge moved fields one bucket at a time.
  const detailFiles = []
  for (let bucket = 0; bucket < DETAIL_SHARDS; bucket++) {
    const name = `details-${bucket}.json`
    detailFiles.push(name)
    const bucketPath = path.join(dir, name)
    let details = {}
    if (existsSync(bucketPath)) {
      try { details = JSON.parse(await readFile(bucketPath, 'utf8')).details || {} } catch { details = {} }
    }
    for (const [id, detail] of movedByBucket[bucket]) {
      details[id] = { ...details[id], ...detail }
    }
    await writeFile(bucketPath, `${JSON.stringify({ generatedAt, mode: 'static-details', details })}\n`, 'utf8')
  }
  const index = {
    ...beforeIndex,
    items: [...headProjects, ...platforms],
    archived: [],
    shards: manifest,
    detailsFiles: detailFiles,
    detailsFile: 'details.json',
  }
  validateStaticCatalog(index)
  await writeFile(path.join(dir, 'details.json'), `${JSON.stringify({
    generatedAt, mode: 'static-details', details: {}, detailsFiles: detailFiles,
  })}\n`, 'utf8')
  await writeFile(path.join(dir, 'feed.xml'), buildFeedXml({ items: feedCandidates, generatedAt }), 'utf8')
  const afterText = `${JSON.stringify(index)}\n`
  await writeFile(dataPath, afterText, 'utf8')
  console.log(`data.json: ${(Buffer.byteLength(beforeText) / 1048576).toFixed(2)} MiB (gzip ${(gzipBytes(beforeText) / 1048576).toFixed(2)} MiB) -> ${(Buffer.byteLength(afterText) / 1048576).toFixed(2)} MiB (gzip ${(gzipBytes(afterText) / 1048576).toFixed(2)} MiB)`)
  console.log(`索引条目: ${beforeIndex.items.length} -> ${index.items.length}；分片 ${manifest.length} 个：${manifest.map(shard => `${shard.file}(${shard.count})`).join(' ')}`)
  for (const name of detailFiles) {
    const text = await readFile(path.join(dir, name), 'utf8')
    console.log(`详情分片 ${name}: ${(Buffer.byteLength(text) / 1048576).toFixed(2)} MiB (gzip ${(gzipBytes(text) / 1048576).toFixed(2)} MiB)`)
  }
  printFieldReport('瘦身前索引', beforeIndex.items)
  printFieldReport('瘦身后索引', index.items)
  return { index }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2)
  const option = (name) => {
    const index = args.indexOf(name)
    return index >= 0 ? path.resolve(args[index + 1]) : undefined
  }
  if (args.includes('--slim-existing') || args.includes('--report')) {
    const dir = option('--slim-existing') || option('--report') || path.join(root, 'docs')
    try {
      if (args.includes('--slim-existing')) {
        await slimExisting(dir)
      } else {
        const index = JSON.parse(await readFile(path.join(dir, 'data.json'), 'utf8'))
        const text = JSON.stringify(index)
        console.log(`data.json: ${(Buffer.byteLength(text) / 1048576).toFixed(2)} MiB (gzip ${(gzipBytes(text) / 1048576).toFixed(2)} MiB)，索引条目 ${index.items.length}，分片 ${(index.shards || []).length} 个`)
        printFieldReport('当前索引', index.items)
      }
    } catch (error) {
      console.error(`瘦身/报表失败：${error.message}`)
      process.exit(1)
    }
    process.exit(0)
  }
  try {
    const { data, details, seeded, forced, out } = await buildData({ outPath: option('--out'), seedPath: option('--seed') })
    const bytes = Buffer.byteLength(JSON.stringify(data))
    const detailsBytes = Buffer.byteLength(JSON.stringify(details))
    const ready = data.sources.filter(source => source.status === 'ready').length
    const problem = data.sources.filter(source => !['ready', 'disabled'].includes(source.status))
    console.log(`公网数据已生成：${path.relative(root, out)} 首屏索引（${(bytes / 1024).toFixed(0)} KiB）+ details.json 详情懒加载（${(detailsBytes / 1024).toFixed(0)} KiB）`)
    console.log(`条目 ${data.items.length}（真实职位 ${data.stats.jobs} · 全网信号 ${data.stats.signals ?? 0} · 平台入口 ${data.stats.platforms} · 已归档 ${data.archived.length} · 跨源去重合并 ${data.stats.dedupedRemoved} 条），来源就绪 ${ready}/${data.sources.length}，种子条目 ${seeded.items}，本轮强制刷新职位源 ${forced} 个`)
    for (const source of data.sources.filter(entry => entry.kind !== 'platform')) {
      console.log(`来源：${source.name} · ${source.status} · ${source.count} 条 · 健康度 ${source.health?.score ?? '—'}（${source.health?.label ?? ''}）`)
    }
    const riskCounts = { low: 0, medium: 0, high: 0 }
    for (const item of data.items) if (item.riskAssessment) riskCounts[item.riskAssessment.level]++
    console.log(`防骗风险分布（启发式）：低 ${riskCounts.low} · 中 ${riskCounts.medium} · 高 ${riskCounts.high}`)
    if (data.stats.jobs === 0) console.log('注意：本轮真实职位为 0（网络或来源限制），已如实输出，未用虚构数据填充。')
    for (const source of problem) console.log(`来源未就绪：${source.name} · ${source.status}${source.error ? ` · ${source.error}` : ''}（保留旧快照条目）`)
  } catch (error) {
    console.error(`生成公网数据失败，未覆盖已有 data.json：${error.message}`)
    process.exit(1)
  }
}
