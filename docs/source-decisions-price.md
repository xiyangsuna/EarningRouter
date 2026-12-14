# 全网比价·最佳价拿下 — 借用决策与渠道覆盖（2026-12-14）

铁律执行记录：动手前先查官方开放平台与 GitHub 成熟项目，能借直接集成、
自研只写薄适配层。本文记录每源的借用项目/许可证/接入方式/评估结论，
以及渠道覆盖与新鲜度报表、3 个真实商品实测数字。

## 1. GitHub 成熟项目评估

| 项目 | 许可证 | 活跃度/契合度 | 评估结论 |
|---|---|---|---|
| yvcjv6bvr8-max/omni-price（全网比价引擎，Python+FastAPI+MCP） | MIT | 2026-11 新建、规划期（README 多为规划特性）、无稳定发布 | 借架构思想（三通道可插拔：官方联盟 API → 聚合服务 → 网页采集逐层降级、本地 SQLite 价格快照、合规底线）；不 vendoring 其代码（成熟度不足、与本站零依赖 Python + 静态快照架构不契合），按同一架构写薄适配层 |
| changedetection.io（价格/页面变化监控） | Apache-2.0 | 成熟活跃的价格监控参考实现 | 借监控模式（订阅—轮次检查—变化提醒—历史记录）；本站已有 scheduler/store 机制，自研薄实现 PriceStore 与其同构，不引入新依赖（零依赖约束） |
| bright-cn/pinduoduo-price-tracker | 商业服务导流（Bright Data $250/月起） | 付费爬虫服务 | 不采用：付费且绕平台采集与红线冲突 |
| neurotracee/ecommerce-price-hunt（比价 Skill） | 文档 CC BY-SA 4.0 / 代码 MIT | 方法论参考包，无自动化脚本 | 借方法论要点（同款对齐、配件排除、交叉验证、价格带采集时间）；不复制其提示词文本 |

结论：无成熟项目可直接覆盖「中国多渠道到手价 + 优惠叠加 + 多维评分 +
监控」全链路且契合本站零依赖/静态站架构；按 omni-price 三通道架构
自研薄适配层（price_sources.py），核心比价逻辑（归一/到手价/评分/
监控）在 price_compare.py。

## 2. 官方开放平台（needs_key，配置后自动升级）

| 源 | 官方 API | 接入方式 | env 接入点 | 评估结论 |
|---|---|---|---|---|
| 淘宝联盟 | taobao.tbk.dg.material.optional（TOP 网关 eco.taobao.com） | MD5 签名薄适配，结构化券字段 verified=True | TAOBAO_APP_KEY / TAOBAO_APP_SECRET / TAOBAO_ADZONE_ID | 官方首选；需 pub.alimama.com 媒体备案后在 open.alimama.com 申请 AppKey。未配置时状态 needs_key，公开搜索为登录/验证码墙不直连 |
| 京东联盟 | jd.union.open.goods.query（api.jd.com） | MD5 签名薄适配，lowestCouponPrice + 券列表 | JD_UNION_APP_KEY / JD_UNION_APP_SECRET / JD_UNION_SITE_ID | 官方首选；公开搜索 s_new.php 实测 302 跳反爬（h5st），不绕过 |
| 多多进宝 | pdd.ddk.goods.search（gw-api.pinduoduo.com） | MD5 签名薄适配，分→元换算 | PDD_CLIENT_ID / PDD_CLIENT_SECRET / PDD_PID | 官方首选；公开搜索 App/登录墙不直连 |
| 亚马逊 PA-API | Product Advertising API | 预留 env 接入点（未写签名适配，待账号） | AMAZON_PA_ACCESS_KEY / AMAZON_PA_SECRET_KEY / AMAZON_PA_PARTNER_TAG | 需联盟账号与销量门槛，暂 blocked_public |

配置任一联盟 key 后 channel_status() 自动把该渠道升级为 official，
collect_all 直接走官方数据（券为结构化已核实，计入最佳价）。

## 3. 公开免登录源（实测 2026-12-14，经代理）

| 源 | 接入方式 | 实测结果 | 评估结论 |
|---|---|---|---|
| 什么值得买关键词搜索 api.smzdm.com/v1/list?keyword= | 公开 JSON API（f=iphone） | 红米K80 total 26218、小米手环9 total 6668；含商城/价格/日期，过期条目标记剔除 | 主公开搜索源：多商城真实好价（京东/天猫/拼多多/唯品会/抖音等），价格文本解析券为待核实 |
| 苏宁公开搜索 searchV1Product.do | 公开搜索片段解析（item-wrap/datasku/评价/店铺） | 红米K80 numFound 88、小米手环9 有结果；价格由 ds.suning.cn tile 端点异步加载，实测部分 SKU 404 | 元数据直连 + 价格 best-effort 补价，补不到标注待核实（price=None 不进最佳价） |
| 线报酷官方开放 API new.xianbao.fun | 既有集成复用（值得买流/好单/全站，本地关键词过滤） | 值得买流含 mall+price+brand | 补充聚合源，与 SMZDM 搜索按文章 id 去重 |
| 京东公开价格端点 p.3.cn | 已知 SKU 价格刷新 | 本机经代理连接被关闭（best-effort） | 保留适配，失败进报表不静默 |
| 淘宝/拼多多/抖音/得物/亚马逊公开搜索 | — | JS 壳/登录墙/验证码墙 | blocked_public 如实标注，经值得买商城字段间接覆盖，不直连抓取、不绕墙 |

合规：全部请求走既有 http_client 白名单/robots/限流冷却机制；
本地受限网络经 proxy_aware_request 走环境代理（无代理时回退原客户端）；
429/401/403 如实标记进 sources 报表。

## 4. 渠道覆盖表（9 渠道）

| 渠道 | 状态 | 数据路径 | 新鲜度 |
|---|---|---|---|
| 淘宝 | needs_key | 淘宝联盟 API；值得买商城字段间接覆盖 | 快照抓取时点 |
| 天猫 | needs_key | 同淘宝联盟库；值得买天猫/天猫超市/天猫精选实测有报价 | 快照抓取时点 |
| 京东 | needs_key | 京东联盟 API；值得买京东商城实测有报价；p.3.cn 已知 SKU | 快照抓取时点 |
| 拼多多 | needs_key | 多多进宝 API；值得买间接覆盖 | 快照抓取时点 |
| 抖音 | blocked_public | 值得买抖音商城字段间接覆盖 | 快照抓取时点 |
| 苏宁易购 | live_public | 公开搜索直连（元数据+价格 best-effort） | 实时抓取 |
| 唯品会 | blocked_public | 值得买唯品会商城实测有报价 | 快照抓取时点 |
| 得物 | blocked_public | 聚合间接覆盖 | 快照抓取时点 |
| 亚马逊 | blocked_public | PA-API 待配置 | — |

## 5. 到手价与评分口径

- 到手价 = 渠道展示价 − 已核实券（平台券/店铺券/满减/补贴/返利，
  过期剔除、未达门槛不扣）+ 运费（未知不编造、标注未计入）。
- 文本解析优惠一律「待核实」：单列 unverifiedSaving 与
  「核实后可能低至」价，不计入最佳价推荐。
- 同款归一：品牌+型号+版本（Pro/至尊版等）+存储/规格分组，
  不同规格不混比；配件（壳/膜/表带/充电等，含「适用…」标题）单列。
- 多维评分：价格/销量/评论与好评率/店铺评分/发货时效/退货政策，
  组内相对归一；缺失维度显示无数据并按可用权重重分配，
  coverage 标注覆盖率；支持只看价格与权重自定义（分享链接带参）。
- 发货/退货维度无单品数据时用渠道政策基线并标注 basis
  （channel-policy），联盟 API 返回单品字段时以单品为准。
- 页面与快照均明示「价格为抓取时点价，下单前以平台为准」。

## 6. 监控

- 订阅：目标价 / 降价 / 补货提醒；轮次 10 分钟
  （PRICE_TICK_SECONDS=600，与热点同频，run_monitor_tick 可由
  scheduler 周期调用）。
- 存储：后端 PriceStore（SQLite price_subscriptions/price_history/
  price_alerts，与主 Store 同风格可同 DB 文件）；前端 localStorage
  同构状态（earningrouter-price-monitor-v1）。
- 通知：站内通知（alerts）；推送留配置接口（后端 env
  PRICE_PUSH_WEBHOOK / 前端 Webhook 输入，POST JSON）。

## 7. 真实商品实测（2026-12-14 11:0x CST，docs/price.json）

命令：`python3 -m earningrouter.price_compare build --out docs/price.json
"小米手环9 Pro" "红米K80" "坦博尔羽绒服"`，全链路真实抓取（经代理）。

| 商品 | 渠道/报价/同款组 | 推荐（多维评分） | 最低到手价 | 源报表 |
|---|---|---|---|---|
| 小米手环9 Pro | 2 渠道（京东/天猫）9 报价 2 组；低匹配剔除 73、配件单列 19 | 京东 ¥237.15（综合分 97.0） | 京东 ¥237.15 | SMZDM 搜索 ok 28、线报酷聚合 ok 90、苏宁 ok 0、三大联盟 needs_key |
| 红米K80 | 2 渠道（京东/苏宁）26 报价 11 组（规格分开比） | K80 12+256GB 京东 ¥2124.15（97.0）；K80 至尊版 16+512GB 京东 ¥2249.10（97.0） | 同左 | SMZDM ok 25、苏宁 ok 30（价格端点 best-effort，部分规格待核实不进最佳价） |
| 坦博尔羽绒服 | 2 渠道（京东/唯品会）29 报价 4 组 | 京东 ¥201.00（97.0） | 京东 ¥201.00 | SMZDM ok 30、苏宁 ok 26 |

优惠叠加实证：多条报价价格文本含「需用券」→ 解析为待核实券
（金额待核实、领取路径标注、不计入最佳价，明细逐行展示）；
已核实券叠加/过期剔除/门槛校验由单测覆盖（联盟 API 配置后
结构化券自动计入）。

监控实测：订阅「小米手环9 Pro」目标价 ¥238.15（当前最佳价+1
验证链路），一轮 10 分钟 tick 真实触发 target 提醒
「京东到手价¥237.15（目标¥238.15）」，历史曲线 2 点写入
PriceStore；前端同构订阅在截图中再次触发。

覆盖率诚实标注：公开源缺销量/评论/店铺分等维度，综合分
coverage 多为 50%（价格+发货+退货政策基线），页面逐维显示
「无数据」并降权，不编造。
