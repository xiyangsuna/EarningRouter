import { createHash } from 'node:crypto'
import { lookup } from 'node:dns/promises'
import { isIP } from 'node:net'
import { load } from 'cheerio'
import robotsParser from 'robots-parser'
import { enrichItem, parseSalaryText } from './enrich.mjs'

export function plainText(value, limit = 20000) {
  if (typeof value !== 'string') return ''
  const $ = load(value.slice(0, 200000))
  $('script,style,noscript').remove()
  $('br,p,li,h1,h2,h3,h4').append('\n')
  return $.root().text().replace(/[ \t]+/g, ' ').replace(/\n\s*\n/g, '\n').trim().slice(0, limit)
}
export function safeURL(value, hosts) {
  try {
    const url = new URL(value)
    if (url.protocol !== 'https:' || url.username || url.password || (url.port && url.port !== '443')) return null
    const host = url.hostname.toLowerCase()
    if (host === 'localhost' || isIP(host) || !host.includes('.') || host.endsWith('.local')) return null
    if (hosts && !hosts.includes(host)) return null
    return url.href
  } catch { return null }
}
export function contentHash(item) { return createHash('sha256').update(JSON.stringify(item)).digest('hex') }
export class SourceError extends Error {
  constructor(message, status = 'error', retryAfter = null) { super(message); this.status = status; this.retryAfter = retryAfter }
}
function privateIP(ip) {
  if (ip.includes(':')) return ip === '::' || ip === '::1' || /^(fc|fd|fe8|fe9|fea|feb)/i.test(ip) || /^2001:0?db8:/i.test(ip) || /^64:ff9b:/i.test(ip) || /^100:/i.test(ip) || ip.toLowerCase().startsWith('::ffff:')
  const [a, b] = ip.split('.').map(Number)
  return a === 0 || a === 10 || a === 127 || a >= 224 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127)
}
export async function request(url, { headers = {}, allowedHosts = [new URL(url).hostname], maxBytes = 8000000 } = {}) {
  let current = url
  for (let hop = 0; hop < 4; hop++) {
    if (!safeURL(current, allowedHosts)) throw new SourceError('来源或跳转域名不在允许范围。', 'blocked')
    const addresses = await lookup(new URL(current).hostname, { all: true })
    if (addresses.some(({ address }) => privateIP(address))) throw new SourceError('拒绝访问非公开网络地址。', 'blocked')
    const response = await fetch(current, { redirect: 'manual', headers: { 'User-Agent': 'EarningRouter/1.0 (public-source-reader)', Accept: 'application/json,text/html,text/plain;q=0.8', ...headers }, signal: AbortSignal.timeout(18000) })
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const location = response.headers.get('location')
      await response.body?.cancel()
      if (!location) throw new SourceError('来源跳转缺少目标。')
      current = new URL(location, current).href
      continue
    }
    if (response.status === 429) {
      const raw = response.headers.get('retry-after')
      const seconds = raw && /^\d+$/.test(raw) ? Number(raw) : raw ? Math.max(0, (Date.parse(raw) - Date.now()) / 1000) : 3600
      await response.body?.cancel()
      throw new SourceError('平台限流，已进入冷却，不绕过限制。', 'limited', Date.now() + Math.max(60000, (Number.isFinite(seconds) ? seconds : 3600) * 1000))
    }
    if (response.status === 304) return { status: 304, headers: response.headers, text: '', url: current }
    if (!response.ok) { await response.body?.cancel(); throw new SourceError(`来源返回 HTTP ${response.status}。`, [401, 403].includes(response.status) ? 'blocked' : 'error') }
    if (Number(response.headers.get('content-length')) > maxBytes) { await response.body?.cancel(); throw new SourceError('响应超过采集大小限制。') }
    const reader = response.body.getReader()
    const chunks = []
    let length = 0
    try {
      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        length += value.length
        if (length > maxBytes) throw new SourceError('响应超过采集大小限制。')
        chunks.push(Buffer.from(value))
      }
    } finally { await reader.cancel().catch(() => {}) }
    return { status: response.status, headers: response.headers, text: Buffer.concat(chunks).toString('utf8'), url: current }
  }
  throw new SourceError('来源跳转次数超过限制。')
}

const regionMatchers = {
  CN: /\bchina\b|中国大陆/i,
  NA: /\b(united states|usa|u\.s\.|canada|north america|us|ca)\b/i,
  EU: /\b(europe|european|united kingdom|uk|gb|ireland|germany|france|spain|italy|netherlands|poland|portugal|sweden|norway|finland|denmark|austria|switzerland|belgium|czech|romania|greece|ukraine|hungary|bulgaria|eea|eu|berlin|munich|hamburg|amsterdam|paris|madrid|barcelona|lisbon|warsaw|dublin|london|zurich|vienna|prague|budapest|bucharest|athens|stockholm|oslo|helsinki|copenhagen|brussels|milan|rome|deutschland)\b/i,
  APAC: /\b(apac|asia|australia|new zealand|india|japan|singapore|philippines|indonesia|malaysia|vietnam|thailand|south korea|taiwan|hong kong|pakistan|bangladesh)\b/i,
  LATAM: /\b(latin america|latam|brazil|mexico|argentina|colombia|chile|peru|costa rica)\b/i,
  MENA: /\b(africa|middle east|emea|israel|south africa|egypt|nigeria|kenya|morocco|uae|united arab emirates|saudi|turkey)\b/i,
}
export function regionsFor(location, worldwide = false) {
  if (worldwide || /^(worldwide|anywhere|global|world)$/i.test(location.trim())) return ['global']
  const regions = Object.entries(regionMatchers).filter(([, pattern]) => pattern.test(location)).map(([id]) => id)
  return regions.length ? regions : ['unknown']
}
function timestamp(value) {
  // Out-of-range values (e.g. epoch microseconds, garbage strings) must yield
  // null, never a RangeError that would kill the whole source collection.
  const ms = typeof value === 'number' && Number.isFinite(value)
    ? (Math.abs(value) < 1e12 ? value * 1000 : value)
    : typeof value === 'string' && value ? Date.parse(value) : NaN
  if (!Number.isFinite(ms) || Math.abs(ms) > 8.64e15) return null
  const date = new Date(ms)
  return Number.isFinite(date.getTime()) ? date.toISOString() : null
}
function categoryFor(text) {
  // Freelance/contract signals first: v0.4 mapped almost everything to
  // digital/tasks and badly undercounted freelance work.
  if (/freelance|contractor|contract\b|兼职|接单|外包|自由职业/i.test(text)) return 'freelance'
  if (/design|designer|creative|illustrat|ux|ui\b|设计/i.test(text)) return 'freelance'
  if (/engineer|develop|software|data|product|it\b|开发|工程师|前端|后端|全栈|算法/i.test(text)) return 'digital'
  if (/marketing|content|writer|editor|media|运营|文案|编辑/i.test(text)) return 'content'
  if (/sales|commerce|supply|procurement|销售/i.test(text)) return 'commerce'
  return 'tasks'
}
const colors = { freelance: '#e9f4ef', digital: '#f0ebfa', commerce: '#fff1e7', content: '#fff0f1', local: '#eaf2ff', retail: '#f7efe3', rental: '#e8f5f3', tasks: '#eef0f6' }
const numberOrNull = value => typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null
export function normalizeJob(sourceId, raw) {
  if (!raw || typeof raw !== 'object') return null
  let title, description, company, location, worldwide, url, originalId, publishedAt, expiresAt, employmentType, salary, level, tags, mode = 'online', regionsOverride = null
  if (sourceId === 'himalayas') {
    if (!Array.isArray(raw.locationRestrictions)) return null
    title = raw.title; description = raw.description || raw.excerpt; company = raw.companyName
    location = raw.locationRestrictions.join(', ') || 'Worldwide'; worldwide = raw.locationRestrictions.length === 0
    url = safeURL(raw.applicationLink, ['himalayas.app', 'www.himalayas.app']); originalId = raw.guid
    publishedAt = timestamp(raw.pubDate); expiresAt = timestamp(raw.expiryDate)
    employmentType = raw.employmentType; level = Array.isArray(raw.seniority) ? raw.seniority.join(', ') : raw.seniority
    tags = [...(Array.isArray(raw.categories) ? raw.categories : []), ...(Array.isArray(raw.parentCategories) ? raw.parentCategories : [])]
    salary = { min: numberOrNull(raw.minSalary), max: numberOrNull(raw.maxSalary), currency: typeof raw.currency === 'string' ? raw.currency.slice(0, 10) : '', period: typeof raw.salaryPeriod === 'string' ? raw.salaryPeriod.slice(0, 20) : 'annual' }
  } else if (sourceId === 'jobicy') {
    title = raw.jobTitle; description = raw.jobDescription || raw.jobExcerpt; company = raw.companyName
    location = raw.jobGeo || ''; url = safeURL(raw.url, ['jobicy.com', 'www.jobicy.com']); originalId = raw.id
    publishedAt = timestamp(raw.pubDate); expiresAt = timestamp(raw.expiryDate)
    employmentType = Array.isArray(raw.jobType) ? raw.jobType.join(', ') : raw.jobType; level = raw.jobLevel
    tags = Array.isArray(raw.jobIndustry) ? raw.jobIndustry : []
    salary = { min: numberOrNull(raw.salaryMin), max: numberOrNull(raw.salaryMax), currency: typeof raw.salaryCurrency === 'string' ? raw.salaryCurrency.slice(0, 10) : '', period: typeof raw.salaryPeriod === 'string' ? raw.salaryPeriod.slice(0, 20) : '' }
  } else if (sourceId === 'remoteok') {
    title = raw.position; description = raw.description; company = raw.company; location = raw.location || ''
    url = safeURL(raw.url, ['remoteok.com', 'www.remoteok.com']); originalId = raw.id
    publishedAt = timestamp(raw.date || raw.epoch); expiresAt = null; employmentType = ''; level = ''; tags = Array.isArray(raw.tags) ? raw.tags : []
    salary = { min: numberOrNull(raw.salary_min), max: numberOrNull(raw.salary_max), currency: '', period: '' }
  } else if (sourceId === 'remotive') {
    title = raw.title; description = raw.description; company = raw.company_name
    location = raw.candidate_required_location || ''
    worldwide = /worldwide|anywhere/i.test(location)
    url = safeURL(raw.url, ['remotive.com', 'www.remotive.com']); originalId = raw.id
    publishedAt = timestamp(raw.publication_date); expiresAt = null
    employmentType = raw.job_type; level = ''
    tags = [...(Array.isArray(raw.tags) ? raw.tags : []), ...(raw.category ? [raw.category] : [])]
    salary = parseSalaryText(raw.salary) || { min: null, max: null, currency: '', period: '' }
  } else if (sourceId === 'arbeitnow') {
    title = raw.title; description = raw.description; company = raw.company_name
    location = raw.location || ''
    url = safeURL(raw.url, ['arbeitnow.com', 'www.arbeitnow.com', 'www.arbeitnow.co.uk', 'www.arbeitnow.fr', 'www.arbeitnow.ch', 'www.arbeitnow.nl']); originalId = raw.slug
    publishedAt = timestamp(raw.created_at); expiresAt = null
    employmentType = Array.isArray(raw.job_types) ? raw.job_types.join(', ') : raw.job_types; level = ''
    tags = Array.isArray(raw.tags) ? raw.tags : []
    mode = raw.remote ? 'online' : 'hybrid'
    salary = parseSalaryText(`${raw.title} ${plainText(raw.description, 2000)}`) || { min: null, max: null, currency: '', period: '' }
    if (salary.min && !salary.raw?.match(/[$€£¥]|\b(EUR|USD|GBP)\b/i)) salary = { min: null, max: null, currency: '', period: '' }
  } else if (sourceId === 'weworkremotely') {
    // raw is one RSS <item> already flattened by parseWwrRss below.
    title = raw.title; description = raw.description; company = raw.company
    location = raw.region || ''
    worldwide = /anywhere|world/i.test(location)
    url = safeURL(raw.link, ['weworkremotely.com', 'www.weworkremotely.com']); originalId = raw.guid || raw.link
    publishedAt = timestamp(raw.pubDate); expiresAt = timestamp(raw.expiresAt)
    employmentType = raw.type; level = ''
    tags = [...(raw.skills ? String(raw.skills).split(/[,/]/).map(s => s.trim()).filter(Boolean) : []), ...(raw.category ? [raw.category] : [])]
    salary = { min: null, max: null, currency: '', period: '' }
  } else if (sourceId === 'v2ex') {
    if (raw.deleted) return null
    title = raw.title; description = raw.content
    const username = plainText(raw.member?.username, 60)
    company = username ? `V2EX 发布者 @${username}` : ''
    location = '中国大陆 / 远程（以帖子为准）'
    regionsOverride = /全球|anywhere|worldwide/i.test(`${raw.title} ${raw.content || ''}`) ? ['global', 'CN'] : ['CN']
    url = safeURL(raw.url, ['v2ex.com', 'www.v2ex.com']); originalId = raw.id
    publishedAt = timestamp(raw.created); expiresAt = null
    employmentType = /兼职|part[- ]?time/i.test(`${raw.title} ${raw.content || ''}`) ? '兼职（帖子声明）' : /远程|remote/i.test(`${raw.title} ${raw.content || ''}`) ? '远程（帖子声明）' : '未披露'
    level = ''; tags = []
    // Parse only an explicit salary segment; bare numbers elsewhere in
    // the post (phone fragments, headcounts) must not become salaries.
    const salarySegment = `${raw.title}\n${String(raw.content || '').slice(0, 2000)}`
      .match(/(?:薪资|月薪|年薪|工资|薪酬)[^\n]{0,40}|\d+\s*[-~至]\s*\d+\s*k|[¥￥]\s*[\d,]+\s*[-~至]\s*[\d,]+/i)?.[0]
    salary = (salarySegment && parseSalaryText(salarySegment, { assumeCnyMonthly: true }))
      || { min: null, max: null, currency: '', period: '' }
  } else if (sourceId === 'workingnomads') {
    title = raw.title; description = raw.description; company = raw.company_name
    location = raw.location || ''
    worldwide = /anywhere|world/i.test(location)
    url = safeURL(raw.url, ['workingnomads.com', 'www.workingnomads.com']); originalId = raw.url
    publishedAt = timestamp(raw.pub_date); expiresAt = null
    employmentType = '远程'; level = ''
    tags = [...(raw.category_name ? [raw.category_name] : []),
      ...(typeof raw.tags === 'string' ? raw.tags.split(',').map(tag => tag.trim()).filter(Boolean) : [])]
    salary = { min: null, max: null, currency: '', period: '' }
  } else return null
  title = plainText(title, 240); company = plainText(company, 180); location = plainText(location, 10000)
  if (!title || !url || !originalId || !company) return null
  if (/(casino|gambling|pyramid scheme|sports betting|adult entertainment)/i.test(`${title} ${company}`)) return null
  const sourceName = { himalayas: 'Himalayas', jobicy: 'Jobicy', remoteok: 'Remote OK', remotive: 'Remotive', arbeitnow: 'Arbeitnow', weworkremotely: 'We Work Remotely', v2ex: 'V2EX 酷工作', workingnomads: 'Working Nomads' }[sourceId]
  const category = categoryFor(`${title} ${tags.join(' ')}`)
  return enrichItem({
    id: `${sourceId}-${createHash('sha256').update(String(originalId)).digest('hex').slice(0, 20)}`, sourceId, originalId: String(originalId), kind: 'job',
    title, subtitle: company, company, description: plainText(description), platform: sourceName, category, color: colors[category], mark: '', mode,
    budget: 'unknown', difficulty: '未知', regions: regionsOverride || regionsFor(location, worldwide), locationText: location || '来源未披露',
    skills: tags.filter(tag => typeof tag === 'string').map(tag => plainText(tag, 80)).slice(0, 8),
    revenue: '按劳动 / 服务合同结算', settlement: '具体支付周期、税务和用工关系以原始职位及正式合同为准。',
    risk: '中等', riskNote: '公开职位不代表已核实雇主或保证录用；核验劳动资格、公司主体及合同，拒绝入职付费和代收转账。',
    steps: ['阅读原始职位的工作范围与所在地要求。', '核验招聘主体、用工关系、报酬与支付周期。', '准备真实简历与对应作品，按来源网站申请。', '确认正式合同后再提交敏感资料，不支付入职押金。'],
    source: { name: sourceName, url }, featured: false, publishedAt, expiresAt,
    employmentType: plainText(employmentType, 100) || '未披露', level: plainText(level, 100) || '未披露', salary,
    timezoneText: sourceId === 'himalayas' && Array.isArray(raw.timezoneRestrictions) && raw.timezoneRestrictions.length > 0 && raw.timezoneRestrictions.length < 25 ? `来源 UTC 时区：${raw.timezoneRestrictions.join(', ')}` : '时区条件请阅读原始职位',
  })
}

/** Flatten one We Work Remotely RSS feed into raw rows for normalizeJob. */
export function parseWwrRss(text) {
  const $ = load(String(text || ''), { xmlMode: true })
  const rows = []
  $('item').each((_, element) => {
    const item = $(element)
    const field = name => item.children(name).first().text().trim()
    const fullTitle = field('title')
    const splitAt = fullTitle.indexOf(':')
    const company = splitAt > 0 ? fullTitle.slice(0, splitAt).trim() : ''
    const title = splitAt > 0 ? fullTitle.slice(splitAt + 1).trim() : fullTitle
    rows.push({
      title, company,
      region: field('region'), category: field('category'), type: field('type'),
      skills: field('skills'), description: field('description'),
      pubDate: field('pubDate'), guid: field('guid'), link: field('guid') || field('link'),
      expiresAt: field('expires_at') || null,
    })
  })
  return rows
}

const FEED_CAPS = { himalayas: 500, jobicy: 500, remoteok: 200, remotive: 300, arbeitnow: 300, weworkremotely: 100, v2ex: 10, workingnomads: 100 }

export async function collectJobs(source, fetcher = request) {
  const items = []
  const seenCursors = new Set()
  let cursor = null
  let complete = false
  let totalAvailable = null
  const cap = FEED_CAPS[source.id] ?? 200
  const maxPages = source.id === 'himalayas' ? 25 : source.id === 'jobicy' ? 5 : 1
  for (let page = 0; page < maxPages; page++) {
    const url = new URL(source.url)
    if (source.id === 'himalayas') url.searchParams.set('limit', '20')
    if (source.id === 'jobicy') url.searchParams.set('count', '100')
    if (source.id === 'remotive') url.searchParams.set('limit', String(cap))
    if (cursor) url.searchParams.set('cursor', cursor)
    const result = await fetcher(url.href)
    let rows
    if (source.id === 'weworkremotely') {
      rows = parseWwrRss(result.text)
      if (!rows.length) throw new SourceError('来源 RSS 没有有效条目；未覆盖已有快照。')
    } else {
      let data
      try { data = JSON.parse(result.text) } catch { throw new SourceError('来源没有返回有效 JSON；未覆盖已有快照。') }
      rows = source.id === 'remoteok' || source.id === 'v2ex' || source.id === 'workingnomads' ? data
        : source.id === 'arbeitnow' ? data?.data
          : data?.jobs
      if (!Array.isArray(rows) || (source.id === 'jobicy' && data.success === false)) throw new SourceError('来源数据结构不符合接口约定；未覆盖已有快照。')
      totalAvailable = typeof data?.totalCount === 'number' ? data.totalCount
        : typeof data?.['job-count'] === 'number' ? data['job-count'] : null
      cursor = data?.nextCursor || null
    }
    for (const raw of rows.slice(0, cap)) { const item = normalizeJob(source.id, raw); if (item) items.push(item) }
    if (!cursor) {
      // Single-page feeds are partial by design (latest N), except Remotive
      // whose API returns its full current list under the cap.
      complete = source.id === 'remotive' ? rows.length < cap
        : !['remoteok', 'arbeitnow', 'weworkremotely', 'v2ex', 'workingnomads'].includes(source.id)
      break
    }
    if (typeof cursor !== 'string' || cursor.length > 3000 || seenCursors.has(cursor)) throw new SourceError('来源分页游标异常；未覆盖已有快照。')
    seenCursors.add(cursor)
  }
  if (items.length === 0) throw new SourceError('来源没有有效记录，保留上次快照并等待下次检查。')
  return { items: [...new Map(items.map(item => [item.id, item])).values()].slice(0, cap), complete, totalAvailable }
}

const robotsCache = new Map()
export async function collectPlatform(platform, cache = {}, fetcher = request) {
  const url = new URL(platform.url)
  const host = url.hostname
  const apex = host.startsWith('www.') ? host.slice(4) : host
  const allowedHosts = [...new Set([host, apex, `www.${apex}`])]
  let robots = robotsCache.get(url.origin)
  if (!robots || robots.expires < Date.now()) {
    try {
      const response = await fetcher(`${url.origin}/robots.txt`, { allowedHosts, maxBytes: 500000 })
      if (/text\/html/i.test(response.headers.get('content-type') || '')) throw new SourceError('robots 返回验证页面，暂不采集。', 'blocked')
      robots = { parser: robotsParser(`${url.origin}/robots.txt`, response.text), expires: Date.now() + 86400000 }
    } catch (error) {
      if (error.message?.includes('HTTP 404')) robots = { parser: robotsParser(`${url.origin}/robots.txt`, ''), expires: Date.now() + 86400000 }
      else throw error
    }
    robotsCache.set(url.origin, robots)
  }
  if (robots.parser.isAllowed(platform.url, 'EarningRouter') === false) throw new SourceError('robots 禁止采集此入口，仅保留官方链接。', 'blocked')
  const headers = {}
  if (cache.etag) headers['If-None-Match'] = cache.etag
  if (cache.lastModified) headers['If-Modified-Since'] = cache.lastModified
  const response = await fetcher(platform.url, { headers, allowedHosts, maxBytes: 3000000 })
  if (response.status === 304) return { items: [], notModified: true, cache }
  if (!/text\/html|application\/xhtml/i.test(response.headers.get('content-type') || '')) throw new SourceError('来源不是可解析的公开网页。')
  const $ = load(response.text)
  const title = plainText($('meta[property="og:title"]').attr('content') || $('title').first().text(), 300)
  const description = plainText($('meta[name="description"]').attr('content') || $('meta[property="og:description"]').attr('content'), 600)
  if (!title || /just a moment|access denied|security check|verify you|captcha|robot check|sign in|log in/i.test(title)) throw new SourceError('入口要求登录或人机验证，仅保留官方链接。', 'blocked')
  return { metadata: { title, description, finalURL: response.url }, cache: { etag: response.headers.get('etag'), lastModified: response.headers.get('last-modified') }, complete: true }
}

export function platformItem(platform) {
  return {
    ...platform, sourceId: platform.id, kind: 'platform', subtitle: '官方变现入口 · 非当前订单',
    source: { name: `${platform.platform} 官方入口`, url: platform.url }, mark: '', color: colors[platform.category],
    budget: 'unknown', difficulty: '未知', regions: ['unknown'], skills: [], revenue: '按商品 / 服务 / 平台规则结算',
    settlement: '官方入口说明不代表当前可申请、正在招募或已有订单；费用与支付周期须在来源平台确认。',
    risk: platform.mode === 'offline' || platform.category === 'rental' ? '较高' : '中等',
    riskNote: '核验当地准入、税务、保险、版权及支付条件；不得将页面宣传的收入视为实际预期收益。',
    steps: ['阅读官方入口，确认当前规则而非历史宣传。', '核验所在地资格、收款方式、许可、税务和保险。', '先验证客户需求，准备小规模样品或试服务。', '记录成本、时间与真实回款后再扩大投入。'],
    featured: false, publishedAt: null, expiresAt: null, metadata: null,
  }
}
