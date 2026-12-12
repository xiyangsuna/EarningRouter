#!/usr/bin/env node
// Zero-dependency preflight: tells a new user exactly what is missing
// instead of a raw module-not-found stack trace. Usage: npm run check
import { existsSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const [major, minor] = process.versions.node.split('.').map(Number)
let failed = false
const report = (ok, label, hint) => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${label}${ok ? '' : ` — ${hint}`}`)
  if (!ok) failed = true
}
report(major > 22 || (major === 22 && minor >= 5),
  `Node.js ${process.versions.node}（需 >= 22.5，服务端使用内置 node:sqlite）`,
  '请升级 Node.js 后重试')
report(existsSync(path.join(root, 'node_modules')),
  '依赖已安装（node_modules 存在）', '先运行 npm install')
report(existsSync(path.join(root, 'src', 'data.ts')) && existsSync(path.join(root, 'server', 'index.mjs')),
  '项目文件完整（src/ 与 server/）', '请确认在仓库根目录运行')
console.log(failed
  ? '\n未就绪：按上面提示处理后，再运行 npm run dev（开发）或 npm run build && npm start（生产）。'
  : '\n就绪：npm run dev 打开 http://127.0.0.1:5186/ ；健康检查 GET /api/health 。首次启动会采集公开来源，无网络时真实招募为空属正常，参考模式与平台入口仍可浏览。')
process.exit(failed ? 1 : 0)
