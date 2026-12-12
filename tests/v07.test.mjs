import assert from 'node:assert/strict'
import test from 'node:test'
import { classifyProjectCategory, importedProjectItems } from '../src/projects.ts'
import { PLATFORM_REGISTRY, platformTierNames } from '../src/platformRegistry.ts'
import { decodeFilters, encodeFilters } from '../src/filters.ts'
import { createImportedSignal } from '../src/signals.ts'

test('导入链接一键转项目卡，带原文链接与分类', () => {
  const signal = createImportedSignal({
    url: 'https://www.xiaohongshu.com/explore/abc123',
    title: '摆摊卖卤味复盘', topic: '本地生意', tags: ['摆摊'],
  })
  const [card] = importedProjectItems([signal])
  assert.equal(card.kind, 'project')
  assert.equal(card.projectPlatform, '小红书')
  assert.equal(card.projectCategory, '实体小生意')
  assert.equal(card.source.url, 'https://www.xiaohongshu.com/explore/abc123')
  assert.ok(card.steps.length >= 3)
  assert.match(card.revenue, /未核验/)
})

test('项目分类规则覆盖细分类', () => {
  assert.equal(classifyProjectCategory('Shopify dropshipping'), '跨境电商')
  assert.equal(classifyProjectCategory('AI 智能体变现'), 'AI工具变现')
  assert.equal(classifyProjectCategory('远程接单设计'), '技能接单')
})

test('全平台注册表覆盖广、层级如实标注', () => {
  assert.ok(PLATFORM_REGISTRY.length >= 50, `平台数 ${PLATFORM_REGISTRY.length}`)
  const names = PLATFORM_REGISTRY.map(entry => entry.name)
  for (const required of ['X', 'Telegram', 'YouTube', '小红书', '抖音', 'B站', '知乎',
    '微博', '快手', 'Reddit', 'Hacker News', 'Product Hunt', 'Discord', 'GitHub',
    '闲鱼', '淘宝', 'TikTok Shop', 'Amazon', 'Upwork', 'Fiverr', '美团', '扣子 Coze']) {
    assert.ok(names.includes(required), `缺平台 ${required}`)
  }
  for (const entry of PLATFORM_REGISTRY) {
    assert.ok(entry.url.startsWith('https://'), entry.name)
    assert.ok(platformTierNames[entry.tier], entry.name)
    assert.ok(entry.group && entry.note, entry.name)
  }
  const tiers = new Set(PLATFORM_REGISTRY.map(entry => entry.tier))
  assert.deepEqual([...tiers].sort(), ['auto', 'directory', 'entry', 'project'])
})

test('项目库筛选进 URL：分类与平台', () => {
  const encoded = encodeFilters({
    view: 'explore', kind: 'project', category: 'all', mode: 'all', budget: 'all',
    region: 'all', difficulty: 'all', source: 'all', query: '', sort: 'featured',
    hideStale: false, status: 'all', topic: 'all', employment: 'all', level: 'all',
    pcat: '跨境电商', pform: 'X',
  })
  const decoded = decodeFilters(encoded)
  assert.equal(decoded.kind, 'project')
  assert.equal(decoded.pcat, '跨境电商')
  assert.equal(decoded.pform, 'X')
  assert.equal(decodeFilters('').kind, 'project')
  assert.equal(decodeFilters('?view=platforms').view, 'platforms')
})
