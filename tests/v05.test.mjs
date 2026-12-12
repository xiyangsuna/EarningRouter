import assert from 'node:assert/strict'
import test from 'node:test'
import { normalizeJob } from '../server/connectors.mjs'
import { assessSignalRisk, extractSkills, normalizeEmploymentType, normalizeLevel } from '../server/enrich.mjs'
import { collectSignals, parseTelegramPreview, parseYoutubeRss, telegramChannels, youtubeChannels } from '../server/signals.mjs'
import { buildFeedXml } from '../scripts/build-data.mjs'
import { createImportedSignal, detectSignalPlatform, directoryItems, importedItems, keywordSearchUrl, parseImportedSignals } from '../src/signals.ts'
import { decodeFilters, encodeFilters, matchesPreset, presetNewCount } from '../src/filters.ts'
import { deadlineState, parseTracking } from '../src/tracking.ts'
import { parsePersonalData, serializePersonalData } from '../src/personal.ts'

const ytChannel = { name: '测试频道', channelId: 'UCtest', topic: '副业' }
const ytRss = `<?xml version="1.0"?><feed xmlns:yt="http://www.youtube.com/xml/schemas/2015" xmlns:media="http://search.yahoo.com/mrss/">
<entry><yt:videoId>abc123</yt:videoId><title>副业实操：第一单怎么来</title>
<link rel="alternate" href="https://www.youtube.com/watch?v=abc123"/>
<published>2026-12-10T08:00:00+00:00</published>
<media:group><media:description>真实记录接单过程与成本</media:description></media:group></entry>
<entry><yt:videoId>bad</yt:videoId><title>保证收益月入过万，限时名额加微信报名</title>
<link rel="alternate" href="https://www.youtube.com/watch?v=bad"/>
<published>2026-12-11T08:00:00+00:00</published></entry></feed>`

test('YouTube RSS 解析为自动收集信号，卖课话术被标风险', () => {
  const items = parseYoutubeRss(ytRss, ytChannel)
  assert.equal(items.length, 2)
  assert.equal(items[0].kind, 'signal')
  assert.equal(items[0].origin, 'auto')
  assert.equal(items[0].signalPlatform, 'YouTube')
  assert.equal(items[0].signalTopic, '副业')
  assert.equal(items[0].source.url, 'https://www.youtube.com/watch?v=abc123')
  assert.equal(items[1].riskAssessment.level, 'high')
})

test('Telegram 公开预览解析为信号', () => {
  const html = `<div class="tgme_widget_message" data-post="testchan/42">
    <div class="tgme_widget_message_text js-message_text" dir="auto">远程工作机会汇总<br>本周 5 个岗位</div>
    <time datetime="2026-12-11T10:00:00+00:00"></time></div>`
  const items = parseTelegramPreview(html, { name: '测试频道', username: 'testchan', topic: '远程工作' })
  assert.equal(items.length, 1)
  assert.equal(items[0].source.url, 'https://t.me/testchan/42')
  assert.equal(items[0].signalTopic, '远程工作')
  assert.match(items[0].title, /远程工作机会汇总/)
})

test('信号采集单频道失败不拖垮整源（fixture fetcher，不打网络）', async () => {
  if (!youtubeChannels.length) return // 频道清单为空时 collectSignals 明确报错，见下
  let calls = 0
  const fetcher = async () => {
    calls++
    if (calls === 1) throw new Error('HTTP 403')
    return { text: ytRss }
  }
  const result = await collectSignals({ id: 'youtube-signals' }, fetcher)
  assert.ok(result.items.length > 0)
  assert.equal(result.complete, false)
})

test('精选频道清单结构完整（真实核验后收录）', () => {
  for (const channel of youtubeChannels) {
    assert.match(channel.channelId, /^UC[\w-]{10,}$/)
    assert.ok(channel.name && channel.topic)
  }
  for (const channel of telegramChannels) {
    assert.match(channel.username, /^[a-zA-Z0-9_]{4,}$/)
    assert.ok(channel.name && channel.topic)
  }
})

test('Working Nomads 字段映射', () => {
  const item = normalizeJob('workingnomads', {
    url: 'https://www.workingnomads.com/job/go/123/', title: 'Senior Vue Developer',
    description: '<p>Build things</p>', company_name: 'Acme', location: 'Anywhere',
    pub_date: '2026-12-10T00:00:00Z', category_name: 'Development', tags: 'vue, typescript',
  })
  assert.equal(item.kind, 'job')
  assert.equal(item.platform, 'Working Nomads')
  assert.deepEqual(item.regions, ['global'])
  assert.equal(item.employmentType, '远程')
})

test('employmentType/level 规范化枚举', () => {
  assert.equal(normalizeEmploymentType('Full-Time'), '全职')
  assert.equal(normalizeEmploymentType('full_time'), '全职')
  assert.equal(normalizeEmploymentType('Part time'), '兼职')
  assert.equal(normalizeEmploymentType('Contract'), '合同制')
  assert.equal(normalizeEmploymentType('未披露'), '未披露')
  assert.equal(normalizeEmploymentType('Vollzeit, unbefristet'), '全职')
  assert.equal(normalizeLevel('Senior'), '高级')
  assert.equal(normalizeLevel('Entry level'), '入门')
  assert.equal(normalizeLevel('Staff'), '专家/负责人')
  assert.equal(normalizeLevel(''), '未披露')
})

test('技能词典不再误提取 Go/销售/人力资源', () => {
  const skills = extractSkills('You will go to market and support sales teams with human resources partners', [])
  assert.ok(!skills.includes('Go'))
  assert.ok(!skills.includes('销售'))
  assert.ok(!skills.includes('人力资源'))
  assert.ok(extractSkills('Golang backend engineer', []).includes('Go'))
  assert.ok(extractSkills('Sales representative wanted', []).includes('销售'))
})

test('信号防骗评分：正常内容低风险', () => {
  assert.equal(assessSignalRisk({ title: '远程工作三年复盘', description: '分享真实成本与踩坑' }).level, 'low')
  assert.equal(assessSignalRisk({ title: '躺赚项目', description: '保证收益，限时名额' }).level, 'high')
})

test('用户链接导入：平台识别与条目生成，不抓内容', () => {
  assert.equal(detectSignalPlatform('https://x.com/a/status/1').platform, 'X')
  assert.equal(detectSignalPlatform('https://www.xiaohongshu.com/explore/abc').platform, '小红书')
  assert.equal(detectSignalPlatform('https://v.douyin.com/xyz/').platform, '抖音')
  assert.equal(detectSignalPlatform('https://www.bilibili.com/video/BV1').platform, 'B站')
  assert.equal(detectSignalPlatform('https://t.me/chan/1').platform, 'Telegram')
  assert.equal(detectSignalPlatform('not a url'), null)
  const signal = createImportedSignal({ url: 'https://x.com/a/status/1', title: '好帖子', topic: 'AI变现' })
  const [item] = importedItems([signal])
  assert.equal(item.kind, 'signal')
  assert.equal(item.origin, 'imported')
  assert.equal(item.signalTopic, 'AI变现')
  assert.equal(parseImportedSignals([signal, { url: 'bad' }, signal]).length, 1)
})

test('精选目录条目与关键词直达搜索', () => {
  const [item] = directoryItems([{ platform: 'X', name: '测试', handle: '@test', url: 'https://x.com/test', entryType: 'profile', topic: '副业', intro: '简介' }])
  assert.equal(item.origin, 'directory')
  assert.equal(item.source.url, 'https://x.com/test')
  assert.match(keywordSearchUrl('小红书', '副业'), /xiaohongshu\.com\/search_result/)
  assert.match(keywordSearchUrl('抖音', '副业'), /douyin\.com\/search\//)
  assert.match(keywordSearchUrl('X', '副业'), /x\.com\/search/)
})

test('筛选 URL 含信号方向与工作类型/职级', () => {
  const state = decodeFilters('?kind=signal&topic=AI变现&emp=兼职&level=高级')
  assert.equal(state.kind, 'signal')
  assert.equal(state.topic, 'AI变现')
  assert.equal(state.employment, '兼职')
  assert.equal(state.level, '高级')
  assert.match(encodeFilters(state), /kind=signal/)
})

test('预设新匹配计数与截止日期状态', () => {
  const filters = decodeFilters('?kind=signal&topic=副业')
  const items = [
    { kind: 'signal', category: 'tasks', mode: 'online', budget: 'unknown', regions: ['global'], difficulty: '未知', signalTopic: '副业', publishedAt: '2026-12-12T10:00:00Z', title: '新信号', skills: [] },
    { kind: 'signal', category: 'tasks', mode: 'online', budget: 'unknown', regions: ['global'], difficulty: '未知', signalTopic: '副业', publishedAt: '2026-12-01T10:00:00Z', title: '旧信号', skills: [] },
  ]
  assert.equal(matchesPreset(items[0], filters), true)
  assert.equal(presetNewCount(items, filters, Date.parse('2026-12-11T00:00:00Z')), 1)
  assert.equal(deadlineState('2026-12-10', new Date('2026-12-12T12:00:00')), 'overdue')
  assert.equal(deadlineState('2026-12-14', new Date('2026-12-12T12:00:00')), 'due-soon')
  assert.equal(deadlineState(null), null)
  assert.equal(parseTracking({ 'a-1': { status: 'applied', note: '', stepsDone: [], deadline: '2026-12-20' } })['a-1'].deadline, '2026-12-20')
  assert.equal(parseTracking({ 'a-1': { deadline: 'not-a-date' } })['a-1'].deadline, null)
})

test('全部个人数据导出/导入往返', () => {
  const text = serializePersonalData({
    profile: { skills: ['编程'], region: 'CN', budget: 'low', weeklyHours: 10, modePreference: 'online', riskPreference: 'low' },
    presets: [{ name: '我的筛选', filters: decodeFilters('?kind=signal') }],
    favorites: ['job-1'],
    tracking: { 'job-1': { status: 'applied', note: '备注', stepsDone: [true], updatedAt: null, deadline: '2026-12-20' } },
    importedSignals: [createImportedSignal({ url: 'https://x.com/a/status/1', title: '帖子' })],
    hidden: ['job-2'],
    recentSearches: ['设计'],
  })
  const data = parsePersonalData(text)
  assert.equal(data.profile.region, 'CN')
  assert.equal(data.presets[0].name, '我的筛选')
  assert.deepEqual(data.favorites, ['job-1'])
  assert.equal(data.tracking['job-1'].deadline, '2026-12-20')
  assert.equal(data.importedSignals.length, 1)
  assert.deepEqual(data.hidden, ['job-2'])
  assert.throws(() => parsePersonalData('{"kind":"other"}'), /personal-data/)
})

test('自有 RSS 输出含职位与信号并转义', () => {
  const xml = buildFeedXml({
    generatedAt: '2026-12-12T12:00:00Z',
    items: [
      { id: 'j1', kind: 'job', title: 'A & B 工程师', platform: 'Himalayas', subtitle: 'Acme', publishedAt: '2026-12-12T10:00:00Z', source: { url: 'https://example.com/j1' }, descriptionExcerpt: '描述' },
      { id: 's1', kind: 'signal', title: '副业视频', platform: 'YouTube', subtitle: '频道', publishedAt: '2026-12-12T11:00:00Z', source: { url: 'https://youtube.com/watch?v=1' }, descriptionExcerpt: '摘要' },
      { id: 'p1', kind: 'platform', title: '入口', platform: 'Upwork', source: { url: 'https://upwork.com' } },
    ],
  })
  assert.match(xml, /<rss version="2\.0">/)
  assert.match(xml, /A &amp; B/)
  assert.match(xml, /全网信号/)
  assert.ok(!xml.includes('入口'))
})

import { aggregateDiscovery, discoveryItem } from '../src/discovery.ts'

test('商机发现聚合：证据计数、渠道、趋势启发式、样本少标注', () => {
  const now = Date.parse('2026-12-12T12:00:00Z')
  const mk = (id, kind, title, platform, publishedAt, extra = {}) => ({
    id, kind, title, subtitle: '', description: '', category: 'digital', platform,
    mode: 'online', budget: 'low', regions: ['global'], difficulty: '进阶', skills: [],
    risk: '中等', steps: [], featured: false, publishedAt, ...extra,
  })
  const items = [
    mk('s1', 'signal', 'AI 智能体变现实操', 'YouTube', '2026-12-11T00:00:00Z', { signalTopic: 'AI变现' }),
    mk('s2', 'signal', '扣子应用分成记录', 'Telegram', '2026-12-10T00:00:00Z', { signalTopic: 'AI变现' }),
    mk('s3', 'signal', 'GPT 工具接单', 'YouTube', '2026-12-09T00:00:00Z', { signalTopic: 'AI变现' }),
    mk('j1', 'job', 'AI Engineer', 'Himalayas', '2026-12-08T00:00:00Z'),
    mk('p1', 'platform', '扣子', '扣子 Coze', null, { category: 'digital' }),
    mk('r1', 'reference', 'AI 智能体应用', '扣子 / Poe', null, { category: 'digital', budget: 'low', difficulty: '进阶', risk: '中等' }),
  ]
  const results = aggregateDiscovery(items, now)
  const ai = results.find(result => result.theme.id === 'ai-monetization')
  assert.equal(ai.counts.signals, 3)
  assert.ok(ai.counts.jobs >= 1)
  assert.ok(ai.counts.platforms >= 1)
  assert.ok(ai.channels.includes('YouTube') && ai.channels.includes('Telegram'))
  assert.equal(ai.trend, '近期升温')
  assert.match(ai.trendNote, /非市场调研|启发式/)
  assert.equal(ai.budget, 'low')
  assert.ok(ai.evidence.length >= 4)
  const sparse = results.find(result => result.counts.total < 5)
  if (sparse) assert.equal(sparse.trend, '样本少')
  const item = discoveryItem(ai)
  assert.equal(item.id, 'discovery-ai-monetization')
  assert.match(item.description, /证据聚合/)
  assert.ok(item.steps.length >= 3)
})
