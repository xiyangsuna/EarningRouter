#!/usr/bin/env node
// v0.17 排序/匹配校准报表（脚本输出，非测试断言）：
//   node tests/calibrate.mjs
// 1) 热点 Top50 分布与平台构成（校准前/后）
// 2) 项目默认排序首屏 HN 占比（旧 featured 顺序 vs 新鲜度加权+多样性）
// 3) 20 组画像标注集 match Top5 重合率与硬约束误排计数
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { calibrateHotTop, normalizeHotPayload } from '../src/hot.ts'
import { platformOf, platformShare, rankDefault } from '../src/ranking.ts'
import { compareMatchResults, emptyProfile, scoreOpportunity } from '../src/match.ts'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const docs = path.join(root, 'docs')

function composition(items, keyOf) {
  const counts = new Map()
  for (const item of items) counts.set(keyOf(item), (counts.get(keyOf(item)) || 0) + 1)
  return [...counts.entries()].sort((a, b) => b[1] - a[1])
    .map(([name, count]) => `${name || '(空)'} ${count} (${(count / items.length * 100).toFixed(0)}%)`)
    .join(' · ')
}

const hot = normalizeHotPayload(JSON.parse(await readFile(path.join(docs, 'hot.json'), 'utf8')))
const calibrated = calibrateHotTop(hot.top)
const scores = hot.top.map(item => item.score).sort((a, b) => a - b)
console.log('== 热点 Top50 校准报表 ==')
console.log(`条目 ${hot.top.length}，热度分 min/median/max = ${scores[0]} / ${scores[Math.floor(scores.length / 2)]} / ${scores.at(-1)}`)
console.log(`校准前平台构成: ${composition(hot.top, item => item.platform)}`)
console.log(`校准后平台构成: ${composition(calibrated, item => item.platform)}`)
console.log(`校准前 Top10 平台: ${composition(hot.top.slice(0, 10), item => item.platform)}`)
console.log(`校准后 Top10 平台: ${composition(calibrated.slice(0, 10), item => item.platform)}`)
console.log(`kind 构成: ${composition(hot.top, item => item.kind)}`)
console.log(`证据构成: ${composition(hot.top, item => item.evidence || '(无)')}`)

const index = JSON.parse(await readFile(path.join(docs, 'data.json'), 'utf8'))
const projects = []
projects.push(...index.items.filter(item => item.kind === 'project'))
for (const shard of index.shards || []) {
  if (shard.kind !== 'project') continue
  const payload = JSON.parse(await readFile(path.join(docs, shard.file), 'utf8'))
  projects.push(...payload.items)
}
const now = Date.parse(index.generatedAt) || Date.now()
const legacyOrder = [...projects].sort((a, b) => Number(b.featured) - Number(a.featured))
const ranked = rankDefault(projects, now)
console.log('\n== 项目默认排序复测 ==')
console.log(`项目池 ${projects.length}，HN 总占比 ${(platformShare(projects, 'Hacker News', projects.length) * 100).toFixed(1)}%`)
for (const n of [9, 27, 50]) {
  console.log(`Top${n} HN 占比: 旧排序 ${(platformShare(legacyOrder, 'Hacker News', n) * 100).toFixed(0)}% -> 新排序 ${(platformShare(ranked, 'Hacker News', n) * 100).toFixed(0)}%`)
}
console.log(`新排序 Top9 平台: ${composition(ranked.slice(0, 9), platformOf)}`)
console.log(`新排序 Top50 平台: ${composition(ranked.slice(0, 50), platformOf)}`)

const skillSets = [
  ['编程'], ['写作'], ['设计'], ['视频剪辑'], ['编程', '写作'], ['编程', '设计'],
  ['写作', '设计'], ['视频剪辑', '写作'], ['编程', '视频剪辑'], ['设计', '视频剪辑'],
  ['编程', '写作', '设计'], ['编程', '写作', '视频剪辑'], ['写作', '设计', '视频剪辑'],
  ['编程', '设计', '视频剪辑'], ['编程'], ['写作'], ['设计'], ['视频剪辑'],
  ['编程', '写作'], ['设计', '写作'],
]
const pool = []
for (let i = 0; i < 8; i++) {
  pool.push({
    id: `good-${i}`, title: `好项目${i}`, description: '', platform: 'X', mode: 'online',
    budget: i % 2 ? 'low' : 'zero', regions: i % 3 ? ['CN'] : ['global'], difficulty: '入门',
    skills: [['编程', '写作'], ['设计'], ['视频剪辑'], ['编程'], ['写作', '设计'], ['编程', '视频剪辑'], ['写作'], ['设计', '视频剪辑']][i],
    risk: '较低', kind: 'project',
  })
}
for (let i = 0; i < 4; i++) {
  pool.push({
    id: `trap-${i}`, title: `陷阱${i}`, description: '编程 写作 设计 视频剪辑', platform: 'X', mode: 'online',
    budget: 'high', regions: ['NA'], difficulty: '入门',
    skills: ['编程', '写作', '设计', '视频剪辑'], risk: '较低', kind: 'project',
  })
}
for (let i = 0; i < 4; i++) {
  pool.push({
    id: `mid-${i}`, title: `普通${i}`, description: '', platform: 'X', mode: 'online',
    budget: 'unknown', regions: ['unknown'], difficulty: '未知',
    skills: [['编程'], ['写作'], ['设计'], ['视频剪辑']][i], risk: '中等', kind: 'project',
  })
}
const hitsOf = (profile, item) => profile.skills.filter(skill => item.skills.includes(skill)).length
let overlapTotal = 0
let trapInTop5 = 0
let hardInTop5 = 0
console.log('\n== match Top5 标注集复测（20 组画像）==')
skillSets.forEach((skills, index) => {
  const profile = {
    ...emptyProfile, skills, region: 'CN', budget: index % 2 ? 'low' : 'zero',
    modePreference: 'online', riskPreference: 'low', weeklyHours: 10,
  }
  const annotated = pool
    .filter(item => item.id.startsWith('good-'))
    .sort((a, b) => hitsOf(profile, b) - hitsOf(profile, a) || a.id.localeCompare(b.id))
    .slice(0, 5)
    .map(item => item.id)
  const scored = pool
    .map(item => ({ item, result: scoreOpportunity(profile, item) }))
    .sort((a, b) => compareMatchResults(a.result, b.result))
    .slice(0, 5)
  const topIds = scored.map(entry => entry.item.id)
  const overlap = topIds.filter(id => annotated.includes(id)).length / 5
  overlapTotal += overlap
  trapInTop5 += topIds.filter(id => id.startsWith('trap-')).length
  hardInTop5 += scored.filter(entry => entry.result.hardViolation).length
  console.log(`画像${index + 1} [${skills.join('/')}] Top5=${topIds.join(',')} 重合率=${overlap.toFixed(2)}`)
})
console.log(`平均 Top5 重合率: ${(overlapTotal / skillSets.length).toFixed(3)}；硬约束误排入 Top5: ${hardInTop5} 条（陷阱条目 ${trapInTop5} 条）`)
