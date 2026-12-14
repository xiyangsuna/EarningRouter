# 借用清单汇总（v0.17）

项目铁律：GitHub 上有现成实现就直接集成，绝不重复造轮子。任何功能
动手前先查官方开放平台与 GitHub 成熟项目（许可证、活跃度、契合度），
能借的集成进来、自研只写薄适配层；借用决策落文档。本文汇总 v0.17
六线+比价+i18n 的借用决策，并附此前已落地的借用项备查。分项细节：
比价见 [source-decisions-price.md](source-decisions-price.md)，i18n
覆盖见 [i18n-coverage.md](i18n-coverage.md)，代码内评估注释在
`earningrouter/enrich.py`、`earningrouter/evidence.py`、`src/i18n.ts`。

## 1. v0.17 已借用（直接集成）

| 项目 | 许可证 | 用途 | 集成方式 |
|---|---|---|---|
| RapidFuzz | MIT | 职位去重的地点兼容模糊匹配（C++ 字符串相似度） | 可选适配：`requirements-optional.txt`（rapidfuzz>=3.0）；装后地点兼容多一条 `token_set_ratio≥85` 信号，未装时词集 Jaccard 兜底，零依赖主链路不变（`enrich.py`） |
| scrapinghub/price-parser | BSD-3 | 西文价格与币种符号提取（证据金额解析兜底） | 可选适配：price-parser>=0.4；只做币种兜底（如 ₽/zł 长尾符号），中文金额语义（美金/万/周期口径）仍为薄自研层（`evidence.py`） |
| Ailln/cn2an | MIT | 中文数字→阿拉伯数字转换（「净利润二万」类金额） | 可选适配：cn2an>=0.5；范围数字转换失败时捕获并保持未转换（保守不猜）（`evidence.py`） |
| size-limit（+ @size-limit/file） | MIT | 快照体积预算门禁（gzip 口径） | CI 集成：`scripts/package.json` 锁版本（14.3.0），预算配置 `scripts/.size-limit.json`，CI/hot-update/update-site 三工作流共用 |
| ajv（ajv-cli） | MIT | 快照结构契约校验（JSON Schema） | CI 集成：ajv-cli 5.0.0 校验 `scripts/snapshot.schema.json`→`docs/data.json`、`scripts/hot.schema.json`→`docs/hot.json`，提交前拦截结构漂移 |
| actionlint（经 reviewdog/action-actionlint） | MIT | GitHub Actions 工作流静态校验（含 shellcheck） | CI 集成：`.github/workflows/ci.yml` 的 lint job |
| Playwright 官方 CI 集成方式 | Apache-2.0 | 静态站 e2e 浏览器缓存与依赖安装 | 按官方 CI 文档集成：actions/cache 缓存 `~/.cache/ms-playwright`（key 含 package-lock 哈希），未命中 `playwright install --with-deps chromium`，命中只补系统依赖（`ci.yml` e2e job） |

## 2. v0.17 借架构/模式（评估后不 vendoring 代码）

| 项目 | 许可证 | 评估结论 |
|---|---|---|
| yvcjv6bvr8-max/omni-price（全网比价引擎） | MIT | 借架构思想：三通道可插拔逐层降级（官方联盟 API → 聚合服务 → 网页采集）、本地 SQLite 价格快照、合规底线。不 vendoring 其代码：2026-11 新建、规划期、无稳定发布，与本站零依赖 Python + 静态快照架构不契合；按同一架构写薄适配层 `price_sources.py`，核心比价逻辑在 `price_compare.py`。详见 [source-decisions-price.md](source-decisions-price.md) §1 |
| changedetection.io（价格/页面变化监控） | Apache-2.0 | 借监控模式：订阅—轮次检查—变化提醒—历史记录。本站已有 scheduler/store 机制，自研薄实现 PriceStore 与其同构，不引入新依赖（零依赖约束） |
| neurotracee/ecommerce-price-hunt（比价 Skill） | 文档 CC BY-SA 4.0 / 代码 MIT | 借方法论要点（同款对齐、配件排除、交叉验证、价格带采集时间），不复制其提示词文本 |

## 3. v0.17 评估后未借用（附理由）

| 项目 | 许可证 | 未借理由 |
|---|---|---|
| react-i18next 18 + i18next 27 | MIT | 成熟标准方案（React 19 支持、周下载千万级），但两者合计约 17.4KB gzip（i18next 官方 2026-11 实测）且整包词条常驻首屏；本站为 GitHub Pages 静态站、性能线正以分包削减首屏 JS，需求只有中英两档、静态词条、无命名空间/后端加载，契合度不足。结论：自研轻量类型化词条表（约 2KB 运行时，`src/i18n.ts`），借用 i18next 的成熟模式——键式 `t()` + `{var}` 插值、语言检测顺序（URL 查询串 > localStorage > navigator.language）、缺失回退中文、复数与数字/日期/货币本地化用原生 Intl（i18next 内部同样基于 Intl）；TS 类型强制中英键集一致，`scripts/check-i18n.mjs` 扫硬编码残留（1126 键、违规 0） |
| dedupeio/dedupe、Splink（实体解析） | MIT | ML/概率实体解析，需标注训练或 EM 估计 + DuckDB/Spark 后端，结果非确定性，与本项目「归一化精确键 + 地点兼容」的确定性验收口径不契合；字符串相似度子层改借 RapidFuzz（见 §1） |
| bright-cn/pinduoduo-price-tracker | 商业服务导流 | 付费爬虫服务（Bright Data $250/月起），付费且绕平台采集与项目红线冲突，不采用 |

## 4. 官方开放平台优先（比价渠道）

比价渠道按「官方联盟 API 优先」借用官方开放平台，签名薄适配已写好、
配置自备 key 后自动升级官方数据（`needs_key` 状态如实标注）：

| 官方 API | env 接入点 |
|---|---|
| 淘宝联盟 taobao.tbk.dg.material.optional | TAOBAO_APP_KEY / TAOBAO_APP_SECRET / TAOBAO_ADZONE_ID |
| 京东联盟 jd.union.open.goods.query | JD_UNION_APP_KEY / JD_UNION_APP_SECRET / JD_UNION_SITE_ID |
| 多多进宝 pdd.ddk.goods.search | PDD_CLIENT_ID / PDD_CLIENT_SECRET / PDD_PID |

公开免登录源（什么值得买公开 JSON API、苏宁公开搜索、线报酷开放 API）为聚合/直连补充；登录/验证码墙渠道不直连抓取、不绕墙。详见 [source-decisions-price.md](source-decisions-price.md) §2–§4。

## 5. 此前版本已落地的借用（备查）

| 项目 | 许可证 | 用途 |
|---|---|---|
| youtube-transcript-api | MIT | 给 YouTube 项目卡补字幕全文拆解（可选依赖，未装降级） |
| trafilatura | Apache-2.0 | 给知乎/博客/Substack/Medium 精选链接补正文提炼（可选依赖，未装降级） |
| RSSHub（自托管 sidecar） | AGPL-3.0 | feed 消费器接入核验路由清单；以独立进程（Docker sidecar）运行，不并入本站代码；`RSSHUB_BASE_URL` 未配置时跳过 |
| Hacker News Algolia API、Product Hunt Atom、GitHub Search API、ATS 公开职位 API（Greenhouse/Lever/Ashby） | 官方公开接口 | A 档公开数据直连（v0.9 起），遵守 robots/限流/SSRF 白名单边界 |

明确不接入：MediaCrawler/twscrape/JobSpy 等登录态或违反平台条款的抓取工具；中文平台维持精选帖子+用户导入+关键词直达。
