import test from 'node:test'
import assert from 'node:assert/strict'
import { collectJobs, normalizeJob, parseWwrRss } from '../server/connectors.mjs'
import { assessRisk, dedupeJobs, extractSkills, normalizeSalary, parseSalaryText, sourceHealth } from '../server/enrich.mjs'
import { mergeShards, mergeStaticDetails, splitStaticCatalog, trimCatalogForStatic } from '../scripts/build-data.mjs'
import { loadDetails, loadShardItems, mergeDetails, mergeShardItems, normalizeCatalog } from '../src/catalog.ts'
import { emptyProfile, scoreOpportunity } from '../src/match.ts'
import { canonicalSkill, highlightParts, hotSkills, parseRecentSearches, pushRecentSearch, similarItems } from '../src/insights.ts'
import { buildWeeklyReport } from '../src/tracking.ts'

test('new sources normalize with field mapping (fixed samples, no network)', () => {
  const remotive = normalizeJob('remotive', {
    id: 1, url: 'https://remotive.com/remote-jobs/x-1', title: 'React Developer',
    company_name: 'Acme', category: 'Software Development', tags: ['reactjs'],
    job_type: 'full_time', publication_date: '2026-12-11T00:00:00',
    candidate_required_location: 'Worldwide', salary: '$14 - $20/hour',
    description: '<p>Build React apps with TypeScript.</p>',
  })
  assert.equal(remotive.company, 'Acme')
  assert.deepEqual(remotive.regions, ['global'])
  assert.equal(remotive.salary.currency, 'USD')
  assert.ok(remotive.skills.includes('React'))
  assert.ok(remotive.salaryNorm.maxMonthlyCNY > 20000)

  const arbeitnow = normalizeJob('arbeitnow', {
    slug: 'dev-1', company_name: 'Berlin GmbH', title: 'Python Developer',
    description: '<p>Python APIs</p>', remote: true,
    url: 'https://www.arbeitnow.com/jobs/companies/berlin/dev-1',
    tags: ['Python'], job_types: ['full_time'], location: 'Berlin', created_at: 1797071458,
  })
  assert.equal(arbeitnow.mode, 'online')
  assert.deepEqual(arbeitnow.regions, ['EU'])
  assert.ok(arbeitnow.publishedAt)

  const rows = parseWwrRss(`<rss><channel><item>
    <title>Acme Inc: Senior Designer</title><region>Anywhere in the World</region>
    <category>Design</category><type>Full-Time</type><skills>UI/UX, Figma</skills>
    <description>&lt;p&gt;Design products&lt;/p&gt;</description>
    <pubDate>Wed, 09 Dec 2026 15:54:32 +0000</pubDate>
    <guid>https://weworkremotely.com/remote-jobs/acme-designer</guid>
    <link>https://weworkremotely.com/remote-jobs/acme-designer?utm_source=rss</link>
  </item></channel></rss>`)
  assert.equal(rows.length, 1)
  const wwr = normalizeJob('weworkremotely', rows[0])
  assert.equal(wwr.company, 'Acme Inc')
  assert.equal(wwr.title, 'Senior Designer')
  assert.deepEqual(wwr.regions, ['global'])

  const v2ex = normalizeJob('v2ex', {
    id: 42, title: '[远程] 招前端工程师 15-25k', url: 'https://www.v2ex.com/t/42',
    created: 1797058603, deleted: 0,
    content: '负责 Vue3/React 前端开发，月薪 15-25k，远程办公。',
    member: { username: 'poster' },
  })
  assert.match(v2ex.company, /V2EX 发布者/)
  assert.deepEqual(v2ex.regions, ['CN'])
  assert.equal(v2ex.salary.currency, 'CNY')
  assert.equal(v2ex.salaryNorm.maxMonthlyCNY, 25000)
  assert.ok(v2ex.skills.includes('React') || v2ex.skills.includes('Vue'))
  // Unverifiable poster is a medium risk signal, not silently trusted.
  assert.equal(v2ex.riskAssessment.level, 'medium')
  assert.equal(normalizeJob('v2ex', { id: 1, title: 'x', url: 'https://www.v2ex.com/t/1', deleted: 1, member: { username: 'a' } }), null)
})

test('collectJobs handles new feed shapes and caps', async () => {
  const remotive = await collectJobs(
    { id: 'remotive', url: 'https://remotive.com/api/remote-jobs' },
    async () => ({ text: JSON.stringify({ 'job-count': 1, jobs: [{ id: 1, url: 'https://remotive.com/remote-jobs/a-1', title: 'Dev', company_name: 'A', candidate_required_location: 'USA', description: 'x'.repeat(200) }] }) }),
  )
  assert.equal(remotive.items.length, 1)
  assert.equal(remotive.totalAvailable, 1)
  const arbeitnow = await collectJobs(
    { id: 'arbeitnow', url: 'https://www.arbeitnow.com/api/job-board-api' },
    async () => ({ text: JSON.stringify({ data: [{ slug: 'a', company_name: 'B', title: 'Dev', description: 'y'.repeat(200), remote: false, url: 'https://www.arbeitnow.com/jobs/a', tags: [], job_types: [], location: 'Berlin', created_at: 1797071458 }] }) }),
  )
  assert.equal(arbeitnow.complete, false) // first page only, partial coverage
  await assert.rejects(
    () => collectJobs({ id: 'weworkremotely', url: 'https://weworkremotely.com/remote-jobs.rss' }, async () => ({ text: '<html>challenge</html>' })),
    /RSS/,
  )
})

test('salary normalization keeps unknowns unknown and labels FX assumptions', () => {
  assert.equal(normalizeSalary({ min: 1000, max: 2000, currency: '', period: '' }), null)
  assert.equal(normalizeSalary({ min: null, max: null, currency: 'USD', period: 'annual' }), null)
  const annual = normalizeSalary({ min: 120000, max: 120000, currency: 'USD', period: 'yearly' })
  assert.equal(annual.minMonthlyCNY, 72000)
  assert.match(annual.note, /固定参考汇率/)
  assert.deepEqual(parseSalaryText('$14 - $20/hour'), { min: 14, max: 20, currency: 'USD', period: 'hourly', raw: '$14 - $20/hour' })
  assert.equal(parseSalaryText('competitive salary'), null)
  assert.equal(parseSalaryText('15-25k'), null) // bare k needs explicit opt-in
  assert.equal(parseSalaryText('15-25k', { assumeCnyMonthly: true }).max, 25000)
})

test('skill extraction canonicalizes synonyms', () => {
  const skills = extractSkills('Senior ReactJS engineer, Node.js APIs, 前端开发', ['react.js'])
  assert.ok(skills.includes('React'))
  assert.ok(skills.includes('Node'))
  assert.ok(skills.includes('编程'))
  assert.equal(canonicalSkill('ReactJS'), 'React')
  assert.equal(canonicalSkill('前端'), '编程')
})

test('anti-scam assessment flags signals without flagging normal jobs', () => {
  const normal = assessRisk({
    kind: 'job', title: 'Software Engineer', company: 'Acme Inc',
    description: 'We are hiring an engineer to build web products. '.repeat(10),
    salaryNorm: { maxMonthlyCNY: 60000 },
  })
  assert.equal(normal.level, 'low')
  const scam = assessRisk({
    kind: 'job', title: '轻松日入过千', company: '',
    description: '先交押金和培训费，代收转账，保证收益，加微信详聊。',
    salaryNorm: null,
  })
  assert.equal(scam.level, 'high')
  assert.ok(scam.reasons.length >= 3)
})

test('cross-source dedupe merges same company+title and keeps all links', () => {
  const base = { kind: 'job', company: 'Acme Inc', title: 'Senior React Developer', skills: ['React'], publishedAt: '2026-12-10T00:00:00Z' }
  const { items, removed } = dedupeJobs([
    { ...base, id: 'a-1', sourceId: 'himalayas', platform: 'Himalayas', description: 'short', source: { name: 'Himalayas', url: 'https://himalayas.app/jobs/1' } },
    { ...base, id: 'b-1', sourceId: 'remotive', platform: 'Remotive', description: 'much longer description '.repeat(20), source: { name: 'Remotive', url: 'https://remotive.com/remote-jobs/1' }, publishedAt: '2026-12-11T00:00:00Z' },
    { ...base, id: 'c-1', title: 'Product Designer', sourceId: 'jobicy', platform: 'Jobicy', description: 'design', source: { name: 'Jobicy', url: 'https://jobicy.com/jobs/1' } },
    { id: 'platform-upwork', kind: 'platform', title: 'Upwork' },
  ])
  assert.equal(removed, 1)
  assert.equal(items.length, 3)
  const merged = items.find(item => item.alsoSources)
  assert.equal(merged.id, 'b-1') // richest record wins
  assert.equal(merged.alsoSources[0].name, 'Himalayas')
  assert.equal(merged.publishedAt, '2026-12-11T00:00:00Z')
})

test('source health reflects status and recency', () => {
  const now = Date.parse('2026-12-12T12:00:00Z')
  assert.equal(sourceHealth({ status: 'ready', lastSuccess: '2026-12-12T11:00:00Z', count: 100, complete: true }, now).label, '健康')
  assert.equal(sourceHealth({ status: 'disabled', disabled: '受限' }, now).label, '未启用')
  assert.ok(sourceHealth({ status: 'blocked', lastSuccess: null, count: 0 }, now).score < 30)
})

test('static split keeps index light and details merge back losslessly', async () => {
  const full = trimCatalogForStatic({
    items: [
      { id: 'job-1', sourceId: 'remotive', kind: 'job', title: 'A', description: '长'.repeat(900), steps: ['s1'], settlement: 'x', riskNote: 'y' },
      { id: 'platform-upwork', sourceId: 'platform-upwork', kind: 'platform', title: 'Upwork', description: '短' },
    ],
    archived: [], sources: [], runs: [], generatedAt: '2026-12-12T00:00:00.000Z',
    stats: { jobs: 1, platforms: 1, connectedFeeds: 1, feedTotal: 7, checkedPlatforms: 0 },
  })
  const { index, details, shards, detailShards } = splitStaticCatalog(full)
  // v0.17: index head carries platforms (+ top projects); jobs live in shards.
  assert.equal('description' in index.items[0], false)
  assert.ok(index.items[0].descriptionExcerpt.length <= 200)
  assert.equal(details.details['job-1'].steps[0], 's1')
  assert.ok(JSON.stringify(index).length < JSON.stringify(full).length)
  assert.equal(index.shards[0].file, 'shards/job-0.json')
  assert.equal(shards['shards/job-0.json'].items[0].id, 'job-1')
  assert.equal('description' in shards['shards/job-0.json'].items[0], false)
  assert.ok(shards['shards/job-0.json'].items[0].descriptionExcerpt.length <= 120)
  const bucket = Object.values(detailShards).find(payload => payload.details['job-1'])
  assert.equal(bucket.details['job-1'].settlement, 'x')
  const restored = mergeStaticDetails(mergeShards(index, Object.values(shards)), details)
  assert.equal(restored.items.find(item => item.id === 'job-1').description.length, 900)

  // Frontend: normalize fills defaults, shard + detail merges restore full text.
  const catalog = normalizeCatalog(index, 'static')
  assert.equal(catalog.items[0].description, index.items[0].descriptionExcerpt)
  assert.deepEqual(catalog.items[0].steps, [])
  const withShard = mergeShardItems(catalog, 'job', await loadShardItems(
    async url => ({ ok: true, status: 200, json: async () => shards[url.replace('./', '')] }),
    index.shards[0],
  ))
  const merged = mergeDetails(withShard, details)
  assert.equal(merged.items.find(item => item.id === 'job-1').description.length, 900)
  const loaded = await loadDetails(async url => {
    assert.equal(url, './details.json')
    return { ok: true, status: 200, json: async () => details }
  })
  assert.equal(loaded.details['job-1'].settlement, 'x')
})

test('match uses synonyms, timezone and job salary comparison', () => {
  const profile = { ...emptyProfile, skills: ['ReactJS'], region: 'CN', budget: 'zero' }
  const item = {
    title: 'Frontend Engineer', description: '', platform: 'Himalayas', mode: 'online',
    budget: 'unknown', regions: ['global'], difficulty: '未知', skills: ['React'],
    risk: '中等', kind: 'job', timezoneText: '来源 UTC 时区：-8, -5',
    salaryNorm: { minMonthlyCNY: 50000, maxMonthlyCNY: 70000 },
  }
  const result = scoreOpportunity(profile, item)
  assert.ok(result.reasons.some(reason => reason.includes('技能命中')))
  assert.ok(result.reasons.some(reason => reason.includes('¥70,000')))
  assert.ok(result.warnings.some(warning => warning.includes('时差较大')))
})

test('insights: similar, hot skills, highlight, recent searches', () => {
  const pool = [
    { id: 'a', category: 'digital', skills: ['React', 'TypeScript'], kind: 'job' },
    { id: 'b', category: 'digital', skills: ['ReactJS'], kind: 'job' },
    { id: 'c', category: 'content', skills: ['写作'], kind: 'job' },
  ]
  assert.equal(similarItems(pool[0], pool)[0].id, 'b')
  assert.equal(hotSkills(pool)[0].skill, 'React')
  assert.deepEqual(highlightParts('React Developer', 'react'), [
    { text: 'React', hit: true }, { text: ' Developer', hit: false },
  ])
  assert.deepEqual(parseRecentSearches([' 设计 ', '设计', 42, '']), ['设计'])
  assert.deepEqual(pushRecentSearch(['设计'], 'React'), ['React', '设计'])
  assert.deepEqual(pushRecentSearch(['React'], 'x'), ['React'])
})

test('weekly report groups by status with next step and notes', () => {
  const report = buildWeeklyReport(
    [{ id: 'job-1', title: '前端工程师', platform: 'V2EX 酷工作', steps: ['看原帖', '投递'], source: { url: 'https://www.v2ex.com/t/1' } }],
    { 'job-1': { status: 'preparing', note: '已准备简历', stepsDone: [true, false], updatedAt: null } },
    new Date('2026-12-12T00:00:00Z'),
  )
  assert.match(report, /跟进周报/)
  assert.match(report, /准备中（1）/)
  assert.match(report, /下一步：投递/)
  assert.match(report, /已准备简历/)
  assert.match(buildWeeklyReport([], {}), /还没有收藏/)
})
