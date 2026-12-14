import assert from 'node:assert/strict'
import test from 'node:test'
import fs from 'node:fs'

// Regression: 用户反馈"有的筛选不能用"。根因是项目/平台的 budget/difficulty
// 全为未知、region 全为 global，通用筛选一选就空。修复后这些筛选只作用于
// 有真实字段的数据类型，UI 也不再展示无意义筛选。
const app = fs.readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8')

test('budget/difficulty filters only apply to reference items', () => {
  assert.match(app, /budget === 'all' \|\| item\.kind !== 'reference'/)
  assert.match(app, /difficulty === 'all' \|\| item\.kind !== 'reference'/)
})

test('region filter does not empty project/platform lists', () => {
  assert.match(app, /region === 'all' \|\| item\.kind === 'project' \|\| item\.kind === 'platform'/)
})

test('meaningless selects hidden per kind', () => {
  // i18n 线：筛选标签改为词条 label={t('filter.region')}，断言意图不变（按 kind 条件渲染）
  assert.match(app, /kind !== 'project' && kind !== 'platform' && <FilterSelect icon=\{MapPin\} label=\{t\('filter\.region'\)\}/)
  assert.match(app, /kind === 'reference' \? <><FilterSelect icon=\{Wallet\} label=\{t\('filter\.budget'\)\}/)
})

test('kind switch and zone nav reset incompatible filters', () => {
  assert.match(app, /\.\.\.defaultFilters, view, kind: value, query, sort/)
  assert.match(app, /\.\.\.defaultFilters, view: 'explore', kind: 'project', money: true/)
  assert.match(app, /\.\.\.defaultFilters, view: 'explore', kind: 'project', outcome: FAILURE_ZONE_OUTCOME/)
})
