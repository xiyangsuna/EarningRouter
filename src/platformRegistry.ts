// 全平台注册表：尽可能全覆盖赚钱相关平台，并如实标注接入层级。
// tier: project=有真实项目卡（具体帖子/视频链接）
//       auto=自动收集（RSS/API/公开预览）
//       directory=精选目录+关键词直达（无公开接口，不抓取内容）
//       entry=官方入口指南（入驻/开店/接单入口，非订单）
// 真实链接均为官方主页/入口，不编造具体帖子。
export type PlatformTier = 'project' | 'auto' | 'directory' | 'entry'
export type PlatformEntry = {
  name: string
  group: string
  tier: PlatformTier
  url: string
  searchUrl?: string // {q} 占位
  note: string
}

export const platformTierNames: Record<PlatformTier, string> = {
  project: '真实项目卡',
  auto: '自动收集',
  directory: '精选目录+直达',
  entry: '入口指南',
}

export const PLATFORM_REGISTRY: PlatformEntry[] = [
  // 社交内容
  { name: 'X', group: '社交内容', tier: 'project', url: 'https://x.com/', searchUrl: 'https://x.com/search?q={q}&f=live', note: '89 条精选具体帖子卡（oEmbed/公开核验链接）+22 账号观察名单；批量采集需官方 API（可选接入已就绪），不抓取' },
  { name: 'YouTube', group: '社交内容', tier: 'auto', url: 'https://www.youtube.com/', searchUrl: 'https://www.youtube.com/results?search_query={q}', note: '28 个精选频道官方 RSS 自动收集，加工成项目卡；Data API 可选接入' },
  { name: '小红书', group: '社交内容', tier: 'project', url: 'https://www.xiaohongshu.com/', searchUrl: 'https://www.xiaohongshu.com/search_result?keyword={q}', note: '具体笔记卡（公开核验）；搜索引擎索引弱，持续补录' },
  { name: '抖音', group: '社交内容', tier: 'project', url: 'https://www.douyin.com/', searchUrl: 'https://www.douyin.com/search/{q}', note: '具体视频卡（公开核验链接与作者）' },
  { name: 'B站', group: '社交内容', tier: 'project', url: 'https://www.bilibili.com/', searchUrl: 'https://search.bilibili.com/all?keyword={q}', note: '具体视频卡（BV 号核验）' },
  { name: '知乎', group: '社交内容', tier: 'project', url: 'https://www.zhihu.com/', searchUrl: 'https://www.zhihu.com/search?q={q}', note: '具体回答/专栏卡（公开核验）' },
  { name: '微博', group: '社交内容', tier: 'project', url: 'https://weibo.com/', searchUrl: 'https://s.weibo.com/weibo?q={q}', note: '具体帖子卡（公开核验）；RSSHub 路由需自备配置，未配置时关键词直达搜索' },
  { name: '快手', group: '社交内容', tier: 'directory', url: 'https://www.kuaishou.com/', searchUrl: 'https://www.kuaishou.com/search/video?searchKey={q}', note: '创作者/带货观察，关键词直达；快手小店入口见平台入口' },
  { name: '微信视频号', group: '社交内容', tier: 'directory', url: 'https://channels.weixin.qq.com/', note: '无公开网页搜索，目录说明+微信小店入口' },
  { name: '微信公众号', group: '社交内容', tier: 'project', url: 'https://mp.weixin.qq.com/', note: '具体公开文章卡（逐条核验链接）；无公开接口，靠精选+用户导入' },
  { name: '即刻', group: '社交内容', tier: 'project', url: 'https://web.okjike.com/', note: '账号入口卡+独立开发/副业圈子；RSSHub 圈子路由自托管自动收集（搞钱关键词过滤）' },
  { name: 'Reddit', group: '社交内容', tier: 'auto', url: 'https://www.reddit.com/', searchUrl: 'https://www.reddit.com/search/?q={q}', note: 'v0.11 公开 .rss 自动收集 8 个搞钱版块（被限流时降级）+精选帖子卡；官方 API 可选接入' },
  { name: 'Hacker News', group: '社交内容', tier: 'auto', url: 'https://news.ycombinator.com/', searchUrl: 'https://hn.algolia.com/?q={q}', note: 'Algolia 公开 API 自动收集 Show HN / Who is hiring / 搞钱关键词帖' },
  { name: 'Product Hunt', group: '社交内容', tier: 'auto', url: 'https://www.producthunt.com/', searchUrl: 'https://www.producthunt.com/search?q={q}', note: '官方 Atom feed 每日新品自动收集' },
  { name: 'Indie Hackers', group: '社交内容', tier: 'auto', url: 'https://www.indiehackers.com/', searchUrl: 'https://www.indiehackers.com/search?q={q}', note: 'v0.11 公开 sitemap 自动收集最新社区帖子，加工成项目卡' },
  { name: 'Starter Story', group: '社交内容', tier: 'auto', url: 'https://www.starterstory.com/', note: 'v0.11 公开 sitemap 自动收集最新创始人案例（收入自述未审计）' },
  { name: 'ezindie周刊', group: '社交内容', tier: 'auto', url: 'https://www.ezindie.com/weekly', note: 'v0.11 公开周刊页自动收集最近 3 期精选条目（中文解读+X原帖链接）' },
  { name: 'Medium', group: '社交内容', tier: 'directory', url: 'https://medium.com/', searchUrl: 'https://medium.com/search?q={q}', note: '英文副业/独立开发长文' },
  { name: 'Substack', group: '社交内容', tier: 'directory', url: 'https://substack.com/', searchUrl: 'https://substack.com/search/{q}', note: '付费通讯变现观察' },
  { name: '博客', group: '社交内容', tier: 'project', url: 'https://xiyangsuna.github.io/EarningRouter/weekly.html', note: '精选博客/社区长文卡（失败与零收入复盘为主，逐条核验链接）；盈路周刊与 RSS 同步输出' },
  // 社群
  { name: 'Telegram', group: '社群', tier: 'auto', url: 'https://telegram.org/', note: '13 个公开频道公开预览自动收集，加工成项目卡' },
  { name: 'Discord', group: '社群', tier: 'project', url: 'https://discord.com/', note: '公开社区入口卡（帖子需加入服务器查看，如实标注）；不抓取社区内容' },
  { name: 'Slack 社区', group: '社群', tier: 'directory', url: 'https://slack.com/', note: '付费/邀请制社区为主，目录说明' },
  { name: 'V2EX', group: '社群', tier: 'auto', url: 'https://www.v2ex.com/', searchUrl: 'https://www.v2ex.com/?tab=jobs', note: '酷工作公开 API 已接入职位源' },
  { name: 'GitHub', group: '社群', tier: 'auto', url: 'https://github.com/', searchUrl: 'https://github.com/search?q={q}', note: 'Search API 按 topic/star 自动收集新项目；Sponsors 变现观察' },
  { name: 'LinkedIn', group: '社群', tier: 'directory', url: 'https://www.linkedin.com/', searchUrl: 'https://www.linkedin.com/search/results/content/?keywords={q}', note: '职业人脉与远程机会，无公开接口' },
  // 电商交易
  { name: '闲鱼', group: '电商交易', tier: 'entry', url: 'https://www.goofish.com/', note: '二手/虚拟资料交易入口见平台入口' },
  { name: '淘宝', group: '电商交易', tier: 'entry', url: 'https://www.taobao.com/', note: '开店入口指南，不抓商品数据' },
  { name: '拼多多', group: '电商交易', tier: 'entry', url: 'https://www.pinduoduo.com/', note: '商家入驻入口指南' },
  { name: '京东', group: '电商交易', tier: 'entry', url: 'https://www.jd.com/', note: '商家入驻入口指南' },
  { name: 'TikTok Shop', group: '电商交易', tier: 'entry', url: 'https://seller.tiktokglobalshop.com/', note: '跨境小店入驻入口（已收录）' },
  { name: 'Temu', group: '电商交易', tier: 'entry', url: 'https://www.temu.com/', note: '跨境商家入口（已收录，页面受限如实标注）' },
  { name: '速卖通', group: '电商交易', tier: 'entry', url: 'https://www.aliexpress.com/', note: '跨境卖家入口（已收录）' },
  { name: 'Shopee', group: '电商交易', tier: 'entry', url: 'https://shopee.cn/', note: '中国卖家中心入口（已收录）' },
  { name: 'Amazon', group: '电商交易', tier: 'entry', url: 'https://sellercentral.amazon.com/', note: '卖家/KDP 入口指南' },
  { name: 'Etsy', group: '电商交易', tier: 'entry', url: 'https://www.etsy.com/sell', note: '数字产品/手作开店入口（已收录）' },
  { name: 'eBay', group: '电商交易', tier: 'entry', url: 'https://www.ebay.com/', note: '跨境零售入口指南' },
  // 自由职业/接单
  { name: 'Upwork', group: '自由职业', tier: 'entry', url: 'https://www.upwork.com/', note: '全球接单平台入口（已收录）' },
  { name: 'Fiverr', group: '自由职业', tier: 'entry', url: 'https://www.fiverr.com/', note: '技能服务 gig 入口（已收录）' },
  { name: '程序员客栈', group: '自由职业', tier: 'entry', url: 'https://www.proginn.com/', note: '中文程序员接单入口（已收录）' },
  { name: '猪八戒', group: '自由职业', tier: 'entry', url: 'https://www.zbj.com/', note: '中文服务交易入口（已收录）' },
  { name: 'Freelancer', group: '自由职业', tier: 'entry', url: 'https://www.freelancer.com/', note: '全球接单入口指南' },
  { name: 'Toptal', group: '自由职业', tier: 'entry', url: 'https://www.toptal.com/', note: '高端自由职业入口指南' },
  { name: 'Contra', group: '自由职业', tier: 'entry', url: 'https://contra.com/', note: '零佣金自由职业入口（已收录）' },
  // 本地生活
  { name: '美团', group: '本地生活', tier: 'entry', url: 'https://www.meituan.com/', note: '配送/商家入口（已收录）' },
  { name: '饿了么', group: '本地生活', tier: 'entry', url: 'https://www.ele.me/', note: '骑手/商家入口（已收录）' },
  { name: '滴滴', group: '本地生活', tier: 'entry', url: 'https://www.didiglobal.com/', note: '司机招募入口指南' },
  { name: '货拉拉', group: '本地生活', tier: 'entry', url: 'https://www.huolala.cn/', note: '司机入口（已收录）' },
  { name: '58同城', group: '本地生活', tier: 'directory', url: 'https://www.58.com/', searchUrl: 'https://www.58.com/job/', note: '本地招聘/服务直达，注意防骗核验' },
  { name: '大众点评', group: '本地生活', tier: 'directory', url: 'https://www.dianping.com/', note: '本地商家观察，目录说明' },
  // AI 平台
  { name: '扣子 Coze', group: 'AI平台', tier: 'entry', url: 'https://www.coze.cn/', note: '智能体平台入口（已收录，无官方分成如实标注）' },
  { name: 'Poe', group: 'AI平台', tier: 'entry', url: 'https://poe.com/', note: '机器人分成入口（已收录，大陆不可变现标注）' },
  { name: 'GPTs', group: 'AI平台', tier: 'entry', url: 'https://chatgpt.com/gpts', note: 'GPT 商店入口指南' },
  { name: '即梦', group: 'AI平台', tier: 'entry', url: 'https://jimeng.jianying.com/', note: 'AI 视频创作入口指南' },
  { name: '腾讯元器', group: 'AI平台', tier: 'entry', url: 'https://yuanqi.tencent.com/', note: '智能体平台入口指南' },
  // 招聘远程（现有职位源）
  { name: 'Himalayas', group: '招聘远程', tier: 'auto', url: 'https://himalayas.app/', note: '公开 API 职位源' },
  { name: 'Jobicy', group: '招聘远程', tier: 'auto', url: 'https://jobicy.com/', note: '公开 API 职位源' },
  { name: 'Remote OK', group: '招聘远程', tier: 'auto', url: 'https://remoteok.com/', note: '公开 feed 职位源' },
  { name: 'Remotive', group: '招聘远程', tier: 'auto', url: 'https://remotive.com/', note: '公开 API 职位源' },
  { name: 'Arbeitnow', group: '招聘远程', tier: 'auto', url: 'https://www.arbeitnow.com/', note: '公开 API 职位源' },
  { name: 'We Work Remotely', group: '招聘远程', tier: 'auto', url: 'https://weworkremotely.com/', note: '官方 RSS 职位源' },
  { name: 'Working Nomads', group: '招聘远程', tier: 'auto', url: 'https://www.workingnomads.com/', note: '公开 API 职位源' },
]
