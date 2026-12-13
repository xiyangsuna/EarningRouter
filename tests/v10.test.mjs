import assert from 'node:assert/strict'
import test from 'node:test'
import { FAILURE_ZONE_OUTCOMES, decodeFilters, encodeFilters, defaultFilters, matchesOutcomeFilter, matchesPreset, sanitizeFilters } from '../src/filters.ts'
import { authorTimeline, deriveEvidence, deriveOutcome, extractGrowthChannels, parseMonthlyRevenueUSD, projectEvidence, revenueBandOf, weeklyTop10 } from '../src/evidence.ts'
import { createSubmission, fetchOembed, oembedEndpoint, parseSubmissions, serializeSubmissionPackage, submissionPackageMarkdown } from '../src/submissions.ts'

test('v0.10 收入证据三档：TrustMRR 同步才算已验证', () => {
  assert.equal(deriveEvidence('后续 TrustMRR 同步 $8,338 MRR（2026-11-02）').tier, 'verified')
  assert.equal(deriveEvidence('个人 MRR 刚超 $6,000（作者自述，TrustMRR 公开合计约 $7,388 可部分对照）').tier, 'verified')
  assert.equal(deriveEvidence('MRR $17,680（帖中引TrustMRR过期快照，转述）').tier, 'unverified')
  assert.equal(deriveEvidence('$10,139.25 MRR（作者自述截图）').tier, 'author-claimed')
  assert.equal(deriveEvidence('示例单品利润率 15%（测算示例非真实店铺）').tier, 'unverified')
  assert.equal(deriveEvidence(null).tier, 'unverified')
  // 只提 Stripe 做收款工具不算验证
  assert.notEqual(deriveEvidence('用 Stripe 收款，MRR $500（作者自述）').tier, 'verified')
})

test('v0.10 收入区间保守解析：MRR 的 M 不误读为百万', () => {
  assert.equal(parseMonthlyRevenueUSD('$87,000 MRR（作者自述）').value, 87000)
  assert.equal(revenueBandOf(parseMonthlyRevenueUSD('$462 MRR').value), 'lt1k')
  assert.equal(revenueBandOf(parseMonthlyRevenueUSD('$3,263/月（作者自述）').value), '1k-10k')
  assert.equal(revenueBandOf(parseMonthlyRevenueUSD('ARR $250,772（作者自述）').value), 'gt10k')
  assert.equal(revenueBandOf(parseMonthlyRevenueUSD('作者自述月总收入 985.58 元').value), 'lt1k')
  assert.equal(revenueBandOf(parseMonthlyRevenueUSD('零收入（作者自述）').value), 'zero')
  // 不折算口径归未知
  for (const claim of ['约 $3M 累计收入（作者自述）', '48 小时毛收入 $356,000+（作者自述截图）',
    '月入10万为预期话术非实绩', '81 MRR（币种未注明，作者自述）',
    '常见成交 8-25 美元/小时（作者转述官方数据）', '人民币42,238元/首49天（作者自述）']) {
    assert.equal(parseMonthlyRevenueUSD(claim).value, null, claim)
    assert.equal(revenueBandOf(parseMonthlyRevenueUSD(claim).value), 'unknown', claim)
  }
})

test('v0.10 增长渠道与失败识别', () => {
  const channels = extractGrowthChannels('靠 SEO 和 Reddit 社区获客，Product Hunt 发布后上 Hacker News 首页')
  assert.ok(channels.includes('SEO') && channels.includes('Reddit') && channels.includes('Product Hunt'))
  assert.equal(deriveOutcome('六个月十个应用零收入', '收入为零', '零收入（作者自述）'), 'zero-revenue')
  assert.equal(deriveOutcome('产品关闭复盘', 'shut down 了', null), 'failure')
  assert.equal(deriveOutcome('从 $0 到 $10k/月复盘', '年度复盘', '$10k/月（作者自述）'), 'retrospective')
  assert.equal(deriveOutcome('AI 工具月入过万', '分享做法', '$10k MRR'), null)
})

test('v0.10 筛选 URL 往返：证据/区间/渠道/结果/作者/周刊', () => {
  const state = { ...defaultFilters, view: 'weekly', evidence: 'verified', band: '1k-10k', channel: 'SEO', outcome: 'zero-revenue', author: '@levelsio' }
  const encoded = encodeFilters(state)
  const decoded = decodeFilters(encoded)
  assert.equal(decoded.view, 'weekly')
  assert.equal(decoded.evidence, 'verified')
  assert.equal(decoded.band, '1k-10k')
  assert.equal(decoded.channel, 'SEO')
  assert.equal(decoded.outcome, 'zero-revenue')
  assert.equal(decoded.author, '@levelsio')
  assert.equal(decodeFilters('?evidence=hacked&band=rich&pform=博客').evidence, 'all')
  assert.equal(decodeFilters('?pform=博客').pform, '博客')
})

test('v0.10 失败专区聚合：failure-zone 覆盖三类，徽标与列表同口径', () => {
  assert.deepEqual([...FAILURE_ZONE_OUTCOMES], ['failure', 'zero-revenue', 'retrospective'])
  // 专区列表 = 三类之和（旧 bug：徽标数 failure+zero=3，入口只筛 zero-revenue 显示 2）
  const outcomes = ['failure', 'zero-revenue', 'zero-revenue', 'retrospective', null, undefined]
  const badge = outcomes.filter(o => matchesOutcomeFilter(o, 'failure-zone')).length
  assert.equal(badge, 4)
  assert.equal(outcomes.filter(o => matchesOutcomeFilter(o, 'zero-revenue')).length, 2)
  assert.equal(matchesOutcomeFilter(null, 'failure-zone'), false)
  assert.equal(matchesOutcomeFilter('failure', 'all'), true)
  // URL 可分享 + 预设清洗往返
  assert.equal(decodeFilters('?outcome=failure-zone').outcome, 'failure-zone')
  assert.match(encodeFilters({ ...defaultFilters, outcome: 'failure-zone' }), /outcome=failure-zone/)
  assert.equal(sanitizeFilters({ outcome: 'failure-zone' }).outcome, 'failure-zone')
  assert.equal(decodeFilters('?outcome=hacked').outcome, 'all')
  // 预设匹配同样走聚合口径
  const base = { kind: 'project', category: 'all', mode: 'all', budget: 'all', regions: [], difficulty: 'all', title: 'x', skills: [] }
  const filters = { ...defaultFilters, outcome: 'failure-zone' }
  for (const outcomeType of FAILURE_ZONE_OUTCOMES) assert.equal(matchesPreset({ ...base, outcomeType }, filters), true, outcomeType)
  assert.equal(matchesPreset({ ...base, outcomeType: null }, filters), false)
})

const card = (id, author, platform, publishedAt, extra = {}) => ({
  id, kind: 'project', title: id, author, projectPlatform: platform, platform,
  publishedAt, moneyKeywords: ['搞钱'], revenueClaim: '$5,000 MRR（作者自述）',
  description: '', detail: { infoLevel: 'deep' }, source: { name: platform, url: `https://example.com/${id}` },
  ...extra,
})

test('v0.10 作者时间线与持续更新标记', () => {
  const now = Date.parse('2026-12-13T00:00:00Z')
  const items = [
    card('a', '@levelsio', 'X', '2026-12-01T00:00:00Z'),
    card('b', '@levelsio', 'X', '2025-03-11T00:00:00Z'),
    card('c', '@other', 'X', '2026-12-10T00:00:00Z'),
  ]
  const timeline = authorTimeline(items, 'levelsio', now)
  assert.equal(timeline.items.length, 2)
  assert.equal(timeline.items[0].id, 'a')
  assert.equal(timeline.active, true)
  assert.equal(authorTimeline(items, '@other', now).active, true)
  assert.equal(authorTimeline([card('x', '@old', 'X', '2024-01-01T00:00:00Z')], '@old', now).active, false)
})

test('v0.10 周刊 Top10：同作者 1 条同平台最多 2 条', () => {
  const now = Date.parse('2026-12-13T00:00:00Z')
  const items = [
    ...Array.from({ length: 6 }, (_, i) => card(`x${i}`, `@a${i}`, 'X', '2026-12-12T00:00:00Z')),
    card('dup', '@a0', '知乎', '2026-12-12T00:00:00Z'),
    card('z1', '@z1', '知乎', '2026-12-11T00:00:00Z'),
    card('fail', '@f1', '博客', '2026-12-03T00:00:00Z', { revenueClaim: '零收入（作者自述）', outcomeType: 'zero-revenue' }),
  ]
  const top = weeklyTop10(items, 10, now)
  assert.ok(top.filter(item => item.projectPlatform === 'X').length <= 2)
  assert.equal(top.filter(item => item.author === '@a0').length, 1)
  assert.ok(top.some(item => item.id === 'fail'))
})

test('v0.10 投稿队列与 oEmbed 降级', async () => {
  const submission = createSubmission({ url: 'https://x.com/someone/status/123', title: '搞钱帖' })
  assert.equal(submission.platform, 'X')
  assert.equal(submission.status, 'pending')
  assert.throws(() => createSubmission({ url: 'not a url' }))
  assert.match(oembedEndpoint('https://x.com/a/status/1'), /publish\.twitter\.com\/oembed/)
  assert.equal(oembedEndpoint('https://www.xiaohongshu.com/explore/abc'), null)
  const ok = await fetchOembed('https://x.com/a/status/1', async () => ({
    ok: true, json: async () => ({ author_name: '@a', html: '<blockquote><p>hello money</p></blockquote>' }),
  }))
  assert.equal(ok.author, '@a')
  const failed = await fetchOembed('https://x.com/a/status/1', async () => { throw new Error('cors') })
  assert.equal(failed, null)
  const parsed = parseSubmissions([submission, { url: 'bad' }, submission])
  assert.equal(parsed.length, 1)
  assert.match(serializeSubmissionPackage(parsed), /earningrouter-submissions/)
  assert.match(submissionPackageMarkdown(parsed), /待审清单/)
})

test('v0.10 projectEvidence 优先后端字段、缺失时推导', () => {
  const backend = projectEvidence(card('b', '@a', 'X', null, { revenueEvidence: 'verified', revenueBand: 'gt10k', growthChannels: ['SEO'], outcomeType: null }))
  assert.equal(backend.tier, 'verified')
  assert.equal(backend.band, 'gt10k')
  const derived = projectEvidence(card('d', '@a', 'X', null))
  assert.equal(derived.tier, 'author-claimed')
  assert.equal(derived.band, '1k-10k')
})
