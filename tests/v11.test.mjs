import assert from 'node:assert/strict'
import test from 'node:test'
import { projectPlatforms } from '../src/data.ts'
import { decodeFilters, defaultFilters, encodeFilters } from '../src/filters.ts'
import { PLATFORM_REGISTRY } from '../src/platformRegistry.ts'

test('v0.11 新平台进入项目平台体系与筛选 URL', () => {
  for (const name of ['Indie Hackers', 'Starter Story', 'ezindie周刊', 'Discord', '微信公众号']) {
    assert.ok(projectPlatforms.includes(name), name)
    const encoded = encodeFilters({ ...defaultFilters, pform: name })
    assert.equal(decodeFilters(encoded).pform, name)
  }
})

test('v0.11 平台注册表覆盖新接入层级', () => {
  const byName = new Map(PLATFORM_REGISTRY.map(p => [p.name, p]))
  assert.equal(byName.get('Indie Hackers')?.tier, 'auto')
  assert.equal(byName.get('Starter Story')?.tier, 'auto')
  assert.equal(byName.get('ezindie周刊')?.tier, 'auto')
  assert.equal(byName.get('Reddit')?.tier, 'auto')
})
