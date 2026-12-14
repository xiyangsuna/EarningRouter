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
  noteEn?: string
}

export const platformTierNames: Record<PlatformTier, string> = {
  project: '真实项目卡',
  auto: '自动收集',
  directory: '精选目录+直达',
  entry: '入口指南',
}

export const PLATFORM_REGISTRY: PlatformEntry[] = [
  // 社交内容
  { name: 'X', group: '社交内容', tier: 'project', url: 'https://x.com/', searchUrl: 'https://x.com/search?q={q}&f=live', note: '89 条精选具体帖子卡（oEmbed/公开核验链接）+22 账号观察名单；批量采集需官方 API（可选接入已就绪），不抓取', noteEn: '89 curated post cards (oEmbed/publicly verified links) + 22-account watchlist; bulk collection needs the official API (optional integration ready), no scraping' },
  { name: 'YouTube', group: '社交内容', tier: 'auto', url: 'https://www.youtube.com/', searchUrl: 'https://www.youtube.com/results?search_query={q}', note: '28 个精选频道官方 RSS 自动收集，加工成项目卡；Data API 可选接入', noteEn: 'Official RSS from 28 curated channels auto-collected into project cards; Data API optional' },
  { name: '小红书', group: '社交内容', tier: 'project', url: 'https://www.xiaohongshu.com/', searchUrl: 'https://www.xiaohongshu.com/search_result?keyword={q}', note: '具体笔记卡（公开核验）；搜索引擎索引弱，持续补录', noteEn: 'Concrete note cards (publicly verified); weak search indexing, continuously supplemented' },
  { name: '抖音', group: '社交内容', tier: 'project', url: 'https://www.douyin.com/', searchUrl: 'https://www.douyin.com/search/{q}', note: '具体视频卡（公开核验链接与作者）', noteEn: 'Concrete video cards (publicly verified links and authors)' },
  { name: 'B站', group: '社交内容', tier: 'project', url: 'https://www.bilibili.com/', searchUrl: 'https://search.bilibili.com/all?keyword={q}', note: '具体视频卡（BV 号核验）', noteEn: 'Concrete video cards (BV-id verified)' },
  { name: '知乎', group: '社交内容', tier: 'project', url: 'https://www.zhihu.com/', searchUrl: 'https://www.zhihu.com/search?q={q}', note: '具体回答/专栏卡（公开核验）', noteEn: 'Concrete answer/column cards (publicly verified)' },
  { name: '微博', group: '社交内容', tier: 'project', url: 'https://weibo.com/', searchUrl: 'https://s.weibo.com/weibo?q={q}', note: '具体帖子卡（公开核验）；RSSHub 路由需自备配置，未配置时关键词直达搜索', noteEn: 'Concrete post cards (publicly verified); RSSHub routes need your own config, otherwise keyword shortcuts' },
  { name: '快手', group: '社交内容', tier: 'directory', url: 'https://www.kuaishou.com/', searchUrl: 'https://www.kuaishou.com/search/video?searchKey={q}', note: '创作者/带货观察，关键词直达；快手小店入口见平台入口', noteEn: 'Creator/commerce watch with keyword shortcuts; Kuaishou Shop entry under platform entries' },
  { name: '微信视频号', group: '社交内容', tier: 'directory', url: 'https://channels.weixin.qq.com/', note: '无公开网页搜索，目录说明+微信小店入口', noteEn: 'No public web search; directory notes + WeChat Shop entry' },
  { name: '微信公众号', group: '社交内容', tier: 'project', url: 'https://mp.weixin.qq.com/', note: '具体公开文章卡（逐条核验链接）；无公开接口，靠精选+用户导入', noteEn: 'Concrete public article cards (links verified one by one); no public API — curation + user imports' },
  { name: '即刻', group: '社交内容', tier: 'project', url: 'https://web.okjike.com/', note: '账号入口卡+独立开发/副业圈子；RSSHub 圈子路由自托管自动收集（搞钱关键词过滤）', noteEn: 'Account entry cards + indie/side-hustle circles; self-hosted RSSHub circle routes auto-collect with money-keyword filtering' },
  { name: 'Reddit', group: '社交内容', tier: 'auto', url: 'https://www.reddit.com/', searchUrl: 'https://www.reddit.com/search/?q={q}', note: 'v0.11 公开 .rss 自动收集 8 个搞钱版块（被限流时降级）+精选帖子卡；官方 API 可选接入', noteEn: 'v0.11: public .rss auto-collects 8 money subreddits (degrades when rate-limited) + curated post cards; official API optional' },
  { name: 'Hacker News', group: '社交内容', tier: 'auto', url: 'https://news.ycombinator.com/', searchUrl: 'https://hn.algolia.com/?q={q}', note: 'Algolia 公开 API 自动收集 Show HN / Who is hiring / 搞钱关键词帖', noteEn: 'Algolia public API auto-collects Show HN / Who is hiring / money-keyword posts' },
  { name: 'Product Hunt', group: '社交内容', tier: 'auto', url: 'https://www.producthunt.com/', searchUrl: 'https://www.producthunt.com/search?q={q}', note: '官方 Atom feed 每日新品自动收集', noteEn: 'Official Atom feed auto-collects daily new products' },
  { name: 'Indie Hackers', group: '社交内容', tier: 'auto', url: 'https://www.indiehackers.com/', searchUrl: 'https://www.indiehackers.com/search?q={q}', note: 'v0.11 公开 sitemap 自动收集最新社区帖子，加工成项目卡', noteEn: 'v0.11: public sitemap auto-collects the latest community posts into project cards' },
  { name: 'Starter Story', group: '社交内容', tier: 'auto', url: 'https://www.starterstory.com/', note: 'v0.11 公开 sitemap 自动收集最新创始人案例（收入自述未审计）', noteEn: 'v0.11: public sitemap auto-collects the latest founder stories (revenue self-reported, unaudited)' },
  { name: 'ezindie周刊', group: '社交内容', tier: 'auto', url: 'https://www.ezindie.com/weekly', note: 'v0.11 公开周刊页自动收集最近 3 期精选条目（中文解读+X原帖链接）', noteEn: 'v0.11: public weekly pages auto-collect the latest 3 issues (Chinese digests + X originals)' },
  { name: 'Medium', group: '社交内容', tier: 'directory', url: 'https://medium.com/', searchUrl: 'https://medium.com/search?q={q}', note: '英文副业/独立开发长文', noteEn: 'English long-form on side hustles and indie development' },
  { name: 'Substack', group: '社交内容', tier: 'directory', url: 'https://substack.com/', searchUrl: 'https://substack.com/search/{q}', note: '付费通讯变现观察', noteEn: 'Paid newsletter monetization watch' },
  { name: '博客', group: '社交内容', tier: 'project', url: 'https://xiyangsuna.github.io/EarningRouter/weekly.html', note: '精选博客/社区长文卡（失败与零收入复盘为主，逐条核验链接）；盈路周刊与 RSS 同步输出', noteEn: 'Curated blog/community long-form cards (mostly failure and zero-revenue retrospectives, links verified); EarningRouter Weekly and RSS publish in sync' },
  // 社群
  { name: 'Telegram', group: '社群', tier: 'auto', url: 'https://telegram.org/', note: '13 个公开频道公开预览自动收集，加工成项目卡', noteEn: 'Public previews of 13 public channels auto-collected into project cards' },
  { name: 'Discord', group: '社群', tier: 'project', url: 'https://discord.com/', note: '公开社区入口卡（帖子需加入服务器查看，如实标注）；不抓取社区内容', noteEn: 'Public community entry cards (posts require joining the server, labeled honestly); no community scraping' },
  { name: 'Slack 社区', group: '社群', tier: 'directory', url: 'https://slack.com/', note: '付费/邀请制社区为主，目录说明', noteEn: 'Mostly paid/invite-only communities; directory notes' },
  { name: 'V2EX', group: '社群', tier: 'auto', url: 'https://www.v2ex.com/', searchUrl: 'https://www.v2ex.com/?tab=jobs', note: '酷工作公开 API 已接入职位源', noteEn: 'Cool Jobs public API connected as a job source' },
  { name: 'GitHub', group: '社群', tier: 'auto', url: 'https://github.com/', searchUrl: 'https://github.com/search?q={q}', note: 'Search API 按 topic/star 自动收集新项目；Sponsors 变现观察', noteEn: 'Search API auto-collects new projects by topic/stars; Sponsors monetization watch' },
  { name: 'LinkedIn', group: '社群', tier: 'directory', url: 'https://www.linkedin.com/', searchUrl: 'https://www.linkedin.com/search/results/content/?keywords={q}', note: '职业人脉与远程机会，无公开接口', noteEn: 'Professional networking and remote opportunities; no public API' },
  // 电商交易
  { name: '闲鱼', group: '电商交易', tier: 'entry', url: 'https://www.goofish.com/', note: '二手/虚拟资料交易入口见平台入口', noteEn: 'Used-goods/virtual-materials trading entry; see platform entries' },
  { name: '淘宝', group: '电商交易', tier: 'entry', url: 'https://www.taobao.com/', note: '开店入口指南，不抓商品数据', noteEn: 'Store-opening entry guide; no product-data scraping' },
  { name: '拼多多', group: '电商交易', tier: 'entry', url: 'https://www.pinduoduo.com/', note: '商家入驻入口指南', noteEn: 'Merchant onboarding entry guide' },
  { name: '京东', group: '电商交易', tier: 'entry', url: 'https://www.jd.com/', note: '商家入驻入口指南', noteEn: 'Merchant onboarding entry guide' },
  { name: 'TikTok Shop', group: '电商交易', tier: 'entry', url: 'https://seller.tiktokglobalshop.com/', note: '跨境小店入驻入口（已收录）', noteEn: 'Cross-border shop onboarding entry (indexed)' },
  { name: 'Temu', group: '电商交易', tier: 'entry', url: 'https://www.temu.com/', note: '跨境商家入口（已收录，页面受限如实标注）', noteEn: 'Cross-border merchant entry (indexed; page limits labeled honestly)' },
  { name: '速卖通', group: '电商交易', tier: 'entry', url: 'https://www.aliexpress.com/', note: '跨境卖家入口（已收录）', noteEn: 'Cross-border seller entry (indexed)' },
  { name: 'Shopee', group: '电商交易', tier: 'entry', url: 'https://shopee.cn/', note: '中国卖家中心入口（已收录）', noteEn: 'China seller center entry (indexed)' },
  { name: 'Amazon', group: '电商交易', tier: 'entry', url: 'https://sellercentral.amazon.com/', note: '卖家/KDP 入口指南', noteEn: 'Seller/KDP entry guide' },
  { name: 'Etsy', group: '电商交易', tier: 'entry', url: 'https://www.etsy.com/sell', note: '数字产品/手作开店入口（已收录）', noteEn: 'Digital-product/handmade store entry (indexed)' },
  { name: 'eBay', group: '电商交易', tier: 'entry', url: 'https://www.ebay.com/', note: '跨境零售入口指南', noteEn: 'Cross-border retail entry guide' },
  // 自由职业/接单
  { name: 'Upwork', group: '自由职业', tier: 'entry', url: 'https://www.upwork.com/', note: '全球接单平台入口（已收录）', noteEn: 'Global freelance platform entry (indexed)' },
  { name: 'Fiverr', group: '自由职业', tier: 'entry', url: 'https://www.fiverr.com/', note: '技能服务 gig 入口（已收录）', noteEn: 'Skill-service gig entry (indexed)' },
  { name: '程序员客栈', group: '自由职业', tier: 'entry', url: 'https://www.proginn.com/', note: '中文程序员接单入口（已收录）', noteEn: 'Chinese programmer gig entry (indexed)' },
  { name: '猪八戒', group: '自由职业', tier: 'entry', url: 'https://www.zbj.com/', note: '中文服务交易入口（已收录）', noteEn: 'Chinese services marketplace entry (indexed)' },
  { name: 'Freelancer', group: '自由职业', tier: 'entry', url: 'https://www.freelancer.com/', note: '全球接单入口指南', noteEn: 'Global freelance entry guide' },
  { name: 'Toptal', group: '自由职业', tier: 'entry', url: 'https://www.toptal.com/', note: '高端自由职业入口指南', noteEn: 'High-end freelance entry guide' },
  { name: 'Contra', group: '自由职业', tier: 'entry', url: 'https://contra.com/', note: '零佣金自由职业入口（已收录）', noteEn: 'Zero-commission freelance entry (indexed)' },
  // 本地生活
  { name: '美团', group: '本地生活', tier: 'entry', url: 'https://www.meituan.com/', note: '配送/商家入口（已收录）', noteEn: 'Delivery/merchant entry (indexed)' },
  { name: '饿了么', group: '本地生活', tier: 'entry', url: 'https://www.ele.me/', note: '骑手/商家入口（已收录）', noteEn: 'Rider/merchant entry (indexed)' },
  { name: '滴滴', group: '本地生活', tier: 'entry', url: 'https://www.didiglobal.com/', note: '司机招募入口指南', noteEn: 'Driver recruitment entry guide' },
  { name: '货拉拉', group: '本地生活', tier: 'entry', url: 'https://www.huolala.cn/', note: '司机入口（已收录）', noteEn: 'Driver entry (indexed)' },
  { name: '58同城', group: '本地生活', tier: 'directory', url: 'https://www.58.com/', searchUrl: 'https://www.58.com/job/', note: '本地招聘/服务直达，注意防骗核验', noteEn: 'Local jobs/services shortcuts; verify against scams' },
  { name: '大众点评', group: '本地生活', tier: 'directory', url: 'https://www.dianping.com/', note: '本地商家观察，目录说明', noteEn: 'Local merchant watch; directory notes' },
  // AI 平台
  { name: '扣子 Coze', group: 'AI平台', tier: 'entry', url: 'https://www.coze.cn/', note: '智能体平台入口（已收录，无官方分成如实标注）', noteEn: 'Agent platform entry (indexed; no official revenue share, labeled honestly)' },
  { name: 'Poe', group: 'AI平台', tier: 'entry', url: 'https://poe.com/', note: '机器人分成入口（已收录，大陆不可变现标注）', noteEn: 'Bot revenue-share entry (indexed; mainland monetization limits labeled)' },
  { name: 'GPTs', group: 'AI平台', tier: 'entry', url: 'https://chatgpt.com/gpts', note: 'GPT 商店入口指南', noteEn: 'GPT store entry guide' },
  { name: '即梦', group: 'AI平台', tier: 'entry', url: 'https://jimeng.jianying.com/', note: 'AI 视频创作入口指南', noteEn: 'AI video creation entry guide' },
  { name: '腾讯元器', group: 'AI平台', tier: 'entry', url: 'https://yuanqi.tencent.com/', note: '智能体平台入口指南', noteEn: 'Agent platform entry guide' },
  // 招聘远程（现有职位源）
  { name: 'Himalayas', group: '招聘远程', tier: 'auto', url: 'https://himalayas.app/', note: '公开 API 职位源', noteEn: 'Public API job source' },
  { name: 'Jobicy', group: '招聘远程', tier: 'auto', url: 'https://jobicy.com/', note: '公开 API 职位源', noteEn: 'Public API job source' },
  { name: 'Remote OK', group: '招聘远程', tier: 'auto', url: 'https://remoteok.com/', note: '公开 feed 职位源', noteEn: 'Public feed job source' },
  { name: 'Remotive', group: '招聘远程', tier: 'auto', url: 'https://remotive.com/', note: '公开 API 职位源', noteEn: 'Public API job source' },
  { name: 'Arbeitnow', group: '招聘远程', tier: 'auto', url: 'https://www.arbeitnow.com/', note: '公开 API 职位源', noteEn: 'Public API job source' },
  { name: 'We Work Remotely', group: '招聘远程', tier: 'auto', url: 'https://weworkremotely.com/', note: '官方 RSS 职位源', noteEn: 'Official RSS job source' },
  { name: 'Working Nomads', group: '招聘远程', tier: 'auto', url: 'https://www.workingnomads.com/', note: '公开 API 职位源', noteEn: 'Public API job source' },
]
