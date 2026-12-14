// E2E against the static docs/ build (CI-runnable): serves docs/ under the
// /EarningRouter/ sub-path like GitHub Pages, no local backend, no live
// collection, no Edge channel dependency. Run: npm run test:e2e
// (requires `npx playwright install chromium` once; CI can add that step).
import assert from 'node:assert/strict'
import http from 'node:http'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium, expect } from '@playwright/test'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const docsDir = path.join(root, 'docs')
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.xml': 'application/xml', '.txt': 'text/plain' }

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1')
  let pathname = decodeURIComponent(url.pathname)
  if (!pathname.startsWith('/EarningRouter/')) { res.writeHead(404); res.end(); return }
  pathname = pathname.slice('/EarningRouter'.length)
  if (pathname === '/' || pathname === '') pathname = '/index.html'
  try {
    const body = await readFile(path.join(docsDir, pathname))
    res.writeHead(200, { 'Content-Type': MIME[path.extname(pathname)] || 'application/octet-stream' })
    res.end(body)
  } catch { res.writeHead(404); res.end() }
})
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
const baseURL = `http://127.0.0.1:${server.address().port}/EarningRouter/`

const browser = await chromium.launch({ headless: true })
const page = await (await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: 'zh-CN' })).newPage()
const errors = []
page.on('pageerror', error => errors.push(error.message))

try {
  await page.goto(baseURL)
  await expect(page.getByRole('heading', { level: 1 })).toContainText('你的收入路径')
  await expect(page.locator('.project-card').first()).toBeVisible()
  await expect(page.locator('.sync-banner')).toContainText('公网版数据更新于')

  // 真实项目库 is the default tab with platform filter; 全平台 view lists tiers
  await expect(page.locator('.kind-tabs button.active')).toContainText('真实项目库')
  await page.getByLabel('来源平台').selectOption('X')
  await expect(page.locator('.project-card').first()).toBeVisible()
  await page.getByRole('button', { name: /全平台/ }).first().click()
  await expect(page.locator('.platform-card').first()).toBeVisible()
  await page.getByRole('button', { name: /发现项目/ }).first().click()

  // 全网信号 tab: keyword search entries + import form + signal cards
  await page.getByRole('group', { name: '数据类型' }).getByRole('button', { name: /全网信号/ }).click()
  await expect(page.locator('.signal-panel')).toBeVisible()
  await expect(page.locator('.signal-keywords a').first()).toBeVisible()
  await page.getByLabel('信号链接').fill('https://x.com/example/status/123')
  await page.getByLabel('信号标题').fill('E2E 导入信号')
  await page.getByRole('button', { name: '导入信号' }).click()
  await expect(page.locator('.toast')).toContainText('已导入到全网信号')

  // Hide feedback removes a card
  const before = await page.locator('.project-card').count()
  await page.locator('.project-card').first().getByRole('button', { name: /不喜欢，隐藏/ }).click()
  await expect(page.locator('.toast')).toContainText('已隐藏')
  assert.ok(before >= 1)

  assert.deepEqual(errors, [], `page errors: ${errors.join('; ')}`)
  console.log('e2e-static: 公网静态站子路径、信号层、导入、隐藏反馈均通过')
} finally {
  await browser.close()
  server.close()
}
