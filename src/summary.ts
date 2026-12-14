// v0.16 双语总结（前端）：类型契约 + 纯函数解析/兜底。
//
// 后端为条目生成的双语总结以扁平可选字段挂在条目上（旧数据无此字段，
// 前端必须能兜底）：
//   summaryZh / summaryEn   一段话总结
//   howToZh / howToEn       怎么做：字符串数组，或换行/分号分隔的字符串
//   trackZh / trackEn       赛道（如「AI工具变现」）
//   insightZh / insightEn   见解（为什么值得看/关键判断）
//   audienceZh / audienceEn 适合谁
//   riskZh / riskEn         风险提示
//   method                  'rule' 规则生成 | 'llm' LLM 生成（别名 summaryMethod）
//   contentBasis            总结依据：'title' 仅标题 | 'title-excerpt' 标题+摘要
//                           | 'fulltext' 全文（别名 summaryBasis；未知值原样展示）
// 也兼容嵌套写法 item.summary = { zh, en, howToZh, ..., method, contentBasis }，
// 扁平字段优先。无任何总结字段时，用 title/description 等已有字段规则
// 生成简版（method 标 'rule'，contentBasis 按实际用到的内容标注），
// 不编造原文没有的方法与收益：怎么做只给核验动作，风险如实标未核验。
//
// 本文件只含可擦除的 TS 语法（无 enum/参数属性），tests/v16.test.mjs
// 可像现有测试一样被 node --test 直接 import。

export type SummaryLang = 'zh' | 'en' | 'both'
export type SummaryMethod = 'rule' | 'llm' | 'unknown'

export type BilingualText = { zh: string; en: string }
export type BilingualSteps = { zh: string[]; en: string[] }

/** 后端总结字段（全部可选；旧数据/未生成时整组缺失）。 */
export type SummaryFields = {
  summaryZh?: string
  summaryEn?: string
  howToZh?: string[] | string
  howToEn?: string[] | string
  trackZh?: string
  trackEn?: string
  insightZh?: string
  insightEn?: string
  audienceZh?: string
  audienceEn?: string
  suitableZh?: string
  suitableEn?: string
  riskZh?: string
  riskEn?: string
  risksZh?: string
  risksEn?: string
  method?: string
  summaryMethod?: string
  contentBasis?: string
  summaryBasis?: string
}

/** SummaryCard / resolveSummary 接受的条目形状：Opportunity 的子集 + 总结字段。 */
export type SummarizableItem = SummaryFields & {
  title?: string
  description?: string
  descriptionExcerpt?: string
  platform?: string
  projectPlatform?: string
  projectCategory?: string
  category?: string
  skills?: string[]
  difficulty?: string
  risk?: string
  riskNote?: string
  steps?: string[]
  revenueEvidence?: string
  summary?: (SummaryFields & { zh?: string; en?: string }) | string
}

export type ResolvedSummary = {
  summary: BilingualText
  howTo: BilingualSteps
  track: BilingualText
  insight: BilingualText
  audience: BilingualText
  risk: BilingualText
  method: SummaryMethod
  /** 原始依据值（'title' | 'title-excerpt' | 'fulltext' | 后端自定义 | ''）。 */
  contentBasis: string
  /** true = 条目无总结字段，本结果由前端规则兜底生成。 */
  generated: boolean
  /** 中英两版总结都存在（可真正双语展示）。 */
  hasBilingual: boolean
}

export const SUMMARY_LANGS: { id: SummaryLang; label: string }[] = [
  { id: 'zh', label: '中文' },
  { id: 'en', label: 'English' },
  { id: 'both', label: '双语' },
]

export const SUMMARY_SECTION_LABELS = {
  summary: { zh: '总结', en: 'Summary' },
  howTo: { zh: '怎么做', en: 'How to do it' },
  track: { zh: '赛道', en: 'Track' },
  insight: { zh: '见解', en: 'Insight' },
  audience: { zh: '适合谁', en: 'Who it suits' },
  risk: { zh: '风险', en: 'Risks' },
} as const

export type SummarySectionId = keyof typeof SUMMARY_SECTION_LABELS

// 与 data.ts categories 名称镜像（避免为一张小表把整个数据模块拉进
// 总结逻辑与单测）；data.ts 改名时同步这里。
const CATEGORY_NAMES: Record<string, string> = {
  freelance: '技能接单', digital: '数字产品', commerce: '电商与贸易',
  content: '内容与创作', local: '本地生活服务', retail: '实体经营',
  rental: '资产与租赁', tasks: '平台任务', jobs: '招聘求职', deals: '薅羊毛线报',
}
const CATEGORY_NAMES_EN: Record<string, string> = {
  freelance: 'Freelance services', digital: 'Digital products', commerce: 'E-commerce & trade',
  content: 'Content & creation', local: 'Local services', retail: 'Physical retail',
  rental: 'Assets & rentals', tasks: 'Platform tasks', jobs: 'Jobs & hiring', deals: 'Deals & coupons',
}

export function cleanText(value: unknown): string {
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : ''
}

/** 截断到 max 字（按码点计），超长加省略号；不截断已足够短的文本。 */
export function truncateText(text: string, max: number): string {
  const chars = [...text]
  return chars.length <= max ? text : `${chars.slice(0, max).join('').trimEnd()}…`
}

/** howTo 归一：数组清洗去空；字符串按换行/分号/编号拆步。 */
export function normalizeSteps(value: string[] | string | undefined): string[] {
  if (Array.isArray(value)) return value.map(cleanText).filter(Boolean)
  if (typeof value !== 'string') return []
  return value
    .split(/\r?\n|；|;/)
    .map(part => cleanText(part.replace(/^\s*(?:\d+[.、)]|[-*•])\s*/, '')))
    .filter(Boolean)
}

function nestedFields(item: SummarizableItem): SummaryFields & { zh?: string; en?: string } {
  return item.summary && typeof item.summary === 'object' ? item.summary : {}
}

function pickField(item: SummarizableItem, key: keyof SummaryFields): string {
  return cleanText(item[key]) || cleanText(nestedFields(item)[key])
}

function pair(item: SummarizableItem, zhKey: keyof SummaryFields, enKey: keyof SummaryFields): BilingualText {
  return { zh: pickField(item, zhKey), en: pickField(item, enKey) }
}

/** 条目是否带后端生成的总结（任一总结字段非空即算）。 */
export function hasSummary(item: SummarizableItem | null | undefined): boolean {
  if (!item) return false
  const nested = nestedFields(item)
  if (cleanText(nested.zh) || cleanText(nested.en)) return true
  if (typeof item.summary === 'string' && cleanText(item.summary)) return true
  const keys: (keyof SummaryFields)[] = [
    'summaryZh', 'summaryEn', 'trackZh', 'trackEn', 'insightZh', 'insightEn',
    'audienceZh', 'audienceEn', 'suitableZh', 'suitableEn', 'riskZh', 'riskEn', 'risksZh', 'risksEn',
  ]
  if (keys.some(key => pickField(item, key))) return true
  return normalizeSteps(item.howToZh ?? nested.howToZh).length > 0
    || normalizeSteps(item.howToEn ?? nested.howToEn).length > 0
}

export function normalizeMethod(value: unknown): SummaryMethod {
  const raw = cleanText(value).toLowerCase()
  if (raw === 'llm' || raw === 'ai' || raw === 'model') return 'llm'
  if (raw === 'rule' || raw === 'rules' || raw === 'template' || raw === 'heuristic') return 'rule'
  return 'unknown'
}

export function methodLabel(method: SummaryMethod | string, lang: 'zh' | 'en' = 'zh'): string {
  const normalized = normalizeMethod(method)
  if (lang === 'en') {
    return normalized === 'llm' ? 'LLM-generated' : normalized === 'rule' ? 'Rule-generated' : 'Generation method not labeled'
  }
  return normalized === 'llm' ? 'LLM 生成' : normalized === 'rule' ? '规则生成' : '生成方式未标注'
}

const BASIS_LABELS: Record<string, BilingualText> = {
  title: { zh: '仅依据标题', en: 'Based on the title only' },
  'title-excerpt': { zh: '依据标题与摘要', en: 'Based on title & excerpt' },
  excerpt: { zh: '依据标题与摘要', en: 'Based on title & excerpt' },
  fulltext: { zh: '依据原文全文', en: 'Based on the full text' },
  full: { zh: '依据原文全文', en: 'Based on the full text' },
  transcript: { zh: '依据视频字幕', en: 'Based on the transcript' },
  subtitle: { zh: '依据视频字幕', en: 'Based on the subtitles' },
  'title-only': { zh: '仅依据标题（视频无字幕）', en: 'Title only (no subtitles)' },
}

export function contentBasisLabel(basis: string, lang: 'zh' | 'en' = 'zh'): string {
  const raw = cleanText(basis)
  if (!raw) return lang === 'en' ? 'Basis not labeled' : '依据未标注'
  const known = BASIS_LABELS[raw.toLowerCase()]
  return known ? known[lang] : raw // 后端自定义依据原样展示，不猜测
}

/**
 * 无总结字段时的规则兜底简版：只用条目已有字段拼装，中英各一份。
 * 英文版是模板句 + 原标题/平台（不冒充翻译），并明确标注未核验。
 */
export function fallbackSummary(item: SummarizableItem): ResolvedSummary {
  const title = cleanText(item.title) || '未命名条目'
  const description = cleanText(item.description) || cleanText(item.descriptionExcerpt)
  const platform = cleanText(item.projectPlatform) || cleanText(item.platform)
  const trackZh = cleanText(item.projectCategory) || CATEGORY_NAMES[cleanText(item.category)] || ''
  const trackEn = CATEGORY_NAMES_EN[cleanText(item.category)] || ''
  const skills = (item.skills ?? []).map(cleanText).filter(Boolean).slice(0, 3)
  const difficulty = cleanText(item.difficulty)
  const steps = normalizeSteps(item.steps).slice(0, 5)

  const summaryZh = description
    ? truncateText(description, 160)
    : `「${title}」${platform ? `（来源：${platform}）` : ''}暂无后端总结，这里仅按标题给出简版，细节请打开原文核对。`
  const summaryEn = `No generated summary yet for “${title}”${platform ? ` (source: ${platform})` : ''}. `
    + 'This brief is rule-built from the title and excerpt only; open the original post for details.'

  const howToZh = steps.length > 0 ? steps : [
    '打开原文链接，核对作者的方法、条件与时间背景',
    '核对所需工具、账号资格与启动成本，原文未披露的不要自行假设',
    '用最小成本复刻一遍核心动作，记录工时与真实回款',
    '验证有真实需求后再放大；出现付费解锁、押金、代收转账立即停下核验',
  ]
  const howToEn = [
    'Open the original post and verify the author’s method, conditions and timing',
    'Check required tools, account eligibility and startup cost; do not assume what the post omits',
    'Replicate the core action at minimal cost and record hours and actual payouts',
    'Scale only after real demand is proven; stop and verify if asked for unlock fees, deposits or pass-through transfers',
  ]

  const audienceZh = [
    skills.length > 0 ? `具备${skills.join('、')}相关经验的人` : '',
    difficulty && difficulty !== '未知' ? `难度定位：${difficulty}` : '',
  ].filter(Boolean).join('；') || '适合先小成本试错、能自己核对原文细节的人'
  const audienceEn = skills.length > 0
    ? `People with ${skills.join(', ')} experience who can verify the original post themselves`
    : 'People willing to test cheaply and verify the original post themselves'

  const riskZh = cleanText(item.riskNote)
    || '收益与方法均未经本站核验，标题数字不能当作可复刻的结果；先核验主体、付费话术与退款规则。'
  const riskEn = 'Earnings and methods are unverified; headline numbers are not replicable results. '
    + 'Verify the operator, payment pitches and refund terms first.'

  const insightZh = item.revenueEvidence === 'verified'
    ? '已有支付/后台类证据支撑收入说法，仍需核对时间背景与可复刻条件。'
    : '目前没有已验证的收入证据，先把原文当线索而不是结论。'
  const insightEn = item.revenueEvidence === 'verified'
    ? 'Revenue claims have payment/dashboard evidence; still check timing and replicability.'
    : 'No verified revenue evidence yet — treat the post as a lead, not a conclusion.'

  return {
    summary: { zh: summaryZh, en: summaryEn },
    howTo: { zh: howToZh, en: howToEn },
    track: { zh: trackZh, en: trackEn },
    insight: { zh: insightZh, en: insightEn },
    audience: { zh: audienceZh, en: audienceEn },
    risk: { zh: riskZh, en: riskEn },
    method: 'rule',
    contentBasis: description ? 'title-excerpt' : 'title',
    generated: true,
    hasBilingual: true,
  }
}

/**
 * 解析条目的双语总结：有后端字段用后端的（缺失小节留空，不凑数），
 * 完全没有总结字段时返回规则兜底简版（generated=true）。
 */
export function resolveSummary(item: SummarizableItem | null | undefined): ResolvedSummary {
  const safe: SummarizableItem = item ?? {}
  if (!hasSummary(safe)) return fallbackSummary(safe)
  const nested = nestedFields(safe)
  const summary: BilingualText = {
    zh: pickField(safe, 'summaryZh') || cleanText(nested.zh)
      || (typeof safe.summary === 'string' ? cleanText(safe.summary) : ''),
    en: pickField(safe, 'summaryEn') || cleanText(nested.en),
  }
  return {
    summary,
    howTo: {
      zh: normalizeSteps(safe.howToZh ?? nested.howToZh),
      en: normalizeSteps(safe.howToEn ?? nested.howToEn),
    },
    track: pair(safe, 'trackZh', 'trackEn'),
    insight: pair(safe, 'insightZh', 'insightEn'),
    audience: { zh: pair(safe, 'audienceZh', 'audienceEn').zh || pair(safe, 'suitableZh', 'suitableEn').zh, en: pair(safe, 'audienceZh', 'audienceEn').en || pair(safe, 'suitableZh', 'suitableEn').en },
    risk: { zh: pair(safe, 'riskZh', 'riskEn').zh || pair(safe, 'risksZh', 'risksEn').zh, en: pair(safe, 'riskZh', 'riskEn').en || pair(safe, 'risksZh', 'risksEn').en },
    method: normalizeMethod(safe.method ?? safe.summaryMethod ?? nested.method ?? nested.summaryMethod),
    contentBasis: pickField(safe, 'contentBasis') || pickField(safe, 'summaryBasis'),
    generated: false,
    hasBilingual: Boolean(summary.zh && summary.en),
  }
}

/**
 * 按语言模式挑要展示的文本行：单语优先该语言、缺失时回退另一语言
 * （lang 字段标明实际展示语言，界面可据此标注）；双语两行都给，
 * 中英相同只给一行。空文本返回空数组（小节不渲染）。
 */
export function pickSummaryLines(
  text: BilingualText, lang: SummaryLang,
): { lang: 'zh' | 'en'; text: string }[] {
  const zh = cleanText(text.zh)
  const en = cleanText(text.en)
  if (lang === 'both') {
    const lines: { lang: 'zh' | 'en'; text: string }[] = []
    if (zh) lines.push({ lang: 'zh', text: zh })
    if (en && en !== zh) lines.push({ lang: 'en', text: en })
    return lines
  }
  if (lang === 'en') return en ? [{ lang: 'en', text: en }] : zh ? [{ lang: 'zh', text: zh }] : []
  return zh ? [{ lang: 'zh', text: zh }] : en ? [{ lang: 'en', text: en }] : []
}

/** 怎么做步骤版的 pickSummaryLines：整组步骤按语言挑，缺失回退另一语言。 */
export function pickSummarySteps(
  steps: BilingualSteps, lang: SummaryLang,
): { lang: 'zh' | 'en'; steps: string[] }[] {
  const zh = steps.zh.filter(Boolean)
  const en = steps.en.filter(Boolean)
  if (lang === 'both') {
    const groups: { lang: 'zh' | 'en'; steps: string[] }[] = []
    if (zh.length > 0) groups.push({ lang: 'zh', steps: zh })
    if (en.length > 0 && en.join('\n') !== zh.join('\n')) groups.push({ lang: 'en', steps: en })
    return groups
  }
  if (lang === 'en') {
    return en.length > 0 ? [{ lang: 'en', steps: en }] : zh.length > 0 ? [{ lang: 'zh', steps: zh }] : []
  }
  return zh.length > 0 ? [{ lang: 'zh', steps: zh }] : en.length > 0 ? [{ lang: 'en', steps: en }] : []
}
