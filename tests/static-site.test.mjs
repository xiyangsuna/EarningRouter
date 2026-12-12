import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, readFile, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { loadCatalog, normalizeCatalog } from '../src/catalog.ts'
import { prepareDueSources, seedStoreFromCatalog, trimCatalogForStatic, validateStaticCatalog } from '../scripts/build-data.mjs'
import { syncSite } from '../scripts/build-site.mjs'
import { Store } from '../server/store.mjs'
import { platforms, sources } from '../server/platforms.mjs'

const catalogPayload = (mode) => ({
  items: [{ id: 'platform-upwork', sourceId: 'platform-upwork', kind: 'platform', title: 'Upwork' }],
  archived: [], sources: [], runs: [],
  generatedAt: '2026-12-12T00:00:00.000Z', mode,
  stats: { jobs: 0, platforms: 1, connectedFeeds: 0, checkedPlatforms: 0 },
  scheduler: { running: false, activeSources: [], lastTick: null, jobIntervalHours: 1, platformIntervalHours: 24 },
})

test('loadCatalog falls back from local API to static data.json', async () => {
  const seen = []
  const fetchFn = async (url) => {
    seen.push(url)
    if (url === '/api/catalog') return { ok: false, status: 404, json: async () => ({}) }
    return { ok: true, status: 200, json: async () => catalogPayload('static') }
  }
  const { catalog, mode } = await loadCatalog(fetchFn)
  assert.equal(mode, 'static')
  assert.equal(catalog.mode, 'static')
  assert.deepEqual(seen, ['/api/catalog', './data.json'])
})

test('loadCatalog with known static mode does not probe the local API', async () => {
  const seen = []
  const fetchFn = async (url) => { seen.push(url); return { ok: true, status: 200, json: async () => catalogPayload('static') } }
  const { mode } = await loadCatalog(fetchFn, { preferredMode: 'static' })
  assert.equal(mode, 'static')
  assert.deepEqual(seen, ['./data.json'])
})

test('loadCatalog prefers the local service when it answers', async () => {
  const fetchFn = async () => ({ ok: true, status: 200, json: async () => catalogPayload('local') })
  const { mode } = await loadCatalog(fetchFn)
  assert.equal(mode, 'local')
})

test('loadCatalog failure is a human message, bad shape is rejected', async () => {
  const fetchFn = async () => ({ ok: false, status: 500, json: async () => ({}) })
  await assert.rejects(loadCatalog(fetchFn), /数据暂时读不到.*本地数据服务.*公网数据文件/)
  assert.throws(() => normalizeCatalog({ items: 'nope' }, 'static'), /数据格式不正确/)
  assert.throws(() => normalizeCatalog(null, 'local'), /数据格式不正确/)
  const filled = normalizeCatalog({ items: [] }, 'static')
  assert.equal(filled.scheduler.jobIntervalHours, 1)
  assert.deepEqual(filled.sources, [])
})

test('trimCatalogForStatic caps descriptions/archive and strips cache + originalId', () => {
  const snapshot = {
    items: [
      { id: 'job-1', sourceId: 'himalayas', kind: 'job', title: 'A', originalId: 'x', description: '长'.repeat(5000) },
      { id: 'platform-upwork', sourceId: 'platform-upwork', kind: 'platform', title: 'Upwork', description: '短' },
    ],
    archived: Array.from({ length: 5 }, (_, i) => ({ id: `old-${i}`, sourceId: 'jobicy', kind: 'job', changedAt: `2026-01-0${i + 1}T00:00:00Z`, description: '' })),
    sources: [{ id: 'himalayas', kind: 'jobs', cache: { etag: 'secret-ish' } }],
    runs: [], generatedAt: '2026-12-12T00:00:00.000Z',
    stats: { jobs: 1, platforms: 1, connectedFeeds: 1, checkedPlatforms: 0 },
  }
  const data = trimCatalogForStatic(snapshot, { descriptionLimit: 100, archivedLimit: 2 })
  assert.equal(data.mode, 'static')
  assert.equal(data.scheduler.mode, 'static')
  assert.ok(data.items[0].description.length < 200)
  assert.match(data.items[0].description, /公网版节选/)
  assert.equal(data.items[0].descriptionTruncated, true)
  assert.equal('originalId' in data.items[0], false)
  assert.equal('cache' in data.sources[0], false)
  assert.deepEqual(data.archived.map(item => item.id), ['old-4', 'old-3'])
  assert.equal(validateStaticCatalog(data), data)
})

test('validateStaticCatalog refuses empty platforms and personal leftovers', () => {
  const base = trimCatalogForStatic({
    items: [{ id: 'platform-upwork', sourceId: 'platform-upwork', kind: 'platform', description: '' }],
    archived: [], sources: [], runs: [], generatedAt: '2026-12-12T00:00:00.000Z',
    stats: { jobs: 0, platforms: 1, connectedFeeds: 0, checkedPlatforms: 0 },
  })
  assert.throws(() => validateStaticCatalog({ ...base, items: [] }), /平台入口为 0/)
  assert.throws(() => validateStaticCatalog({ ...base, note: '/home/user/secret' }), /不应公开/)
  assert.throws(() => validateStaticCatalog({ ...base, mode: 'local' }), /mode/)
})

test('seeding keeps last-good items and hourly forcing respects cooldown', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'earningrouter-test-'))
  const store = new Store(path.join(dir, 'catalog.sqlite'), sources, platforms)
  try {
    const previous = {
      items: [{ id: 'himalayas-old', sourceId: 'himalayas', kind: 'job', title: '旧职位', description: '保留', source: { name: 'Himalayas', url: 'https://himalayas.app/jobs/old' }, availability: 'listed', fetchedAt: '2026-12-11T00:00:00Z', changedAt: '2026-12-11T00:00:00Z' }],
      archived: [],
      sources: [
        { id: 'himalayas', status: 'ready', lastSuccess: '2026-12-11T00:00:00Z', nextRun: '2999-01-01T00:00:00Z', count: 1 },
        { id: 'jobicy', status: 'limited', error: '限流', nextRun: new Date(Date.now() + 3600000).toISOString(), count: 0 },
        { id: 'platform-upwork', status: 'ready', lastSuccess: '2026-12-11T00:00:00Z', nextRun: '2999-01-01T00:00:00Z', count: 1 },
      ],
    }
    const seeded = seedStoreFromCatalog(store, previous)
    assert.ok(seeded.items >= 1)
    const forced = prepareDueSources(store)
    assert.ok(forced >= 1)
    // Job feed forced due despite a future nextRun…
    assert.ok(Date.parse(store.source('himalayas').nextRun) <= Date.now())
    // …but a 429-cooling source is never forced…
    assert.ok(Date.parse(store.source('jobicy').nextRun) > Date.now())
    // …and platform entries keep their 24h schedule.
    assert.equal(store.source('platform-upwork').nextRun, '2999-01-01T00:00:00Z')
    // Last-good job survives in the snapshot even though nothing collected.
    const snapshot = store.snapshot()
    assert.ok(snapshot.items.some(item => item.id === 'himalayas-old'))
    assert.equal(snapshot.stats.platforms, 33)
  } finally { store.close() }
})

test('syncSite preserves data.json, drops stale assets, writes .nojekyll', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'earningrouter-site-'))
  const dist = path.join(dir, 'dist')
  const docs = path.join(dir, 'docs')
  await mkdir(path.join(dist, 'assets'), { recursive: true })
  await mkdir(path.join(docs, 'assets'), { recursive: true })
  await writeFile(path.join(dist, 'index.html'), '<html>new app</html>')
  await writeFile(path.join(dist, 'assets', 'app-abc.js'), 'new')
  await writeFile(path.join(docs, 'index.html'), '<html>old showcase</html>')
  await writeFile(path.join(docs, 'assets', 'stale-old.js'), 'old')
  await writeFile(path.join(docs, 'data.json'), '{"mode":"static"}')
  const { preservedDataBytes } = await syncSite(dist, docs)
  assert.ok(preservedDataBytes > 0)
  assert.equal(await readFile(path.join(docs, 'index.html'), 'utf8'), '<html>new app</html>')
  assert.equal(await readFile(path.join(docs, 'data.json'), 'utf8'), '{"mode":"static"}')
  assert.equal(existsSync(path.join(docs, 'assets', 'app-abc.js')), true)
  assert.equal(existsSync(path.join(docs, 'assets', 'stale-old.js')), false)
  assert.equal(existsSync(path.join(docs, '.nojekyll')), true)
  await assert.rejects(syncSite(dist, path.join(dir, 'empty-docs')), /data\.json 不存在/)
})
