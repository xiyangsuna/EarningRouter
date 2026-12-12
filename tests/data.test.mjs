import test from 'node:test'
import assert from 'node:assert/strict'
import { Store } from '../server/store.mjs'
import { Scheduler } from '../server/scheduler.mjs'
import { collectJobs, collectPlatform, contentHash, normalizeJob, plainText, safeURL, SourceError } from '../server/connectors.mjs'

const now = Date.parse('2026-12-12T10:00:00Z')
const source = { id: 'himalayas', name: 'Himalayas', kind: 'jobs', url: 'https://himalayas.app/jobs/api', intervalMs: 6 * 3600000 }
const raw = { guid: 'one', title: 'Software Engineer', companyName: 'Example Inc', description: '<p>Build useful tools</p>', locationRestrictions: ['United Kingdom'], categories: ['Engineering'], employmentType: 'Contractor', applicationLink: 'https://himalayas.app/companies/example/jobs/one', pubDate: now / 1000, expiryDate: (now + 86400000) / 1000, minSalary: 0, maxSalary: null }
const job = normalizeJob(source.id, raw)

test('plain text and links reject script, local network, credentials and unsafe protocols', () => {
  assert.equal(plainText('<script>alert(1)</script><p>Hello &amp; world</p>'), 'Hello & world')
  assert.equal(safeURL('javascript:alert(1)'), null)
  assert.equal(safeURL('https://127.0.0.1/private'), null)
  assert.equal(safeURL('https://user:secret@himalayas.app/'), null)
  assert.equal(safeURL('https://evil.example/job', ['himalayas.app']), null)
  assert.equal(safeURL(raw.applicationLink, ['himalayas.app']), raw.applicationLink)
})

test('source normalization preserves country restrictions and undisclosed fields', () => {
  assert.deepEqual(job.regions, ['EU'])
  assert.equal(job.budget, 'unknown')
  assert.equal(job.difficulty, '未知')
  assert.equal(job.salary.min, null)
  assert.equal(job.source.url, raw.applicationLink)
  assert.deepEqual(normalizeJob(source.id, { ...raw, locationRestrictions: [] }).regions, ['global'])
  assert.equal(normalizeJob(source.id, { ...raw, locationRestrictions: undefined }), null)
  assert.equal(normalizeJob(source.id, { ...raw, applicationLink: 'javascript:alert(1)' }), null)
  const remote = normalizeJob('remoteok', { id: 1, position: 'Designer', company: 'Example', description: 'Design', url: 'https://remoteok.com/remote-jobs/1', location: '', salary_min: 1000 })
  assert.deepEqual(remote.regions, ['unknown'])
  assert.equal(remote.salary.currency, '')
  const latin = normalizeJob('jobicy', { id: 2, jobTitle: 'Editor', companyName: 'Example', url: 'https://jobicy.com/jobs/2', jobGeo: 'Brazil, Argentina', jobIndustry: [], jobType: ['Part-Time'] })
  assert.deepEqual(latin.regions, ['LATAM'])
  assert.equal(normalizeJob('jobicy', null), null)
  assert.deepEqual(normalizeJob('jobicy', { id: 3, jobTitle: 'Writer', companyName: 'Example', url: 'https://jobicy.com/jobs/3', jobGeo: 'Worldwide', jobIndustry: 'Writing' }).skills, [])
})

test('cursor pagination is bounded, stable and validates every response', async () => {
  let calls = 0
  const result = await collectJobs(source, async url => {
    calls++
    if (calls === 1) return { text: JSON.stringify({ jobs: [raw], nextCursor: 'page-two', totalCount: 2 }) }
    assert.equal(new URL(url).searchParams.get('cursor'), 'page-two')
    return { text: JSON.stringify({ jobs: [{ ...raw, guid: 'two', applicationLink: 'https://himalayas.app/companies/example/jobs/two' }], totalCount: 2 }) }
  })
  assert.equal(result.items.length, 2)
  assert.equal(result.complete, true)
  assert.equal(calls, 2)
  await assert.rejects(() => collectJobs(source, async () => ({ text: '<html>challenge</html>' })), /JSON/)
  await assert.rejects(() => collectJobs(source, async () => ({ text: JSON.stringify({ jobs: [raw], nextCursor: 'same' }) })), /游标/)
})

test('successful upserts deduplicate IDs, failures preserve snapshots and lastSuccess', () => {
  const store = new Store(':memory:', [source])
  const time = new Date(now).toISOString()
  store.succeed(source, { items: [job, job], complete: false }, time)
  assert.equal(store.snapshot(now).stats.jobs, 1)
  store.fail(store.source(source.id), new SourceError('rate limited', 'limited', now + 10 * 3600000), time)
  assert.equal(store.source(source.id).lastSuccess, time)
  assert.equal(store.snapshot(now).items[0].availability, 'stale')
  assert.equal(Date.parse(store.source(source.id).nextRun), now + 10 * 3600000)
  store.close()
})

test('partial snapshots do not remove unseen jobs; full snapshots and explicit expiry do', () => {
  const store = new Store(':memory:', [source])
  const time = new Date(now).toISOString()
  const second = { ...job, id: 'himalayas-two', originalId: 'two', source: { ...job.source, url: 'https://himalayas.app/companies/example/jobs/two' } }
  store.succeed(source, { items: [job, second], complete: false }, time)
  store.succeed(source, { items: [job], complete: false }, time)
  assert.equal(store.snapshot(now).stats.jobs, 2)
  store.succeed(source, { items: [job], complete: true }, time)
  assert.equal(store.snapshot(now).stats.jobs, 1)
  assert.equal(store.snapshot(now).archived.length, 1)
  assert.equal(store.snapshot(now + 2 * 86400000).stats.jobs, 0)
  store.close()
})

test('content changes have stable changedAt while successful checks advance fetchedAt', () => {
  const store = new Store(':memory:', [source])
  const first = new Date(now).toISOString()
  const next = new Date(now + 60000).toISOString()
  store.succeed(source, { items: [job], complete: false }, first)
  store.succeed(source, { items: [job], complete: false }, next)
  assert.equal(store.snapshot(now).items[0].changedAt, first)
  assert.equal(store.snapshot(now).items[0].fetchedAt, next)
  const updated = { ...job, description: 'Updated content' }
  assert.notEqual(contentHash(updated), contentHash(job))
  store.succeed(source, { items: [updated], complete: false }, next)
  assert.equal(store.snapshot(now).items[0].changedAt, next)
  store.close()
})

test('scheduler respects durable deadlines, does not overlap, and automatically executes due work', async () => {
  const store = new Store(':memory:', [source])
  let time = now
  let calls = 0
  let release
  const wait = new Promise(resolve => { release = resolve })
  const scheduler = new Scheduler(store, [], { clock: () => time, collectFeed: async () => { calls++; await wait; return { items: [job], complete: false } } })
  const running = scheduler.run(source.id)
  assert.equal(await scheduler.run(source.id), false)
  release()
  await running
  assert.equal(calls, 1)
  await scheduler.tick()
  assert.equal(calls, 1)
  time += source.intervalMs
  await scheduler.tick()
  assert.equal(calls, 2)
  const nextRun = store.source(source.id).nextRun
  store.recover()
  assert.equal(store.source(source.id).nextRun, nextRun)
  await scheduler.stop()
  store.close()
})

test('official page collection honors robots and rejects login pages', async () => {
  const platform = { url: 'https://fixture.example.com/allowed' }
  let calls = 0
  const fetcher = async url => {
    calls++
    if (url.endsWith('robots.txt')) return { headers: new Headers({ 'content-type': 'text/plain' }), text: 'User-agent: *\nDisallow: /private' }
    return { status: 200, url, headers: new Headers({ 'content-type': 'text/html', etag: 'v1' }), text: '<title>Official creator program</title><meta name="description" content="Create useful products">' }
  }
  const result = await collectPlatform(platform, {}, fetcher)
  assert.equal(result.metadata.title, 'Official creator program')
  assert.equal(result.cache.etag, 'v1')
  assert.equal(calls, 2)
  await assert.rejects(() => collectPlatform({ url: 'https://fixture.example.com/private' }, {}, fetcher), /robots/)
  await assert.rejects(() => collectPlatform(platform, {}, async url => ({ status: 200, url, headers: new Headers({ 'content-type': 'text/html' }), text: '<title>Just a moment...</title>' })), /验证/)
})
