# 数据质量报表（v0.17）

本报表汇总去重、过期、证据覆盖、发现漏斗、新鲜度 SLA 与各源构成。
每个数字都标注来源文件/字段与口径；取不到实测值的字段明确标
「待回填」，不编造。

## 0. 数据来源与口径说明（先读）

| 数字类别 | 来源 | 说明 |
|---|---|---|
| 当前快照实测 | `docs/data.json`（generatedAt 2026-12-14T01:28:32Z）、`docs/hot.json`（generatedAt 2026-12-14T01:30:47Z）、`docs/price.json`（2026-12-14T03:04:55Z） | 本报表写作时仓库内快照的字段实测值，可逐项复核 |
| 各线优化前后对比 | 数据质量线/前端线 2026-12-14 本地实测汇报 | 口径为优化前后同一数据集的对照测量（如「可行动重复率」），与快照字段口径不同处已注明 |
| 待回填 | 代码已就绪、当前快照尚无字段 | `stats.quality`（`earningrouter/build_data.py` 的 `_quality_stats`）、`funnel`/`freshness`（`earningrouter/hot.py` 的 `funnel_counts` 与新鲜度台账）随下一次全量/热点集成重跑写入快照后回填本表 |

字段口径（代码定义，`build_data.py:_quality_stats` / `hot.py:funnel_counts`）：

- `dedupeRate` = 去重合并条数 / 去重前职位总数（同源+跨源合计）；
- `jobsOver60dActiveShare` = 活跃职位中发布超过 60 天占比（过期归档后，阈值 `STALE_JOB_DAYS=60`）；
- `evidenceClaimedShare` = 项目卡中 verified+author-claimed 占比；
- `byTrustTier` = 各可信分层（官方API/官方RSS/聚合API/精选人工）的来源数与活跃条目数；
- 漏斗四段：`collected`（本轮快源+国内增量原始条数）→ `moneyHit`（命中搞钱关键词或羊毛频道）→ `dedupedNew`（去重且不在种子快照中的新增）→ `ranked`（进入 top/stream/discovered 榜单者）；
- 新鲜度 SLA 目标：`{"hotMinutes": 10, "jobsHours": 1}`（热点 10 分钟、职位 1 小时），逐源记录上次成功/尝试、成功/失败/超时计数、延迟 P50/P95、退避状态与距上次成功分钟数。

## 1. 去重

| 指标 | 优化前 | 优化后 | 口径/来源 |
|---|---|---|---|
| 可行动重复率 | 6.25% | 0.00% | 数据质量线实测：同公司同标题可合并的活跃重复占比；本轮合并 4,285 条 |
| 快照 `stats.dedupedRemoved` | — | 1,046 | 当前快照 `docs/data.json` 的 `stats.dedupedRemoved`（该快照生成时的跨源去重移除数，与上一行口径不同：快照字段为单轮快照口径，6.25%→0.00% 为活跃集对照测量） |
| 项目同题残留组 | 7 组 | 0 组 | 数据质量线实测（标题核心+作者键分组，`projectDuplicateGroupsResidual` 同口径，待快照回填确认） |
| `stats.quality.dedupeRate` / 同源·跨源拆分 | — | 待回填 | 字段已定义（`dedupedRemovedSameSource`/`dedupedRemovedCrossSource`），当前快照无 `stats.quality` |

去重方法（v0.17）：归一化精确键 + 地点兼容的确定性合并（地点不同保留、相同/缺失合并；地点兼容含 RapidFuzz `token_set_ratio≥85` 可选信号，未装时词集 Jaccard 兜底，见 [borrowing.md](borrowing.md)）。合并保留全部来源链接（`alsoSources`）。

## 2. 过期与归档

| 指标 | 优化前 | 优化后 | 口径/来源 |
|---|---|---|---|
| 活跃集发布 >60 天占比 | 23.5% | 0.02% | 数据质量线实测（过期归档后活跃职位口径，同 `jobsOver60dActiveShare`） |
| 快照 `stats.archivedTotal` | — | 2,797 | 当前快照 `docs/data.json` 的 `stats.archivedTotal`（历史归档累计） |
| `stats.quality.jobsArchivedStale` / `jobsOver60dActiveShare` | — | 待回填 | 字段已定义，当前快照无 `stats.quality` |
| 薪资/时间字段覆盖率（publishedAt/fetchedAt） | — | 待回填 | `jobsPublishedAtCoverage`/`jobsFetchedAtCoverage` 已定义 |

过期策略：发布超过 60 天的职位移入归档（保留可查、默认不进活跃集）；羊毛线报按源头截止或频道 TTL 估算过期并自动隐藏/下架；快照失败来源保留旧快照并标注，不用虚构数据填充。

## 3. 证据覆盖（收入证据三档）

当前快照实测（`docs/data.json` 的 `stats.projectByEvidence`，项目卡共 13,283 张）：

| 档位 | 条数 | 占比 |
|---|---|---|
| verified（已验证：支付/后台/官方同步证据） | 5 | 0.04% |
| author-claimed（作者自述） | 374 | 2.8% |
| unverified（未核验） | 12,904 | 97.1% |

- 证据覆盖（verified+author-claimed）= 379/13,283 ≈ 2.85%（`evidenceClaimedShare` 同口径，待快照字段回填确认）。
- v0.17 证据线实测：author-claimed 374→375（新增 1 条经复核入档），抽检误判 0；判定继续保守——仅仅提到 Stripe 做收款工具、截图不算验证，累计/爆发期/时薪/预期/转述口径不折算。
- 收入区间已知占比：`stats.projectByBand` 中 unknown 12,657，零收入 78、<$1k 165、$1k–10k 200、$10k+ 183，即区间可判定 626/13,283 ≈ 4.7%（`evidenceBandKnownShare` 同口径）。
- 金额解析借用：price-parser（西文币种兜底）+ cn2an（中文数字金额）可选适配，未装时正则兜底，见 [borrowing.md](borrowing.md)。

## 4. 发现漏斗（10 分钟轮次）

代码已就绪（`hot.py:funnel_counts`，四段口径见 §0），当前 `docs/hot.json`（2026-12-14T01:30:47Z）尚无 `funnel` 字段，下表待集成重跑后回填：

| 段 | 字段 | 本轮实测（2026-12-14 本地两轮，预算 300s，种子 73,900） |
|---|---|---|
| 采集 | `collected` | run1 1,350 / run2 1,198 |
| 搞钱命中 | `moneyHit`（`moneyHitRate`） | 705（52.2%）/ 615（51.3%） |
| 去重后新增 | `dedupedNew`（`newRate`） | 349 / 299 |
| 入榜 | `ranked`（`rankedBasis`） | 200 / 200 |

改前对照：线上快照 discovered=13、国内 0/1000；本地改前一轮增量 389（海外快源全 timeout 被丢弃）。改后国内 944/1000、842/1000，两轮耗时 123.9s / 167.5s。discovered=13 四因已定位修复：采集器尾部超预算被外层硬切整源丢弃、重试重开满额 timeout、国内/海外并发争用（加全局闸门 16+分相）、旧口径把种子已有算新发现。增量采集实测：304 命中 8 源、省字节 1,531,514。当前线上快照（`docs/hot.json` 01:30Z）仍为改前轮次产出（top 50、stream 100、deals 60、discovered 13），下一次 Actions 轮次起写入新口径 `funnel` 字段。

## 5. 新鲜度 SLA

目标（代码常量 `SLA_TARGETS`）：热点每 10 分钟、职位每小时。GitHub Actions cron 为尽力而为（可能延迟数分钟甚至跳过），实际更新时间以各快照 `generatedAt` 为准，页面如实展示。

当前快照逐源状态（`docs/hot.json` 的 `sources`，2026-12-14T01:30:47Z 轮次）：

| 来源 | 状态 | 条数 | 耗时 |
|---|---|---|---|
| 种子快照 | ok | 86,683 | 3,508ms |
| Hacker News 最新 | timeout | 0 | 30,000ms |
| Product Hunt 新品 | ok | 50 | 116ms |
| GitHub 新项目 | ok | 60 | 13,119ms |
| Telegram 最新 | ok | 60 | 15,522ms |
| YouTube 最新 | ok | 60 | 2,478ms |
| RSSHub 快路由 | error | 0 | 12,023ms |
| 国内快源合计（10分钟） | timeout | 0 | 0ms |
| 线报酷羊毛（10分钟） | ok | 60 | 4,608ms |

逐源新鲜度台账（上次成功时间、延迟 P50/P95、超时计数、退避状态）已随 `hot.json.freshness` 产出（targets：热点 10 分钟、职位 1 小时；职位源间隔已全改 1 小时）。本地实测：stream/discovered 的 fetchedAt 覆盖 100%。扩源实测：ATS 注册表 713→1,210 家（+497，新增职位 8,907），新增 Workable/SmartRecruiters/BambooHR 三板；国内新组（热榜聚合 108–148/轮等）逐源小流量验证通过；项目卡 HN 占比 93.7%→80.0%（新派生口径），非 HN 474→635（+34%）；容量上限合计约 553,270，当前存量约 15.4 万。快源失败时保留种子快照条目、不清空热点。已知限制：全量轮次本地 1320s 撞调度预算（已调 GLOBAL_BUDGET 600s、himalayas 120s，预计 CI 约 8–11 分钟）；signals.py 的 TG/YT 间隔仍 6h（hot 轮次已覆盖新鲜度）。

## 6. 各源构成

### 6.1 总量（当前快照 `docs/data.json` 的 `stats`）

| 类别 | 条数 |
|---|---|
| 职位 jobs | 67,373 |
| 信号 signals | 73,400 |
| 项目卡 projects | 13,283 |
| 羊毛 deals | 479 |
| AI ai | 430 |
| 平台入口 platforms | 54 |
| 国内条目 domestic（占比 domesticShare） | 4,779（3.1%） |
| 来源总数 sources | 84（ready 56 / blocked 18 / disabled 4 / error 4 / limited 2，按 `sources[].status` 计数） |

首屏索引 `docs/data.json` 本体只含 554 条（项目卡 500 + 平台入口 54），职位/信号/归档在 `docs/shards/` 33 个分片、详情在 8 个 `details-*.json` 分片中按需加载。

### 6.2 项目卡平台构成（`stats.projectByPlatform`）

Hacker News 12,443（占项目库 93.7%）、YouTube 225、X 154、GitHub 117、博客 103、Product Hunt 79、B站 32、Telegram 28、知乎 27、ezindie周刊 22、抖音 10、微博 10、Indie Hackers 8、即刻 7、Starter Story 6、小红书 6、Reddit 2、Discord 2、微信公众号 2。

注意口径区分：项目库中 HN 条目占比 93.7% 是存量构成；「HN 首屏占比 56%→22%」（前端线实测）是 v0.17 默认排序多样性校准后的首屏展示占比，两者不是同一指标。

### 6.3 可信分层（来源数，数据质量线实测）

| 分层 | 来源数 | 说明 |
|---|---|---|
| 官方API | 15 | 官方公开 API（如职位 API、HN Algolia、GitHub Search） |
| 官方RSS | 8 | 官方 RSS/Atom feed |
| 聚合API | 3 | 聚合服务公开接口（如线报酷开放 API） |
| 精选人工 | 58 | 逐条公开核验的精选帖子/入口/频道清单 |

`stats.quality.byTrustTier`（含各层活跃条目数）待快照回填后补条目数列。

### 6.4 热点榜构成（当前快照 `docs/hot.json` 的 `top` 50 条）

博客 15、Hacker News 8、YouTube 7、轻松游牧 6、V2EX 6、Starter Story 4、创业邦 3、钛媒体 1（单平台上限防高频源独占）。

## 7. 首屏体积与加载（前端线实测，2026-12-14 本地构建口径）

| 指标 | 优化前 | 优化后 |
|---|---|---|
| 首屏请求总量 | 17.95MB | 0.180MiB |
| 详情加载 | 26MB | 3.14MiB |
| `docs/data.json` | 20.20MiB | 0.76MiB（gzip 约 0.13MiB；当前快照文件 795,550 字节） |
| 首屏 JS（gzip） | — | 154KB |
| `docs/hot.json` | — | 456,015 字节（当前快照实测） |
| 画像匹配 Top5 重合率 | — | 0.890（20 组标注画像） |

体积预算由 CI size-limit 门禁守卫（gzip 口径，配置 `scripts/.size-limit.json`：data.json/hot.json 各 1MB 上限、详情分片各 6MB、职位/信号分片合计各 20MB 等），结构契约由 ajv 校验，见 [borrowing.md](borrowing.md)。

## 8. 待回填清单（集成重跑后补数）

1. `docs/data.json` 的 `stats.quality` 全字段：`dedupeRate`、同源/跨源拆分、`jobsOver60dActiveShare`、`jobsArchivedStale`、时间字段覆盖率、`projectDuplicateGroupsResidual`、`evidenceClaimedShare`、`byTrustTier` 条目数、`bySource`。
2. `docs/hot.json` 的 `funnel` 四段实测（collected/moneyHit/dedupedNew/ranked 及转化率）。
3. `docs/hot.json` 的 `freshness.sources` 逐源台账（上次成功、P50/P95、超时、退避、staleMinutes）与 `httpCache` 统计。
4. 发现轮次线（漏斗/新鲜度/扩源）的优化前后对照数字（该线汇报后补入 §4/§5 对照列）。

回填方式：全量 `build-data` 与热点轮次各跑一轮后，按字段原值更新本表并注明新 `generatedAt`，不改口径定义。
