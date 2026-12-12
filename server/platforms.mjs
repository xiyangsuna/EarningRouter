const entries = [
  ['upwork', 'Upwork', '自由职业项目接单', 'freelance', 'online', 'https://www.upwork.com/resources/upwork-vs-fiverr', '开发、设计、翻译等专业服务，按合同项目或工时收费。', '跨地区平台；申请资格与收款地区须查阅最新条款'],
  ['fiverr', 'Fiverr', '产品化技能服务', 'freelance', 'online', 'https://www.fiverr.com/start_selling', '将设计、剪辑、开发等服务包装为明确的交付套餐。', '跨地区平台；卖家审核及收款资格需核验'],
  ['contra', 'Contra', '独立创作者与专业服务', 'freelance', 'online', 'https://contra.com/how-it-works/independents', '展示作品、连接客户并按项目约定收费。', '跨地区平台；不保证有客户或订单'],
  ['preply', 'Preply', '在线语言与技能教学', 'freelance', 'online', 'https://preply.com/en/teach', '申请成为导师，按课程与平台结算规则提供教学服务。', '导师审批、地区与收款资格须核验'],
  ['gumroad', 'Gumroad', '数字产品与模板销售', 'digital', 'online', 'https://gumroad.com/', '销售原创电子书、模板、素材等数字产品。', '收款国家与支付规则须核验'],
  ['payhip', 'Payhip', '数字下载与课程商店', 'digital', 'online', 'https://payhip.com/features/sell-digital-downloads', '建设数字产品商店，负责自己的产品、获客与售后。', '支付渠道与所在地经营规则须核验'],
  ['adobe-stock', 'Adobe Stock', '原创摄影与素材授权', 'digital', 'online', 'https://contributor.stock.adobe.com/', '提交原创照片、视频与插画，以获许可的作品销售分成。', '投稿审核、版权、肖像及收款资格须核验'],
  ['shutterstock', 'Shutterstock', '图片与视频投稿授权', 'digital', 'online', 'https://www.shutterstock.com/explore/contributor-hub', '提交原创素材，收入取决于审核、下载与授权规则。', '需要内容权利、审核和收款资格'],
  ['etsy', 'Etsy', '原创手作与设计商品', 'commerce', 'hybrid', 'https://www.etsy.com/sell', '销售符合平台政策的手作、设计商品或原创数字文件。', '开店支持国家、产品政策与税务须核验'],
  ['shopify', 'Shopify', '垂直品类独立电商', 'commerce', 'hybrid', 'https://www.shopify.com/start', '建设自己的网店，承担获客、选品、履约和售后。', '全球建站工具不代表每个国家均支持收款'],
  ['ebay', 'eBay', '二手与精选商品销售', 'commerce', 'hybrid', 'https://www.ebay.com/sellercenter/selling/start-selling-on-ebay', '销售来源合法且符合商品政策的商品，核算物流与退款成本。', '核验卖家所在地、物流、税务及品类规则'],
  ['amazon-seller', 'Amazon', '商品销售与品牌店铺', 'commerce', 'hybrid', 'https://sell.amazon.com/sell', '通过亚马逊销售合规商品，选择自发货或平台履约。', '当前入口为美国站；其他站点需单独核验'],
  ['redbubble', 'Redbubble', '原创设计按需印刷', 'commerce', 'hybrid', 'https://www.redbubble.com/about/selling', '将原创设计用于按订单生产的商品，通过销售获得收入。', '版权、账户费用及收款资格须核验'],
  ['printful', 'Printful', '按需印刷商品履约', 'commerce', 'hybrid', 'https://www.printful.com/print-on-demand', '通过自己的商店销售原创商品，由供应商按订单生产履约。', '商品运输覆盖不代表卖家资格；需计入履约成本'],
  ['shopee', 'Shopee', '跨境与区域电商经营', 'commerce', 'hybrid', 'https://seller.shopee.cn/', '核验跨境卖家准入，按目标市场经营合规商品。', '当前入口为中国卖家中心，目标站点资格不同'],
  ['youtube', 'YouTube', '原创视频合作伙伴计划', 'content', 'online', 'https://www.youtube.com/creators/earn/youtube-partner-program/', '达到当地合作伙伴资格后，探索广告等内容收入。', '需核验合作伙伴计划的支持国家与审核门槛'],
  ['patreon', 'Patreon', '创作者会员与内容销售', 'content', 'online', 'https://www.patreon.com/create', '为自己的受众提供持续会员内容和数字产品。', '付款、税务和内容政策须核验'],
  ['kofi', 'Ko-fi', '创作支持与数字商店', 'content', 'online', 'https://ko-fi.com/features', '通过支持、会员、委托与商店功能获得创作收入。', '支付服务支持和平台费用须核验'],
  ['udemy', 'Udemy', '专业技能课程销售', 'content', 'online', 'https://teach.udemy.com/teaching-on-udemy/', '制作有可验证学习内容的课程，按销售和分成规则结算。', '讲师审核、促销、分成与收款资格须核验'],
  ['teachable', 'Teachable', '自营课程与知识产品', 'content', 'online', 'https://www.teachable.com/online-courses', '面向自己的受众制作和销售课程，承担获客与持续支持。', '支付服务、套餐、税务和经营资格须核验'],
  ['twitch', 'Twitch', '直播创作者变现', 'content', 'online', 'https://help.twitch.tv/s/article/joining-the-affiliate-program', '满足平台资格后使用直播变现工具，收入取决于受众。', '年龄、所在地、内容与联盟资格须核验'],
  ['amazon-associates', 'Amazon Associates', '合规内容联盟推广', 'content', 'online', 'https://affiliate-program.amazon.com/', '通过合规原创内容介绍商品，按符合规则的交易获得佣金。', '当前为美国站；需披露推广关系并核验资格'],
  ['bilibili', '哔哩哔哩', '原创内容创作激励', 'content', 'online', 'https://www.bilibili.com/blackboard/activity-chuangzuojili.html', '了解平台创作激励路径；该公开介绍较早，必须核验当前年度规则。', '中国平台；旧介绍不代表当前活动开放'],
  ['taskrabbit', 'Taskrabbit', '家具组装与本地服务', 'local', 'offline', 'https://www.taskrabbit.com/become-a-tasker', '在开放城市申请提供组装、搬运等本地生活服务。', '城市、工作资格、保险与服务类别须核验'],
  ['rover', 'Rover', '宠物照看与遛狗服务', 'local', 'offline', 'https://www.rover.com/become-a-sitter/', '申请提供宠物照看与遛狗服务，需具备责任与应急能力。', '平台城市覆盖、照护资质与保险须核验'],
  ['airbnb', 'Airbnb', '合规房源短租经营', 'rental', 'hybrid', 'https://www.airbnb.com/host/homes', '对有合法出租权且当地允许的房源开展接待与管理。', '核验当地短租法规、出租权、许可和税费'],
  ['turo', 'Turo', '合规自有车辆共享', 'rental', 'hybrid', 'https://turo.com/us/en/car-rental/united-states/host-hub/updates/unlocking-success-as-a-dual-airbnb-and-turo-host', '在平台支持市场共享符合条件的自有车辆。', '当前美国车主资料；车辆、保险和当地资格须核验'],
  ['uber-eats', 'Uber Eats', '本地配送合作', 'tasks', 'offline', 'https://www.uber.com/us/en/deliver/', '申请成为配送合作伙伴，按当地规则完成配送。', '当前美国入口；城市、劳动资格及保险需核验'],
  ['doordash', 'DoorDash', '配送服务合作', 'tasks', 'offline', 'https://dasher.doordash.com/en-us', '了解 Dasher 注册和配送规则，不保证当地当前有空缺。', '当前美国入口；背景审核、车辆及资格须核验'],
  ['instacart', 'Instacart', '采购与配送服务', 'tasks', 'offline', 'https://shoppers.instacart.com/role/full-service', '了解全服务 shopper 的采购与配送注册要求。', '当前美国入口；需合法工作资格及符合车辆要求'],
  ['lalamove', 'Lalamove', '同城货运与配送', 'tasks', 'offline', 'https://www.lalamove.com/en-ph/driver', '在当地开放市场申请配送合作，计入车辆和保险成本。', '当前菲律宾入口；车辆与工作资格须核验'],
  ['grab', 'Grab', '本地出行合作', 'tasks', 'offline', 'https://www.grab.com/ph/driver/drive/', '了解当地司机合作规则与注册条件，按合规资格参与。', '当前菲律宾入口；驾驶、运营及保险要求须核验'],
  ['meituan', '美团配送', '骑手与本地配送', 'tasks', 'offline', 'https://peisong.meituan.com/rider', '通过官方招募入口了解配送形式、劳动保障和报名要求。', '中国大陆；当地供给与资格需核验'],
]

const restricted = new Set(['airbnb', 'turo', 'taskrabbit', 'rover', 'uber-eats', 'doordash', 'instacart', 'grab', 'meituan', 'shopee'])
export const platforms = entries.map(([id, platform, title, category, mode, url, description, locationText]) => ({
  id: `platform-${id}`, platform, title, category, mode, url, description, locationText,
  orderAccess: restricted.has(id) ? '订单 / 商家数据需官方授权，本次未接入' : '不采集账户、订单或个人资料',
}))

export const feedSources = [
  { id: 'himalayas', name: 'Himalayas', url: 'https://himalayas.app/jobs/api', docs: 'https://himalayas.app/docs/remote-jobs-api', intervalMs: 6 * 3600000, kind: 'jobs', scope: '官方公开职位 API，每轮最多 500 条，部分覆盖', attribution: '申请必须使用 Himalayas 的 applicationLink；仅本站展示，不转分发。' },
  { id: 'jobicy', name: 'Jobicy', url: 'https://jobicy.com/api/jobs', docs: 'https://jobicy.com/jobs-rss-feed', intervalMs: 6 * 3600000, kind: 'jobs', scope: '官方公开职位 API，每轮最多 500 条，部分覆盖', attribution: '保留 Jobicy 来源署名，申请跳转原始职位 URL。' },
  { id: 'remoteok', name: 'Remote OK', url: 'https://remoteok.com/api', docs: 'https://remoteok.com/api', intervalMs: 6 * 3600000, kind: 'jobs', scope: '公开最近职位 feed，并非全站历史', attribution: '必须保留 Remote OK 来源名称与回链，不使用平台 Logo。' },
  { id: 'remotive', name: 'Remotive', url: 'https://remotive.com/api/remote-jobs', docs: 'https://remotive.com/api-documentation', intervalMs: 6 * 3600000, kind: 'jobs', scope: '官方公开职位 API，每轮最多 300 条远程职位', attribution: '保留 Remotive 来源署名并回链原始职位，不向第三方职位站转分发。' },
  { id: 'arbeitnow', name: 'Arbeitnow', url: 'https://www.arbeitnow.com/api/job-board-api', docs: 'https://www.arbeitnow.com/blog/job-board-api', intervalMs: 6 * 3600000, kind: 'jobs', scope: '官方公开职位 API，每轮取最新一页最多 300 条（以欧洲/德国岗位为主，含远程与线下）', attribution: '保留 Arbeitnow 来源署名并回链原始职位。' },
  { id: 'weworkremotely', name: 'We Work Remotely', url: 'https://weworkremotely.com/remote-jobs.rss', docs: 'https://weworkremotely.com/remote-jobs.rss', intervalMs: 6 * 3600000, kind: 'jobs', scope: '官方 RSS，每轮最多 100 条最新远程职位', attribution: '保留 We Work Remotely 来源署名，申请跳转原始职位。' },
  { id: 'v2ex', name: 'V2EX 酷工作', url: 'https://www.v2ex.com/api/topics/show.json?node_name=jobs', docs: 'https://www.v2ex.com/go/jobs', intervalMs: 6 * 3600000, kind: 'jobs', scope: '公开 API 最新 10 条中文招聘帖；发布者主体未核验，薪资为帖子声明', attribution: '保留 V2EX 来源署名并回链原帖，联系前核验公司主体。' },
  { id: 'themuse', name: 'The Muse', url: 'https://www.themuse.com/api/public/jobs?page=0', docs: 'https://www.themuse.com/api/public/jobs?page=0', intervalMs: 24 * 3600000, kind: 'jobs', scope: '公开接口返回 403 人机验证页，未启用采集', disabled: '受限', reason: '2026-12-12 实测公开 API 返回 403 验证页，尊重访问限制，不绕过验证。' },
]

export const sources = [...feedSources, ...platforms.map(item => ({ id: item.id, name: item.platform, url: item.url, docs: item.url, intervalMs: 24 * 3600000, kind: 'platform', scope: '官方入驻 / 变现入口元数据，不是现有订单', attribution: item.orderAccess }))]
