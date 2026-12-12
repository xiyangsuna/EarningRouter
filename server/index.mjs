import http from 'node:http'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { mkdir } from 'node:fs/promises'
import sirv from 'sirv'
import { Store } from './store.mjs'
import { Scheduler } from './scheduler.mjs'
import { platforms, sources } from './platforms.mjs'
import { healthPayload } from './health.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const development = process.argv.includes('--dev')
const syncOnly = process.argv.includes('--sync')
const requestedPort = Number(process.env.PORT || 5186)
const port = Number.isInteger(requestedPort) && requestedPort > 0 && requestedPort <= 65535 ? requestedPort : 5186
await mkdir(path.join(root, 'data'), { recursive: true })
const store = new Store(path.join(root, 'data', 'earningrouter.sqlite'), sources, platforms)
const scheduler = new Scheduler(store, platforms)
if (syncOnly) {
  await scheduler.tick()
  console.log(JSON.stringify(store.snapshot().stats, null, 2))
  store.close()
} else {
  let vite = null
  const staticFiles = !development ? sirv(path.join(root, 'dist'), { single: true }) : null
  let lastRefresh = 0
  const server = http.createServer(async (req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin')
    const host = req.headers.host
    if (host !== `127.0.0.1:${port}` && host !== `localhost:${port}`) { res.writeHead(403); res.end('Invalid host'); return }
    let pathname
    try { pathname = decodeURIComponent(new URL(req.url, `http://${host}`).pathname) } catch { res.writeHead(400); res.end(); return }
    const json = (status, value) => { res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(value)) }
    try {
      if ((pathname === '/api/health' || pathname === '/health') && req.method === 'GET') { json(200, healthPayload(store.snapshot(), { running: true, lastTick: scheduler.lastTick })); return }
      if (pathname === '/api/catalog' && req.method === 'GET') { json(200, { ...store.snapshot(), scheduler: { running: true, activeSources: [...scheduler.running.keys()], lastTick: scheduler.lastTick, mode: 'local', jobIntervalHours: 6, platformIntervalHours: 24 } }); return }
      if (pathname === '/api/sources' && req.method === 'GET') { const snapshot = store.snapshot(); json(200, { generatedAt: snapshot.generatedAt, stats: snapshot.stats, sources: snapshot.sources.map(({ cache, ...source }) => source), runs: snapshot.runs }); return }
      if (pathname === '/api/refresh' && req.method === 'POST') {
        if (req.headers.origin !== `http://${host}` || req.headers['x-earningrouter-action'] !== 'refresh') { json(403, { error: '仅允许本站发起更新检查。' }); return }
        if (Date.now() - lastRefresh < 10000) { json(429, { error: '请稍后再检查，采集仍遵守来源更新间隔。' }); return }
        if (Number(req.headers['content-length'] || 0) > 1000) { json(413, { error: '请求过大。' }); return }
        lastRefresh = Date.now(); void scheduler.tick(); json(202, { message: '已检查到期来源；未到更新周期的来源不会重复请求。' }); return
      }
      if (pathname.startsWith('/api/')) { json(404, { error: '接口不存在。' }); return }
      if (/(^|\/)(data|server|tests|\.git)(\/|$)/i.test(pathname) || /(^|\/)\.env(\/|$|\.)/i.test(pathname) || pathname.includes('..') || pathname.includes('\\') || pathname.includes('/@fs/') || pathname === '/package-lock.json') { res.writeHead(403); res.end('Private path'); return }
      if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405); res.end(); return }
      if (vite) vite.middlewares(req, res)
      else staticFiles(req, res)
    } catch (error) { console.error('Request failed:', error.message); if (!res.headersSent) json(500, { error: '服务暂时无法完成请求。' }); else res.end() }
  })
  if (development) vite = await (await import('vite')).createServer({ root, server: { middlewareMode: { server } }, appType: 'spa' })
  else server.on('upgrade', (req, socket) => socket.destroy())
  server.listen(port, '127.0.0.1', () => { console.log(`EarningRouter ready at http://127.0.0.1:${port}/ (${development ? 'development' : 'production'})`); scheduler.start() })
  let shuttingDown = false
  const shutdown = async () => { if (shuttingDown) return; shuttingDown = true; await scheduler.stop(); await vite?.close(); server.closeAllConnections(); server.close(); store.close(); process.exit(0) }
  process.on('SIGINT', shutdown); process.on('SIGTERM', shutdown)
}
