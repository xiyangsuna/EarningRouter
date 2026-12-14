// Snapshot gate regression tests (line 5): shard routing, lazy-load merge
// order, and the docs/ snapshot validator. Run explicitly in CI:
//   node --test tests/snapshot-gate.test.mjs
// (package.json "test" list is owned by the frontend line; CI invokes
// this file directly so the gate cannot be silently dropped.)
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { checkSnapshot, detailBucket } from '../scripts/check-snapshot.mjs'
import { createDetailLoader, detailBucketForId, loadCatalog, loadDetails, loadShardItems, mergeDetails, mergeShardItems, normalizeCatalog } from '../src/catalog.ts'

const GENERATED_AT = '2026-12-14T00:00:00.000Z'
const DETAIL_FILES = Array.from({ length: 8 }, (_, i) => `details-${i}.json`)

// Routing vectors computed with the Python builder's formula:
// int(sha256(id).hexdigest()[:8], 16) % 8  (earningrouter/build_data.py)
test('detailBucket matches the Python builder routing vectors', () => {
  const vectors = {
    'himalayas-6acf7f49683c8853d1ba': 0,
    'job-1': 1,
    'p1': 4,
    's1': 4,
    'a1': 7,
    'platform-upwork': 1,
    'test-id-42': 5,
  }
  for (const [id, bucket] of Object.entries(vectors)) {
    assert.equal(detailBucket(id, 8), bucket, `${id} 应路由到 details-${bucket}.json`)
  }
})

const item = (id, kind) => ({ id, kind, title: id, hasDetail: true })

function fixtureSnapshot() {
  const head = [item('p1', 'project'), item('platform-upwork', 'platform')]
  const shards = [
    { file: 'shards/job-0.json', kind: 'job', items: [item('job-1', 'job'), item('job-2', 'job')] },
    { file: 'shards/signal-0.json', kind: 'signal', items: [item('s1', 'signal')] },
    { file: 'shards/archived-0.json', kind: 'archived', items: [item('a1', 'job')] },
  ]
  const allIds = [...head, ...shards.flatMap(s => s.items)].map(it => it.id)
  const details = DETAIL_FILES.map(() => ({}))
  for (const id of allIds) details[detailBucket(id, 8)][id] = { description: `d-${id}` }
  return {
    index: {
      items: head,
      archived: [],
      sources: [],
      runs: [],
      generatedAt: GENERATED_AT,
      mode: 'static',
      stats: { jobs: 2, signals: 1, projects: 1, platforms: 1 },
      scheduler: { running: false, activeSources: [], lastTick: GENERATED_AT, jobIntervalHours: 1, platformIntervalHours: 24 },
      shards: shards.map(s => ({ file: s.file, kind: s.kind, count: s.items.length })),
      detailsFiles: DETAIL_FILES,
      detailsFile: 'details-0.json',
    },
    shards,
    details,
    stub: { generatedAt: GENERATED_AT, mode: 'static-details', details: {}, detailsFiles: DETAIL_FILES },
    hot: { generatedAt: GENERATED_AT, items: [] },
  }
}

async function writeFixture(t, mutate) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'er-snapshot-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const snap = fixtureSnapshot()
  if (mutate) mutate(snap)
  await mkdir(path.join(dir, 'shards'), { recursive: true })
  await writeFile(path.join(dir, 'data.json'), JSON.stringify(snap.index))
  for (const shard of snap.shards) {
    if (shard.skipWrite) continue
    await writeFile(path.join(dir, shard.file), JSON.stringify({ generatedAt: shard.generatedAt ?? GENERATED_AT, kind: shard.kind, items: shard.items }))
  }
  for (const [i, details] of snap.details.entries()) {
    await writeFile(path.join(dir, DETAIL_FILES[i]), JSON.stringify({ generatedAt: GENERATED_AT, mode: 'static-details', details }))
  }
  await writeFile(path.join(dir, 'details.json'), JSON.stringify(snap.stub))
  await writeFile(path.join(dir, 'hot.json'), JSON.stringify(snap.hot))
  return dir
}

test('valid snapshot passes the gate', async t => {
  const dir = await writeFixture(t)
  const result = checkSnapshot(dir)
  assert.deepEqual(result.errors, [])
  assert.equal(result.ok, true)
  assert.equal(result.stats.details, 6)
})

test('missing shard file fails the gate', async t => {
  const dir = await writeFixture(t, snap => { snap.shards[0].skipWrite = true })
  const result = checkSnapshot(dir)
  assert.equal(result.ok, false)
  assert.match(result.errors.join('\n'), /shards\/job-0\.json.*缺失/)
})

test('duplicate id across index and shard fails the gate', async t => {
  const dir = await writeFixture(t, snap => { snap.shards[0].items.push(item('p1', 'job')); snap.index.shards[0].count++ })
  const result = checkSnapshot(dir)
  assert.equal(result.ok, false)
  assert.match(result.errors.join('\n'), /id 重复/)
})

test('misrouted detail id fails the gate', async t => {
  const dir = await writeFixture(t, snap => {
    // job-1 routes to bucket 1; move it to bucket 2
    delete snap.details[1]['job-1']
    snap.details[2]['job-1'] = { description: 'd-job-1' }
  })
  const result = checkSnapshot(dir)
  assert.equal(result.ok, false)
  assert.match(result.errors.join('\n'), /路由错误/)
})

test('orphan detail and missing detail fail the gate', async t => {
  const dir = await writeFixture(t, snap => {
    snap.details[detailBucket('ghost-1', 8)]['ghost-1'] = { description: 'x' }
    delete snap.details[detailBucket('s1', 8)]['s1']
  })
  const result = checkSnapshot(dir)
  assert.equal(result.ok, false)
  assert.match(result.errors.join('\n'), /详情孤儿/)
  assert.match(result.errors.join('\n'), /缺详情/)
})

test('count mismatch and job leaking into the index head fail the gate', async t => {
  const dir = await writeFixture(t, snap => {
    snap.index.shards[0].count = 99
    snap.index.items.push(item('job-9', 'job'))
  })
  const result = checkSnapshot(dir)
  assert.equal(result.ok, false)
  assert.match(result.errors.join('\n'), /与清单 count=99 不一致/)
  assert.match(result.errors.join('\n'), /非首屏条目/)
})

test('mixed-generation shard fails the gate', async t => {
  const dir = await writeFixture(t, snap => { snap.shards[1].generatedAt = '2026-12-13T00:00:00.000Z' })
  const result = checkSnapshot(dir)
  assert.equal(result.ok, false)
  assert.match(result.errors.join('\n'), /混合发布/)
})

// Volume budgets are owned by size-limit (borrowed tool), not by
// check-snapshot.mjs; this contract test pins the config coverage so a
// budget entry cannot be dropped silently. CI runs size-limit itself.
test('size-limit config covers every published snapshot file with gzip budgets', async () => {
  const config = JSON.parse(await readFile(new URL('../scripts/.size-limit.json', import.meta.url), 'utf8'))
  const paths = config.map(entry => entry.path)
  for (const required of ['../docs/data.json', '../docs/hot.json', '../docs/shards/job-*.json', '../docs/shards/signal-*.json', '../docs/shards/project-*.json', '../docs/shards/archived-*.json']) {
    assert.ok(paths.includes(required), `size-limit 配置缺 ${required}`)
  }
  for (let i = 0; i < 8; i++) {
    assert.ok(paths.includes(`../docs/details-${i}.json`), `size-limit 配置缺 details-${i}.json 单片预算`)
  }
  for (const entry of config) {
    assert.equal(entry.gzip, true, `${entry.name} 应按 gzip 口径计量`)
    assert.match(entry.limit, /^\d+(\.\d+)?\s*(B|KB|MB)$/, `${entry.name} limit 应为可解析的体积上限`)
  }
})

test('ajv schemas pin the snapshot structure contract', async () => {
  const schema = JSON.parse(await readFile(new URL('../scripts/snapshot.schema.json', import.meta.url), 'utf8'))
  for (const key of ['items', 'shards', 'detailsFiles', 'generatedAt', 'stats']) {
    assert.ok(schema.required.includes(key), `snapshot.schema.json 应要求 ${key}`)
  }
  assert.equal(schema.properties.detailsFiles.maxItems, 8)
  const hotSchema = JSON.parse(await readFile(new URL('../scripts/hot.schema.json', import.meta.url), 'utf8'))
  assert.ok(hotSchema.required.includes('generatedAt'))
})

// --- frontend lazy-load merge order (src/catalog.ts, already landed) ----

const delay = ms => new Promise(resolve => setTimeout(resolve, ms))

test('loadCatalog returns the index head plus a sanitized shard manifest, fetching no shards', async () => {
  const seen = []
  const fetchFn = async url => {
    seen.push(url)
    return {
      ok: true, status: 200,
      json: async () => ({
        items: [item('p1', 'project')],
        archived: [],
        generatedAt: GENERATED_AT,
        shards: [
          { file: 'shards/job-0.json', kind: 'job', count: 2 },
          { file: '../evil.json', kind: 'job', count: 1 },
          { file: 'shards/signal-0.json', kind: 'signal', count: 1 },
        ],
        detailsFiles: DETAIL_FILES,
      }),
    }
  }
  const { catalog, shards } = await loadCatalog(fetchFn, { preferredMode: 'static' })
  assert.deepEqual(seen, ['./data.json'])
  assert.deepEqual(catalog.items.map(it => it.id), ['p1'])
  assert.deepEqual(shards.map(s => s.file), ['shards/job-0.json', 'shards/signal-0.json'])
  assert.deepEqual(catalog.detailsFiles, DETAIL_FILES)
})

test('loadShardItems fetches one shard by manifest path and fails loudly on 404', async () => {
  const okFetch = async url => {
    assert.equal(url, './shards/job-0.json')
    return { ok: true, status: 200, json: async () => ({ items: [item('job-1', 'job')] }) }
  }
  const items = await loadShardItems(okFetch, { file: 'shards/job-0.json', kind: 'job' })
  assert.deepEqual(items.map(it => it.id), ['job-1'])
  const missingFetch = async () => ({ ok: false, status: 404, json: async () => ({}) })
  await assert.rejects(loadShardItems(missingFetch, { file: 'shards/job-0.json', kind: 'job' }), /读取失败（HTTP 404）/)
})

test('mergeShardItems in manifest order is deterministic, dedupes by id, routes archived', () => {
  const base = normalizeCatalog({ items: [item('p1', 'project')], archived: [], generatedAt: GENERATED_AT }, 'static')
  const manifestOrder = [
    ['job', [item('job-1', 'job'), item('job-2', 'job')]],
    ['job', [item('job-3', 'job'), item('p1', 'job')]], // p1 already in head: first wins
    ['signal', [item('s1', 'signal')]],
    ['archived', [item('a1', 'job')]],
  ]
  let catalog = base
  for (const [kind, items] of manifestOrder) catalog = mergeShardItems(catalog, kind, items)
  assert.deepEqual(catalog.items.map(it => it.id), ['p1', 'job-1', 'job-2', 'job-3', 's1'])
  assert.deepEqual(catalog.archived.map(it => it.id), ['a1'])
  // Re-merging an already loaded shard is a no-op (same reference).
  assert.equal(mergeShardItems(catalog, 'job', [item('job-1', 'job')]), catalog)
  // Original catalog untouched (pure merge).
  assert.deepEqual(base.items.map(it => it.id), ['p1'])
})

test('detailBucketForId (frontend sha256) matches the Python routing vectors', () => {
  const vectors = { 'himalayas-6acf7f49683c8853d1ba': 0, 'job-1': 1, 'p1': 4, 's1': 4, 'a1': 7, 'platform-upwork': 1, 'test-id-42': 5 }
  for (const [id, bucket] of Object.entries(vectors)) {
    assert.equal(detailBucketForId(id), bucket, `${id} 应路由到 details-${bucket}.json`)
    assert.equal(detailBucketForId(id), detailBucket(id, 8))
  }
})

test('createDetailLoader fetches only the routed bucket and caches it', async () => {
  const fetched = []
  const fetchFn = async url => {
    fetched.push(url)
    if (url === './details-1.json') {
      return { ok: true, status: 200, json: async () => ({ generatedAt: GENERATED_AT, details: { 'job-1': { description: '全文一' }, 'platform-upwork': { description: '全文二' } } }) }
    }
    return { ok: false, status: 404, json: async () => ({}) }
  }
  const loader = createDetailLoader(fetchFn, { detailsFiles: DETAIL_FILES })
  assert.equal((await loader.loadForId('job-1')).description, '全文一') // bucket 1
  assert.equal((await loader.loadForId('platform-upwork')).description, '全文二') // also bucket 1
  assert.deepEqual(fetched, ['./details-1.json'])
  assert.deepEqual(loader.loadedBuckets(), [1])
  assert.equal(await loader.loadForId('no-such-id'), null)
})

test('createDetailLoader falls back to legacy details.json when the bucket file is missing', async () => {
  const fetchFn = async url => {
    if (url === './details.json') {
      return { ok: true, status: 200, json: async () => ({ generatedAt: GENERATED_AT, details: { 'job-1': { description: '旧版全文' } } }) }
    }
    return { ok: false, status: 404, json: async () => ({}) }
  }
  const loader = createDetailLoader(fetchFn, { detailsFiles: DETAIL_FILES })
  assert.equal((await loader.loadForId('job-1')).description, '旧版全文')
  const payload = await loader.loadForIds(['job-1', 'p1'])
  assert.equal(payload.details['job-1'].description, '旧版全文')
})

test('loadDetails merges all detail shards; higher file index wins on duplicate id', async () => {
  const fetchFn = async url => {
    const match = /details-(\d)\.json/.exec(url)
    if (!match) return { ok: false, status: 404, json: async () => ({}) }
    const n = Number(match[1])
    await delay((7 - n) * 5) // reverse completion order
    const details = {}
    if (n === 1) details['job-1'] = { description: 'from-1' }
    if (n === 3) details['dup-1'] = { description: 'from-3' }
    if (n === 5) details['dup-1'] = { description: 'from-5' }
    return { ok: true, status: 200, json: async () => ({ generatedAt: GENERATED_AT, details }) }
  }
  const payload = await loadDetails(fetchFn)
  assert.equal(payload.details['job-1'].description, 'from-1')
  assert.equal(payload.details['dup-1'].description, 'from-5')
})

test('loadDetails falls back to details.json when no detail shards exist', async () => {
  const fetchFn = async url => {
    if (url === './details.json') {
      return { ok: true, status: 200, json: async () => ({ generatedAt: GENERATED_AT, details: { 'job-1': { description: 'legacy' } } }) }
    }
    return { ok: false, status: 404, json: async () => ({}) }
  }
  const payload = await loadDetails(fetchFn)
  assert.equal(payload.details['job-1'].description, 'legacy')
})

test('mergeDetails restores lazy fields without mutating the original catalog', () => {
  const catalog = normalizeCatalog({ items: [{ id: 'job-1', kind: 'job', title: 'A', descriptionExcerpt: '节选' }], generatedAt: GENERATED_AT }, 'static')
  const merged = mergeDetails(catalog, { generatedAt: GENERATED_AT, details: { 'job-1': { description: '全文', steps: ['第一步'] } } })
  assert.equal(merged.items[0].description, '全文')
  assert.deepEqual(merged.items[0].steps, ['第一步'])
  assert.equal(catalog.items[0].description, '节选')
})
