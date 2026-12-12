// Pure enrichment logic shared by collection and snapshot building:
// salary normalization, skill extraction, anti-scam risk assessment,
// cross-source deduplication and source health scoring.
//
// Everything here is heuristic and labelled as such in the UI. Exchange
// rates are FIXED reference values (not live FX) and only used to make
// salaries roughly comparable; the original currency/period is always kept.

export const FX_TO_CNY = {
  CNY: 1, USD: 7.2, EUR: 7.8, GBP: 9.1, CAD: 5.2, AUD: 4.7, NZD: 4.3,
  CHF: 8.1, JPY: 0.048, HKD: 0.92, SGD: 5.4, PLN: 1.8, INR: 0.086,
  BRL: 1.4, MXN: 0.42, ZAR: 0.4, AED: 1.96, SEK: 0.69, NOK: 0.67,
  DKK: 1.05, CZK: 0.31, RON: 1.57, HUF: 0.02, PHP: 0.124, IDR: 0.00045,
}
export const FX_NOTE = '按固定参考汇率折算（非实时汇率）：USD≈¥7.2、EUR≈¥7.8、GBP≈¥9.1；时薪按每月 160 小时、周薪按每月 4.33 周折算，仅供横向比较。'

const PERIOD_TO_MONTHLY = {
  hourly: 160, hour: 160, daily: 21, day: 21, weekly: 4.33, week: 4.33,
  fortnightly: 2.17, monthly: 1, month: 1, annual: 1 / 12, yearly: 1 / 12, year: 1 / 12,
}

const round = value => Math.round(value / 10) * 10

/**
 * Normalize a structured salary {min,max,currency,period} into an
 * approximate monthly CNY range. Returns null when currency or period is
 * undisclosed — unknown stays unknown, never guessed.
 */
export function normalizeSalary(salary) {
  if (!salary || (!salary.min && !salary.max)) return null
  const currency = String(salary.currency || '').toUpperCase()
  const period = String(salary.period || '').toLowerCase()
  const fx = FX_TO_CNY[currency]
  const factor = PERIOD_TO_MONTHLY[period]
  if (!fx || !factor) return null
  const convert = value => { if (typeof value !== 'number' || value <= 0) return null; const converted = round(value * fx * factor); return converted >= 100 ? converted : null }
  const minMonthlyCNY = convert(salary.min)
  const maxMonthlyCNY = convert(salary.max)
  if (!minMonthlyCNY && !maxMonthlyCNY) return null
  return { minMonthlyCNY, maxMonthlyCNY, currency, period, note: FX_NOTE }
}

const CURRENCY_SYMBOLS = { $: 'USD', '€': 'EUR', '£': 'GBP', '¥': 'CNY', '￥': 'CNY' }

/**
 * Parse free-text salary like "$14 - $20/hour", "€60k–80k per year",
 * "¥20,000-30,000/月", "15-25k" (only when assumeCnyMonthly, e.g. V2EX
 * Chinese job posts where "15-25k" conventionally means CNY/month).
 * Returns a structured salary or null.
 */
export function parseSalaryText(text, { assumeCnyMonthly = false } = {}) {
  if (typeof text !== 'string' || !text.trim()) return null
  const raw = text.trim()
  let period = ''
  if (/hour|小时|时薪|\/h\b/i.test(raw)) period = 'hourly'
  else if (/day|天|日薪/i.test(raw)) period = 'daily'
  else if (/week|周/i.test(raw)) period = 'weekly'
  else if (/month|月/i.test(raw)) period = 'monthly'
  else if (/year|annual|annum|年/i.test(raw)) period = 'annual'
  let currency = ''
  const symbol = raw.match(/[$€£¥￥]/)?.[0]
  if (symbol) currency = CURRENCY_SYMBOLS[symbol]
  const code = raw.match(/\b(USD|EUR|GBP|CNY|RMB|CAD|AUD|PLN|INR|JPY|HKD|SGD)\b/i)?.[1]
  if (code) currency = code.toUpperCase() === 'RMB' ? 'CNY' : code.toUpperCase()
  const numbers = [...raw.matchAll(/(\d[\d,]*(?:\.\d+)?)\s*(k|K|万)?/g)]
    .map(match => {
      const value = Number(match[1].replace(/,/g, ''))
      if (!Number.isFinite(value) || value <= 0) return null
      return match[2] === '万' ? value * 10000 : match[2] ? value * 1000 : value
    })
    .filter(value => value !== null)
  if (!numbers.length || numbers.length > 4) return null
  // A bare "15-25k" with no currency/period is only interpreted when the
  // caller explicitly opts in (Chinese job-board convention).
  if (!currency && !period) {
    if (!assumeCnyMonthly || !/\dk/i.test(raw)) return null
    currency = 'CNY'; period = 'monthly'
  }
  if (!currency) currency = period && /月|年|天|小时/.test(raw) ? 'CNY' : ''
  if (!period) period = currency === 'CNY' ? 'monthly' : 'annual'
  const min = Math.min(...numbers)
  const max = Math.max(...numbers)
  return { min, max: max > min ? max : min, currency, period, raw: raw.slice(0, 80) }
}

// Canonical skill -> aliases (lowercase). Extraction is dictionary based:
// predictable and explainable, no ML claims.
export const SKILL_DICTIONARY = {
  React: ['react', 'reactjs', 'react.js'],
  Vue: ['vue', 'vuejs', 'vue.js', 'vue3'],
  Angular: ['angular'],
  TypeScript: ['typescript'],
  JavaScript: ['javascript'],
  Node: ['node', 'nodejs', 'node.js'],
  Python: ['python'],
  Java: ['java'],
  Go: ['golang', 'go developer', 'go engineer', 'go语言'],
  Rust: ['rust'],
  PHP: ['php', 'laravel'],
  Ruby: ['ruby', 'rails'],
  Swift: ['swift', 'ios'],
  Kotlin: ['kotlin', 'android'],
  SQL: ['sql', 'mysql', 'postgresql', 'postgres'],
  AWS: ['aws', 'amazon web services'],
  Docker: ['docker', 'kubernetes', 'k8s'],
  '机器学习': ['machine learning', 'ml engineer', '机器学习', '深度学习', 'deep learning'],
  '数据分析': ['data analysis', 'data analyst', '数据分析', '数据挖掘'],
  '产品经理': ['product manager', 'product management', '产品经理'],
  '平面设计': ['graphic design', 'visual design', '平面设计', '视觉设计'],
  'UI/UX 设计': ['ui/ux', 'ux design', 'ui design', 'product design', '交互设计'],
  '视频剪辑': ['video editing', 'video editor', '视频剪辑', '剪辑'],
  '内容写作': ['content writing', 'copywriting', 'technical writing', '文案', '写作'],
  '市场营销': ['marketing', 'growth marketing', 'seo', '市场营销', '运营推广'],
  '客户服务': ['customer support', 'customer service', '客户服务', '客服'],
  '销售': ['sales representative', 'sales manager', 'sales executive', 'account executive', '销售代表', '销售经理', '销售顾问'],
  '翻译': ['translation', 'translator', 'localization', '翻译', '本地化'],
  '教学': ['teaching', 'tutor', 'teacher', '教学', '教师'],
  '财务会计': ['accounting', 'bookkeeping', 'financial analyst', '会计', '出纳'],
  '人力资源': ['human resources manager', 'hr manager', 'talent acquisition', 'recruiter', '人力资源经理', '招聘专员', '招聘经理'],
  '项目管理': ['project management', 'project manager', '项目管理'],
  '编程': ['software engineer', 'software developer', 'full stack', 'full-stack', 'backend', 'frontend', 'front-end', 'back-end', '编程', '开发工程师', '前端', '后端', '全栈'],
}

const ALIAS_TO_CANONICAL = new Map()
for (const [canonical, aliases] of Object.entries(SKILL_DICTIONARY)) {
  ALIAS_TO_CANONICAL.set(canonical.toLowerCase(), canonical)
  for (const alias of aliases) ALIAS_TO_CANONICAL.set(alias.toLowerCase(), canonical)
}

/** Map a free-form skill label to its canonical form when known. */
export function canonicalSkill(skill) {
  if (typeof skill !== 'string') return ''
  return ALIAS_TO_CANONICAL.get(skill.trim().toLowerCase()) ?? skill.trim()
}

function aliasPattern(alias) {
  const escaped = alias.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  // Word boundaries only make sense for ASCII aliases; CJK matches directly.
  return /^[\x00-\x7f]+$/.test(alias) ? new RegExp(`(?<![a-z0-9])${escaped}(?![a-z0-9])`, 'i') : new RegExp(escaped)
}

/** Extract canonical skill tags from title/description plus source tags. */
export function extractSkills(text, sourceTags = [], limit = 10) {
  const found = []
  const seen = new Set()
  const push = skill => {
    const canonical = canonicalSkill(skill)
    if (canonical && !seen.has(canonical.toLowerCase())) {
      seen.add(canonical.toLowerCase())
      found.push(canonical)
    }
  }
  for (const tag of sourceTags) if (typeof tag === 'string') push(tag)
  const haystack = String(text || '')
  for (const [canonical, aliases] of Object.entries(SKILL_DICTIONARY)) {
    if (found.length >= limit) break
    if (seen.has(canonical.toLowerCase())) continue
    if (aliases.some(alias => aliasPattern(alias).test(haystack))) push(canonical)
  }
  return found.slice(0, limit)
}

const RISK_RULES = [
  { points: 45, reason: '描述出现入职/接单前付费信号（押金、培训费、保证金、垫付等）', pattern: /押金|保证金|解锁费|刷单|垫付|先交钱|入职费|(?:先|交|付|收取)[^，。]{0,6}培训费|pay (a |the )?(fee|deposit|training)[^.]*(to start|before (starting|training|work))|required to pay[^.]*(fee|deposit)|upfront (fee|payment) (required|to start)/i },
  { points: 45, reason: '出现代收转账/跑分/出租账户等涉嫌违法信号', pattern: /代收|跑分|出租(银行卡|支付账户|支付宝|微信)|money mule|receive (and|&) forward (money|funds|payments)/i },
  { points: 35, reason: '出现保证收益/稳赚类承诺话术', pattern: /保证收益|稳赚|日入过千|月入过万.*(保证|轻松|无门槛)|guaranteed income|easy money|get rich quick/i },
  { points: 25, reason: '要求提供验证码、共享屏幕或下载不明 App', pattern: /验证码|共享屏幕|screen ?share.*(bank|password)|verification code.*(send|share)/i },
  { points: 20, reason: '只留个人聊天账号联系、未披露公司主体', pattern: /(加|联系).{0,6}(微信|qq|telegram|whatsapp).{0,12}(详聊|咨询|报名)|contact (me )?(on|via) (telegram|whatsapp)/i },
]

/**
 * Heuristic anti-scam assessment. NOT a verdict on the employer: it flags
 * textual signals so the user verifies before investing time or money.
 */
export function assessRisk(item) {
  const text = `${item.title || ''}\n${item.description || ''}`
  const reasons = []
  let score = 0
  for (const rule of RISK_RULES) {
    if (rule.pattern.test(text)) { score += rule.points; reasons.push(rule.reason) }
  }
  const company = String(item.company || '').trim()
  if (item.kind === 'job' && (!company || /发布者|unknown|未披露/i.test(company))) {
    score += 15
    reasons.push('未披露可核验的公司主体（仅发布者账号），申请前先核验主体与合同')
  }
  if (item.kind === 'job' && String(item.description || '').trim().length < 120) {
    score += 10
    reasons.push('职位描述过短，工作内容与结算方式不明确')
  }
  const monthly = item.salaryNorm?.maxMonthlyCNY
  if (typeof monthly === 'number' && monthly > 200000) {
    score += 20
    reasons.push('声明薪资折算月薪异常高（>¥200,000），核验是否为真实岗位与币种周期')
  }
  const level = score >= 45 ? 'high' : score >= 20 ? 'medium' : 'low'
  return { level, score, reasons, note: '启发式风险提示，非雇主定性；出现红旗先停下核验主体、合同与结算方式。' }
}

const normalizeKeyPart = value => String(value || '')
  .toLowerCase()
  .replace(/\b(senior|junior|lead|staff|principal|remote|full[-_ ]?time|part[-_ ]?time|contract)\b/g, ' ')
  .replace(/[^a-z0-9\u4e00-\u9fff]+/g, ' ')
  .trim()
  .replace(/\s+/g, ' ')

/**
 * Merge the same job posted on multiple sources (same normalized
 * company + title). Keeps the richest record as primary and preserves
 * every source link in alsoSources. Platform/reference items pass through.
 */
export function dedupeJobs(items) {
  const groups = new Map()
  const passthrough = []
  for (const item of items) {
    if (item.kind !== 'job') { passthrough.push(item); continue }
    const key = `${normalizeKeyPart(item.company)}|${normalizeKeyPart(item.title)}`
    if (!key.replace('|', '').trim()) { passthrough.push(item); continue }
    const group = groups.get(key) ?? []
    group.push(item)
    groups.set(key, group)
  }
  let removed = 0
  const merged = []
  const richness = item => String(item.description || '').length
    + (item.salaryNorm ? 500 : 0) + (item.skills?.length || 0) * 50
  for (const group of groups.values()) {
    // Same source + same title can be distinct postings; only merge
    // across different sources, keeping one representative per source.
    const bySource = new Map()
    for (const item of group) {
      const list = bySource.get(item.sourceId) ?? []
      list.push(item)
      bySource.set(item.sourceId, list)
    }
    if (bySource.size === 1) { merged.push(...group); continue }
    const representatives = []
    for (const list of bySource.values()) {
      const sortedList = [...list].sort((a, b) => richness(b) - richness(a))
      representatives.push(sortedList[0])
      merged.push(...sortedList.slice(1))
    }
    removed += representatives.length - 1
    const sorted = representatives.sort((a, b) => richness(b) - richness(a))
    const primary = { ...sorted[0] }
    primary.alsoSources = representatives
      .filter(item => item.id !== primary.id)
      .map(item => ({ sourceId: item.sourceId, name: item.source?.name || item.platform, url: item.source?.url }))
      .filter(entry => entry.url)
    primary.skills = [...new Set(representatives.flatMap(item => item.skills || []))].slice(0, 10)
    const latest = representatives.map(item => item.publishedAt).filter(Boolean).sort().at(-1)
    if (latest) primary.publishedAt = latest
    if (!primary.salaryNorm) {
      const withSalary = representatives.find(item => item.salaryNorm)
      if (withSalary) { primary.salary = withSalary.salary; primary.salaryNorm = withSalary.salaryNorm }
    }
    merged.push(primary)
  }
  return { items: [...merged, ...passthrough], removed }
}

/** 0-100 source health from status, recency, coverage and completeness. */
export function sourceHealth(source, now = Date.now()) {
  if (source.disabled || source.status === 'disabled') {
    return { score: 0, label: '未启用', note: source.error || '该来源未启用采集，未绕过访问限制。' }
  }
  let score = 0
  if (source.status === 'ready') score += 50
  else if (source.status === 'running' || source.status === 'pending') score += 25
  else if (source.status === 'limited') score += 15
  const lastSuccess = source.lastSuccess ? Date.parse(source.lastSuccess) : NaN
  if (Number.isFinite(lastSuccess)) {
    const ageHours = (now - lastSuccess) / 3600000
    score += ageHours <= 2 ? 30 : ageHours <= 26 ? 22 : ageHours <= 72 ? 12 : 4
  }
  if ((source.count || 0) > 0) score += 10
  if (source.complete) score += 10
  score = Math.min(100, score)
  if (!source.lastSuccess && ['pending', 'running'].includes(source.status)) {
    return { score, label: '待检查', note: '新来源尚未完成首次采集。' }
  }
  const label = score >= 80 ? '健康' : score >= 55 ? '可用' : score >= 30 ? '受限' : '异常'
  return {
    score, label,
    note: label === '健康' ? '最近采集成功且数据新鲜。'
      : label === '可用' ? '可采集，但覆盖或新鲜度有限。'
        : label === '受限' ? '受限流/访问限制影响，保留旧快照并冷却。'
          : '多次失败或长期未成功，数据可能过期。',
  }
}

// --- employmentType / level normalization (v0.5) ---------------------------
// Raw feeds carry 40+ spellings (Full-Time / full_time / 德语长串…), which
// made filtering unreliable. Canonical enums below are what the UI filters
// on; the raw text is preserved in employmentTypeRaw / levelRaw.
export const EMPLOYMENT_TYPES = ['全职', '兼职', '合同制', '自由职业', '实习', '远程', '未披露']
export const LEVELS = ['入门', '中级', '高级', '专家/负责人', '未披露']

export function normalizeEmploymentType(raw) {
  const text = String(raw || '').trim()
  if (!text || /未披露|unknown/i.test(text)) return '未披露'
  if (/兼职|part[-_ ]?time|teilzeit|minijob/i.test(text)) return '兼职'
  if (/实习|intern(ship)?|praktikum|werkstudent/i.test(text)) return '实习'
  if (/自由职业|freelance|self[- ]?employed/i.test(text)) return '自由职业'
  if (/全职|full[-_ ]?time|vollzeit|permanent|unbefristet/i.test(text)) return '全职'
  if (/合同|contract|(?<!un)befristet|temporary|temp\b/i.test(text)) return '合同制'
  if (/远程|remote/i.test(text)) return '远程'
  return '未披露'
}

export function normalizeLevel(raw) {
  const text = String(raw || '').trim()
  if (!text || /未披露|unknown/i.test(text)) return '未披露'
  if (/principal|staff|lead|head|director|vp|chief|负责人|专家|总监/i.test(text)) return '专家/负责人'
  if (/senior|sr\.?|高级|资深/i.test(text)) return '高级'
  if (/junior|jr\.?|entry|入门|初级|助理/i.test(text)) return '入门'
  if (/mid|intermediate|中级/i.test(text)) return '中级'
  return '未披露'
}

// Signal-specific anti-scam rules: course-selling / 私域引流 patterns that
// are the main risk in social content (distinct from job scams).
const SIGNAL_RISK_RULES = [
  { points: 40, reason: '出现保证收益/稳赚/躺赚类承诺话术（卖课割韭菜常见）', pattern: /保证收益|稳赚|躺赚|日入过千|月入过万|guaranteed (income|profit)|get rich quick|easy money/i },
  { points: 30, reason: '出现付费课程/社群强引流信号（限时名额、老师带单、私域催付）', pattern: /限时名额|老师带单|带你赚钱|付费(课程|社群|圈子).{0,10}(报名|加入|名额)|私信.{0,6}(报名|领取|加入)|加(我)?(微信|v信).{0,10}(领取|报名|带你)/i },
  { points: 35, reason: '出现刷单/垫付/代收转账等涉嫌违法信号', pattern: /刷单|垫付|代收|跑分|出租(银行卡|支付账户)/i },
  { points: 20, reason: '出现收益截图式宣传（截图不可核验，不代表真实收入）', pattern: /收益截图|到账截图|提现截图|晒收益/i },
]

export function assessSignalRisk(item) {
  const text = `${item.title || ''}\n${item.description || ''}`
  const reasons = []
  let score = 0
  for (const rule of SIGNAL_RISK_RULES) {
    if (rule.pattern.test(text)) { score += rule.points; reasons.push(rule.reason) }
  }
  const level = score >= 40 ? 'high' : score >= 20 ? 'medium' : 'low'
  return { level, score, reasons, note: '启发式风险提示，非作者定性；卖课/引流内容先核验主体、合同与退款规则。' }
}

/** Enrich one job/signal item in place-copy. Idempotent. */
export function enrichItem(item) {
  if (item.kind === 'signal') {
    return { ...item, riskAssessment: assessSignalRisk(item) }
  }
  if (item.kind !== 'job') return item
  const skills = extractSkills(`${item.title} ${item.description || ''}`, item.skills || [])
  const salaryNorm = item.salaryNorm ?? normalizeSalary(item.salary)
  const enriched = {
    ...item, skills, salaryNorm,
    employmentTypeRaw: item.employmentTypeRaw ?? item.employmentType,
    levelRaw: item.levelRaw ?? item.level,
    employmentType: normalizeEmploymentType(item.employmentTypeRaw ?? item.employmentType),
    level: normalizeLevel(item.levelRaw ?? item.level),
  }
  enriched.riskAssessment = assessRisk(enriched)
  return enriched
}
