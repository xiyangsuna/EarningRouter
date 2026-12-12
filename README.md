# 盈路 EarningRouter · 找到你的下一条收入路径

**公网网站：https://xiyangsuna.github.io/EarningRouter/**（打开即完整应用：筛选/搜索/画像匹配/对比/行动清单/跟进/回本测算全可用，手机也能用；职位数据每小时自动更新，个人数据只存你的浏览器）

EarningRouter 是一个探索全球实体与线上赚钱机会的公网网站与本地仪表盘：把分散在各平台的变现入口、公开招募职位与人工整理的参考模式汇集到一个目录里，按地区、技能、启动成本、难度等维度筛选，并为每条机会标注商业模式、结算方式与风险提示，帮助你在投入时间和资金之前先看清全貌。

> ⚠️ 重要区分：本仓库与个人学习聚合平台 [LearningRouter](https://github.com/xiyangsuna/LearningRouter)（公网页面：https://xiyangsuna.github.io/LearningRouter/）名称仅差一个字母，但为**两个完全不同的项目**，请勿混淆。LearningRouter 聚合学习信息；EarningRouter（盈路）探索赚钱机会。

## 解决什么问题

- 赚钱机会信息分散在几十个平台，资格、地区、收款条件各不相同，逐个核查成本高；
- 平台宣传的收入数字容易误导，需要把「官方入口」「真实招募」「参考模式」严格分开标注；
- 很多机会有地区、许可、税务与保险门槛，启动前需要风险清单而不是鸡汤。

## 核心功能

- **四类数据严格区分**：平台变现入口（48 个官方入驻/变现入口）、真实招募（8 个公开 API/RSS 职位源，跨来源同岗自动去重合并）、全网信号（见下）、参考模式（63 条人工整理的机会模式，明确标注为参考、不冒充真实订单）。
- **全网信号层（v0.5）**：赚钱机会不只在招聘站。YouTube 11 个精选频道官方 RSS + Telegram 5 个公开频道预览页自动收集；X / 小红书 / 抖音 / B站 / 知乎无公开接口，只做 23 个经核验账号的精选目录（主页直链或站内搜名直达，明确标注）+ 关键词直达搜索，不抓取内容；也可粘贴任意平台链接导入自己的信号。每条标注来源方式（自动收集/精选目录/我的导入），卖课/保证收益类重点风险提示。
- **商机发现（v0.5）**：独立视图按 8 个主题聚合真实收集证据（信号/职位/入口/参考计数、覆盖渠道、最近出现），趋势标签为启发式判断（非市场调研，不编造市场规模/收益，样本少如实标注）；商机卡含适合人群、成本/难度/风险、第一步行动、防骗提示与可点开证据清单，可筛选、收藏跟进、按画像匹配排序。
- **多维筛选与搜索**：分类（技能接单、数字产品、电商贸易、内容创作、本地服务、实体经营、资产租赁、平台任务）、线上/线下、启动成本、适用地区、难度、数据来源，支持关键词搜索、排序与分页。
- **详情与风险提示**：每条机会含收入模式、结算说明、相对风险、风险备注与起步步骤；真实职位保留来源署名与原始申请链接。
- **公网网站（v0.3）**：GitHub Pages 静态完整应用，GitHub Actions 每小时采集公开来源生成 `docs/data.json` 并重建站点；职位每小时刷新、平台入口每 24 小时检查，失败来源保留上次快照并标注。画像/收藏/跟进/备注只存浏览器 localStorage，不上传。
- **更多来源与数据质量（v0.4）**：职位源增至 7 个启用（新增 Remotive、Arbeitnow、We Work Remotely RSS、V2EX 酷工作中文来源；The Muse 返回 403 验证页未启用、不绕过）；跨来源同公司同标题去重合并并保留全部来源链接；薪资按固定参考汇率折算月薪人民币供比较（非实时汇率、非到手收入，未知不猜）；技能词典提取与同义词匹配；防骗风险评分（付费/代收/保证收益等信号标红，启发式非定性）；来源健康评分与过期归档（保留最近 300 条）。
- **前端体验（v0.4）**：公网数据拆为首屏轻量索引 `data.json` + 详情懒加载 `details.json`；骨架屏、搜索高亮、最近搜索、热门技能快捷筛选、详情相似机会与技能标签、深色模式（跟随系统/手动切换）。
- **本地自动采集**：本地版 Node.js 数据服务按周期检查到期来源（职位源约 6 小时、平台入口约 24 小时，可手动检查更新），遵守 robots.txt、来源限流与更新间隔，不绕过登录/人机验证；数据存入本地 SQLite（`data/earningrouter.sqlite`，已被 `.gitignore` 排除）。
- **个人画像匹配（v0.2）**：在「我的行动」填技能、地区、预算、每周时间、线上/线下与风险偏好（只存本地浏览器），每条机会给出匹配分与人话解释（为什么适合/哪里不匹配），可按「最适合我」排序；没填画像不显示假分数。匹配分是启发式排序，不是录用概率。
- **机会对比（v0.2）**：勾选 2–3 条并排对比成本、地区、难度、风险、结算与起步步骤，移动端可横向滚动。
- **行动闭环（v0.2）**：详情页起步步骤可打卡；收藏按「感兴趣→准备中→已申请→沟通中→已放弃」跟进并可写备注，按状态分组管理；「我的行动」汇总下一步与进度。
- **筛选分享与预设（v0.2）**：筛选条件同步 URL（刷新不丢、可复制链接分享，只含筛选不含画像/备注），常用筛选可命名保存；真实职位有新发布/最近更新徽标，过期与旧快照默认降权并可一键隐藏。
- **回本测算（v0.2）**：自填启动成本、时间、单价与单量，算保守/中性/乐观三情景回本周期与折算时薪；全是用户假设、非收益承诺，防骗提醒常驻。
- **收藏**：收藏、画像、跟进与备注保存在浏览器 localStorage，不上传任何个人数据；可导出/导入 JSON（v2 含跟进状态与备注，导出文件含个人数据请妥善保管；旧版仅 id 的文件仍可导入，导入逐条校验）。
- **防骗清单**：开始指南与每条机会详情展示红旗清单——入职付费、押金、代收转账、保证收益、索要验证码等，出现任意一条先停下核验。
- **来源状态页**：每个来源的检查状态、覆盖范围、失败原因与下次计划时间透明可见；受限来源（如返回 403 的 API）明确标注未启用、不绕过。

## 适合谁

想系统了解副业/自由职业/电商/内容变现等路径、愿意核验资格与成本再行动的个人。**不适合**期待「保证赚钱」结论的人：本项目只做信息聚合与风险标注，不保证录用、订单或任何收入，平台宣传数字不代表实际预期收益。

## 快速开始

**直接用公网版**：打开 https://xiyangsuna.github.io/EarningRouter/ 即可，无需安装。数据每小时自动更新（页面与来源页会显示数据生成时间），没有「立即刷新」按钮；个人数据只存当前浏览器。

**本地版**（实时采集、可手动检查更新）：v0.6 起后端与采集为 Python（≥3.10，零第三方依赖），前端仍为 React+TypeScript（构建需 Node.js ≥ 22.5）。

```bash
python -m earningrouter doctor     # 自检：缺什么直接告诉你下一步
python -m earningrouter demo       # 零配置演示：用现有公网快照起服务，不采集
npm install && npm run build       # 构建前端到 dist/（首次）
python -m earningrouter serve      # 本地服务 http://127.0.0.1:5186/（API + 前端 + 定时采集）
python -m earningrouter collect    # 只采集一轮到期来源并打印统计
python -m earningrouter build-data # 生成公网数据 docs/data.json 等（失败来源保留旧快照）
python -m unittest discover -s tests_py  # Python 后端单测（固定样本，不打网络）
```

Node 版后端保留在 `server/` 与 `scripts/` 作回退（数据文件格式与 SQLite schema 与 Python 版兼容）：

```bash
npm install        # 安装依赖
npm run check      # 零依赖自检：缺什么直接告诉你下一步
npm run demo       # 一条命令：自检通过后启动开发模式
npm run dev        # 开发模式：数据服务 + Vite，打开 http://127.0.0.1:5186/
npm run build      # 类型检查并构建前端到 dist/
npm start          # 生产模式启动本地服务（http://127.0.0.1:5186/，需先 build）
npm run sync       # 只执行一轮到期来源同步并打印统计
npm run preview    # 本地预览构建结果（127.0.0.1:4186）
npm run build:data # 生成公网数据 docs/data.json（复用同一采集栈，失败来源保留旧快照）
npm run build:site # 构建静态完整应用到 docs/（相对路径资源，保留 data.json）
npm run build:web  # 上面两步连跑（GitHub Actions 每小时自动执行）
```

公网版与本地版区别：公网版数据每小时更新、无手动刷新、职位描述为节选（完整原文见原始来源）；本地版可手动检查更新、描述完整。本地服务仅监听 `127.0.0.1`（端口可用环境变量 `PORT` 覆盖，见 `.env.example`），默认不对局域网/公网开放；请勿在未加鉴权的情况下把它暴露到公网。健康检查：`GET /api/health`（来源状态计数，不含个人数据）；来源统计：`GET /api/sources`（健康度、条数、最近同步，不含条目内容）。「我的行动」可导出跟进周报 Markdown（含备注，请妥善保管）。首次启动会采集公开来源；无网络时真实招募为空属正常，平台入口与参考模式仍可浏览，不会用虚构数据填充。

## 测试

```bash
npm test               # 前端/数据层测试（58 个，等同 npm run test:data）
python -m unittest discover -s tests_py  # Python 后端单测（30 个，固定样本不打网络）
npm run test:e2e       # Playwright 对静态 docs/ 子路径跑 E2E（CI 可跑，需先 npx playwright install chromium）
npm run test:data      # node --test：URL/SSRF 防护、数据规范化、分页、存储、调度、robots 合规
npm run test:browser   # Playwright 浏览器测试（需先启动服务且已完成一轮真实采集；使用本机 Edge 通道）
```

## 目录结构

```text
index.html          Vite 入口页面（标题「盈路 EarningRouter」）
src/
  App.tsx           仪表盘界面（发现项目 / 我的行动 / 我的收藏 / 开始指南 / 收录与来源）
  components/       画像表单、机会对比、回本测算、跟进控件、行动总览
  data.ts           分类、地区等字典与 63 条参考模式
  signals.ts        全网信号精选目录、关键词直达、链接导入（纯函数）
  discovery.ts      商机发现主题聚合与趋势启发式（纯函数）
  personal.ts       全部个人数据导出/导入（纯函数）
  catalog.ts        数据层：本地 API 优先、公网 data.json 索引回退、details.json 懒加载
  insights.ts       技能同义词、相似机会、热门技能、搜索高亮、最近搜索（纯函数）
  match.ts          个人画像与匹配评分（纯函数，启发式解释）
  tracking.ts       跟进状态、备注与打卡进度（纯函数）
  filters.ts        筛选 URL 编解码与命名预设（纯函数）
  calculator.ts     回本三情景测算（纯函数，用户假设）
  freshness.ts      新发布/最近更新徽标与过期降权（纯函数）
  favorites.ts      收藏导入/导出 v2（兼容旧格式，逐条校验）
  safety.ts         防骗红旗清单与免责说明
  main.tsx          React 入口
  styles.css        全局样式
earningrouter/       Python 后端与采集（v0.6，零第三方依赖）
  cli.py            命令行：collect / build-data / serve / doctor / demo
  connectors.py     8 个职位源采集与规范化、平台入口检查（SSRF/robots 合规）
  signals.py        YouTube RSS / Telegram 公开预览信号采集
  enrich.py         薪资标准化、技能提取、防骗评分、跨源去重、来源健康度
  discovery.py      商机发现聚合（与前端 discovery.ts 对齐）
  store.py          SQLite 存储（schema 与 Node 版兼容）
  scheduler.py      到期来源调度
  build_data.py     生成公网数据 data.json/details.json/feed.xml
  server.py         本地 HTTP 服务（标准库，只绑 127.0.0.1）
  data/             平台入口、参考模式、商机主题数据（与前端同步）
tests_py/            Python 单测（unittest）
workflow-templates-python/  Python 版工作流（待网页端补加，未生效）
server/              Node 版后端（保留回退）
  index.mjs         本地 HTTP 服务（/api/catalog、/api/health、/api/refresh、静态文件与私有路径拦截）
  health.mjs        健康检查载荷（纯函数，可测）
  connectors.mjs    来源采集：SSRF 防护、robots 合规、7 个职位源规范化、平台元数据读取
  enrich.mjs       薪资标准化、技能提取、防骗评分、跨源去重、来源健康度（纯函数）
  platforms.mjs     48 个平台入口与职位来源定义（含 1 个已标注未启用的受限来源 The Muse）
  signals.mjs       YouTube RSS / Telegram 公开预览信号采集（精选频道清单）
  scheduler.mjs     按周期调度到期来源，防重叠执行
  store.mjs         SQLite 存储（来源状态、条目快照、运行记录）
tests/
  data.test.mjs     数据层与安全边界测试
  browser.test.mjs  Playwright 端到端测试
scripts/
  check.mjs         零依赖启动自检
  build-data.mjs    生成公网数据 docs/data.json（种子保留旧快照、冷却不强制）
  build-site.mjs    构建静态完整应用到 docs/（相对路径、保留 data.json）
docs/
  index.html        公网完整应用入口（GitHub Pages，构建产物）
  assets/           公网应用 JS/CSS 构建产物
  data.json         每小时自动更新的公网首屏索引（轻量，不含个人数据）
  details.json      职位完整描述等详情字段，打开详情时懒加载
main.py             PyCharm 模板示例脚本，与本项目功能无关，用途待仓库所有者确认（暂保留，未删除）
```

## 安全与合规设计

- 出站请求仅允许 https、域名白名单、拒绝私网/保留 IP（含 DNS 解析校验）、限制重定向跳数与响应大小、超时控制；
- 采集遵守 robots.txt，遇 401/403/429/登录墙即标注受限并冷却，不绕过验证与限流；
- 外部 HTML 只提取纯文本，前端不使用 `dangerouslySetInnerHTML`，外链带 `rel="noopener noreferrer"`；
- 本地服务校验 Host 与刷新请求的 Origin/自定义头，拦截 `data/`、`server/`、`tests/`、`.env` 等私有路径；
- SQL 全部参数化；仓库不含任何密钥，`.env*`、`data/` 已被忽略，请勿提交密钥或个人数据。

## 已知限制

- 真实职位覆盖 8 个公开 API/RSS 的部分数据（每轮上限与覆盖范围见来源状态页；V2EX 仅最新 10 条且发布者主体未核验），不是全网职位库；
- 平台入口只读取公开元数据，不采集账户、订单或个人资料，也不代表当前可申请或有订单；
- 地区/资格判断为启发式标注，所在地资格、税务、许可与收款条件必须以官方最新规则为准；
- 全网信号中 X/小红书/抖音/B站/知乎仅精选目录与搜索直达（无公开接口，不抓内容），YouTube/Telegram 为精选频道自动收集，覆盖有限；商机趋势为本站数据启发式，非市场调研；
- 浏览器测试分两套：test:browser 依赖真实采集与本机 Edge；test:e2e 对静态 docs 跑、CI 可跑（需安装 chromium）；
- 公网版数据每小时更新一次、职位描述节选至约 1500 字，时效与完整原文以原始来源为准；首屏索引与详情文件分离，详情打开时才下载；薪资折算为固定参考汇率估算，防骗评分为启发式信号，均非定性结论；
- `main.py` 为无关模板文件，待所有者确认后处理。

## 路线图（建议）

- [ ] 评估更多合规公开来源（先核验条款与 robots，再接入）
- [x] 为数据测试补 CI（GitHub Actions：`npm ci` + `npm test` + 构建）
- [x] 收藏的导入/导出
- [x] v0.2：个人画像匹配、机会对比、行动打卡与跟进、筛选 URL/预设、回本测算、新鲜度徽标
- [x] v0.3：免费公网网站（GitHub Pages 完整应用 + 每小时自动更新数据）
- [ ] 确认 `main.py` 去留并清理仓库

## 免责声明

本项目提供的是公开信息聚合与风险提示，不构成投资、就业或经营建议。任何机会在投入前请自行核验招聘/平台主体、合同、许可、税务与保险，拒绝入职付费、押金与代收转账类骗局。
