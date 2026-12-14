#!/usr/bin/env node
// v0.17 移动端巡检 + 首屏请求实测：
//   python3 -m http.server 4187 --directory docs &
//   node tests/mobile-screenshots.mjs [baseUrl]
// 输出 docs/screenshots/*.png，并打印首屏渲染前的数据请求清单
// （gzip 按构建产物文件实测）与详情单片请求验证。
import { chromium } from 'playwright-core'
import { mkdir, readFile } from 'node:fs/promises'
import { gzipSync } from 'node:zlib'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const base = process.argv[2] || 'http://127.0.0.1:4187/'
const shotsDir = path.join(root, 'docs', 'screenshots')
await mkdir(shotsDir, { recursive: true })

const gzipOf = async (file) => gzipSync(await readFile(path.join(root, 'docs', file))).length

const browser = await chromium.launch()
const page = await browser.newPage({
  viewport: { width: 390, height: 844 },
  deviceScaleFactor: 2,
  isMobile: true,
  hasTouch: true,
  userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1',
})

const requests = []
const started = Date.now()
page.on('response', response => {
  const url = new URL(response.url())
  requests.push({ path: url.pathname.replace(/^\//, ''), at: Date.now() - started, status: response.status() })
})

await page.goto(base, { waitUntil: 'domcontentloaded' })
await page.waitForSelector('.project-grid .project-card', { timeout: 30000 })
const firstCardAt = Date.now() - started
await page.waitForTimeout(800)
await page.screenshot({ path: path.join(shotsDir, 'mobile-01-home.png') })

const firstScreenData = requests.filter(entry => entry.at <= firstCardAt && /\.(json)$/.test(entry.path))
let firstScreenGzip = 0
console.log(`首屏卡片渲染于 ${firstCardAt}ms，渲染前数据请求：`)
for (const entry of firstScreenData) {
  const gz = await gzipOf(entry.path).catch(() => 0)
  firstScreenGzip += gz
  console.log(`  ${entry.path} @${entry.at}ms gzip ${(gz / 1024).toFixed(1)} KiB`)
}
// 渲染必需请求 = 索引 + hot；分片为渲染后空闲预取，单独列示。
const renderRequired = firstScreenData.filter(entry => entry.path === 'data.json' || entry.path === 'hot.json')
let renderRequiredGzip = 0
for (const entry of renderRequired) renderRequiredGzip += await gzipOf(entry.path).catch(() => 0)
console.log(`首屏渲染必需数据请求 gzip: ${(renderRequiredGzip / 1048576).toFixed(3)} MiB（目标 <1.2 MiB）；渲染前全部数据请求 gzip: ${(firstScreenGzip / 1048576).toFixed(3)} MiB（含空闲预取）`)

// 筛选抽屉
await page.tap('.mobile-filter-toggle')
await page.waitForTimeout(400)
await page.screenshot({ path: path.join(shotsDir, 'mobile-02-filters.png') })
const drawerVisible = await page.evaluate(() => {
  const row = document.querySelector('.directory .filter-row')
  return row ? getComputedStyle(row).display !== 'none' : false
})
console.log(`移动端筛选抽屉展开后 filter-row 可见: ${drawerVisible}`)

// 职位 tab（分片懒加载）
await page.tap('.mobile-filter-toggle')
await page.getByRole('button', { name: /真实招募/ }).tap()
await page.waitForTimeout(600)
await page.screenshot({ path: path.join(shotsDir, 'mobile-03-jobs-loading.png') })
await page.waitForSelector('.project-grid .project-card', { timeout: 60000 })
await page.waitForTimeout(600)
await page.screenshot({ path: path.join(shotsDir, 'mobile-04-jobs.png') })
const jobShards = requests.filter(entry => entry.path.includes('shards/job-'))
console.log(`职位分片请求: ${jobShards.length} 个`)

// 空状态
await page.fill('input[type="search"]', '不存在的关键词zzzqqq')
await page.waitForTimeout(800)
await page.screenshot({ path: path.join(shotsDir, 'mobile-05-empty.png') })
const emptyVisible = await page.evaluate(() => Boolean(document.querySelector('.empty-state')))
console.log(`空状态可见: ${emptyVisible}`)

// 详情单片
await page.fill('input[type="search"]', '')
await page.waitForSelector('.project-grid .project-card', { timeout: 30000 })
const beforeDetail = requests.length
await page.tap('.project-grid .project-card .card-title-button')
await page.waitForSelector('.detail-modal', { timeout: 15000 })
await page.waitForTimeout(2500)
await page.screenshot({ path: path.join(shotsDir, 'mobile-06-detail.png') })
const detailRequests = requests.slice(beforeDetail).filter(entry => /details-\d+\.json/.test(entry.path))
let detailGzip = 0
for (const entry of detailRequests) detailGzip += await gzipOf(entry.path).catch(() => 0)
console.log(`单次详情请求: ${detailRequests.map(entry => entry.path).join(', ') || '(无，命中缓存)'}，gzip ${(detailGzip / 1048576).toFixed(2)} MiB（旧版全量约 25.8 MiB）`)

// 新鲜度条
const freshness = await page.evaluate(() => document.querySelector('.freshness-bar')?.textContent?.slice(0, 120) || '')
console.log(`新鲜度条: ${freshness}`)

await browser.close()
console.log(`截图已保存到 docs/screenshots/`)
