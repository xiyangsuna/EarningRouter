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
