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
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { contentHash } from '../server/connectors.mjs'
import { platforms, sources } from '../server/platforms.mjs'
import { Scheduler } from '../server/scheduler.mjs'
import { Store } from '../server/store.mjs'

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
      platforms: items.filter(item => item.kind === 'platform').length,
      connectedFeeds: snapshot.stats?.connectedFeeds ?? 0,
      checkedPlatforms: snapshot.stats?.checkedPlatforms ?? 0,
    },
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
    if (source.disabled || source.kind !== 'jobs') continue
    const coolingDown = ['limited', 'blocked'].includes(source.status)
      && source.nextRun && Date.parse(source.nextRun) > now
    if (coolingDown) continue
    store.setState(source.id, { nextRun: new Date(0).toISOString() })
    forced++
  }
  return forced
}

async function readPrevious(seedPath) {
  if (seedPath && existsSync(seedPath)) {
    try { return JSON.parse(await readFile(seedPath, 'utf8')) } catch { /* fall through to local DB */ }
  }
  // First local run: seed from the existing local collection DB if present.
  const localDb = path.join(root, 'data', 'earningrouter.sqlite')
  if (existsSync(localDb)) {
    const store = new Store(localDb, sources, platforms)
    try { return store.snapshot() } finally { store.close() }
  }
  return null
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
    const data = validateStaticCatalog(trimCatalogForStatic(store.snapshot()))
    await mkdir(path.dirname(out), { recursive: true })
    const tmpOut = `${out}.tmp-${process.pid}`
    await writeFile(tmpOut, `${JSON.stringify(data)}\n`, 'utf8')
    await rename(tmpOut, out)
    return { data, seeded, forced, out }
  } finally {
    store.close()
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2)
  const option = (name) => {
    const index = args.indexOf(name)
    return index >= 0 ? path.resolve(args[index + 1]) : undefined
  }
  try {
    const { data, seeded, forced, out } = await buildData({ outPath: option('--out'), seedPath: option('--seed') })
    const bytes = Buffer.byteLength(JSON.stringify(data))
    const ready = data.sources.filter(source => source.status === 'ready').length
    const problem = data.sources.filter(source => !['ready', 'disabled'].includes(source.status))
    console.log(`公网数据已生成：${path.relative(root, out)}（${(bytes / 1024).toFixed(0)} KiB）`)
    console.log(`条目 ${data.items.length}（真实职位 ${data.stats.jobs} · 平台入口 ${data.stats.platforms} · 已归档 ${data.archived.length}），来源就绪 ${ready}/${data.sources.length}，种子条目 ${seeded.items}，本轮强制刷新职位源 ${forced} 个`)
    if (data.stats.jobs === 0) console.log('注意：本轮真实职位为 0（网络或来源限制），已如实输出，未用虚构数据填充。')
    for (const source of problem) console.log(`来源未就绪：${source.name} · ${source.status}${source.error ? ` · ${source.error}` : ''}（保留旧快照条目）`)
  } catch (error) {
    console.error(`生成公网数据失败，未覆盖已有 data.json：${error.message}`)
    process.exit(1)
  }
}
