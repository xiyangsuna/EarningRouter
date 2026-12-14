// i18n 全局中英切换单测：词条翻译/插值/复数、语言检测优先级、
// 标签 helper、代码化错误本地化、Intl 格式化与覆盖率门禁。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import {
  categoryName, codedError, detectLang, evidenceName, formatCurrency, formatNumber,
  kindName, langFromSearch, localizeError, normalizeLang, relativeTimeLabel,
  skillName, translate, translateCount, valueName,
} from '../src/i18n.ts'

test('translate：中英词条与插值', () => {
  assert.equal(translate('zh', 'nav.explore'), '发现项目')
  assert.equal(translate('en', 'nav.explore'), 'Discover')
  assert.equal(translate('zh', 'compare.selected', { count: 2, max: 3 }), '已选 2/3 条对比')
  assert.equal(translate('en', 'compare.selected', { count: 2, max: 3 }), '2/3 selected for compare')
  // 未提供变量时保留占位符，不抛错
  assert.match(translate('en', 'compare.selected'), /\{count\}/)
})

test('translateCount：复数后缀与回退', () => {
  assert.equal(translate('en', 'result.found', { count: 5, unit: '' }), 'Found 5 projects')
  assert.equal(translate('en', 'result.found', { count: 5, unit: 'saved ' }), 'Found 5 saved projects')
  assert.equal(translate('zh', 'result.found', { count: 5, unit: '个' }), '找到 5 个项目')
  assert.match(translateCount('en', 'result.found', 5, { unit: '' }), /5/)
})

test('语言检测：normalizeLang 与 URL 参数', () => {
  assert.equal(normalizeLang('zh-CN'), 'zh')
  assert.equal(normalizeLang('zh-Hant'), 'zh')
  assert.equal(normalizeLang('en-US'), 'en')
  assert.equal(normalizeLang('fr'), 'en')
  assert.equal(normalizeLang(''), null)
  assert.equal(normalizeLang(null), null)
  assert.equal(langFromSearch('?lang=en'), 'en')
  assert.equal(langFromSearch('lang=zh&view=hot'), 'zh')
  assert.equal(langFromSearch('?view=hot'), null)
  // node 环境无 window：回退中文，不抛错
  assert.equal(detectLang(), 'zh')
})

test('标签 helper：规范值展示名与未知回退', () => {
  assert.equal(kindName('project', 'zh'), '真实项目库')
  assert.equal(kindName('project', 'en'), 'Real Projects')
  assert.equal(evidenceName('verified', 'en'), 'Verified revenue')
  assert.match(categoryName('digital', 'en'), /Digital/)
  assert.equal(skillName('编程', 'en'), 'Coding')
  // 未知值原样回退，不丢数据
  assert.equal(valueName('某个新技能', 'en'), '某个新技能')
  assert.equal(kindName('unknown-kind', 'en'), 'unknown-kind')
})

test('codedError/localizeError：中文默认兼容单测，英文重译', () => {
  const error = codedError('error.fileTooBig1mb')
  assert.match(error.message, /1MB/)
  assert.equal(localizeError(error, 'zh'), error.message)
  assert.match(localizeError(error, 'en'), /1MB/)
  assert.notEqual(localizeError(error, 'en'), error.message)
  // 普通 Error 与非 Error 值不抛错
  assert.equal(localizeError(new Error('boom'), 'en'), 'boom')
  assert.equal(typeof localizeError(null, 'en'), 'string')
})

test('Intl 本地化：数字/货币/相对时间', () => {
  assert.equal(formatNumber(1234567, 'en'), '1,234,567')
  assert.match(formatCurrency(99, 'USD', 'en'), /\$99/)
  const now = Date.parse('2026-12-14T12:00:00Z')
  assert.equal(relativeTimeLabel('2026-12-14T11:59:30Z', now, 'zh'), '刚刚')
  assert.equal(relativeTimeLabel('2026-12-14T11:59:30Z', now, 'en'), 'just now')
  assert.match(relativeTimeLabel('2026-12-14T10:00:00Z', now, 'en'), /2 h ago/)
})

test('覆盖率门禁：词条键集对齐且无未走词条的中文', () => {
  const output = execFileSync('node', ['scripts/check-i18n.mjs'], { encoding: 'utf8' })
  assert.match(output, /missingEn=0/)
  assert.match(output, /violations=0/)
  assert.match(output, /missingKeys=0/)
})
