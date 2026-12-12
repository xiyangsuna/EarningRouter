import assert from 'node:assert/strict'
import test from 'node:test'
import { decodeFilters, encodeFilters, defaultFilters } from '../src/filters.ts'

test('v0.9 搞钱帖子筛选 URL 往返', () => {
  const state = { ...defaultFilters, kind: 'project', money: true, pform: 'X', sort: 'latest' }
  const encoded = encodeFilters(state)
  assert.match(encoded, /money=1/)
  const decoded = decodeFilters(encoded)
  assert.equal(decoded.money, true)
  assert.equal(decoded.pform, 'X')
})

test('v0.9 新项目平台可筛选', () => {
  for (const platform of ['Hacker News', 'Product Hunt', 'GitHub', 'Reddit', '微博', '即刻']) {
    const decoded = decodeFilters(`?pform=${encodeURIComponent(platform)}`)
    assert.equal(decoded.pform, platform)
  }
})
