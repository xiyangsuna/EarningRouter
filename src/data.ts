export type CategoryId = 'freelance' | 'digital' | 'commerce' | 'content' | 'local' | 'retail' | 'rental' | 'tasks' | 'jobs' | 'deals'
export type Mode = 'online' | 'offline' | 'hybrid'
export type Budget = 'zero' | 'low' | 'medium' | 'high' | 'unknown'
export type Region = 'global' | 'CN' | 'NA' | 'EU' | 'APAC' | 'LATAM' | 'MENA' | 'unknown'
export type Difficulty = '入门' | '进阶' | '专业' | '未知'
export type OpportunityKind = 'platform' | 'job' | 'reference' | 'signal' | 'project'
// 信号来源方式：auto 自动收集（YouTube RSS / Telegram 公开预览）、
// directory 精选目录（X/小红书/抖音/B站/知乎账号+官方链接）、imported 用户导入链接。
export type SignalOrigin = 'auto' | 'directory' | 'imported' | 'curated'

export const categories: { id: CategoryId; name: string; short: string; description: string }[] = [
  { id: 'freelance', name: '技能接单', short: '技能接单', description: '把你的专业，变成客户需要的服务' },
  { id: 'digital', name: '数字产品', short: '数字产品', description: '制作一次，持续交付有价值的产品' },
  { id: 'commerce', name: '电商与贸易', short: '电商贸易', description: '从选品、设计到面向全球销售' },
  { id: 'content', name: '内容与创作', short: '内容创作', description: '让持续输出的内容建立长期价值' },
  { id: 'local', name: '本地生活服务', short: '本地服务', description: '解决身边真实存在的生活需求' },
  { id: 'retail', name: '实体经营', short: '实体经营', description: '从一门手艺到一间有温度的小店' },
  { id: 'rental', name: '资产与租赁', short: '资产租赁', description: '盘活闲置空间、设备与其他资产' },
  { id: 'tasks', name: '平台任务', short: '平台任务', description: '探索明确交付、按任务结算的机会' },
  { id: 'jobs', name: '招聘求职', short: '招聘求职', description: '国内招聘与远程岗位入口' },
  { id: 'deals', name: '薅羊毛线报', short: '羊毛线报', description: '好价线报与限免信息入口' },
]

export const regionNames: Record<Region, string> = { global: '明确全球远程', CN: '中国大陆', NA: '北美', EU: '欧洲', APAC: '亚太', LATAM: '拉美', MENA: '非洲 / 中东', unknown: '地区待核验' }
export const modeNames: Record<Mode, string> = { online: '线上项目', offline: '实体项目', hybrid: '线上 + 线下' }
export const budgetNames: Record<Budget, string> = { zero: '无需新增资金', low: '低于 $100', medium: '$100–1,000', high: '$1,000 以上', unknown: '来源未披露' }
export const kindNames: Record<OpportunityKind, string> = { project: '真实项目库', platform: '平台入口', job: '真实招募', reference: '参考模式', signal: '全网信号' }
export const projectCategories = ['AI工具变现', '跨境电商', '内容带货', '技能接单', '数字产品', '本地服务', '实体小生意', '平台任务', '远程工作'] as const
export const projectPlatforms = ['X', 'Telegram', 'YouTube', '小红书', '抖音', 'B站', '知乎', 'Hacker News', 'Product Hunt', 'GitHub', 'Reddit', '微博', '即刻', '博客', 'Indie Hackers', 'Starter Story', 'ezindie周刊', 'Discord', '微信公众号'] as const
export const signalOriginNames: Record<SignalOrigin, string> = { auto: '自动收集', directory: '精选目录', imported: '我的导入', curated: '精选核验收录' }
export const signalTopics = ['副业', '远程工作', '跨境电商', 'AI变现', '自由职业', '内容创作', '本地生意'] as const

// v0.8 真实项目深度拆解（kind === 'project'）：由后端生成，公网版经
// details.json 懒加载合并到卡片上；旧数据/未生成时 detail 缺失，前端按
// 现有渲染兜底。数组为空、字符串为空或为「原文未披露」类占位时不渲染
// 对应小节，不凑数。steps 与 firstWeek 对齐由后端负责（steps 为第一周
// 打卡清单文案），前端打卡仍按 steps 下标走 trackingEntry.stepsDone。
export type ProjectDetail = {
  oneLiner: string
  businessModel: string
  howAuthorDid: { step: string; source: string }[]
  prerequisites: { skills: string[]; tools: string[]; accounts: string[]; budget: string }
  costRevenue: { startup: string; fixed: string; incomeSources: string[] }
  timeline: string[]
  pitfalls: string[]
  firstWeek: { day: string; action: string }[]
  infoLevel: 'deep' | 'limited'
  relatedIds?: string[]
  // v0.10 编辑点评：可信点/存疑点各一句（基于已有证据，不编造）
  credibilityNote?: { trust: string; doubt: string }
}

export type Opportunity = {
  id: string
  title: string
  subtitle: string
  description: string
  category: CategoryId
  platform: string
  mark: string
  color: string
  mode: Mode
  budget: Budget
  regions: Region[]
  difficulty: Difficulty
  skills: string[]
  revenue: string
  settlement: string
  risk: '较低' | '中等' | '较高'
  riskNote: string
  steps: string[]
  source?: { name: string; url: string }
  featured: boolean
  kind: OpportunityKind
  sourceId?: string
  company?: string
  locationText?: string
  publishedAt?: string | null
  expiresAt?: string | null
  firstSeen?: string
  fetchedAt?: string | null
  changedAt?: string
  availability?: 'expired' | 'stale' | 'entry' | 'listed'
  sourceStatus?: string
  employmentType?: string
  level?: string
  timezoneText?: string
  salary?: { min: number | null; max: number | null; currency: string; period: string; raw?: string }
  // v0.4 enrichment (server/enrich.mjs): fixed-FX monthly CNY approximation,
  // heuristic anti-scam assessment, cross-source duplicates merged here.
  salaryNorm?: { minMonthlyCNY: number | null; maxMonthlyCNY: number | null; currency: string; period: string; note: string } | null
  riskAssessment?: { level: 'low' | 'medium' | 'high'; score: number; reasons: string[]; note: string }
  alsoSources?: { sourceId: string; name: string; url: string }[]
  // Static index carries an excerpt; full description/steps load lazily
  // from details.json when a detail opens (hasDetail marks that).
  descriptionExcerpt?: string
  hasDetail?: boolean
  metadata?: { title: string; description: string; finalURL: string } | null
  orderAccess?: string
  employmentTypeRaw?: string
  levelRaw?: string
  // 全网信号字段（kind === 'signal'）
  origin?: SignalOrigin
  signalPlatform?: string
  signalTopic?: string
  // 真实项目库字段（kind === 'project'）：每张卡必须有原文链接
  projectCategory?: string
  projectPlatform?: string
  author?: string
  revenueClaim?: string | null
  stepSource?: string
  verifiedAt?: string
  // v0.8 深度拆解（见 ProjectDetail）；仅 kind === 'project' 时有值
  detail?: ProjectDetail
  // v0.9 搞钱关键词命中（跨平台搞钱帖子聚合）
  moneyKeywords?: string[]
  // v0.10 借鉴头部站：收入证据三档/收入区间/增长渠道/失败类型/作者键
  revenueEvidence?: 'verified' | 'author-claimed' | 'unverified'
  revenueEvidenceNote?: string
  monthlyRevenueUSD?: number | null
  revenueBand?: 'zero' | 'lt1k' | '1k-10k' | 'gt10k' | 'unknown'
  revenueBandNote?: string
  growthChannels?: string[]
  outcomeType?: 'failure' | 'zero-revenue' | 'retrospective' | null
  authorKey?: string
  // v0.14 薅羊毛专区（kind === 'signal' + dealChannel）
  dealChannel?: string
  dealCategory?: string
  dealPrice?: number | null
  dealCurrency?: string
  dealPriceText?: string
  dealMall?: string
  dealExpiryEstimated?: boolean
  // v0.14 AI 搞钱专区四栏
  aiSection?: 'product' | 'replicable' | 'opensource' | 'news'
  // v0.16 双语总结+见解（后端规则/LLM 生成，前端可切换语言）
  summaryZh?: string; summaryEn?: string
  howToZh?: string[]; howToEn?: string[]
  trackZh?: string; trackEn?: string
  insightZh?: string; insightEn?: string
  suitableZh?: string; suitableEn?: string
  risksZh?: string; risksEn?: string
  summaryMethod?: string; contentBasis?: string
  domestic?: boolean
}

export type SourceState = {
  id: string; name: string; url: string; docs: string; kind: 'jobs' | 'platform' | 'signals'; scope: string
  attribution?: string; status: string; error: string | null; lastAttempt: string | null; lastSuccess: string | null
  nextRun: string | null; count: number; complete: boolean; totalAvailable?: number | null; intervalMs: number; disabled?: string
  health?: { score: number; label: string; note: string }
}
export type Catalog = {
  items: Opportunity[]; archived: Opportunity[]; sources: SourceState[]; generatedAt: string
  runs: { sourceId: string; finishedAt: string; status: string; count: number; message: string | null }[]
  stats: { jobs: number; signals?: number; deals?: number; ai?: number; projects?: number; projectByPlatform?: Record<string, number>; projectByCategory?: Record<string, number>; projectByEvidence?: Record<string, number>; projectByBand?: Record<string, number>; projectByOutcome?: Record<string, number>; projectByChannel?: Record<string, number>; platforms: number; connectedFeeds: number; feedTotal?: number; checkedPlatforms: number; dedupedRemoved?: number; archivedTotal?: number }
  detailsFile?: string
  // v0.17 分片清单：索引只含首屏头（平台+Top 项目），其余条目在
  // shards/*.json 按视图懒加载；detailsFiles 为详情分片文件名。
  shards?: { file: string; kind: string; count?: number }[]
  detailsFiles?: string[]
  discovery?: unknown
  // 'local' = served by the Node data service; 'static' = public GitHub
  // Pages snapshot (docs/data.json, refreshed hourly by GitHub Actions).
  mode?: 'local' | 'static'
  scheduler: { running: boolean; activeSources: string[]; lastTick: string | null; mode?: 'local' | 'static'; jobIntervalHours: number; platformIntervalHours: number }
}

const sources = {
  upwork: { name: 'Upwork 官方平台对照指南', url: 'https://www.upwork.com/resources/upwork-vs-fiverr' },
  gumroad: { name: 'Gumroad 官方网站', url: 'https://gumroad.com/' },
  etsy: { name: 'Etsy 官方开店入口', url: 'https://www.etsy.com/sell' },
  shopify: { name: 'Shopify 官方开店入口', url: 'https://www.shopify.com/start' },
  taskrabbit: { name: 'Taskrabbit 官方 Tasker 注册入口', url: 'https://www.taskrabbit.com/become-a-tasker' },
  airbnb: { name: 'Airbnb 官方房源与车辆共享介绍', url: 'https://news.airbnb.com/where-to-start-hosting-now-according-to-turo-and-airbnb' },
  turo: { name: 'Turo 官方车主指南', url: 'https://turo.com/us/en/car-rental/united-states/host-hub/updates/unlocking-success-as-a-dual-airbnb-and-turo-host' },
  patreon: { name: 'Patreon 官方创作者入口', url: 'https://www.patreon.com/create' },
  rover: { name: 'Rover 官方照护者入口', url: 'https://www.rover.com/become-a-sitter/' },
  udemy: { name: 'Udemy 官方教学指南', url: 'https://teach.udemy.com/teaching-on-udemy/' },
  youtube: { name: 'YouTube 官方合作伙伴计划', url: 'https://www.youtube.com/creators/earn/youtube-partner-program/' },
}

type Seed = [id: string, title: string, subtitle: string, platform: string, mode: Mode, budget: Budget, difficulty: Difficulty, revenue: string, skills: string[], description: string]

const seeds: Partial<Record<CategoryId, Seed[]>> = {
  freelance: [
    ['web-development', '网站与应用开发', '用代码，连接全球客户', 'Upwork', 'online', 'zero', '专业', '按项目 / 工时收费', ['编程', '英语沟通'], '为企业或个人开发网站、应用与自动化工具，以明确的需求范围和交付节点获得服务收入。'],
    ['visual-design', '品牌与视觉设计', '让好设计，成为你的生意', 'Fiverr', 'online', 'zero', '进阶', '按设计项目收费', ['平面设计', '客户沟通'], '提供品牌标识、社交媒体素材与包装设计服务。作品集、清晰的修改次数和商用授权是起步关键。'],
    ['translation', '翻译与本地化', '把语言优势变成专业服务', 'Upwork', 'online', 'zero', '进阶', '按字数 / 项目收费', ['外语', '文案'], '为软件、网站和商业文件提供翻译及本地化。优先选择熟悉的行业，人工审核机器翻译并约定保密范围。'],
    ['video-editing', '短视频剪辑', '帮创作者，把故事讲得更好', 'Fiverr', 'online', 'zero', '进阶', '按视频 / 长期合作收费', ['视频剪辑', '叙事'], '为创作者和品牌剪辑短视频、访谈或课程，提供字幕与基础声音处理，明确素材版权和交付版本。'],
    ['virtual-assistant', '远程虚拟助理', '用组织能力，支持小团队', 'Upwork', 'online', 'zero', '入门', '按工时 / 月度服务收费', ['办公软件', '英语沟通'], '提供日程管理、资料整理与客户支持等远程服务。以最小必要权限访问客户数据，避免处理不明资金。'],
    ['automation', '企业流程自动化', '减少重复工作，创造真实价值', '独立接单', 'online', 'low', '专业', '搭建费 + 维护服务费', ['编程', '流程分析'], '为小企业连接表单、订单与内部工具，交付可维护的自动化流程，先量化节省的时间再报价。'],
  ],
  digital: [
    ['notion-templates', 'Notion 模板商店', '把你的好方法，做成好产品', 'Gumroad', 'online', 'zero', '入门', '模板销售收入', ['Notion', '产品设计'], '将项目管理、学习计划或客户管理方法制作成可复制的 Notion 模板，通过演示和使用说明销售。'],
    ['design-assets', '设计素材与字体', '让创作，拥有更多使用场景', 'Gumroad', 'online', 'low', '进阶', '素材包 / 授权销售', ['平面设计', '版权管理'], '销售原创图标、插画与设计组件，并明确个人或商业使用许可。字体需具备专业制作与测试能力。'],
    ['ebooks', '实用电子书与指南', '把经验整理成可交付的答案', 'Gumroad', 'online', 'zero', '入门', '数字内容销售', ['写作', '领域经验'], '围绕具体问题制作电子书、工作手册或指南，先验证读者需求，再通过样章展示实际内容。'],
    ['micro-saas', '轻量 SaaS 工具', '从一个小问题，做一款小产品', '独立网站', 'online', 'medium', '专业', '订阅 / 使用量收费', ['编程', '产品设计'], '为细分用户提供在线软件，如预约、报表或行业管理工具。先验证付费需求，再投入开发与云服务。'],
    ['plugins', '浏览器扩展与插件', '在熟悉的工具里，增加一点效率', '开发者商店', 'online', 'low', '专业', '付费功能 / 授权销售', ['编程', '用户体验'], '开发解决具体工作需求的浏览器扩展或软件插件，遵守商店规则，尤其注意用户数据权限。'],
    ['ai-agent-store', 'AI 智能体应用', '把提示词与流程，做成可复用的助手', '扣子 / Poe', 'online', 'low', '进阶', '应用分成 / 订阅收入', ['AI工具', '产品设计'], '在扣子、Poe 等平台搭建面向具体场景的 AI 智能体（客服、写作、学习助手），靠平台分成或订阅变现；先验证真实使用量，核验平台分成与内容政策，不把调用量宣传当收入。'],
    ['ai-design-service', 'AI 辅助设计服务', '用 AI 提速，交付仍靠专业把关', '独立接单', 'online', 'low', '进阶', '按项目收费', ['AI工具', '平面设计'], '用 AI 生成初稿再人工精修，交付海报、商品图与社媒素材；明确商用授权与素材来源，客户付费买的是可交付成果不是提示词。'],
    ['prompt-products', '提示词与工作流模板', '把验证过的方法，打包出售', 'Gumroad', 'online', 'zero', '入门', '模板销售收入', ['AI工具', '写作'], '把自己真实验证过的提示词、工作流与自动化模板整理成产品出售，附使用说明与效果边界，不承诺照做必赚钱。'],
    ['ai-data-service', 'AI 数据与标注服务', '为模型应用，准备干净的数据', '数据服务平台', 'online', 'zero', '入门', '按任务 / 工时结算', ['细心', '规则理解'], '为合规平台做数据标注、质检与内容审核，核验任务内容与结算，不支付入职押金，不接触来路不明的敏感数据。'],
    ['spreadsheets', '表格与工作流产品', '把复杂工作，变成清晰的模板', 'Gumroad', 'online', 'zero', '进阶', '模板销售 / 定制收费', ['表格', '业务分析'], '制作预算、库存、经营分析等表格模板，提供示例数据与使用说明，不将模板宣传为投资决策保证。'],
  ],
  commerce: [
    ['etsy-handmade', '手作与原创商品', '让你的手艺，被世界看见', 'Etsy', 'hybrid', 'medium', '进阶', '商品销售毛利', ['手工制作', '商品摄影'], '销售符合平台要求的原创手作、设计商品等。先小批量测试，并计入材料、物流、平台费用与退货成本。'],
    ['shopify-store', '垂直品类独立站', '为一小群人，做好一类商品', 'Shopify', 'online', 'medium', '进阶', '商品销售毛利', ['选品', '营销'], '围绕细分需求建设独立网店，自己负责获客、支付、履约与售后，不把搭建网站等同于获得订单。'],
    ['print-on-demand', '按需印刷商品', '先有设计，再按订单生产', 'Shopify', 'hybrid', 'low', '进阶', '售价减生产与履约成本', ['平面设计', '营销'], '销售原创设计的服饰、海报与周边，由合规供应商按订单生产。先购买样品验证质量与配送时效。'],
    ['vintage-resale', '中古与二手精选', '为有价值的旧物，找到新主人', '本地二手渠道', 'hybrid', 'medium', '进阶', '购销差价', ['鉴别', '商品摄影'], '收集与转售来源合法的二手商品，真实说明成色、维修记录和缺陷，高价值品类需鉴定能力。'],
    ['etsy-printables', '可打印数字商品', '小小设计，解决日常需要', 'Etsy', 'online', 'low', '入门', '数字下载商品销售', ['平面设计', '用户研究'], '销售原创日程表、邀请函和学习材料等数字文件，清晰说明文件格式、不提供实体物流及许可范围。'],
    ['b2b-sourcing', '小批量 B2B 采购服务', '连接专业买家与可靠供应商', '独立业务', 'hybrid', 'high', '专业', '采购服务费 / 贸易毛利', ['采购', '外语'], '为企业寻找供应商、核验样品与协调小批量订单，需要核验进出口规则、交易主体和产品合规要求。'],
  ],
  content: [
    ['video-channel', '垂直内容视频频道', '持续分享，积累自己的观众', 'YouTube', 'online', 'low', '进阶', '广告 / 赞助 / 产品收入', ['视频制作', '内容策划'], '持续制作有明确受众的原创视频。广告变现需满足平台资格，赞助需披露，受众增长与收入均不确定。'],
    ['paid-membership', '创作者付费会员', '为认可你的人，提供持续价值', 'Patreon', 'online', 'zero', '进阶', '会员订阅收入', ['内容创作', '社群运营'], '为已有受众提供会员内容、幕后过程或交流活动。需要持续履约，不适合把会员费视作无维护收入。'],
    ['newsletter', '垂直领域邮件通讯', '让值得读的信息，抵达对的人', '独立邮件工具', 'online', 'low', '进阶', '订阅 / 赞助收入', ['写作', '领域经验'], '围绕明确主题持续编写通讯，以公开内容建立信任，再提供付费订阅或合规赞助，遵守邮件与隐私法规。'],
    ['online-course', '专业技能在线课程', '教会别人，你真正擅长的事', 'Udemy', 'online', 'low', '进阶', '课程销售 / 平台分成', ['教学', '领域经验'], '把可以演示和练习的专业技能制作成课程，核验平台教学规范、促销及收入分成，不夸大学习成果。'],
    ['podcast', '垂直播客制作', '用声音，建立更长久的连接', '播客分发平台', 'online', 'medium', '进阶', '赞助 / 会员 / 服务收入', ['音频制作', '采访'], '围绕具体行业或兴趣制作原创播客，积累稳定听众后探索赞助与会员，使用获得许可的音乐与录音。'],
    ['ai-short-video', 'AI 辅助短视频账号', '用 AI 提速生产，靠内容留住人', '抖音 / 视频号', 'online', 'low', '进阶', '广告 / 带货佣金 / 赞助', ['视频制作', 'AI工具'], '用 AI 辅助选题、脚本与剪辑运营垂直账号，变现靠平台激励、带货佣金或赞助；遵守平台 AI 内容标识规则，不搬运洗稿，不承诺涨粉变现。'],
    ['live-commerce-host', '直播带货主播服务', '帮商家把直播间跑起来', '抖音 / 快手', 'hybrid', 'low', '进阶', '时薪 / 销售分成', ['表达能力', '选品'], '为商家提供直播讲解与场控服务，按时薪或分成结算；核验商品资质与宣传合规，拒绝虚假宣传与刷单，收入随场次与转化变化。'],
    ['brand-content', '品牌 UGC 内容制作', '不必有大流量，也能做好内容', '独立接单', 'hybrid', 'low', '进阶', '按内容 / 授权范围收费', ['视频制作', '商品表达'], '为品牌制作真实的产品展示和使用内容，收入来自制作与素材授权，而非保证曝光，不提供虚假评价。'],
  ],
  local: [
    ['home-assembly', '家具组装与上门服务', '用动手能力，解决身边的问题', 'Taskrabbit', 'offline', 'medium', '进阶', '按任务 / 工时收费', ['动手能力', '客户服务'], '在平台开放的城市提供家具组装等服务，准备工具并核验资格、保险、搬运安全与客户确认。'],
    ['home-cleaning', '家庭与办公室清洁', '从可靠服务，获得重复订单', '本地服务', 'offline', 'medium', '入门', '单次 / 定期服务收费', ['清洁', '客户服务'], '提供家庭、办公室或退租清洁，明确工作范围、耗材与损坏责任，遵循化学用品和劳动安全要求。'],
    ['pet-care', '宠物照看与遛狗', '把耐心和责任，变成一份服务', 'Rover / 本地服务', 'offline', 'low', '进阶', '按次 / 天收费', ['宠物照护', '客户沟通'], '为有需求的宠物家庭提供照看、寄养或遛狗，核验当地法规、平台覆盖、保险以及应急处理能力。'],
    ['local-tutoring', '语言与技能辅导', '把一项专长，教给身边的人', '本地预约', 'hybrid', 'low', '进阶', '按课时 / 课程收费', ['教学', '领域经验'], '为成人提供语言、乐器或办公技能辅导，按当地法规开展，涉及未成年人或职业认证需额外核验资格。'],
    ['event-photography', '活动与商业摄影', '记录重要时刻，交付专业影像', '独立摄影服务', 'offline', 'high', '专业', '拍摄费 + 使用授权费', ['摄影', '客户沟通'], '承接活动、产品或人像摄影，约定拍摄时长、交付数量、肖像授权和恶劣天气等实际执行条件。'],
    ['elder-companion', '银发陪诊与陪护', '陪老人把就医这件事办顺', '本地预约', 'offline', 'low', '进阶', '按次 / 按天收费', ['客户服务', '耐心'], '陪同就医、取药与日常陪护，明确服务边界（不替代医疗护理），核验当地对陪诊服务的要求与责任保险，先从熟人转介小规模开始。'],
    ['moving-help', '搬家与大件搬运', '用体力和靠谱，换真实订单', '本地服务', 'offline', 'medium', '入门', '按单收费', ['动手能力', '安全驾驶'], '承接同城搬家与大件搬运，计入车辆、油费与人工成本，约定物品损坏责任与楼层费用，核验货运相关许可。'],
    ['home-organizing', '上门收纳整理', '让家恢复秩序，也是一种服务', '本地预约', 'offline', 'low', '进阶', '按小时 / 按空间收费', ['收纳', '客户服务'], '提供衣橱、厨房等空间收纳服务，先做样板案例积累口碑，明确服务范围与贵重物品处理方式，尊重客户隐私。'],
    ['stall-helper', '市集摊位代运营', '帮摊主把周末市集跑起来', '本地市集', 'hybrid', 'low', '入门', '服务费 / 销售分成', ['选品', '客户服务'], '为手作或农产品摊主提供选品、陈列与售卖支持，按服务费或分成结算；先核验市集规则与摊位资格，不囤货不垫资。'],
    ['garden-care', '园艺与庭院维护', '为一方小院，提供持续照料', '本地服务', 'offline', 'medium', '进阶', '单次 / 定期维护收费', ['园艺', '动手能力'], '提供基础修剪、种植和庭院养护，避免超出资质的树木高空作业与农药处理，核验工具与责任保险。'],
  ],
  retail: [
    ['coffee-cart', '移动咖啡与饮品摊', '从一杯好咖啡，开始小生意', '本地市集', 'offline', 'high', '进阶', '饮品销售毛利', ['餐饮', '经营管理'], '在允许的场地经营小型咖啡或饮品摊，先测试人流与复购，核验食品许可、用水用电及场地规定。'],
    ['home-bakery', '预约制烘焙工作室', '按订单制作，减少库存压力', '本地预约', 'hybrid', 'high', '进阶', '烘焙商品销售毛利', ['烘焙', '客户服务'], '在当地允许且符合许可的厨房制作预约烘焙产品，明确过敏原、配送储存与食品安全要求。'],
    ['repair-workshop', '小型维修工作室', '延长物品寿命，提供实际价值', '本地商圈', 'offline', 'high', '专业', '维修服务费 + 配件毛利', ['维修', '经营管理'], '围绕熟悉的设备或物品提供维修，约定检测费、保修与客户数据处理，不承接无资质的高风险项目。'],
    ['creative-workshops', '手作体验工作坊', '让一门手艺，成为一种体验', '本地活动', 'hybrid', 'medium', '进阶', '活动门票 / 材料包销售', ['手工制作', '教学'], '举办小班手作、插画或园艺活动，先以合规共享场地试运行，计入材料、场地、安全和退款成本。'],
    ['weekend-market', '周末市集小摊', '用小规模试卖，验证你的商品', '本地市集', 'offline', 'medium', '入门', '商品销售毛利', ['选品', '客户服务'], '通过合法市集售卖原创或授权商品，先核验摊位条件与客流，控制备货，食品类需单独许可。'],
    ['community-group-buy', '社区团购团长', '用邻里信任，做小而稳的分发', '团购平台', 'hybrid', 'low', '入门', '销售佣金', ['社群运营', '客户服务'], '在合规团购平台担任团长，负责推广、收货与售后协调；佣金随单量变化，先核验平台规则与自提点条件，不囤货压资金。'],
    ['snack-stall', '夜市小吃摊', '从一道招牌，验证真实人流', '夜市 / 市集', 'offline', 'medium', '进阶', '餐饮销售毛利', ['餐饮', '经营管理'], '在允许经营的夜市或市集售卖单一招牌小吃，先测人流与复购，核验食品经营许可、摊位费与水电条件，控制备货损耗。'],
    ['flower-studio', '花艺工作室', '用审美和时令，做有温度的生意', '本地预约', 'hybrid', 'medium', '进阶', '花礼销售 / 活动布置收费', ['花艺', '客户服务'], '预约制花礼与小型活动布置，按订单采购鲜花减少损耗；先积累作品与企业客户，计入花材损耗与配送成本。'],
    ['pet-grooming', '宠物洗护小店', '围绕毛孩子，做复购生意', '本地商圈', 'offline', 'high', '进阶', '洗护 / 寄养收费', ['宠物照护', '经营管理'], '提供宠物洗澡、美容与寄养，核验当地经营许可、动物防疫与责任保险，租金与人工是主要固定成本，先验证周边养宠密度。'],
    ['vending-route', '自助售货机点位', '选对点位，让机器替你守店', '线下点位', 'hybrid', 'high', '进阶', '商品销售毛利', ['选品', '资产管理'], '在写字楼、宿舍等合规点位投放售货机，核验点位合同、电费与补货成本；点位质量决定成败，不盲目多点扩张。'],
    ['recommerce-shop', '社区二手寄售店', '让闲置流动，也让社区连接', '本地商圈', 'hybrid', 'high', '进阶', '寄售佣金 / 购销差价', ['鉴别', '经营管理'], '为社区提供二手物品寄售，明确所有权、佣金、保管和未售出处理，租金与仓储是主要固定成本。'],
  ],
  rental: [
    ['short-stay', '合规短租房源', '让合规的闲置空间产生价值', 'Airbnb', 'hybrid', 'high', '进阶', '住宿收入减运营成本', ['房源管理', '客户服务'], '在有合法出租权且当地允许的情况下经营短租，核验物业规则、登记税费、保险和清洁成本。'],
    ['car-sharing', '车辆共享出租', '有闲置车辆，再考虑出租', 'Turo', 'hybrid', 'high', '进阶', '租车收入减车辆成本', ['资产管理', '客户服务'], '在平台开放地区共享符合要求的自有车辆，核验保险、贷款限制、折旧、维修和事故责任。'],
    ['equipment-rental', '摄影与活动设备租赁', '让专业设备，有更高使用率', '本地租赁', 'hybrid', 'high', '专业', '设备租金', ['设备维护', '资产管理'], '出租合法持有的摄影、音响或活动设备，需要押金、交接检查、维护、保险和设备遗失处理流程。'],
    ['studio-rental', '摄影与创作空间出租', '为创作团队，提供合适的场地', '本地预约', 'hybrid', 'high', '进阶', '按时段出租', ['空间管理', '客户服务'], '将具备合法使用权和用途许可的空间用于拍摄或创作预约，核验消防、噪音、商业使用与责任保险。'],
    ['parking-rental', '闲置车位出租', '从已有车位，开始盘活资产', '本地租赁', 'hybrid', 'high', '进阶', '车位月租 / 时租', ['资产管理'], '出租有权转租且符合物业规则的停车位，核验门禁、费用、税务及安全责任，不建议为未经验证需求购入资产。'],
    ['tool-rental', '社区工具共享租赁', '偶尔需要的工具，可以不必购买', '本地租赁', 'offline', 'medium', '进阶', '工具租金', ['设备维护', '客户服务'], '出租常用工具并提供安全使用说明，核验磨损、押金与损坏责任，避免缺少资质的高风险设备。'],
  ],
  tasks: [
    ['usability-testing', '网站与应用用户测试', '用真实体验，帮助产品改进', '用户研究平台', 'online', 'zero', '入门', '按获选测试任务结算', ['表达能力', '英语沟通'], '按平台要求完成产品体验与录屏反馈，是否有任务取决于用户画像和地区，不能视为稳定工时收入。'],
    ['data-labeling', '数据标注与质量检查', '在规则明确的任务中保持准确', '数据服务平台', 'online', 'zero', '入门', '按任务 / 工时结算', ['细心', '规则理解'], '为合规的数据服务商标注或检查文本和图像，核验任务内容、结算和隐私，不支付不明入职押金。'],
    ['research-interviews', '付费用户研究访谈', '让真实经历，帮助研究者理解需求', '用户研究平台', 'online', 'zero', '入门', '按获选访谈结算', ['表达能力', '领域经验'], '参与与自己真实背景匹配的研究访谈，筛选不保证获选，不伪造身份或专业经历，慎重提供敏感信息。'],
    ['transcription', '音频转写与字幕校对', '把声音，整理成准确的文字', '转写平台', 'online', 'zero', '进阶', '按音频时长 / 任务结算', ['听写', '外语'], '将许可使用的录音转成文字或字幕，实际工作时间可能显著长于音频时长，需核验任务与保密要求。'],
    ['local-delivery', '本地配送任务', '灵活时段，但也要算清实际成本', '本地配送平台', 'offline', 'medium', '入门', '按配送订单结算', ['路线规划', '安全驾驶'], '在当地合规平台承接配送任务，核验劳动资格、保险、交通工具成本及安全，收入随订单供给变化。'],
    ['remote-support', '远程客服合同', '让认真沟通，成为可交付的工作', '企业招聘渠道', 'online', 'zero', '进阶', '按合同工时结算', ['客户服务', '英语沟通'], '通过正规招聘渠道提供远程客户支持，核验雇佣主体、所在地劳动与税务要求，警惕付费培训或代收转账骗局。'],
  ],
}

const categoryColors: Record<CategoryId, string> = {
  freelance: '#e9f4ef', digital: '#f0ebfa', commerce: '#fff1e7', content: '#fff0f1',
  local: '#eaf2ff', retail: '#f7efe3', rental: '#e8f5f3', tasks: '#eef0f6', jobs: '#e6f4ea', deals: '#fff4e0',
}

function sourceFor(platform: string) {
  if (platform === 'Upwork' || platform === 'Fiverr') return sources.upwork
  if (platform === 'Gumroad') return sources.gumroad
  if (platform === 'Etsy') return sources.etsy
  if (platform === 'Shopify') return sources.shopify
  if (platform === 'Taskrabbit') return sources.taskrabbit
  if (platform === 'Airbnb') return sources.airbnb
  if (platform === 'Turo') return sources.turo
  if (platform === 'Patreon') return sources.patreon
  if (platform === 'Rover / 本地服务') return sources.rover
  if (platform === 'Udemy') return sources.udemy
  if (platform === 'YouTube') return sources.youtube
  return undefined
}

function regionsFor(platform: string, mode: Mode): Region[] {
  if (platform === 'Etsy') return ['NA', 'EU', 'APAC']
  if (platform === 'Taskrabbit' || platform === 'Turo') return ['NA', 'EU']
  if (platform === 'Rover / 本地服务') return ['NA', 'EU']
  if (mode === 'online') return ['global']
  return ['CN', 'NA', 'EU', 'APAC']
}

export const opportunities: Opportunity[] = categories.flatMap(({ id: category }) =>
  (seeds[category] ?? []).map((seed, index) => {
    const [id, title, subtitle, platform, mode, budget, difficulty, revenue, skills, description] = seed
    const risk = category === 'rental' || (category === 'retail' && budget === 'high') || id === 'b2b-sourcing' ? '较高' : mode === 'offline' || mode === 'hybrid' || category === 'commerce' || id === 'micro-saas' ? '中等' : '较低'
    const riskNote = risk === '较高'
      ? '存在资产投入、固定成本或人身与财产责任；先核验许可、保险及需求，不以借款盲目启动。'
      : risk === '中等'
        ? '需要核算材料、获客、履约及退款等成本；先用小规模试运行验证需求。'
        : '资金门槛相对较低，但仍有时间投入、获客失败、版权与回款风险；不代表收入稳定或无风险。'
    return {
      id, title, subtitle, description, category, platform, kind: 'reference' as const,
      locationText: '人工参考模式；地区与资格需自行核验',
      mark: platform === 'Upwork' ? 'up' : platform === 'Fiverr' ? 'fi.' : platform === 'Gumroad' ? 'G' : platform === 'Etsy' ? 'E' : platform === 'Shopify' ? 'S' : platform === 'YouTube' ? '▶' : platform === 'Patreon' ? 'P' : platform === 'Airbnb' ? 'A' : platform === 'Turo' ? 'T' : platform === 'Taskrabbit' ? 'tr' : '',
      color: categoryColors[category], mode, budget, regions: regionsFor(platform, mode), difficulty,
      skills, revenue, settlement: category === 'tasks' ? '按任务验收与平台结算规则；任务供给不保证' : category === 'content' ? '依平台门槛、销售渠道或赞助合同结算' : category === 'rental' ? '依租赁合同或平台结算规则，需计入资产成本' : '依订单验收、退款期限及平台 / 合同约定结算',
      risk, riskNote,
      steps: [
        `明确${title}的目标客户，查看同类服务与实际需求。`,
        `核验所在地资格、${sourceFor(platform) ? platform + ' 平台规则、' : ''}收款方式、税务及必要许可。`,
        `准备${skills.slice(0, 2).join('与')}相关的样品、作品或小规模试运行方案。`,
        '先完成一笔小额真实交付，记录成本、耗时与客户反馈，再决定是否扩大投入。',
      ],
      source: sourceFor(platform), featured: index === 0 || id === 'shopify-store' || id === 'pet-care',
    }
  }),
)

export const allSources = Object.values(sources)
export const compiledDate = '2026-12-12'
