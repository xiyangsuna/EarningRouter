import test from 'node:test'
import assert from 'node:assert/strict'
import { serializeFavorites, parseFavorites } from '../src/favorites.ts'
import { scamRedFlags, safetyNote } from '../src/safety.ts'
import { healthPayload } from '../server/health.mjs'

test('favorites export/import round-trips and validates ids', () => {
  const text = serializeFavorites(['upwork-design', 'upwork-design', 'BAD ID!', 'etsy-shop'])
  assert.deepEqual(parseFavorites(text), ['upwork-design', 'etsy-shop'])
  assert.deepEqual(parseFavorites('["a-1","b-2"]'), ['a-1', 'b-2'])
  assert.throws(() => parseFavorites('not json'), /JSON/)
  assert.throws(() => parseFavorites('{"favorites":["../etc"]}'), /有效/)
  assert.throws(() => parseFavorites('{}'), /favorites/)
})

test('anti-scam checklist covers pay-to-work and money-mule traps', () => {
  const joined = scamRedFlags.join(' ')
  for (const keyword of ['付费', '押金', '代收转账', '保证收益', '验证码']) {
    assert.ok(joined.includes(keyword), keyword)
  }
  assert.ok(safetyNote.includes('不保证'))
})

test('health payload reports status counts without item contents', () => {
  const payload = healthPayload({
    stats: { jobs: 3, platforms: 33, connectedFeeds: 2, checkedPlatforms: 10 },
    sources: [{ status: 'ready' }, { status: 'limited' }, { status: 'disabled', disabled: true }],
    items: [{ title: 'should not leak' }],
  }, { running: true, lastTick: '2026-12-12T00:00:00Z' })
  assert.equal(payload.status, 'ok')
  assert.deepEqual(payload.sources, { total: 3, ready: 1, limitedOrError: 1, disabled: 1 })
  assert.ok(!JSON.stringify(payload).includes('should not leak'))
})
