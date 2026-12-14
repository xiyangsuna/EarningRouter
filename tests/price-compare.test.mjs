import assert from 'node:assert/strict'
import test from 'node:test'
import {
  bestPoints, decodePriceParams, encodePriceParams, findComparison,
  formatMoney, historySeries, landedPrice, normalizeSnapshot, parseMonitorState,
  pt, radarPoints, runMonitorTick, scoreOffers, sortByLanded, subscriptionId,
} from '../src/priceCompare.ts'

function offer(overrides = {}) {
  const base = {
    channel: 'jd', channelName: '京东', title: '小米手环9 Pro', url: 'https://example.com/jd',
    image: '', brand: '小米', specText: '', listPrice: 299, price: 254.15,
    coupons: [], shippingFee: null, sales: null, reviewCount: null, goodRate: null,
    shopName: '京东自营', shopScore: null, shipDays: null, returnsScore: null,
    inStock: true, source: '测试源', fetchedAt: '2026-12-14T00:00:00.000Z',
    ...overrides,
  }
  base.landed = landedPrice(base, Date.parse('2026-12-14T12:00:00.000Z'))
  base.score = { dims: { price: null, sales: null, reviews: null, shop: null, shipping: null, returns: null }, total: null, coverage: 0, weights: {} }
  return base
}

test('比价词条走主词条表：中英抽查与 pt 插值（键集一致由 TS 类型与 i18n 门禁保证）', () => {
  for (const key of ['price.nav', 'price.disclaimer', 'price.noData', 'price.subscribe', 'price.bestBadge']) {
    assert.notEqual(pt('zh', key), key)
    assert.notEqual(pt('en', key), key)
  }
  assert.equal(pt('zh', 'price.nav'), '全网比价')
  assert.equal(pt('en', 'price.nav'), 'Price Compare')
  assert.match(pt('en', 'price.channelCount', { count: 3 }), /3 channels/)
  assert.match(pt('zh', 'price.disclaimer'), /抓取时点价/)
  assert.match(pt('en', 'price.disclaimer'), /capture time/)
})

test('金额 Intl 本地化：中英货币格式与无数据', () => {
  assert.match(formatMoney(237.15, 'zh'), /237\.15/)
  assert.match(formatMoney(237.15, 'en'), /237\.15/)
  assert.equal(formatMoney(null, 'zh'), '无数据')
  assert.equal(formatMoney(null, 'en'), 'No data')
})

test('到手价：已核实券计入、待核实不计入、过期剔除、未达门槛不扣', () => {
  const result = landedPrice(offer({
    price: 2100, listPrice: 2499, shippingFee: 0,
    coupons: [
      { kind: 'shop_coupon', label: '店铺券100', amount: 100, threshold: 2000, expiresAt: '2030-01-01', verified: true, source: '联盟API', claimPath: '' },
      { kind: 'platform_coupon', label: '平台券50', amount: 50, threshold: null, expiresAt: null, verified: false, source: '标题解析', claimPath: '' },
      { kind: 'full_reduce', label: '满3000减200', amount: 200, threshold: 3000, expiresAt: null, verified: true, source: '联盟API', claimPath: '' },
      { kind: 'shop_coupon', label: '过期券30', amount: 30, threshold: null, expiresAt: '2020-01-01', verified: true, source: '联盟API', claimPath: '' },
    ],
  }), Date.parse('2026-12-14T12:00:00.000Z'))
  assert.equal(result.landedPrice, 2000)
  assert.equal(result.unverifiedSaving, 50)
  assert.equal(result.possiblePrice, 1950)
  const notes = Object.fromEntries(result.lines.map(l => [l.label, l.note]))
  assert.equal(notes['满3000减200'], 'below_threshold')
  assert.equal(notes['过期券30'], 'expired')
  assert.equal(notes['平台券50'], 'unverified')
})

test('多维评分：缺失降权不编造，只看价格模式最低价居首', () => {
  const offers = [
    offer({ channel: 'jd', price: 260, sales: 50000, reviewCount: 8000, goodRate: 97, shopScore: 5, shipDays: 1 }),
    offer({ channel: 'tmall', channelName: '天猫', price: 299 }),
    offer({ channel: 'pdd', channelName: '拼多多', price: 237 }),
  ]
  for (const item of offers) item.landed = landedPrice(item)
  const scored = scoreOffers(offers)
  const pdd = scored.find(o => o.channel === 'pdd')
  assert.equal(pdd.score.dims.sales, null)
  assert.ok(pdd.score.coverage < 1)
  assert.notEqual(pdd.score.total, null)
  const priceOnly = scoreOffers(offers, { price: 40, sales: 15, reviews: 15, shop: 10, shipping: 10, returns: 10, priceOnly: true })
  assert.equal(priceOnly[0].channel, 'pdd')
  assert.equal(sortByLanded(scored)[0].channel, 'pdd')
  assert.equal(radarPoints(scored[0]).split(' ').length, 6)
})

test('分享链接参数编解码：关键词+权重+只看价格', () => {
  const encoded = encodePriceParams('小米手环9 Pro', { price: 60, sales: 10, reviews: 10, shop: 5, shipping: 5, returns: 10 }, 'en')
  assert.match(encoded, /view=price/)
  assert.match(encoded, /lang=en/)
  const decoded = decodePriceParams(encoded)
  assert.equal(decoded.keyword, '小米手环9 Pro')
  assert.equal(decoded.weights.price, 60)
  const priceOnly = decodePriceParams(encodePriceParams('红米K80', { price: 40, sales: 15, reviews: 15, shop: 10, shipping: 10, returns: 10, priceOnly: true }))
  assert.equal(priceOnly.weights.priceOnly, true)
})

const SNAPSHOT = {
  generatedAt: '2026-12-14T02:42:52.000Z', intervalMinutes: 10, disclaimer: '价格为抓取时点价，下单前以平台为准',
  channels: [{ id: 'jd', name: '京东', status: 'needs_key', officialApi: '京东联盟', envKeys: ['JD_UNION_APP_KEY'], searchUrl: 'https://search.jd.com/Search?keyword={q}', note: 'n', missingKeys: ['JD_UNION_APP_KEY'] }],
  comparisons: [{
    query: { raw: '小米手环9 Pro', keyword: '小米手环9 Pro', url: '', jdSku: '', channelHint: '' },
    generatedAt: '2026-12-14T02:42:52.000Z', droppedLowMatch: 3, accessories: [],
    sources: [{ name: '什么值得买关键词搜索', status: 'ok', count: 28, ms: 100, note: '' }],
    channels: [], coverage: { channelsWithOffers: ['jd'], channelCount: 1, offerCount: 1, groupCount: 1 },
    disclaimer: '价格为抓取时点价，下单前以平台为准',
    groups: [{
      specKey: '小米', label: '小米 手环9 Pro', recommendation: null,
      offers: [{
        channel: 'jd', channelName: '京东', title: '小米手环9 Pro 黑色', url: 'https://www.smzdm.com/p/1/',
        listPrice: null, price: 254.15, coupons: [], shippingFee: null, sales: null,
        reviewCount: null, goodRate: null, shopName: '京东', shopScore: null, shipDays: null,
        returnsScore: null, inStock: null, source: '什么值得买关键词搜索（公开API）', fetchedAt: '2026-12-14T02:42:52.000Z',
      }],
    }],
  }],
  monitorDemo: null,
}

test('快照清洗与语料检索：坏数据不渲染、关键词命中', () => {
  const snapshot = normalizeSnapshot(SNAPSHOT)
  assert.ok(snapshot)
  assert.equal(snapshot.comparisons[0].groups[0].offers[0].landed.landedPrice, 254.15)
  assert.equal(normalizeSnapshot({ nope: true }), null)
  assert.equal(normalizeSnapshot(null), null)
  assert.equal(findComparison(snapshot, '小米手环9 Pro')?.query.keyword, '小米手环9 Pro')
  assert.equal(findComparison(snapshot, '不存在的商品zzz'), null)
  assert.equal(bestPoints(snapshot.comparisons[0])[0].landedPrice, 254.15)
})

test('本地监控：订阅达目标价触发提醒，历史曲线按渠道分组', () => {
  const snapshot = normalizeSnapshot(SNAPSHOT)
  const id = subscriptionId('小米手环9 Pro', 260)
  const state = parseMonitorState({
    subscriptions: [{ id, query: '小米手环9 Pro', specKey: '', targetPrice: 260, dropAlert: true, restockAlert: true, channels: [], active: true, createdAt: '2026-12-14T00:00:00.000Z', lastCheckedAt: null }],
    history: { [id]: [{ channel: 'jd', landedPrice: 299, inStock: false, title: 't', url: '', source: 's', checkedAt: '2026-12-14T00:00:00.000Z' }] },
    alerts: [], pushWebhook: 'https://example.com/hook',
  })
  const { state: next, fired } = runMonitorTick(state, snapshot.comparisons, new Date('2026-12-14T03:00:00.000Z'))
  assert.ok(fired.some(a => a.kind === 'target'))
  assert.equal(next.history[id].length, 2)
  assert.equal(next.subscriptions[0].lastCheckedAt, '2026-12-14T03:00:00.000Z')
  const series = historySeries(next.history[id])
  assert.equal(series[0].channel, 'jd')
  assert.equal(series[0].points.length, 2)
  assert.equal(parseMonitorState('garbage').subscriptions.length, 0)
})
