import test from 'node:test'
import assert from 'node:assert/strict'
import { emptyProfile, isProfileFilled, parseProfile, sanitizeSkills, scoreOpportunity } from '../src/match.ts'
import { estimateBreakEven, formatPayback } from '../src/calculator.ts'
import { entryFor, nextStepIndex, parseTracking, stepProgress } from '../src/tracking.ts'
import { decodeFilters, encodeFilters, parsePresets, sanitizeFilters, FILTER_CATEGORIES } from '../src/filters.ts'
import { freshnessOf, isStaleOrExpired } from '../src/freshness.ts'
import { parseImport, serializeExport } from '../src/favorites.ts'
import { categories } from '../src/data.ts'
import { collectJobs, normalizeJob } from '../server/connectors.mjs'
import { healthPayload } from '../server/health.mjs'

const item = {
  title: '平面设计接单', subtitle: '为客户做品牌设计', description: '需要平面设计与文案能力',
  platform: 'Fiverr', mode: 'online', budget: 'low', regions: ['global'],
  difficulty: '入门', skills: ['平面设计'], risk: '中等',
}

test('empty profile yields no fake match score', () => {
  assert.equal(isProfileFilled(emptyProfile), false)
  assert.equal(scoreOpportunity(emptyProfile, item), null)
})

test('match score explains hits and mismatches in plain language', () => {
  const profile = { skills: ['平面设计'], region: 'CN', budget: 'low', weeklyHours: 10, modePreference: 'online', riskPreference: 'medium' }
  const result = scoreOpportunity(profile, item)
  assert.ok(result.score >= 90, String(result.score))
  assert.ok(result.reasons.some(reason => reason.includes('技能命中')))
  assert.ok(result.reasons.some(reason => reason.includes('预算')))
  const mismatch = scoreOpportunity(
    { skills: ['餐饮'], region: 'CN', budget: 'zero', weeklyHours: 1, modePreference: 'offline', riskPreference: 'low' },
    { ...item, budget: 'high', regions: ['NA'], risk: '较高', difficulty: '专业' },
  )
  assert.ok(mismatch.score < 30, String(mismatch.score))
  assert.ok(mismatch.warnings.length >= 4)
  assert.ok(mismatch.warnings.some(warning => warning.includes('地区')))
})

test('partial profile is renormalized, expired items are demoted', () => {
  const onlyBudget = { ...emptyProfile, budget: 'low' }
  assert.equal(scoreOpportunity(onlyBudget, item).score, 100)
  const expired = scoreOpportunity(onlyBudget, { ...item, availability: 'expired' })
  assert.equal(expired.score, 50)
  assert.ok(expired.warnings.some(warning => warning.includes('过期')))
})

test('profile parsing sanitizes untrusted storage values', () => {
  const profile = parseProfile({ skills: [' 设计 ', '设计', 42, ''], region: 'XX', budget: 'low', weeklyHours: 999, modePreference: 'both', riskPreference: 'low' })
  assert.deepEqual(profile.skills, ['设计'])
  assert.equal(profile.region, '')
  assert.equal(profile.weeklyHours, 80)
  assert.equal(profile.modePreference, 'any')
  assert.deepEqual(parseProfile('garbage'), { ...emptyProfile, skills: [] })
  assert.equal(sanitizeSkills(Array.from({ length: 30 }, (_, i) => `技能${i}`)).length, 20)
})

test('break-even scenarios are arithmetic on user assumptions', () => {
  const result = estimateBreakEven({ startupCost: 1000, monthlyHours: 40, pricePerUnit: 200, unitsPerMonth: 10, monthlyCost: 500 })
  assert.equal(result.valid, true)
  const [conservative, base, optimistic] = result.scenarios
  assert.equal(base.monthlyNet, 1500)
  assert.equal(base.hourlyRate, 37.5)
  assert.ok(conservative.paybackMonths > base.paybackMonths)
  assert.ok(optimistic.paybackMonths < base.paybackMonths)
  const never = estimateBreakEven({ startupCost: 1000, monthlyHours: 10, pricePerUnit: 10, unitsPerMonth: 1, monthlyCost: 500 })
  assert.equal(never.scenarios[1].paybackMonths, null)
  assert.match(formatPayback(null), /无法回本/)
  assert.equal(estimateBreakEven({ startupCost: 0, monthlyHours: 0, pricePerUnit: 0, unitsPerMonth: 0, monthlyCost: 0 }).scenarios[0].paybackMonths, 0)
  const invalid = estimateBreakEven({ startupCost: -1, monthlyHours: NaN, pricePerUnit: 1, unitsPerMonth: 1, monthlyCost: 0 })
  assert.equal(invalid.valid, false)
  assert.equal(invalid.errors.length, 2)
})

test('tracking entries sanitize status, notes and step progress', () => {
  const tracking = parseTracking({
    'a-1': { status: 'applied', note: '已投递', stepsDone: [true, false, 'yes'] },
    'BAD ID': { status: 'applied', topic: 'all', employment: 'all', level: 'all', pcat: 'all', pform: 'all', money: false, evidence: 'all', band: 'all', channel: 'all', outcome: 'all', author: '', dchan: 'all', dcat: 'all', aisec: 'all' },
    'b-2': { status: 'nope', note: 42, stepsDone: 'x' },
  })
  assert.deepEqual(Object.keys(tracking).sort(), ['a-1', 'b-2'])
  assert.equal(tracking['b-2'].status, 'interested')
  assert.equal(tracking['b-2'].note, '')
  assert.deepEqual(stepProgress(entryFor(tracking, 'a-1'), 4), { done: 1, total: 4, percent: 25 })
  assert.equal(nextStepIndex(entryFor(tracking, 'a-1'), 4), 1)
  assert.equal(nextStepIndex({ status: 'applied', note: '', stepsDone: [true, true], updatedAt: null }, 2), -1)
})

test('filters round-trip through the URL and reject unknown values', () => {
  const state = { view: 'saved', kind: 'job', category: 'freelance', mode: 'online', budget: 'low', region: 'CN', difficulty: '入门', source: 'remoteok', query: '设计', sort: 'match', hideStale: true, status: 'applied', topic: 'all', employment: 'all', level: 'all', pcat: 'all', pform: 'all', money: false, evidence: 'all', band: 'all', channel: 'all', outcome: 'all', author: '', dchan: 'all', dcat: 'all', aisec: 'all' }
  assert.deepEqual(decodeFilters(encodeFilters(state)), state)
  assert.equal(encodeFilters({ view: 'explore', kind: 'project', category: 'all', mode: 'all', budget: 'all', region: 'all', difficulty: 'all', source: 'all', query: '', sort: 'featured', hideStale: false, status: 'all' }), '')
  const dirty = decodeFilters('?view=evil&kind=job&cat=../etc&src=UPPER&q=' + 'x'.repeat(200))
  assert.equal(dirty.view, 'explore')
  assert.equal(dirty.category, 'all')
  assert.equal(dirty.source, 'all')
  assert.equal(dirty.query.length, 100)
  assert.deepEqual(FILTER_CATEGORIES, categories.map(cat => cat.id))
})

test('presets validate names and filter payloads', () => {
  const presets = parsePresets([
    { name: '零成本线上', filters: { kind: 'reference', budget: 'zero', mode: 'online' } },
    { name: '零成本线上', filters: {} },
    { name: '', filters: {} },
    'garbage',
  ])
  assert.equal(presets.length, 1)
  assert.equal(presets[0].filters.budget, 'zero')
  assert.equal(sanitizeFilters(null).view, 'explore')
})

test('freshness badges only apply to current job listings', () => {
  const now = Date.parse('2026-12-12T12:00:00Z')
  const job = { kind: 'job', publishedAt: '2026-12-12T08:00:00Z', changedAt: null }
  assert.equal(freshnessOf(job, now - 86400000, now), 'new')
  assert.equal(freshnessOf(job, null, now), 'new')
  assert.equal(freshnessOf({ ...job, publishedAt: '2026-11-01T00:00:00Z', changedAt: '2026-12-11T00:00:00Z' }, null, now), 'updated')
  assert.equal(freshnessOf({ ...job, kind: 'platform' }, null, now), null)
  assert.equal(freshnessOf({ ...job, availability: 'expired' }, null, now), null)
  assert.equal(freshnessOf({ kind: 'job', publishedAt: 'not-a-date' }, null, now), null)
  assert.equal(isStaleOrExpired({ availability: 'stale' }), true)
  assert.equal(isStaleOrExpired({ availability: 'listed' }), false)
})

test('favorites v2 export carries tracking and v1 files still import', () => {
  const tracking = { 'a-1': { status: 'talking', note: '等回复', stepsDone: [true, true], updatedAt: null } }
  const exported = serializeExport(['a-1', 'b-2'], tracking)
  assert.match(exported, /个人数据/)
  const imported = parseImport(exported)
  assert.deepEqual(imported.ids, ['a-1', 'b-2'])
  assert.equal(imported.tracking['a-1'].status, 'talking')
  assert.equal(imported.tracking['a-1'].note, '等回复')
  const legacy = parseImport('{"app":"EarningRouter","version":1,"favorites":["x-1"]}')
  assert.deepEqual(legacy.ids, ['x-1'])
  assert.equal(legacy.hasTracking, false)
  const dirty = parseImport('[{"id":"ok-1","status":"evil","note":123},{"id":"../etc"}]')
  assert.deepEqual(dirty.ids, ['ok-1'])
  assert.equal(dirty.tracking['ok-1'].status, 'interested')
})

test('job normalization survives out-of-range timestamps', () => {
  const raw = {
    guid: 'bad-time', title: 'Engineer', companyName: 'Example', description: 'Build',
    locationRestrictions: ['Worldwide'], categories: [], applicationLink: 'https://himalayas.app/companies/example/jobs/bad-time',
    pubDate: 1e20, expiryDate: '99999999999999999999', salaryPeriod: { evil: true },
  }
  const normalized = normalizeJob('himalayas', raw)
  assert.ok(normalized)
  assert.equal(normalized.publishedAt, null)
  assert.equal(normalized.expiresAt, null)
  assert.equal(normalized.salary.period, 'annual')
  const micro = normalizeJob('remoteok', { id: 9, position: 'Designer', company: 'Example', url: 'https://remoteok.com/remote-jobs/9', epoch: 1e18 })
  assert.equal(micro.publishedAt, null)
})

test('collectJobs rejects null payloads with a source error, not a crash', async () => {
  const source = { id: 'himalayas', url: 'https://himalayas.app/jobs/api' }
  await assert.rejects(() => collectJobs(source, async () => ({ text: 'null' })), /结构/)
  await assert.rejects(() => collectJobs({ id: 'remoteok', url: 'https://remoteok.com/api' }, async () => ({ text: '{"legal":"x"}' })), /结构/)
})

test('health payload counts blocked sources as limited-or-error', () => {
  const payload = healthPayload({
    stats: { jobs: 0, platforms: 0, connectedFeeds: 0, checkedPlatforms: 0 },
    sources: [{ status: 'blocked' }, { status: 'ready' }, { status: 'pending' }],
  })
  assert.equal(payload.sources.limitedOrError, 1)
  assert.equal(payload.sources.total, 3)
})
