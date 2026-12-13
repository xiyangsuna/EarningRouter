import assert from 'node:assert/strict'
import test from 'node:test'
import { decodeFilters, defaultFilters, encodeFilters, sanitizeFilters } from '../src/filters.ts'
import {
  dealCategories, dealChannels, dealExpiryLabel, dealExpiryState,
  filterDeals, mergeDeals, normalizeHotDeals,
} from '../src/deals.ts'
import { aiSectionCounts, aiSectionOf, filterAiItems, isAiItem } from '../src/ai.ts'
import { normalizeHotPayload } from '../src/hot.ts'

const NOW = Date.parse('2026-12-13T12:00:00Z')
const HOUR = 3600_000

function deal(overrides = {}) {
  return {
    id: 'd1', title: '牛奶 10元', url: 'https://new.xianbao.fun/haodan/1.html',
    platform: '线报酷', channel: '好单线报', category: '食品饮料',
    priceText: '¥10', price: 10, currency: 'CNY', mall: '京东', author: '发报员',
    publishedAt: new Date(NOW - HOUR).toISOString(),
    expiresAt: new Date(NOW + 24 * HOUR).toISOString(),
    expiryEstimated: true, catalogId: '', ...overrides,
  }
}

test('v0.14 薅羊毛/AI 视图与筛选 URL 可分享', () => {
  const encoded = encodeFilters({ ...defaultFilters, view: 'deals', dchan: '葫芦侠三楼', dcat: '食品饮料' })
  const decoded = decodeFilters(encoded)
  assert.equal(decoded.view, 'deals')
  assert.equal(decoded.dchan, '葫芦侠三楼')
  assert.equal(decoded.dcat, '食品饮料')
  assert.equal(decodeFilters('?view=ai&aisec=replicable').aisec, 'replicable')
  assert.equal(decodeFilters('?view=ai&aisec=bad').aisec, 'all')
  const sanitized = sanitizeFilters({ view: 'deals', dchan: '赚客吧', aisec: 'news' })
  assert.equal(sanitized.view, 'deals')
  assert.equal(sanitized.dchan, '赚客吧')
  assert.equal(sanitized.aisec, 'news')
})

test('v0.14 羊毛时效：有效/即将过期/已过期/未知', () => {
  assert.equal(dealExpiryState(deal(), NOW), 'active')
  assert.equal(dealExpiryState(deal({ expiresAt: new Date(NOW + 2 * HOUR).toISOString() }), NOW), 'expiring')
  assert.equal(dealExpiryState(deal({ expiresAt: new Date(NOW - HOUR).toISOString() }), NOW), 'expired')
  assert.equal(dealExpiryState(deal({ expiresAt: null }), NOW), 'unknown')
  assert.match(dealExpiryLabel(deal(), NOW), /估算过期/)
  assert.equal(dealExpiryLabel(deal({ expiresAt: new Date(NOW - HOUR).toISOString() }), NOW), '已过期')
})

test('v0.14 羊毛筛选点击逻辑：频道/分类/价格/过期/搜索', () => {
  const deals = [
    deal(),
    deal({ id: 'd2', title: '和平抽奖', channel: '葫芦侠三楼', category: '葫芦侠三楼', price: null, priceText: '', url: 'https://new.xianbao.fun/huluxia/2.html' }),
    deal({ id: 'd3', title: '过期红包', channel: '赚客吧', category: '赚客吧', expiresAt: new Date(NOW - HOUR).toISOString(), url: 'https://new.xianbao.fun/zuankeba/3.html' }),
    deal({ id: 'd4', title: '贵价好物 999元', price: 999, priceText: '¥999', url: 'https://new.xianbao.fun/haodan/4.html' }),
  ]
  const base = { channel: 'all', category: 'all', query: '', showExpired: false, maxPrice: null }
  assert.equal(filterDeals(deals, base, NOW).length, 3) // 过期默认隐藏
  assert.equal(filterDeals(deals, { ...base, showExpired: true }, NOW).length, 4)
  assert.equal(filterDeals(deals, { ...base, channel: '葫芦侠三楼' }, NOW).length, 1)
  assert.equal(filterDeals(deals, { ...base, category: '食品饮料' }, NOW).length, 2)
  assert.equal(filterDeals(deals, { ...base, maxPrice: 50 }, NOW).length, 2) // 无价条目保留
  assert.equal(filterDeals(deals, { ...base, query: '抽奖' }, NOW).length, 1)
  assert.equal(filterDeals(deals, { ...base, channel: '不存在' }, NOW).length, 0)
  assert.deepEqual(dealChannels(deals).map(entry => entry.name), ['好单线报', '葫芦侠三楼', '赚客吧'])
  assert.equal(dealCategories(deals, '好单线报')[0].count, 2)
})

test('v0.14 hot.json 羊毛清洗与 catalog 合并去重', () => {
  const hot = normalizeHotDeals([
    { id: 'h1', title: '热羊毛', url: 'https://new.xianbao.fun/haodan/1.html', channel: '好单线报', priceText: '¥8', price: 8, currency: 'CNY' },
    { title: '', url: 'https://example.com' },
    { title: '坏链接', url: 'javascript:alert(1)' },
  ])
  assert.equal(hot.length, 1)
  const catalog = [{
    id: 'c1', kind: 'signal', title: '旧羊毛', platform: '线报酷',
    dealChannel: '好单线报', dealCategory: '食品饮料', dealPriceText: '¥10',
    dealPrice: 10, dealCurrency: 'CNY', publishedAt: new Date(NOW - 5 * HOUR).toISOString(),
    expiresAt: new Date(NOW + 24 * HOUR).toISOString(),
    source: { name: '线报酷', url: 'https://new.xianbao.fun/haodan/1.html' },
  }, { id: 's1', kind: 'signal', title: '普通信号', platform: 'YouTube' }]
  const merged = mergeDeals(catalog, hot)
  assert.equal(merged.length, 1)
  assert.equal(merged[0].title, '热羊毛') // hot 更新鲜优先
  assert.equal(merged[0].catalogId, 'c1') // 保留站内详情入口
  const payload = normalizeHotPayload({
    generatedAt: new Date(NOW).toISOString(), top: [], stream: [], sources: [],
    deals: [{ id: 'h1', title: '热羊毛', url: 'https://example.com/1', channel: '赚客吧' }],
  })
  assert.equal(payload.deals.length, 1)
  assert.equal(normalizeHotPayload({ top: [], stream: [] }).deals.length, 0) // 旧 hot.json 兼容
})

function aiItem(overrides = {}) {
  return {
    id: 'a1', kind: 'signal', title: 'AI 工具', subtitle: '作者', platform: 'GitHub',
    description: '', publishedAt: new Date(NOW).toISOString(), ...overrides,
  }
}

test('v0.14 AI 四栏归类与筛选点击逻辑', () => {
  const items = [
    aiItem({ id: 'p', aiSection: 'product', platform: 'Product Hunt' }),
    aiItem({ id: 'r', aiSection: 'replicable', platform: 'Hugging Face' }),
    aiItem({ id: 'o', aiSection: 'opensource' }),
    aiItem({ id: 'n', aiSection: 'news', platform: '量子位' }),
    aiItem({ id: 'card', kind: 'project', projectCategory: 'AI工具变现', title: 'AI 副业复盘', platform: 'X' }),
    aiItem({ id: 'plain', kind: 'project', projectCategory: '跨境电商', title: '亚马逊选品', platform: 'YouTube' }),
  ]
  assert.equal(isAiItem(items[4]), true)
  assert.equal(isAiItem(items[5]), false)
  assert.equal(aiSectionOf(items[4]), 'opensource')
  const counts = aiSectionCounts(items)
  assert.equal(counts.all, 5)
  assert.equal(counts.product, 1)
  assert.equal(filterAiItems(items, 'all', '').length, 5)
  assert.equal(filterAiItems(items, 'replicable', '').length, 1)
  assert.equal(filterAiItems(items, 'all', '副业').length, 1)
  assert.equal(filterAiItems(items, 'news', '不存在').length, 0)
})
