# 盈路 EarningRouter · 找到你的下一条收入路径

[English README](README.en.md) · [数据质量报表](docs/data-quality.md) · [借用清单](docs/borrowing.md) · [更新日志](CHANGELOG.md)

**公网网站：https://xiyangsuna.github.io/EarningRouter/**（打开即完整应用：筛选/搜索/画像匹配/对比/行动清单/跟进/回本测算全可用，手机也能用；热点每10分钟更新、职位数据每小时自动更新，个人数据只存你的浏览器）

EarningRouter 是一个探索全球实体与线上赚钱机会的公网网站与本地仪表盘：把分散在各平台的变现入口、公开招募职位与人工整理的参考模式汇集到一个目录里，按地区、技能、启动成本、难度等维度筛选，并为每条机会标注商业模式、结算方式与风险提示，帮助你在投入时间和资金之前先看清全貌。

> ⚠️ 重要区分：本仓库与个人学习聚合平台 [LearningRouter](https://github.com/xiyangsuna/LearningRouter)（公网页面：https://xiyangsuna.github.io/LearningRouter/）名称仅差一个字母，但为**两个完全不同的项目**，请勿混淆。LearningRouter 聚合学习信息；EarningRouter（盈路）探索赚钱机会。

## 解决什么问题

- 赚钱机会信息分散在几十个平台，资格、地区、收款条件各不相同，逐个核查成本高；
- 平台宣传的收入数字容易误导，需要把「官方入口」「真实招募」「参考模式」严格分开标注；
- 很多机会有地区、许可、税务与保险门槛，启动前需要风险清单而不是鸡汤。

## 核心功能

- **全网比价·最佳价拿下（v0.17 新增）**：输入商品名，跨 9 个渠道（淘宝/天猫/京东/拼多多/抖音/苏宁易购/唯品会/得物/亚马逊）找同款报价，按品牌+型号+版本+规格归一分组（不同规格不混比、配件单列），算到手价（展示价 − 已核实券 + 运费；文本解析的「待核实」优惠单列「核实后可能低至」价、不计入最佳价），多维评分（价格/销量/评论好评率/店铺评分/发货时效/退货政策，可切只看价格或自定义权重）推荐最佳渠道并给出证据；支持目标价/降价/补货监控（10 分钟轮次，站内提醒，推送留 Webhook 配置接口）。渠道诚实分层：苏宁公开搜索直连（live）、淘宝联盟/京东联盟/多多进宝官方 API 已写签名适配但需自备 key（`needs_key`，配置后自动升级官方数据）、其余公开搜索为登录/验证码墙不直连抓取、经什么值得买等聚合源商城字段间接覆盖并标注。2026-12-14 三个真实商品实测：小米手环9 Pro 京东 ¥237.15、红米K80（12+256GB）京东 ¥2124.15、坦博尔羽绒服京东 ¥201.00，监控目标价提醒真实触发。价格为抓取时点价，下单前以平台为准。借用决策与渠道覆盖见 [docs/source-decisions-price.md](docs/source-decisions-price.md)，实测快照 `docs/price.json`。
- **全局中英切换（v0.17 新增）**：整个界面可在中文/English 间切换（URL 参数 > 本地保存 > 浏览器语言），词条表 1126 键双语、编译期强制中英键集一致，覆盖率扫描违规 0（见 [docs/i18n-coverage.md](docs/i18n-coverage.md)），28 张双语截图验收（`docs/screenshots/i18n-*.png`，桌面+移动端）。精选内容层（参考模式/账号简介等）配英文字段或英文简版兜底，不冒充全文翻译。
- **数据质量与新鲜度（v0.17）**：职位去重升级为「归一化精确键 + 地点兼容」确定性合并，可行动重复率 6.25%→0.00%（合并 4,285 条，数据质量线实测口径）；过期职位归档后活跃集发布超 60 天占比 23.5%→0.02%；项目同题残留组 7→0；收入证据三档继续保守判定（author-claimed 抽检误判 0）。热点轮次产出发现漏斗（采集→搞钱命中→去重新增→入榜）与逐源新鲜度 SLA 台账（目标：热点 10 分钟、职位 1 小时；逐源上次成功/延迟分位/超时/退避），字段随集成重跑写入 `docs/hot.json` 的 `funnel`/`freshness` 与 `docs/data.json` 的 `stats.quality`。口径、当前快照实测值与待回填项见 [docs/data-quality.md](docs/data-quality.md)。
- **首屏性能与排序校准（v0.17）**：首屏只拉轻量索引、详情与分片按需懒加载并缓存，首屏请求 17.95MB→0.180MiB、详情加载 26MB→3.14MiB、`data.json` 20.20MiB→0.76MiB（gzip 约 0.13MiB）、首屏 JS gzip 154KB（前端线本地构建实测口径）；默认排序加入新鲜度加权与平台多样性校准（HN 首屏占比 56%→22%，为首屏展示口径，与项目库中 HN 条目占比不同），画像匹配加入硬约束封顶（软分不能盖过地区/预算硬失败），20 组标注画像 Top5 重合率 0.890。
- **10分钟自动发现+双语总结（v0.16）**：热点轮次升级为赚钱帖发现轮次——每10分钟并行采集各平台新帖（国内快源：线报酷全频道/什么值得买/国内博客与新闻RSS/V2EX/掘金/B站排行榜/RSSHub国内路由，目标每轮国内≥1000条，本地实测1412条/约40秒），新发现赚钱帖入 `hot.json` 的 `discovered` 并在热点页展示本轮国内条数与构成。每帖/视频生成中英双语简短总结+怎么做步骤+所属赛道+见解（可信/存疑/适合谁/风险），卡片与详情可切换中文/English/双语；无 LLM key 时规则模板生成并标注，配置 `EARNINGROUTER_LLM_API_KEY/BASE_URL/MODEL`（OpenAI兼容）自动升级 LLM 总结，失败降级规则版。视频无字幕时标注「仅标题摘要」，不冒充看过视频。容量上限继续放开（HN ShowHN 24个月切片/IH 3万/ATS封顶13万/职位API分页扩容）冲15万+。

- **薅羊毛+AI搞钱专区（v0.14）**：「薅羊毛」视图（`?view=deals`）聚合线报酷开放 API（葫芦侠三楼/赚客吧/微博/豆瓣/酷安/免费赚钱中心等 14 频道+值得买流+一小时榜+生活优惠，官方公开只读免登录）、什么值得买官方 RSS、DealNews/Slickdeals 好价、SharewareOnSale/Giveaway 限免与 Epic 免费游戏（RSSHub 路由）；只存标题/价格/链接/日期/来源回链原文，频道/分类/价格筛选进 URL，时效标注（源头截止或估算过期）过期自动隐藏，并入 10 分钟热点轮次刷新（`hot.json` 的 `deals`）。「AI搞钱」视图（`?view=ai`）四栏：AI新产品（Product Hunt AI）、可复刻应用（Hugging Face 热榜，标注许可）、开源变现项目（GitHub 8 组 AI 变现查询）、每日情报（The Rundown/Ben's Bites/TLDR AI/量子位），聚合现有 AI 项目卡；工具目录/接单平台/PromptBase 无官方接口只做人工入口玩法卡不爬取。

- **热点信息+10分钟推送（v0.13）**：首页热点条+「热点」视图（`?view=hot`）Top 热点榜与实时流，热度分=新近（48h半衰期40分）+来源权重（X精选/HN/PH/GitHub/Telegram/YouTube等0–15）+搞钱相关（0–30）+收入证据档（0–15），标注更新时间与各快源状态；轻量热点采集 `python -m earningrouter hot` 只采快源（HN/Product Hunt/GitHub/Telegram/YouTube最新+RSSHub快路由轮换），严格总预算100秒、失败保留旧热点，产出 `docs/hot.json`（2026-12-14 快照实测 456,015 字节，约 446KiB，含热点榜/实时流/羊毛/新发现）快速加载；GitHub Actions 工作流 `.github/workflows/hot-update.yml` cron `*/10 * * * *` 每10分钟只更新 hot.json，与每小时全量更新分工（全量负责职位/项目库/归档，热点负责高频榜单）；GitHub Actions cron 为尽力而为，实际可能延迟数分钟甚至跳过，以页面更新时间为准。数据源继续扩大：RSSHub 路由128→168、YouTube频道73→98、Telegram35→47、博客RSS44→64、ATS公司230→275、精选188→222（X120→154，oEmbed逐条核验）。
- **极限扩容+量级（v0.12）**：ATS 230 家公司全量岗位分层、职位 API 分页拉满+职位 RSS 扩容、HN/GitHub/IH/Starter Story/ezindie 信号放量、YouTube 73 频道/Telegram 35 频道/博客 RSS 44 个/RSSHub 路由 128 条、精选 188（X 120）；历史累积归档不删除；数据分片懒加载（索引+shards+详情分片）。
- **全面平台接入（v0.11）**：第一层免费公开源新增 Reddit 搞钱版块公开 RSS（8 版块，被限流如实降级）、Indie Hackers 公开 sitemap 最新社区帖、Starter Story 公开 sitemap 最新创始人案例、ezindie 独立开发变现周刊最近 3 期精选条目（中文解读+X原帖链接）；RSSHub 路由清单 23→36 条（B站排行榜/每周必看/V2EX 酷工作与分享创造标签/36氪快讯/掘金后端周榜/少数派 Matrix 等具体路由，微博/知乎/Reddit 模板需配置如实标注不内置凭据）；YouTube 频道 11→28、Telegram 频道 5→13（逐个实测 RSS/预览可达）；ATS 公司 79→106 家（逐个实测 slug 与远程岗）。第二层精选帖子 89→148 条：X 49→89（ezindie 近 30 期提取+oEmbed 逐条核验）、B站 13/知乎 14/微博 6/抖音 8/即刻 3（单帖）/Discord 公开社区入口 2/微信公众号 2，小红书本轮 0 新增（公开索引无严格单帖，不凑数）。第三层可选 key 源代码就绪未启用：Reddit 官方 API（`REDDIT_CLIENT_ID/SECRET`）、YouTube Data API（`YOUTUBE_API_KEY`）、X 官方 API（`X_BEARER_TOKEN`），环境变量配置后自动启用，未配置跳过不报错。本地真实采集：项目卡 383、搞钱帖子 273、职位 4342、信号 957。
- **借鉴头部站（v0.10）**：调研 Indie Hackers/ezindie/TrustMRR/Starter Story 后落地——收入证据三档徽标（已验证=支付/后台同步证据如 TrustMRR、作者自述、未核验，可只看已验证）；收入区间筛选（零收入/<$1k/$1k–10k/$10k+/未知，累计/爆发期/时薪/预期/转述口径不折算归未知）；增长渠道标签（SEO/X/Reddit/YouTube/短视频/联盟/社区/付费广告/应用商店等，可筛选）；作者主页式时间线（同作者多卡串联+持续更新标记，卡片/详情可点作者进入）；编辑点评带质疑（每张卡可信点/存疑点各一句，详情页显眼展示）；盈路周刊 Top 10（`?view=weekly` 站内视图 + 静态 `weekly.html` + RSS 条目，中文解读+原帖链接）；失败/零收入/复盘专区（`?outcome=failure-zone` 聚合失败+零收入+复盘，侧栏徽标与列表同口径；新增博客平台 3 条逐条核验的失败复盘，精选帖子共 89 条）；用户投稿入口（粘贴链接进本地待审队列，X/YouTube 尝试公开 oEmbed 取作者，导出投稿包审核后入卡，静态站不自动发布）；原帖嵌入（详情页原文卡，X 可选加载官方嵌入脚本，默认无第三方脚本）。全部筛选进 URL 可分享（`?evidence=verified&band=1k-10k&channel=SEO&outcome=failure-zone`）。
- **开源收集路线 + 搞钱帖子（v0.9）**：接入 A 档公开数据扩覆盖——Hacker News Algolia API（Show HN/Ask HN/Who is hiring/搞钱关键词）、Product Hunt 官方 Atom 每日新品、GitHub Search API（topic/创建时间/star，可选 `GITHUB_TOKEN` 提额不硬编码）、ATS 公开职位 API（Greenhouse/Lever/Ashby，79 家远程友好公司 slug 逐个实测验证，远程岗优先）、RSSHub 自托管 feed 消费器（23 条核验路由清单，`RSSHUB_BASE_URL` 配置后采集，未配置跳过；需 Cookie 的路由只标注不内置凭据）。中英文搞钱关键词矩阵（搞钱/副业/变现/月入/side hustle/make money online/MRR/build in public 等）应用于全部来源，命中标注随条目展示，前端新增跨平台「搞钱帖子」聚合视图（`?money=1` 可分享）。X 搞钱帖子扩至 49 条具体帖子 + 22 账号观察名单（`earningrouter/data/x_watchlist.json`，供后续官方 API）；微博/Reddit/即刻新增具体帖子卡，知乎/B站/抖音继续扩充，精选帖子共 89 条（v0.10）。内容深度可选依赖 `requirements-optional.txt`（youtube-transcript-api MIT 补字幕拆解、trafilatura Apache-2.0 补正文提炼），未安装/被限时自动降级为摘要拆解并标注。不接入登录态抓取（MediaCrawler/twscrape/JobSpy 等），中文平台维持精选帖子+用户导入+关键词直达。
- **项目详情深度拆解（v0.8）**：点开每个项目是结构化拆解——项目是什么/商业模式、作者怎么做到的（逐步标注出处）、启动条件、成本与收益结构、时间线、坑与风险、第一周行动清单（可打卡）、相关项目；精选帖子逐张人工拆解，自动收集卡信息不足明确标「原文信息有限」，无依据标「原文未披露」不编造。质量门槛剔除新闻/测评/求职建议/观点/职位帖等非项目内容，收益宣称只保留原文明确收益表述（价格/成本不误报）。
- **真实项目库（v0.7，首页主视图）**：每张卡都是具体项目——作者/账号、平台、发布时间、原始帖子/视频链接、怎么做步骤（提炼自原文并标注出处，原文没说的标未知）、收益宣称（作者自述未核验）、防骗提示、核验日期。X / Telegram / YouTube / 小红书 / 抖音 / B站 / 知乎 / 微博 / Reddit / 即刻 / Hacker News / Product Hunt / GitHub 十三个平台均有真实项目卡（YouTube/Telegram/HN/Product Hunt/GitHub 由自动收集信号经质量门槛加工，X/小红书/抖音/B站/知乎/微博/Reddit/即刻为逐条公开核验的具体帖子/视频），按细分类（AI工具变现/跨境电商/内容带货/技能接单/数字产品/本地服务/实体小生意/平台任务/远程工作）与平台筛选；导入链接可一键转项目卡。
- **全平台视图（v0.7）**：60 个赚钱相关平台分层呈现（社交内容/社群/电商交易/自由职业/本地生活/AI平台/招聘远程），逐个标注接入层级：真实项目卡 / 自动收集 / 精选目录+关键词直达 / 入口指南，不冒充、不抓取无公开接口的平台。
- **五类数据严格区分**：真实项目库、平台入口（48 个官方入驻/变现入口，辅助指南）、真实招募（8 个公开 API/RSS 职位源 + ATS 公司职位源）、全网信号、参考模式（63 条，明确标注不冒充真实订单）。
- **全网信号层（v0.5）**：赚钱机会不只在招聘站。YouTube 11 个精选频道官方 RSS + Telegram 5 个公开频道预览页自动收集；X / 小红书 / 抖音 / B站 / 知乎无公开接口，只做 23 个经核验账号的精选目录（主页直链或站内搜名直达，明确标注）+ 关键词直达搜索，不抓取内容；也可粘贴任意平台链接导入自己的信号。每条标注来源方式（自动收集/精选目录/我的导入），卖课/保证收益类重点风险提示。
- **商机发现（v0.5）**：独立视图按 8 个主题聚合真实收集证据（信号/职位/入口/参考计数、覆盖渠道、最近出现），趋势标签为启发式判断（非市场调研，不编造市场规模/收益，样本少如实标注）；商机卡含适合人群、成本/难度/风险、第一步行动、防骗提示与可点开证据清单，可筛选、收藏跟进、按画像匹配排序。
- **多维筛选与搜索**：分类（技能接单、数字产品、电商贸易、内容创作、本地服务、实体经营、资产租赁、平台任务）、线上/线下、启动成本、适用地区、难度、数据来源，支持关键词搜索、排序与分页。
- **详情与风险提示**：每条机会含收入模式、结算说明、相对风险、风险备注与起步步骤；真实职位保留来源署名与原始申请链接。
- **公网网站（v0.3）**：GitHub Pages 静态完整应用，GitHub Actions 每小时采集公开来源生成 `docs/data.json` 并重建站点；职位每小时刷新、平台入口每 24 小时检查，失败来源保留上次快照并标注。画像/收藏/跟进/备注只存浏览器 localStorage，不上传。
- **更多来源与数据质量（v0.4）**：职位源增至 7 个启用（新增 Remotive、Arbeitnow、We Work Remotely RSS、V2EX 酷工作中文来源；The Muse 返回 403 验证页未启用、不绕过）；跨来源同公司同标题去重合并并保留全部来源链接；薪资按固定参考汇率折算月薪人民币供比较（非实时汇率、非到手收入，未知不猜）；技能词典提取与同义词匹配；防骗风险评分（付费/代收/保证收益等信号标红，启发式非定性）；来源健康评分与过期归档（保留最近 300 条）。
- **前端体验（v0.4，v0.17 性能口径更新）**：公网数据拆为首屏轻量索引 `data.json`（2026-12-14 快照 795,550 字节，gzip 约 0.13MiB）+ 职位/信号/项目分片（`docs/shards/`）+ 详情 8 分片，首屏只拉索引、详情打开时只拉对应一片并缓存；骨架屏、搜索高亮、最近搜索、热门技能快捷筛选、详情相似机会与技能标签、深色模式（跟随系统/手动切换）。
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
npm test               # 前端/数据层测试（111 个，2026-12-14 本地实测全过，等同 npm run test:data）
python -m unittest discover -s tests_py  # Python 后端单测（236 个，固定样本不打网络；可选依赖缺失时 3 个跳过）
npm run test:e2e       # Playwright 对静态 docs/ 子路径跑 E2E（CI 可跑，需先 npx playwright install chromium）
npm run test:data      # node --test：URL/SSRF 防护、数据规范化、分页、存储、调度、robots 合规
npm run test:browser   # Playwright 浏览器测试（需先启动服务且已完成一轮真实采集；使用本机 Edge 通道）
```

CI（`.github/workflows/ci.yml`）另设快照门禁：size-limit 体积预算（gzip 口径，配置 `scripts/.size-limit.json`）、ajv JSON Schema 结构校验（`scripts/snapshot.schema.json`/`hot.schema.json`）、快照完整性检查、actionlint 工作流静态校验、Playwright 静态站 e2e（官方 CI 缓存集成方式）。借用记录见 [docs/borrowing.md](docs/borrowing.md)。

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
  open_sources.py   v0.9 开源收集：HN/Product Hunt/GitHub/ATS/RSSHub 消费器
  money.py          搞钱关键词矩阵（中英文，全来源定向筛选）
  enrich_content.py 可选依赖内容增强：字幕/正文提炼，缺失降级
  enrich.py         薪资标准化、技能提取、防骗评分、跨源去重、来源健康度
  discovery.py      商机发现聚合（与前端 discovery.ts 对齐）
  store.py          SQLite 存储（schema 与 Node 版兼容）
  scheduler.py      到期来源调度
  build_data.py     生成公网数据 data.json/details.json/feed.xml
  server.py         本地 HTTP 服务（标准库，只绑 127.0.0.1）
  data/             平台入口、参考模式、商机主题、精选帖子、ATS 注册表、RSSHub 路由、X 观察名单
tests_py/            Python 单测（unittest）
.github/workflows/   GitHub Actions 工作流（唯一事实来源）：ci.yml（测试+size-limit/ajv/actionlint 快照门禁+e2e）、update-site.yml（每小时全量）、hot-update.yml（每10分钟热点）
workflow-templates-python/  历史模板暂存区指针说明（模板已同步进 .github/workflows/ 并在生产运行，副本已删除防双份漂移，见该目录 README）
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
  data.json         每小时自动更新的公网首屏索引（轻量，2026-12-14 快照 795,550 字节/gzip 约 0.13MiB，不含个人数据）
  details.json      详情分片索引（details-0..7.json），打开详情时只拉对应一片并缓存
  hot.json          每10分钟更新的热点快照（榜/实时流/羊毛/新发现+漏斗与新鲜度字段）
  price.json        比价实测快照（9 渠道状态+3 商品比价+监控演示）
  data-quality.md   数据质量报表（去重/过期/证据/漏斗/新鲜度 SLA/各源构成，含口径与待回填项）
  borrowing.md      借用清单汇总（成熟开源优先的评估与集成记录）
  source-decisions-price.md  比价借用决策与渠道覆盖
  i18n-coverage.md  中英词条覆盖率报告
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
- 公网版数据每小时更新一次、职位描述节选至约 1500 字，时效与完整原文以原始来源为准；首屏索引与详情文件分离，详情打开时才下载对应分片；薪资折算为固定参考汇率估算，防骗评分为启发式信号，均非定性结论；
- 比价模块三大联盟渠道（淘宝/京东/多多进宝）为 `needs_key`：未配置自备联盟 key 时走公开聚合源间接覆盖，销量/评论/店铺分等维度可能无数据（页面逐维标注并降权）；文本解析优惠为「待核实」、不计入最佳价；价格为抓取时点价；
- 数据质量报表中漏斗/新鲜度/`stats.quality` 字段已在代码就绪，当前线上快照（2026-12-14 01:28–01:30 UTC 生成）尚未包含，待集成重跑回填，报表中已逐项标注。

## 路线图（建议）

- [ ] 评估更多合规公开来源（先核验条款与 robots，再接入）
- [x] 为数据测试补 CI（GitHub Actions：`npm ci` + `npm test` + 构建）
- [x] 收藏的导入/导出
- [x] v0.2：个人画像匹配、机会对比、行动打卡与跟进、筛选 URL/预设、回本测算、新鲜度徽标
- [x] v0.3：免费公网网站（GitHub Pages 完整应用 + 每小时自动更新数据）
- [x] v0.17：全网比价·最佳价拿下、全局中英切换、数据质量与新鲜度报表、首屏性能与排序校准、CI 快照门禁（size-limit/ajv/actionlint/e2e）
- [x] 清理无关模板文件 `main.py`（2026-12-14 grep 确认无代码引用后删除；Python 入口为 `python -m earningrouter`）

## 免责声明

本项目提供的是公开信息聚合与风险提示，不构成投资、就业或经营建议。任何机会在投入前请自行核验招聘/平台主体、合同、许可、税务与保险，拒绝入职付费、押金与代收转账类骗局。
