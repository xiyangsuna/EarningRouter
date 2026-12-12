// 全网信号层采集：YouTube 频道官方 RSS + Telegram 公开频道预览页。
//
// 合规边界：只读公开 RSS / 公开预览页，遵守 robots（t.me 无 robots 限制、
// YouTube RSS 为官方公开 feed），遇 403/429/登录墙由 request() 抛
// SourceError 进入冷却，不绕过。X / 小红书 / 抖音 / B站 / 知乎无公开
// 接口，不抓取内容——前端只做精选目录 + 官方链接 + 关键词直达搜索。
// 每条信号标注 origin: 'auto'（自动收集），与精选目录（directory）、
// 用户导入（imported）严格区分。
import { createHash } from 'node:crypto'
import { load } from 'cheerio'
import { plainText, request, safeURL, SourceError } from './connectors.mjs'
import { assessRisk } from './enrich.mjs'

export const SIGNAL_TOPICS = ['副业', '远程工作', '跨境电商', 'AI变现', '自由职业', '内容创作', '本地生意']

// 精选 YouTube 频道（逐个实测 RSS 可达后收录；channelId 为官方 RSS 必需）。
// topic 决定信号方向分类，category 映射到现有机会分类。
export const youtubeChannels = [
  { name: 'Starter Story', handle: '@StarterStory', channelId: 'UChhw6DlKKTQ9mYSpTfXUYqA', topic: '副业' },
  { name: 'Alex Hormozi', handle: '@AlexHormozi', channelId: 'UCUyDOdBWhC1MCxEjC46d-zw', topic: '副业' },
  { name: 'Think Media', handle: '@ThinkMediaTV', channelId: 'UCGxjDWAN1KwrkXYVi8CXtjQ', topic: '内容创作' },
  { name: 'Roberto Blake', handle: '@RobertoBlake', channelId: 'UCovtFObhY9NypXcyHxAS7-Q', topic: '内容创作' },
  { name: 'Jungle Scout', handle: '@JungleScout', channelId: 'UC0iJ3ldvDUGiUPfGiiifzVQ', topic: '跨境电商' },
  { name: 'Wholesale Ted', handle: '@WholesaleTed', channelId: 'UCC8wczy7734jKPhiR2UkS9A', topic: '跨境电商' },
  { name: '外贸麦克', handle: '@waimaomike', channelId: 'UCOy29uWmed6CePBHcCokk7g', topic: '跨境电商' },
  { name: 'Matt Wolfe', handle: '@mreflow', channelId: 'UChpleBmo18P08aKCIgti38g', topic: 'AI变现' },
  { name: 'The AI Advantage', handle: '@aiadvantage', channelId: 'UCHhYXsLBEVVnbvsq57n1MTQ', topic: 'AI变现' },
  { name: 'The Futur', handle: '@thefutur', channelId: 'UC-b3c7kxa5vU-bnmaROgvog', topic: '自由职业' },
  { name: 'FlexJobs', handle: '@FlexJobs', channelId: 'UCDT4e-nrTF71jEwuMOLXkbA', topic: '远程工作' },
]

// 精选 Telegram 公开频道（逐个实测 t.me/s/<channel> 预览可达后收录）。
export const telegramChannels = [
  { name: '远程工作者', username: 'remote_cn', topic: '远程工作' },
  { name: 'Remote Jobs by Remote OK', username: 'remoteok', topic: '远程工作' },
  { name: 'TalentsForAI Jobs', username: 'talentsforai', topic: 'AI变现' },
  { name: 'LaborX - Web3 Jobs', username: 'laborx', topic: '自由职业' },
  { name: 'Fiverr', username: 'fiverr', topic: '自由职业' },
]

const topicCategory = {
  '副业': 'tasks', '远程工作': 'freelance', '跨境电商': 'commerce',
  'AI变现': 'digital', '自由职业': 'freelance', '内容创作': 'content', '本地生意': 'local',
}
const colors = { freelance: '#e9f4ef', digital: '#f0ebfa', commerce: '#fff1e7', content: '#fff0f1', local: '#eaf2ff', retail: '#f7efe3', rental: '#e8f5f3', tasks: '#eef0f6' }

function signalItem({ sourceId, originalId, title, subtitle, description, platform, topic, url, publishedAt }) {
  const category = topicCategory[topic] || 'content'
  const item = {
    id: `${sourceId}-${createHash('sha256').update(String(originalId)).digest('hex').slice(0, 20)}`,
    sourceId, originalId: String(originalId), kind: 'signal', origin: 'auto',
    signalPlatform: platform, signalTopic: topic,
    title, subtitle, description, platform, category, color: colors[category], mark: '',
    mode: 'online', budget: 'unknown', difficulty: '未知', regions: ['global'],
    locationText: '全网信号 · 内容为作者观点，地区与资格需自行核验',
    skills: [topic],
    revenue: '信号内容不承诺收入', settlement: '信号为公开内容聚合，不构成交易或收益承诺；涉及付费课程/社群先核验主体与退款规则。',
    risk: '中等',
    riskNote: '自媒体/社群内容可能含营销与卖课引流，收益截图与案例不可直接采信；先核验主体、合同与退款规则，拒绝保证收益话术。',
    steps: ['打开原始内容，核对作者身份与发布时间。', '区分经验分享与卖课/引流：出现保证收益、限时名额、私域催付先停下。', '把可执行的方法拆成小规模试运行，记录真实成本与回款。', '收藏到跟进列表，标注你的核验结论再决定是否投入。'],
    source: { name: `${platform} · ${subtitle}`, url },
    featured: false, publishedAt, expiresAt: null,
    company: subtitle, employmentType: '信号', level: '未披露',
  }
  item.riskAssessment = assessRisk(item)
  return item
}

/** Parse one YouTube channel RSS feed into signal items. Pure. */
export function parseYoutubeRss(text, channel) {
  const $ = load(String(text || ''), { xmlMode: true })
  const items = []
  $('entry').each((_, element) => {
    const entry = $(element)
    const videoId = entry.children('yt\\:videoId').first().text().trim()
      || entry.find('videoId').first().text().trim()
    const title = plainText(entry.children('title').first().text(), 240)
    const link = entry.children('link').first().attr('href') || ''
    const url = safeURL(link, ['youtube.com', 'www.youtube.com', 'youtu.be'])
    const published = entry.children('published').first().text().trim()
    const publishedAt = published && Number.isFinite(Date.parse(published)) ? new Date(published).toISOString() : null
    const description = plainText(
      entry.find('media\\:description').first().text() || entry.find('description').first().text(), 1500)
    if (!title || !url || !videoId) return
    items.push(signalItem({
      sourceId: 'youtube-signals', originalId: videoId, title,
      subtitle: channel.name, description: description || '（频道 RSS 未提供摘要，打开原视频查看）',
      platform: 'YouTube', topic: channel.topic, url, publishedAt,
    }))
  })
  return items
}

/** Parse one Telegram public preview page (t.me/s/<channel>) into signals. Pure. */
export function parseTelegramPreview(html, channel) {
  const $ = load(String(html || ''))
  const items = []
  $('.tgme_widget_message').each((_, element) => {
    const message = $(element)
    const post = message.attr('data-post') || '' // "<channel>/<id>"
    const text = plainText(message.find('.tgme_widget_message_text').first().html() || '', 1500)
    const time = message.find('time').first().attr('datetime') || ''
    const publishedAt = time && Number.isFinite(Date.parse(time)) ? new Date(time).toISOString() : null
    const url = safeURL(`https://t.me/${post}`, ['t.me'])
    if (!post || !text || !url) return
    const title = text.split('\n')[0].slice(0, 120)
    items.push(signalItem({
      sourceId: 'telegram-signals', originalId: post, title,
      subtitle: channel.name, description: text,
      platform: 'Telegram', topic: channel.topic, url, publishedAt,
    }))
  })
  return items
}

const PER_CHANNEL_CAP = 15

/**
 * Collect signals for one signal source. Individual channel failures are
 * tolerated (skipped) as long as at least one channel succeeds; total
 * failure throws so the store keeps the previous snapshot.
 */
export async function collectSignals(source, fetcher = request) {
  const channels = source.id === 'youtube-signals' ? youtubeChannels
    : source.id === 'telegram-signals' ? telegramChannels : []
  if (!channels.length) throw new SourceError('该信号源暂无已核验频道，未启用采集。', 'blocked')
  const items = []
  const failures = []
  for (const channel of channels) {
    try {
      if (source.id === 'youtube-signals') {
        const url = `https://www.youtube.com/feeds/videos.xml?channel_id=${encodeURIComponent(channel.channelId)}`
        const result = await fetcher(url, { allowedHosts: ['www.youtube.com', 'youtube.com'] })
        items.push(...parseYoutubeRss(result.text, channel).slice(0, PER_CHANNEL_CAP))
      } else {
        const url = `https://t.me/s/${encodeURIComponent(channel.username)}`
        const result = await fetcher(url, { allowedHosts: ['t.me'] })
        items.push(...parseTelegramPreview(result.text, channel).slice(-PER_CHANNEL_CAP))
      }
    } catch (error) {
      failures.push(`${channel.name}：${error.message}`)
    }
  }
  if (!items.length) {
    throw new SourceError(`信号采集全部失败，保留上次快照。${failures.slice(0, 3).join('；')}`)
  }
  const deduped = [...new Map(items.map(item => [item.id, item])).values()]
    .sort((a, b) => String(b.publishedAt || '').localeCompare(String(a.publishedAt || '')))
  return { items: deduped, complete: failures.length === 0, totalAvailable: null, failures }
}

export const signalSources = [
  {
    id: 'youtube-signals', name: 'YouTube 信号', url: 'https://www.youtube.com/feeds/videos.xml',
    docs: 'https://www.youtube.com/', intervalMs: 6 * 3600000, kind: 'signals',
    scope: '精选频道官方 RSS 自动收集（标题/频道/时间/链接/摘要，不下载视频）',
    attribution: '保留频道名与原视频链接，内容为作者观点。',
  },
  {
    id: 'telegram-signals', name: 'Telegram 信号', url: 'https://t.me/',
    docs: 'https://telegram.org/', intervalMs: 6 * 3600000, kind: 'signals',
    scope: '精选公开频道公开预览页自动收集（消息摘要/时间/链接）',
    attribution: '保留频道名与原消息链接，内容为发布者观点。',
  },
]
