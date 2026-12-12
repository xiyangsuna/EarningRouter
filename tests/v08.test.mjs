// v0.8 项目详情深度优化：导入卡带结构化 detail（limited），不空泛凑数。
import test from 'node:test'
import assert from 'node:assert/strict'
import { importedProjectItems } from '../src/projects.ts'

test('imported project card carries limited deep-detail structure', () => {
  const [card] = importedProjectItems([{
    id: 'imported-1', url: 'https://x.com/someone/status/123',
    title: '独立开发小产品', topic: 'AI变现', tags: ['SaaS'],
    note: '', addedAt: '2026-12-12T00:00:00.000Z',
  }])
  assert.equal(card.kind, 'project')
  assert.ok(card.detail, 'detail exists')
  assert.equal(card.detail.infoLevel, 'limited')
  assert.ok(card.detail.oneLiner)
  assert.ok(card.detail.businessModel)
  assert.ok(card.detail.howAuthorDid.length >= 2)
  assert.ok(card.detail.firstWeek.length >= 3)
  assert.equal(card.steps.length, card.detail.firstWeek.length)
})
