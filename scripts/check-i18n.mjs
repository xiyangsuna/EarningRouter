// i18n 词条覆盖率检查：扫描 src 中文字符串未走词条的清单。
// 用法：node scripts/check-i18n.mjs [--write-report]
// 规则：
//  1. src/i18n.ts 的 zh/en 键集必须一致；
//  2. 代码中 t('key') / translate(lang, 'key') 引用的键必须存在；
//  3. 含中文的字符串字面量与 JSX 文本必须走词条，未走词条的逐条
//     列为违规；确属规范值/内容层/正则/保留导出的，在
//     scripts/i18n-allowlist.json 明示豁免并写理由。
// 违规非空时退出码 1。报告写入 docs/i18n-coverage.md。
import { readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join, relative } from 'node:path'

const root = new URL('..', import.meta.url).pathname
const CJK = /[一-鿿]/

function listFiles(dir) {
  const out = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) out.push(...listFiles(path))
    else if (/\.(ts|tsx)$/.test(entry.name)) out.push(path)
  }
  return out
}

/** 去掉注释（保留字符串内容），返回与原文等长的掩码文本便于定位行号。 */
function stripComments(source) {
  let out = ''
  let i = 0
  let state = 'code' // code | single | double | template | line | block | regex
  let regexAllowed = true
  while (i < source.length) {
    const ch = source[i]
    const next = source[i + 1] || ''
    if (state === 'code') {
      if (ch === '/' && next === '/') { state = 'line'; out += '  '; i += 2; continue }
      if (ch === '/' && next === '*') { state = 'block'; out += '  '; i += 2; continue }
      if (ch === "'") state = 'single'
      else if (ch === '"') state = 'double'
      else if (ch === '`') state = 'template'
      else if (ch === '/' && regexAllowed) state = 'regex'
      if (!/\s/.test(ch)) regexAllowed = /[(,=:[!&|?{};]/.test(ch) || /\b(return|typeof|case)$/.test(out.slice(-8))
      out += ch; i += 1; continue
    }
    if (state === 'line') {
      if (ch === '\n') { state = 'code'; out += ch } else out += ' '
      i += 1; continue
    }
    if (state === 'block') {
      if (ch === '*' && next === '/') { state = 'code'; out += '  '; i += 2; continue }
      out += ch === '\n' ? '\n' : ' '; i += 1; continue
    }
    if (state === 'single' || state === 'double') {
      const quote = state === 'single' ? "'" : '"'
      out += ch
      if (ch === '\\') { out += next; i += 2; continue }
      if (ch === quote || ch === '\n') state = 'code'
      i += 1; continue
    }
    if (state === 'template') {
      out += ch
      if (ch === '\\') { out += next; i += 2; continue }
      if (ch === '`') state = 'code'
      i += 1; continue
    }
    if (state === 'regex') {
      out += ch
      if (ch === '\\') { out += next; i += 2; continue }
      if (ch === '[') {
        // 字符类内 / 不结束
        while (i < source.length && source[i] !== ']') { i += 1; out += source[i] || '' }
        continue
      }
      if (ch === '/' || ch === '\n') { state = 'code'; regexAllowed = false }
      i += 1; continue
    }
    out += ch; i += 1
  }
  return out
}

/** 提取字符串字面量（单/双/模板）与正则字面量，返回 {kind, text, line}。 */
function extractLiterals(code) {
  const literals = []
  let i = 0
  let line = 1
  let regexAllowed = true
  const advance = (text) => { line += (text.match(/\n/g) || []).length }
  while (i < code.length) {
    const ch = code[i]
    if (ch === '\n') { line += 1; i += 1; continue }
    if (ch === "'" || ch === '"' || ch === '`') {
      const quote = ch
      const startLine = line
      let j = i + 1
      let text = ''
      while (j < code.length) {
        const c = code[j]
        if (c === '\\') { text += code[j + 1] || ''; j += 2; continue }
        if (c === quote) break
        if (quote !== '`' && c === '\n') break
        text += c; j += 1
      }
      literals.push({ kind: quote === '`' ? 'template' : 'string', text, line: startLine, start: i, end: j })
      advance(code.slice(i, j + 1))
      i = j + 1
      regexAllowed = false
      continue
    }
    if (ch === '/' && regexAllowed) {
      const startLine = line
      let j = i + 1
      let text = ''
      let inClass = false
      while (j < code.length) {
        const c = code[j]
        if (c === '\\') { text += c + (code[j + 1] || ''); j += 2; continue }
        if (c === '[') inClass = true
        if (c === ']') inClass = false
        if ((c === '/' && !inClass) || c === '\n') break
        text += c; j += 1
      }
      literals.push({ kind: 'regex', text, line: startLine, start: i, end: j })
      advance(code.slice(i, j + 1))
      i = j + 1
      regexAllowed = false
      continue
    }
    if (!/\s/.test(ch)) regexAllowed = /[(,=:[!&|?{};]/.test(ch)
    i += 1
  }
  return literals
}

const allowlist = JSON.parse(readFileSync(join(root, 'scripts/i18n-allowlist.json'), 'utf8'))
function exemptionFor(file, text, lineText) {
  for (const rule of allowlist.rules) {
    if (rule.file && rule.file !== file) continue
    if (rule.filePrefix && !file.startsWith(rule.filePrefix)) continue
    if (rule.match && !text.includes(rule.match)) continue
    if (rule.matchRegex && !new RegExp(rule.matchRegex).test(text)) continue
    if (rule.lineRegex && !new RegExp(rule.lineRegex).test(lineText)) continue
    return rule.reason
  }
  return null
}

// 词条键集
const i18nSource = readFileSync(join(root, 'src/i18n.ts'), 'utf8')
function dictKeys(blockStart, blockEnd) {
  const slice = i18nSource.slice(blockStart, blockEnd)
  return new Set([...slice.matchAll(/^\s*'([a-zA-Z0-9_.]+)':/gm)].map(m => m[1]))
}
const zhStart = i18nSource.indexOf('const zh = {')
const enStart = i18nSource.indexOf('const en: Record<MessageKey, string> = {')
const enEnd = i18nSource.indexOf('const dictionaries')
const zhKeys = dictKeys(zhStart, enStart)
const enKeys = dictKeys(enStart, enEnd)
const missingInEn = [...zhKeys].filter(key => !enKeys.has(key))
const missingInZh = [...enKeys].filter(key => !zhKeys.has(key))

const files = listFiles(join(root, 'src')).sort()
let totalLiterals = 0
let cjkLiterals = 0
let cjkJsxTexts = 0
let exemptCount = 0
const violations = []
const exemptions = []
const missingKeys = []

for (const file of files) {
  const rel = relative(root, file)
  const raw = readFileSync(file, 'utf8')
  const code = stripComments(raw)
  const lines = code.split('\n')
  const literals = extractLiterals(code)
  totalLiterals += literals.length

  // t('key') 引用校验
  for (const match of code.matchAll(/\bt\('([a-zA-Z0-9_.]+)'/g)) {
    if (!zhKeys.has(match[1])) missingKeys.push({ file: rel, key: match[1] })
  }
  for (const match of code.matchAll(/\btranslate\([^,]+,\s*'([a-zA-Z0-9_.]+)'/g)) {
    if (!zhKeys.has(match[1])) missingKeys.push({ file: rel, key: match[1] })
  }

  const literalSpans = []
  for (const literal of literals) {
    literalSpans.push([literal.start, literal.end])
    if (!CJK.test(literal.text)) continue
    cjkLiterals += 1
    const lineText = lines[literal.line - 1] || ''
    if (literal.kind === 'regex') {
      exemptCount += 1
      exemptions.push({ file: rel, line: literal.line, text: literal.text.slice(0, 60), reason: '正则字面量（匹配模式，非 UI 文案）' })
      continue
    }
    const reason = exemptionFor(rel, literal.text, lineText)
    if (reason) {
      exemptCount += 1
      exemptions.push({ file: rel, line: literal.line, text: literal.text.slice(0, 60), reason })
    } else {
      violations.push({ file: rel, line: literal.line, text: literal.text.slice(0, 80) })
    }
  }

  // JSX 文本：去掉字面量后仍含中文的片段
  if (rel.endsWith('.tsx')) {
    let masked = code.split('')
    for (const [start, end] of literalSpans) {
      for (let k = start; k <= end && k < masked.length; k += 1) {
        if (masked[k] !== '\n') masked[k] = ' '
      }
    }
    const maskedText = masked.join('')
    for (const match of maskedText.matchAll(/>([^<>{}]*[一-鿿][^<>{}]*)</g)) {
      const text = match[1].trim()
      if (!text) continue
      cjkJsxTexts += 1
      const line = maskedText.slice(0, match.index).split('\n').length
      const reason = exemptionFor(rel, text, lines[line - 1] || '')
      if (reason) {
        exemptCount += 1
        exemptions.push({ file: rel, line, text: text.slice(0, 60), reason })
      } else {
        violations.push({ file: rel, line, text: text.slice(0, 80) })
      }
    }
  }
}

const byReason = new Map()
for (const item of exemptions) byReason.set(item.reason, (byReason.get(item.reason) || 0) + 1)

const report = []
report.push('# i18n 词条覆盖率报告')
report.push('')
report.push(`生成：node scripts/check-i18n.mjs（扫描 src/**/*.{ts,tsx}，共 ${files.length} 个文件）`)
report.push('')
report.push('## 数字')
report.push('')
report.push(`- 词条键：zh ${zhKeys.size} / en ${enKeys.size}（缺失 en ${missingInEn.length}，缺失 zh ${missingInZh.length}）`)
report.push(`- 字符串/模板/正则字面量总数：${totalLiterals}`)
report.push(`- 含中文的字面量：${cjkLiterals}；含中文的 JSX 文本：${cjkJsxTexts}`)
report.push(`- 明示豁免：${exemptCount}`)
report.push(`- 未走词条的违规：${violations.length}`)
report.push(`- 引用了不存在的词条键：${missingKeys.length}`)
report.push('')
report.push('## 豁免清单（按理由汇总）')
report.push('')
for (const [reason, count] of [...byReason.entries()].sort((a, b) => b[1] - a[1])) {
  report.push(`- ${count} 处：${reason}`)
}
report.push('')
report.push('## 豁免明细（文件:行）')
report.push('')
const byFile = new Map()
for (const item of exemptions) {
  if (!byFile.has(item.file)) byFile.set(item.file, [])
  byFile.get(item.file).push(item)
}
for (const [file, items] of [...byFile.entries()].sort()) {
  report.push(`### ${file}（${items.length} 处）`)
  for (const item of items) report.push(`- L${item.line} \`${item.text}\` — ${item.reason}`)
  report.push('')
}
report.push('## 违规清单（未走词条）')
report.push('')
if (!violations.length) report.push('无。')
for (const item of violations) report.push(`- ${item.file}:L${item.line} \`${item.text}\``)
report.push('')
report.push('## 缺失词条键')
report.push('')
if (!missingKeys.length && !missingInEn.length && !missingInZh.length) report.push('无。')
for (const item of missingKeys) report.push(`- 引用不存在的键 ${item.key}（${item.file}）`)
for (const key of missingInEn) report.push(`- en 缺失 ${key}`)
for (const key of missingInZh) report.push(`- zh 缺失 ${key}`)
report.push('')

writeFileSync(join(root, 'docs/i18n-coverage.md'), report.join('\n'))
console.log(`keys zh=${zhKeys.size} en=${enKeys.size} missingEn=${missingInEn.length} missingZh=${missingInZh.length}`)
console.log(`literals=${totalLiterals} cjk=${cjkLiterals} jsxCjk=${cjkJsxTexts} exempt=${exemptCount} violations=${violations.length} missingKeys=${missingKeys.length}`)
for (const item of violations.slice(0, 40)) console.log(`VIOLATION ${item.file}:L${item.line} ${item.text}`)
for (const item of missingKeys.slice(0, 20)) console.log(`MISSING KEY ${item.key} in ${item.file}`)
process.exit(violations.length || missingKeys.length || missingInEn.length || missingInZh.length ? 1 : 0)
