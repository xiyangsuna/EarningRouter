#!/usr/bin/env node
// Snapshot referential-integrity gate for the published static data in
// docs/. This is the thin domain-specific layer no off-the-shelf tool
// covers: cross-file contract checks between the Python data builder
// (earningrouter/build_data.py: split_static_catalog) and the frontend
// lazy loader (src/catalog.ts: loadCatalog / createDetailLoader):
//   - index head stays light (project/platform cards only; jobs/signals/
//     archived live in shards)
//   - every shard referenced by the manifest exists, parses, matches its
//     declared kind/count; no orphan shard files on disk; manifest order
//     is canonical (per-kind indices 0..n-1 contiguous) because the
//     frontend merges in manifest order
//   - item ids unique across index + shards; archived ids disjoint
//   - details shards: every detail id routes to sha256(id)[:8] % N,
//     ids unique across shards, every hasDetail item covered, no orphans
//   - generatedAt identical across index/shards/details (no mixed publish)
//   - stats counts (jobs/signals/projects/platforms) match merged catalog
//   - docs/hot.json parses with a valid generatedAt
//
// Borrowed layers (do not re-implement here):
//   - gzip volume budgets: size-limit + @size-limit/file, configured in
//     scripts/.size-limit.json, run by CI alongside this script
//   - JSON shape/schema: ajv-cli with scripts/snapshot.schema.json and
//     scripts/hot.schema.json
//
// Usage: node scripts/check-snapshot.mjs [docsDir]
// Exit code 0 = gate passed, 1 = violations found (listed on stdout).
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

// Frontend detail routing (src/catalog.ts createDetailLoader) addresses
// bucket files as details-<bucket>.json with bucketCount defaulting to
// DETAIL_BUCKET_COUNT=8; App passes detailsFiles but does not override
// bucketCount from its length. Until the frontend wires bucketCount to
// detailsFiles.length, the published files must stay exactly
// details-0..7.json or buckets would be mis-addressed.
export const EXPECTED_DETAIL_SHARDS = 8

/** Detail shard bucket for an item id (mirrors build_data.py routing). */
export function detailBucket(id, shardCount) {
  const hex = createHash('sha256').update(id).digest('hex')
  return parseInt(hex.slice(0, 8), 16) % shardCount
}

/**
 * Run all snapshot checks against a docs directory.
 * Returns { ok, errors, warnings, stats } and never throws on bad data.
 */
export function checkSnapshot(docsDir) {
  const errors = []
  const warnings = []
  const stats = { indexItems: 0, shardItems: 0, archivedItems: 0, details: 0 }
  const fail = message => errors.push(message)
  // Cap repeated violations of one kind so a mass failure stays readable.
  const capped = (label, list) => {
    if (!list.length) return
    const shown = list.slice(0, 5).join('；')
    fail(`${label}（共 ${list.length} 处）：${shown}${list.length > 5 ? '；…' : ''}`)
  }

  const readJson = (filePath, label) => {
    if (!existsSync(filePath)) { fail(`${label} 缺失：${filePath}`); return null }
    let buffer
    try { buffer = readFileSync(filePath) } catch (error) { fail(`${label} 读取失败：${error.message}`); return null }
    try { return { value: JSON.parse(buffer.toString('utf8')) } }
    catch (error) { fail(`${label} JSON 解析失败：${error.message}`); return null }
  }

  // --- index (data.json) -------------------------------------------------
  const indexFile = readJson(path.join(docsDir, 'data.json'), 'docs/data.json')
  if (!indexFile) return { ok: false, errors, warnings, stats }
  const index = indexFile.value
  if (!Array.isArray(index.items)) { fail('data.json 缺少 items 列表'); return { ok: false, errors, warnings, stats } }
  const generatedAt = index.generatedAt
  if (typeof generatedAt !== 'string' || !Number.isFinite(Date.parse(generatedAt))) {
    fail('data.json generatedAt 缺失或不可解析')
  }
  const checkGeneratedAt = (label, value) => {
    if (value !== generatedAt) fail(`${label} generatedAt 与 data.json 不一致（${value} ≠ ${generatedAt}），疑似混合发布`)
  }

  const activeIds = new Set()
  const archivedIds = new Set()
  const kindCounts = { job: 0, signal: 0, project: 0, platform: 0 }
  const hasDetailIds = new Set()
  const dupIds = []
  const register = (item, target, where) => {
    if (!item || typeof item.id !== 'string' || !item.id) { dupIds.push(`${where} 有条目缺 id`); return }
    if (activeIds.has(item.id) || archivedIds.has(item.id)) dupIds.push(`${item.id}（${where}）`)
    target.add(item.id)
    if (item.hasDetail === true) hasDetailIds.add(item.id)
  }

  stats.indexItems = index.items.length
  const headKindViolations = []
  for (const item of index.items) {
    if (item?.kind !== 'project' && item?.kind !== 'platform') {
      headKindViolations.push(`${item?.id ?? '?'} kind=${item?.kind ?? '?'}`)
    }
    if (item?.kind in kindCounts) kindCounts[item.kind]++
    register(item, activeIds, 'data.json 索引')
  }
  capped('索引混入非首屏条目（应只含 project/platform）', headKindViolations)
  if (Array.isArray(index.archived) && index.archived.length && Array.isArray(index.shards) && index.shards.length) {
    fail(`data.json 索引 archived 非空（${index.archived.length} 条），分片格式下归档应只在 shards/archived-*.json`)
  }

  // --- catalog shards ----------------------------------------------------
  const manifest = Array.isArray(index.shards) ? index.shards : []
  if (!manifest.length) {
    warnings.push('data.json 无 shards 清单（旧格式），跳过分片与详情路由校验')
  } else {
    const seenKinds = []
    const nextIndexByKind = new Map()
    const orderViolations = []
    const manifestFiles = new Set()
    for (const entry of manifest) {
      const file = entry?.file
      const kind = entry?.kind
      if (typeof file !== 'string' || typeof kind !== 'string') { fail(`分片清单条目不完整：${JSON.stringify(entry)}`); continue }
      manifestFiles.add(file)
      const match = new RegExp(`^shards/${kind}-(\\d+)\\.json$`).exec(file)
      if (!match) { orderViolations.push(`${file} 不符合 shards/<kind>-<n>.json 命名`); continue }
      const shardIndex = Number(match[1])
      if (!seenKinds.includes(kind)) seenKinds.push(kind)
      else if (seenKinds[seenKinds.length - 1] !== kind) orderViolations.push(`${file} 与同 kind 分片不连续（前端按清单顺序合并）`)
      const expected = nextIndexByKind.get(kind) ?? 0
      if (shardIndex !== expected) orderViolations.push(`${file} 序号应为 ${expected}`)
      nextIndexByKind.set(kind, expected + 1)

      const shardFile = readJson(path.join(docsDir, file), `分片 ${file}`)
      if (!shardFile) continue
      const shard = shardFile.value
      checkGeneratedAt(`分片 ${file}`, shard.generatedAt)
      if (shard.kind !== kind) fail(`分片 ${file} kind=${shard.kind} 与清单 ${kind} 不一致`)
      if (!Array.isArray(shard.items)) { fail(`分片 ${file} 缺少 items 列表`); continue }
      if (shard.items.length !== entry.count) fail(`分片 ${file} 条数 ${shard.items.length} 与清单 count=${entry.count} 不一致`)
      const kindViolations = []
      for (const item of shard.items) {
        if (kind !== 'archived' && item?.kind !== kind) kindViolations.push(`${item?.id ?? '?'} kind=${item?.kind ?? '?'}`)
        if (kind !== 'archived' && item?.kind in kindCounts) kindCounts[item.kind]++
        register(item, kind === 'archived' ? archivedIds : activeIds, file)
      }
      capped(`分片 ${file} 混入异 kind 条目`, kindViolations)
      if (kind === 'archived') stats.archivedItems += shard.items.length
      else stats.shardItems += shard.items.length
    }
    capped('分片清单顺序/命名不规范', orderViolations)

    const shardsDir = path.join(docsDir, 'shards')
    if (existsSync(shardsDir)) {
      for (const name of readdirSync(shardsDir)) {
        if (name.endsWith('.json') && !manifestFiles.has(`shards/${name}`)) {
          fail(`分片目录有清单外文件 shards/${name}（疑似过期残留，会被误发上线）`)
        }
      }
    }
  }
  capped('条目 id 重复或缺失', dupIds)

  // stats cross-check against the merged catalog
  if (index.stats && typeof index.stats === 'object') {
    for (const [statKey, kind] of [['jobs', 'job'], ['signals', 'signal'], ['projects', 'project'], ['platforms', 'platform']]) {
      const declared = index.stats[statKey]
      if (typeof declared === 'number' && declared !== kindCounts[kind]) {
        fail(`stats.${statKey}=${declared} 与合并后 ${kind} 条数 ${kindCounts[kind]} 不一致`)
      }
    }
  }

  // --- detail shards -----------------------------------------------------
  const detailsFiles = Array.isArray(index.detailsFiles) ? index.detailsFiles : []
  if (manifest.length) {
    const expectedDetailFiles = Array.from({ length: EXPECTED_DETAIL_SHARDS }, (_, i) => `details-${i}.json`)
    if (detailsFiles.length !== EXPECTED_DETAIL_SHARDS || detailsFiles.some((file, i) => file !== expectedDetailFiles[i])) {
      fail(`detailsFiles 应为 details-0..${EXPECTED_DETAIL_SHARDS - 1}.json 共 ${EXPECTED_DETAIL_SHARDS} 片（前端按桶号寻址 details-<bucket>.json），实际：${detailsFiles.join(', ') || '空'}`)
    }
    // detailsFile 是旧版单文件入口指针：可指向 details.json 兼容桩，
    // 也可指向某个详情分片；只要求它指向真实存在的文件。
    if (index.detailsFile && index.detailsFile !== 'details.json' && !detailsFiles.includes(index.detailsFile)) {
      fail(`detailsFile=${index.detailsFile} 既不是 details.json 兼容桩，也不在 detailsFiles 清单内`)
    }
    if (index.detailsFile && !existsSync(path.join(docsDir, index.detailsFile))) {
      fail(`detailsFile=${index.detailsFile} 指向的文件不存在`)
    }
    const stub = readJson(path.join(docsDir, 'details.json'), 'docs/details.json（详情兼容桩）')
    if (stub) {
      checkGeneratedAt('details.json', stub.value.generatedAt)
      const stubFiles = Array.isArray(stub.value.detailsFiles) ? stub.value.detailsFiles : []
      const sameSet = stubFiles.length === detailsFiles.length && stubFiles.every(f => detailsFiles.includes(f))
      if (!sameSet) fail('details.json 的 detailsFiles 与 data.json 不一致（兼容桩过期）')
    }
    const detailOwner = new Map()
    const misrouted = []
    const dupDetails = []
    detailsFiles.forEach((file, shardIndex) => {
      const detailFile = readJson(path.join(docsDir, file), `详情分片 ${file}`)
      if (!detailFile) return
      checkGeneratedAt(`详情分片 ${file}`, detailFile.value.generatedAt)
      const details = detailFile.value.details
      if (!details || typeof details !== 'object' || Array.isArray(details)) { fail(`详情分片 ${file} 缺少 details 对象`); return }
      for (const id of Object.keys(details)) {
        if (detailOwner.has(id)) dupDetails.push(`${id}（${detailOwner.get(id)} 与 ${file}）`)
        detailOwner.set(id, file)
        const bucket = detailBucket(id, detailsFiles.length)
        if (bucket !== shardIndex) misrouted.push(`${id} 在 ${file}，应路由到 details-${bucket}.json`)
      }
    })
    stats.details = detailOwner.size
    capped('详情 id 路由错误（sha256(id)[:8] % 分片数）', misrouted)
    capped('详情 id 跨分片重复', dupDetails)
    const missing = [...hasDetailIds].filter(id => !detailOwner.has(id))
    capped('hasDetail 条目缺详情', missing)
    const allIds = new Set([...activeIds, ...archivedIds])
    const orphans = [...detailOwner.keys()].filter(id => !allIds.has(id))
    capped('详情孤儿（目录中无此 id）', orphans)
  }

  // --- hot.json ----------------------------------------------------------
  const hotFile = readJson(path.join(docsDir, 'hot.json'), 'docs/hot.json')
  if (hotFile) {
    if (typeof hotFile.value.generatedAt !== 'string' || !Number.isFinite(Date.parse(hotFile.value.generatedAt))) {
      fail('hot.json generatedAt 缺失或不可解析')
    }
  }

  return { ok: errors.length === 0, errors, warnings, stats }
}

function main() {
  const docsDir = path.resolve(process.argv[2] ?? path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'docs'))
  const { ok, errors, warnings, stats } = checkSnapshot(docsDir)
  console.log(`快照完整性校验：${docsDir}（体积预算由 size-limit 负责，见 scripts/.size-limit.json）`)
  console.log(`  索引 ${stats.indexItems} 条 + 分片 ${stats.shardItems} 条 + 归档 ${stats.archivedItems} 条；详情 ${stats.details} 条`)
  for (const warning of warnings) console.log(`  WARN ${warning}`)
  for (const error of errors) console.log(`  FAIL ${error}`)
  console.log(ok ? '快照门禁通过' : `快照门禁失败：${errors.length} 处问题`)
  process.exit(ok ? 0 : 1)
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main()
