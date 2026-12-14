// i18n 线验收截图：中英两档 × 首页/热点/薅羊毛/AI搞钱/机会对比/详情 × 桌面/移动。
// 比价页（?view=price）与机会对比面板（ComparePanel）均截图。
// 用法：node scripts/i18n-screenshots.mjs [baseUrl]
import { chromium } from 'playwright-core'
import { mkdir } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const base = process.argv[2] || 'http://127.0.0.1:4199/'
const shotsDir = path.join(root, 'docs', 'screenshots')
await mkdir(shotsDir, { recursive: true })

const browser = await chromium.launch()
const shots = []

async function shoot(page, name) {
  await page.waitForTimeout(900)
  const file = path.join(shotsDir, name)
  await page.screenshot({ path: file })
  shots.push(name)
  console.log('shot', name)
}

async function runLang(lang, viewport, deviceLabel, extra = {}) {
  const context = await browser.newContext({ viewport, ...extra, locale: lang === 'en' ? 'en-US' : 'zh-CN' })
  const page = await context.newPage()
  const langParam = lang === 'en' ? 'lang=en' : 'lang=zh'
  const join = (params) => `${base}?${params ? `${params}&` : ''}${langParam}`

  // 首页
  await page.goto(join(''), { waitUntil: 'domcontentloaded' })
  await page.waitForSelector('.project-grid .project-card', { timeout: 30000 })
  await shoot(page, `i18n-${lang}-${deviceLabel}-home.png`)

  // 详情：点开第一张卡片
  await page.click('.project-grid .project-card .card-title-button')
  await page.waitForSelector('.detail-modal', { timeout: 15000 })
  await shoot(page, `i18n-${lang}-${deviceLabel}-detail.png`)
  await page.keyboard.press('Escape')
  await page.waitForTimeout(400)

  // 机会对比（比价页替身）：加入两条对比并打开面板
  const compareButtons = page.locator('.project-grid .project-card .compare-button[aria-pressed]')
  await compareButtons.nth(0).click()
  await compareButtons.nth(1).click()
  await page.waitForSelector('.compare-bar', { timeout: 10000 })
  await page.click('.compare-bar .primary-button')
  await page.waitForSelector('.compare-modal', { timeout: 15000 })
  await shoot(page, `i18n-${lang}-${deviceLabel}-compare.png`)
  await page.keyboard.press('Escape')

  // 热点 / 薅羊毛 / AI搞钱 / 全网比价
  for (const [view, selector] of [['hot', '.hot-page'], ['deals', '.deals-page'], ['ai', '.ai-page'], ['price', '.pc-page']]) {
    await page.goto(join(`view=${view}`), { waitUntil: 'domcontentloaded' })
    try {
      await page.waitForSelector(selector, { timeout: 45000, state: 'attached' })
    } catch {
      await page.reload({ waitUntil: 'domcontentloaded' })
      await page.waitForSelector(selector, { timeout: 60000, state: 'attached' })
    }
    await shoot(page, `i18n-${lang}-${deviceLabel}-${view}.png`)
  }

  // 校验：URL 仍带 lang 参数且 html lang 正确
  const url = page.url()
  const htmlLang = await page.evaluate(() => document.documentElement.lang)
  console.log(`check ${lang}/${deviceLabel}: url=${url} htmlLang=${htmlLang}`)
  await context.close()
}

await runLang('zh', { width: 1440, height: 900 }, 'desktop')
await runLang('en', { width: 1440, height: 900 }, 'desktop')
await runLang('zh', { width: 390, height: 844 }, 'mobile', {
  deviceScaleFactor: 2, isMobile: true, hasTouch: true,
  userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1',
})
await runLang('en', { width: 390, height: 844 }, 'mobile', {
  deviceScaleFactor: 2, isMobile: true, hasTouch: true,
  userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1',
})

await browser.close()
console.log(`done: ${shots.length} screenshots`)
