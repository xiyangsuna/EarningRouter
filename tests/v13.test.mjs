import assert from 'node:assert/strict'
import test from 'node:test'
import { decodeFilters, defaultFilters, encodeFilters } from '../src/filters.ts'
import { fallbackHot, hotScore, normalizeHotPayload } from '../src/hot.ts'

test('v0.13 热点视图 URL 可分享', () => {
  const encoded = encodeFilters({ ...defaultFilters, view: 'hot' })
  assert.equal(decodeFilters(encoded).view, 'hot')
  assert.equal(decodeFilters('?view=hot').view, 'hot')
})

test('v0.13 热度分与后端同口径：新近+来源+搞钱+证据', () => {
  const now = Date.parse('2026-12-13T12:00:00Z')
  const fresh = hotScore({ publishedAt: '2026-12-13T12:00:00Z', platform: 'X', moneyKeywords: ['搞钱'], evidence: 'verified' }, now)
  assert.equal(fresh, 85) // 40 + 15 + 15 + 15
  const old = hotScore({ publishedAt: '2026-12-11T12:00:00Z', platform: 'X', moneyKeywords: ['搞钱'], evidence: 'verified' }, now)
  assert.equal(old, 65) // 48h 半衰期新近 20
  const plain = hotScore({ publishedAt: null, platform: '未知', moneyKeywords: [], evidence: '' }, now)
  assert.equal(plain, 6)
})

test('v0.13 hot.json 清洗与兜底', () => {
  const payload = normalizeHotPayload({
    generatedAt: '2026-12-13T12:00:00Z', intervalMinutes: 10, note: 'n',
    top: [{ id: 'a', title: 'T', url: 'https://x.com/a/status/1', platform: 'X', kind: 'project', score: 120, moneyKeywords: ['搞钱', '搞钱'], evidence: 'verified' }, { title: '' }],
    stream: [], sources: [{ name: 'HN', status: 'ok', count: 3, ms: 10 }],
  })
  assert.equal(payload.top.length, 1)
  assert.equal(payload.top[0].score, 100)
  assert.deepEqual(payload.top[0].moneyKeywords, ['搞钱'])
  assert.equal(normalizeHotPayload({ nope: true }), null)
  const fb = fallbackHot([], { now: Date.now() })
  assert.equal(fb.fallback, true)
  assert.equal(fb.top.length, 0)
})
