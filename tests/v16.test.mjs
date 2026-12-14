import assert from 'node:assert/strict'
import test from 'node:test'
import {
  contentBasisLabel, fallbackSummary, hasSummary, methodLabel,
  normalizeMethod, normalizeSteps, pickSummaryLines, pickSummarySteps,
  resolveSummary, truncateText,
} from '../src/summary.ts'

function fullItem(overrides = {}) {
  return {
    title: '用 AI 做 Etsy 数字模板月入过万复盘',
    description: '作者分享模板选品与上架流程。',
    platform: 'X',
    projectCategory: '数字产品',
    summaryZh: '作者用 AI 生成可打印模板在 Etsy 售卖，靠长尾搜索获得稳定订单。',
    summaryEn: 'The author sells AI-generated printable templates on Etsy, driven by long-tail search.',
    howToZh: ['选长尾关键词', '批量生成模板', '上架并优化标题'],
    howToEn: 'Pick long-tail keywords\nGenerate templates in bulk\nList and tune titles',
    trackZh: '数字产品 / AI工具变现',
    trackEn: 'Digital products / AI tools',
    insightZh: '长尾搜索比爆款更可持续，但同质化在加速。',
    insightEn: 'Long-tail search beats viral hits, but copycats are closing in.',
    audienceZh: '会基础设计工具、能坚持上新的人',
    audienceEn: 'People with basic design skills who can list consistently',
    riskZh: '平台抽成与侵权投诉风险，收益为作者自述未核验。',
    riskEn: 'Platform fees and IP complaints; revenue is author-reported, unverified.',
    method: 'llm',
    contentBasis: 'fulltext',
    ...overrides,
  }
}

test('v0.16 双语总结解析：扁平字段全量透传，howTo 字符串拆步', () => {
  const resolved = resolveSummary(fullItem())
  assert.equal(resolved.generated, false)
  assert.equal(resolved.hasBilingual, true)
  assert.equal(resolved.method, 'llm')
  assert.equal(resolved.contentBasis, 'fulltext')
  assert.match(resolved.summary.zh, /Etsy/)
  assert.match(resolved.summary.en, /long-tail/)
  assert.deepEqual(resolved.howTo.zh, ['选长尾关键词', '批量生成模板', '上架并优化标题'])
  assert.equal(resolved.howTo.en.length, 3)
  assert.equal(resolved.track.zh, '数字产品 / AI工具变现')
  assert.match(resolved.audience.en, /design skills/)
  assert.match(resolved.risk.zh, /未核验/)
  assert.equal(hasSummary(fullItem()), true)
})

test('v0.16 语言挑选：中文/English/双语与单语回退', () => {
  const pair = { zh: '中文版', en: 'English version' }
  assert.deepEqual(pickSummaryLines(pair, 'zh'), [{ lang: 'zh', text: '中文版' }])
  assert.deepEqual(pickSummaryLines(pair, 'en'), [{ lang: 'en', text: 'English version' }])
  assert.equal(pickSummaryLines(pair, 'both').length, 2)
  // 只有中文时 English 模式回退中文并标明实际语言
  assert.deepEqual(pickSummaryLines({ zh: '只有中文', en: '' }, 'en'), [{ lang: 'zh', text: '只有中文' }])
  assert.deepEqual(pickSummaryLines({ zh: '', en: 'Only English' }, 'zh'), [{ lang: 'en', text: 'Only English' }])
  // 中英相同双语只展示一行；空文本不渲染
  assert.equal(pickSummaryLines({ zh: 'Same', en: 'Same' }, 'both').length, 1)
  assert.deepEqual(pickSummaryLines({ zh: '', en: '' }, 'both'), [])
  const steps = { zh: ['第一步'], en: ['Step one'] }
  assert.equal(pickSummarySteps(steps, 'both').length, 2)
  assert.deepEqual(pickSummarySteps({ zh: ['第一步'], en: [] }, 'en'), [{ lang: 'zh', steps: ['第一步'] }])
  assert.deepEqual(pickSummarySteps({ zh: [], en: [] }, 'zh'), [])
})

test('v0.16 无总结字段：title/description 规则兜底简版并如实标注', () => {
  const item = {
    title: '小红书虚拟资料副业', description: '整理考研资料打包售卖，单价 9.9 元。',
    platform: '小红书', projectCategory: '数字产品', category: 'digital',
    skills: ['资料整理', '文案'], difficulty: '入门', riskNote: '版权风险高，先核验授权。',
    steps: ['核对资料版权', '小规模上架测试'],
  }
  assert.equal(hasSummary(item), false)
  const resolved = resolveSummary(item)
  assert.equal(resolved.generated, true)
  assert.equal(resolved.method, 'rule')
  assert.equal(resolved.contentBasis, 'title-excerpt')
  assert.match(resolved.summary.zh, /考研资料/)
  assert.match(resolved.summary.en, /rule-built/)
  assert.deepEqual(resolved.howTo.zh, ['核对资料版权', '小规模上架测试']) // 复用已有 steps
  assert.equal(resolved.howTo.en.length, 4) // 英文核验动作模板
  assert.equal(resolved.track.zh, '数字产品')
  assert.equal(resolved.track.en, 'Digital products')
  assert.match(resolved.audience.zh, /资料整理/)
  assert.equal(resolved.risk.zh, '版权风险高，先核验授权。') // 复用 riskNote
  assert.match(resolved.insight.zh, /没有已验证的收入证据/)
})

test('v0.16 兜底边界：只有标题、空条目、已验证证据', () => {
  const titleOnly = fallbackSummary({ title: '神秘搞钱帖' })
  assert.equal(titleOnly.contentBasis, 'title')
  assert.match(titleOnly.summary.zh, /神秘搞钱帖/)
  assert.match(titleOnly.summary.zh, /仅按标题/)
  assert.equal(titleOnly.howTo.zh.length, 4)
  const empty = resolveSummary(null)
  assert.equal(empty.generated, true)
  assert.match(empty.summary.zh, /未命名条目/)
  const verified = fallbackSummary({ title: 'T', revenueEvidence: 'verified' })
  assert.match(verified.insight.zh, /证据支撑/)
})

test('v0.16 部分总结：缺失小节留空不凑数，单语标注', () => {
  const resolved = resolveSummary({ title: 'T', summaryZh: '只有中文总结。' })
  assert.equal(resolved.generated, false)
  assert.equal(resolved.hasBilingual, false)
  assert.equal(resolved.summary.en, '')
  assert.deepEqual(resolved.howTo, { zh: [], en: [] })
  assert.equal(resolved.track.zh, '')
  assert.equal(resolved.method, 'unknown') // 后端未标 method 不猜测
  assert.equal(resolved.contentBasis, '')
})

test('v0.16 兼容写法：嵌套 summary 对象与别名字段，扁平优先', () => {
  const nested = resolveSummary({
    title: 'T',
    summary: { zh: '嵌套中文', en: 'Nested English', trackZh: '跨境电商', method: 'rule', contentBasis: 'title' },
  })
  assert.equal(nested.summary.zh, '嵌套中文')
  assert.equal(nested.summary.en, 'Nested English')
  assert.equal(nested.track.zh, '跨境电商')
  assert.equal(nested.method, 'rule')
  const flatWins = resolveSummary({
    title: 'T', summaryZh: '扁平优先', summary: { zh: '嵌套' },
    summaryMethod: 'llm', summaryBasis: 'title-excerpt',
  })
  assert.equal(flatWins.summary.zh, '扁平优先')
  assert.equal(flatWins.method, 'llm')
  assert.equal(flatWins.contentBasis, 'title-excerpt')
  const stringSummary = resolveSummary({ title: 'T', summary: '一句话总结' })
  assert.equal(stringSummary.summary.zh, '一句话总结')
})

test('v0.16 method/contentBasis 标注文案与未知值原样展示', () => {
  assert.equal(normalizeMethod('LLM'), 'llm')
  assert.equal(normalizeMethod('rule'), 'rule')
  assert.equal(normalizeMethod(''), 'unknown')
  assert.equal(methodLabel('rule'), '规则生成')
  assert.equal(methodLabel('llm'), 'LLM 生成')
  assert.equal(methodLabel('llm', 'en'), 'LLM-generated')
  assert.equal(methodLabel('unknown'), '生成方式未标注')
  assert.equal(contentBasisLabel('title'), '仅依据标题')
  assert.equal(contentBasisLabel('title-excerpt'), '依据标题与摘要')
  assert.equal(contentBasisLabel('fulltext'), '依据原文全文')
  assert.equal(contentBasisLabel('fulltext', 'en'), 'Based on the full text')
  assert.equal(contentBasisLabel(''), '依据未标注')
  assert.equal(contentBasisLabel('标题+评论区'), '标题+评论区') // 自定义依据不猜测
})

test('v0.16 工具函数：步骤归一与截断', () => {
  assert.deepEqual(normalizeSteps([' a ', '', 'b']), ['a', 'b'])
  assert.deepEqual(normalizeSteps('1. 第一步；2. 第二步\n- 第三步'), ['第一步', '第二步', '第三步'])
  assert.deepEqual(normalizeSteps(undefined), [])
  assert.equal(truncateText('短文本', 10), '短文本')
  assert.equal(truncateText('一二三四五六', 3), '一二三…')
  const long = fallbackSummary({ title: 'T', description: '长'.repeat(300) })
  assert.ok([...long.summary.zh].length <= 161)
})

// --- v0.17 前端性能与排序校准 -------------------------------------------------
import { createHash } from 'node:crypto'
import { sha256Hex } from '../src/sha256.ts'
import { createDetailLoader, detailBucketForId, loadCatalog, normalizeCatalog, sanitizeShards } from '../src/catalog.ts'
import { platformShare, rankDefault } from '../src/ranking.ts'
import { compareMatchResults, emptyProfile, scoreOpportunity } from '../src/match.ts'
import { calibrateHotTop } from '../src/hot.ts'
import { catalogAgeLabel, sourceFreshness } from '../src/freshness.ts'
import { detailBucketForId as buildBucket, fieldByteReport, splitStaticCatalog } from '../scripts/build-data.mjs'

test('v0.17 sha256 与详情分片路由和后端一致', () => {
  assert.equal(sha256Hex(''), 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855')
  for (const id of ['himalayas-6acf7f49683c8853d1ba', 'platform-upwork', '项目-测试-1']) {
    const expected = parseInt(createHash('sha256').update(id).digest('hex').slice(0, 8), 16) % 8
    assert.equal(detailBucketForId(id), expected)
    assert.equal(buildBucket(id), expected)
  }
  // 该 id 实际位于 docs/details-0.json（构建产物实测）
  assert.equal(detailBucketForId('himalayas-6acf7f49683c8853d1ba'), 0)
})

test('v0.17 详情加载器只拉 1 片并缓存', async () => {
  const fetched = []
  const bucket = detailBucketForId('job-1')
  const loader = createDetailLoader(async url => {
    fetched.push(url)
    if (url === `./details-${bucket}.json`) {
      return { ok: true, status: 200, json: async () => ({ details: { 'job-1': { description: '全文' } } }) }
    }
    return { ok: false, status: 404, json: async () => ({}) }
  })
  assert.equal((await loader.loadForId('job-1')).description, '全文')
  assert.equal((await loader.loadForId('job-1')).description, '全文')
  assert.deepEqual(fetched, [`./details-${bucket}.json`])
  assert.deepEqual(loader.loadedBuckets(), [bucket])
  const payload = await loader.loadForIds(['job-1', 'job-2'])
  assert.equal(payload.details['job-1'].description, '全文')
  // job-2 所在桶 404 时只多一次旧版 details.json 兜底，桶文件不重复拉
  const bucketFetches = fetched.filter(url => /details-\d+\.json/.test(url))
  assert.equal(new Set(bucketFetches).size, bucketFetches.length)
  assert.ok(bucketFetches.length <= 2)
})

test('v0.17 首屏只拉索引不拉分片，瘦身字段前端重建', async () => {
  const seen = []
  const { catalog, shards } = await loadCatalog(async url => {
    seen.push(url)
    if (url === '/api/catalog') return { ok: false, status: 404, json: async () => ({}) }
    return {
      ok: true, status: 200,
      json: async () => ({
        items: [{
          id: 'proj-1', sourceId: 'hn', kind: 'project', title: 'T', platform: 'Hacker News',
          projectPlatform: 'Hacker News', author: 'Alice Smith', descriptionExcerpt: '摘要',
          source: { url: 'https://example.com/p' },
        }],
        archived: [], sources: [], runs: [], generatedAt: '2026-12-14T00:00:00.000Z', mode: 'static',
        stats: { jobs: 10, signals: 20, projects: 1, platforms: 0 },
        shards: [
          { file: 'shards/job-0.json', kind: 'job', count: 10 },
          { file: '../evil.json', kind: 'job' },
          { file: 'https://evil.example/x.json', kind: 'job' },
        ],
        detailsFiles: ['details-0.json', 'nope.json'],
      }),
    }
  })
  assert.deepEqual(seen, ['/api/catalog', './data.json'])
  assert.deepEqual(shards.map(shard => shard.file), ['shards/job-0.json'])
  assert.deepEqual(sanitizeShards([{ file: '/abs.json', kind: 'job' }]), [])
  const item = catalog.items[0]
  assert.equal(item.authorKey, 'alicesmith')
  assert.equal(item.source.name, 'Hacker News')
  assert.equal(item.url, 'https://example.com/p')
  assert.equal(item.mark, '')
  assert.equal(item.featured, false)
  assert.deepEqual(catalog.detailsFiles, ['details-0.json'])
})

test('v0.17 索引瘦身：摘要120字、详情字段入桶、首屏头上限', () => {
  const items = Array.from({ length: 600 }, (_, i) => ({
    id: `proj-${i}`, sourceId: 'hn', kind: 'project', title: `项目${i}`,
    description: '长'.repeat(400), stepSource: '步骤出处', revenueEvidenceNote: '证据备注',
    revenueBandNote: '区间备注', author: 'Bob', authorKey: 'bob', mark: '', featured: false,
    publishedAt: new Date(Date.UTC(2026, 11, 14) - i * 3600_000).toISOString(),
    platform: 'Hacker News', projectPlatform: 'Hacker News',
  }))
  items.push({ id: 'platform-upwork', sourceId: 'platform-upwork', kind: 'platform', title: 'Upwork', description: '短' })
  const { index, details, shards, detailShards } = splitStaticCatalog({
    items, archived: [], sources: [], runs: [], generatedAt: '2026-12-14T00:00:00.000Z', mode: 'static',
    stats: { jobs: 0, signals: 0, projects: 600, platforms: 1 },
  })
  assert.equal(index.items.filter(item => item.kind === 'project').length, 500)
  assert.equal(index.items.filter(item => item.kind === 'platform').length, 1)
  assert.equal(shards['shards/project-0.json'].items.length, 100)
  const head = index.items.find(item => item.kind === 'project')
  assert.equal(head.descriptionExcerpt.length, 120)
  assert.equal('stepSource' in head, false)
  assert.equal('authorKey' in head, false)
  assert.equal('mark' in head, false)
  assert.equal(details.details[head.id].stepSource, '步骤出处')
  assert.equal(details.details[head.id].revenueEvidenceNote, '证据备注')
  const bucketPayload = detailShards[`details-${detailBucketForId(head.id)}.json`]
  assert.equal(bucketPayload.details[head.id].revenueBandNote, '区间备注')
  const report = fieldByteReport(index.items)
  assert.ok(report[0].bytes >= report.at(-1).bytes)
  assert.ok(report.some(entry => entry.field === 'descriptionExcerpt'))
})

test('v0.17 默认排序新鲜度加权 + 平台多样性，过期沉底', () => {
  const now = Date.parse('2026-12-14T00:00:00.000Z')
  const items = []
  for (let i = 0; i < 90; i++) {
    items.push({
      id: `hn-${i}`, kind: 'project', projectPlatform: 'Hacker News', revenueEvidence: 'unverified',
      publishedAt: new Date(now - (i + 2) * 3600_000).toISOString(), availability: 'listed',
    })
  }
  for (let i = 0; i < 10; i++) {
    items.push({
      id: `yt-${i}`, kind: 'project', projectPlatform: 'YouTube', revenueEvidence: 'author-claimed',
      moneyKeywords: ['副业'], publishedAt: new Date(now - (i + 1) * 3600_000).toISOString(), availability: 'listed',
    })
  }
  items.push({ id: 'old-1', kind: 'project', projectPlatform: 'YouTube', publishedAt: new Date(now).toISOString(), availability: 'expired' })
  const ranked = rankDefault(items, now)
  assert.equal(ranked.at(-1).id, 'old-1')
  // 原始顺序首屏 HN 占比 100%，校准后首屏 9 条 HN 占比显著下降
  assert.ok(platformShare(ranked, 'Hacker News', 9) <= 0.67)
  assert.ok(platformShare(ranked, 'Hacker News', 50) < platformShare(items, 'Hacker News', 50))
  assert.equal(ranked[0].projectPlatform, 'YouTube')
})

test('v0.17 匹配硬约束封顶：软分不能盖过地区/预算硬失败', () => {
  const profile = { ...emptyProfile, skills: ['编程', '写作'], region: 'CN', budget: 'zero', modePreference: 'online', riskPreference: 'low', weeklyHours: 10 }
  const trap = {
    title: '编程写作全能项目', description: '编程 写作', platform: 'X', mode: 'online', budget: 'high',
    regions: ['NA'], difficulty: '入门', skills: ['编程', '写作'], risk: '较低', kind: 'project',
  }
  const eligible = {
    title: '编程小项目', description: '', platform: 'X', mode: 'online', budget: 'zero',
    regions: ['CN'], difficulty: '入门', skills: ['编程'], risk: '较低', kind: 'project',
  }
  const trapResult = scoreOpportunity(profile, trap)
  const eligibleResult = scoreOpportunity(profile, eligible)
  assert.equal(trapResult.hardViolation, true)
  assert.ok(trapResult.score <= 39)
  assert.equal(eligibleResult.hardViolation, false)
  assert.ok(compareMatchResults(eligibleResult, trapResult) < 0)
  assert.ok(trapResult.warnings.some(warning => warning.includes('硬约束未满足')))
})

test('v0.17 画像标注集 Top5 重合率（20 组画像）', () => {
  const skillSets = [
    ['编程'], ['写作'], ['设计'], ['视频剪辑'], ['编程', '写作'], ['编程', '设计'],
    ['写作', '设计'], ['视频剪辑', '写作'], ['编程', '视频剪辑'], ['设计', '视频剪辑'],
    ['编程', '写作', '设计'], ['编程', '写作', '视频剪辑'], ['写作', '设计', '视频剪辑'],
    ['编程', '设计', '视频剪辑'], ['编程'], ['写作'], ['设计'], ['视频剪辑'],
    ['编程', '写作'], ['设计', '写作'],
  ]
  const pool = []
  for (let i = 0; i < 8; i++) {
    pool.push({
      id: `good-${i}`, title: `好项目${i}`, description: '', platform: 'X', mode: 'online',
      budget: i % 2 ? 'low' : 'zero', regions: i % 3 ? ['CN'] : ['global'], difficulty: '入门',
      skills: [['编程', '写作'], ['设计'], ['视频剪辑'], ['编程'], ['写作', '设计'], ['编程', '视频剪辑'], ['写作'], ['设计', '视频剪辑']][i],
      risk: '较低', kind: 'project',
    })
  }
  for (let i = 0; i < 4; i++) {
    pool.push({
      id: `trap-${i}`, title: `陷阱${i}`, description: '编程 写作 设计 视频剪辑', platform: 'X', mode: 'online',
      budget: 'high', regions: ['NA'], difficulty: '入门',
      skills: ['编程', '写作', '设计', '视频剪辑'], risk: '较低', kind: 'project',
    })
  }
  for (let i = 0; i < 4; i++) {
    pool.push({
      id: `mid-${i}`, title: `普通${i}`, description: '', platform: 'X', mode: 'online',
      budget: 'unknown', regions: ['unknown'], difficulty: '未知',
      skills: [['编程'], ['写作'], ['设计'], ['视频剪辑']][i], risk: '中等', kind: 'project',
    })
  }
  const hitsOf = (profile, item) => profile.skills.filter(skill => item.skills.includes(skill)).length
  let overlapTotal = 0
  let trapInTop5 = 0
  skillSets.forEach((skills, index) => {
    const profile = {
      ...emptyProfile, skills, region: 'CN', budget: index % 2 ? 'low' : 'zero',
      modePreference: 'online', riskPreference: 'low', weeklyHours: 10,
    }
    const annotated = pool
      .filter(item => item.id.startsWith('good-'))
      .sort((a, b) => hitsOf(profile, b) - hitsOf(profile, a) || a.id.localeCompare(b.id))
      .slice(0, 5)
      .map(item => item.id)
    const scored = pool
      .map(item => ({ item, result: scoreOpportunity(profile, item) }))
      .sort((a, b) => compareMatchResults(a.result, b.result))
      .slice(0, 5)
    const topIds = scored.map(entry => entry.item.id)
    overlapTotal += topIds.filter(id => annotated.includes(id)).length / 5
    trapInTop5 += topIds.filter(id => id.startsWith('trap-')).length
  })
  assert.equal(trapInTop5, 0)
  assert.ok(overlapTotal / skillSets.length >= 0.7, `Top5 平均重合率 ${overlapTotal / skillSets.length}`)
})

test('v0.17 热点平台多样性校准与新鲜度降级', () => {
  const hot = Array.from({ length: 20 }, (_, i) => ({
    id: `h-${i}`, title: `t${i}`, url: '', kind: 'signal', publishedAt: null,
    score: 80 - i, moneyKeywords: [], evidence: '', author: '',
    platform: i < 16 ? '博客' : 'YouTube',
  }))
  const calibrated = calibrateHotTop(hot)
  assert.equal(calibrated[0].platform, '博客')
  assert.ok(calibrated.slice(0, 5).some(item => item.platform === 'YouTube'))
  assert.equal(calibrated.length, 20)
  const now = Date.parse('2026-12-14T12:00:00.000Z')
  assert.equal(sourceFreshness({ lastSuccess: '2026-12-14T11:00:00.000Z', intervalMs: 3600_000 }, now).state, 'fresh')
  assert.equal(sourceFreshness({ lastSuccess: '2026-12-10T12:00:00.000Z', intervalMs: 3600_000 }, now).state, 'stale')
  assert.equal(sourceFreshness({ lastSuccess: null }, now).label, '上次成功时间未标注')
  assert.match(catalogAgeLabel('2026-12-14T11:30:00.000Z', now), /30分钟前/)
  assert.equal(catalogAgeLabel(null, now), '数据生成时间未标注')
})
