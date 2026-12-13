// Filter state <-> URL query encoding + named presets (pure, unit-testable).
//
// Design: filters live in the query string (?kind=job&cat=freelance&q=设计),
// the open detail keeps using the hash (#project/<id>), so a shared link can
// carry both: /?kind=job#project/remoteok-abc. Decoding validates every
// parameter against an allow-list; anything unknown falls back to defaults
// instead of breaking the page. Shared links contain filters only — never
// profile, favorites or notes.

export type FilterView = 'explore' | 'hot' | 'deals' | 'ai' | 'discovery' | 'platforms' | 'saved' | 'guide' | 'sources' | 'action' | 'weekly'
export type FilterKind = 'platform' | 'job' | 'reference' | 'signal' | 'project'

export type FilterState = {
  view: FilterView
  kind: FilterKind
  category: string // category id or 'all'
  mode: string // online | offline | hybrid | all
  budget: string
  region: string
  difficulty: string
  source: string // source id or 'all'
  query: string
  sort: string // featured | match | latest | budget | name
  hideStale: boolean
  status: string // follow-up status filter on the saved view, or 'all'
  topic: string // signal direction filter, or 'all'
  employment: string // canonical employment type filter (jobs), or 'all'
  level: string // canonical level filter (jobs), or 'all'
  pcat: string // project-library category, or 'all'
  pform: string // project-library platform, or 'all'
  money: boolean // 搞钱帖子聚合：只看命中搞钱关键词的项目卡/信号
  evidence: string // v0.10 收入证据档 verified|author-claimed|unverified|all
  band: string // v0.10 收入区间 zero|lt1k|1k-10k|gt10k|unknown|all
  channel: string // v0.10 增长渠道或 all
  outcome: string // v0.10 failure|zero-revenue|retrospective|failure-zone|all（failure-zone=失败/零收入/复盘专区聚合）
  author: string // v0.10 作者时间线视图的作者名，'' 表示不看
  dchan: string // v0.14 薅羊毛频道，'all' 或频道名
  dcat: string // v0.14 薅羊毛分类，'all' 或分类名
  aisec: string // v0.14 AI 搞钱栏目 product|replicable|opensource|news|all
}

export const defaultFilters: FilterState = {
  view: 'explore', kind: 'project', category: 'all', mode: 'all',
  budget: 'all', region: 'all', difficulty: 'all', source: 'all',
  query: '', sort: 'featured', hideStale: false, status: 'all', topic: 'all', employment: 'all', level: 'all', pcat: 'all', pform: 'all', money: false,
  evidence: 'all', band: 'all', channel: 'all', outcome: 'all', author: '',
  dchan: 'all', dcat: 'all', aisec: 'all',
}

// Keep in sync with src/data.ts (a unit test cross-checks the category ids).
export const FILTER_CATEGORIES = ['freelance', 'digital', 'commerce', 'content', 'local', 'retail', 'rental', 'tasks', 'jobs', 'deals']
const VIEWS: FilterView[] = ['explore', 'hot', 'deals', 'ai', 'discovery', 'platforms', 'saved', 'guide', 'sources', 'action', 'weekly']
const KINDS: FilterKind[] = ['project', 'platform', 'job', 'reference', 'signal']
const PROJECT_CATEGORIES = ['AI工具变现', '跨境电商', '内容带货', '技能接单', '数字产品', '本地服务', '实体小生意', '平台任务', '远程工作']
const PROJECT_PLATFORMS = ['X', 'Telegram', 'YouTube', '小红书', '抖音', 'B站', '知乎', 'Hacker News', 'Product Hunt', 'GitHub', 'Reddit', '微博', '即刻', '博客', 'Indie Hackers', 'Starter Story', 'ezindie周刊', 'Discord', '微信公众号']
const EVIDENCES = ['verified', 'author-claimed', 'unverified']
const BANDS = ['zero', 'lt1k', '1k-10k', 'gt10k', 'unknown']
const CHANNELS = ['SEO', 'X', 'Reddit', 'YouTube', '短视频', '联盟营销', '社区', '付费广告', '应用商店', 'Product Hunt', 'Hacker News', '电商平台', '邮件通讯', '线下/同城']
const OUTCOMES = ['failure', 'zero-revenue', 'retrospective', 'failure-zone']
const AI_SECTIONS = ['product', 'replicable', 'opensource', 'news']
export const MAX_DEAL_FILTER_LENGTH = 60

/** 失败/零收入/复盘专区聚合口径：侧栏徽标、专区入口列表、结果类型下拉计数共用，避免口径不一致。 */
export const FAILURE_ZONE_OUTCOME = 'failure-zone'
export const FAILURE_ZONE_OUTCOMES = ['failure', 'zero-revenue', 'retrospective'] as const

export function matchesOutcomeFilter(outcome: string | null | undefined, filter: string): boolean {
  if (!filter || filter === 'all') return true
  if (filter === FAILURE_ZONE_OUTCOME) return (FAILURE_ZONE_OUTCOMES as readonly string[]).includes(outcome || '')
  return outcome === filter
}
export const MAX_AUTHOR_LENGTH = 80
const TOPICS = ['副业', '远程工作', '跨境电商', 'AI变现', '自由职业', '内容创作', '本地生意']
const EMPLOYMENTS = ['全职', '兼职', '合同制', '自由职业', '实习', '远程', '未披露']
const LEVELS = ['入门', '中级', '高级', '专家/负责人', '未披露']
const MODES = ['online', 'offline', 'hybrid']
const BUDGETS = ['zero', 'low', 'medium', 'high', 'unknown']
const REGIONS = ['global', 'CN', 'NA', 'EU', 'APAC', 'LATAM', 'MENA', 'unknown']
const DIFFICULTIES = ['入门', '进阶', '专业', '未知']
const SORTS = ['featured', 'match', 'latest', 'budget', 'name']
const STATUSES = ['interested', 'preparing', 'applied', 'talking', 'dropped']
const SOURCE_PATTERN = /^[a-z0-9-]{1,60}$/
export const MAX_QUERY_LENGTH = 100

function pick(value: string | null, allowed: string[], fallback: string): string {
  return value && allowed.includes(value) ? value : fallback
}

export function decodeFilters(search: string): FilterState {
  let params: URLSearchParams
  try {
    params = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search)
  } catch {
    return { ...defaultFilters }
  }
  const source = params.get('src') ?? ''
  return {
    view: pick(params.get('view'), VIEWS, 'explore') as FilterView,
    kind: pick(params.get('kind'), KINDS, 'project') as FilterKind,
    category: pick(params.get('cat'), FILTER_CATEGORIES, 'all'),
    mode: pick(params.get('mode'), MODES, 'all'),
    budget: pick(params.get('budget'), BUDGETS, 'all'),
    region: pick(params.get('region'), REGIONS, 'all'),
    difficulty: pick(params.get('diff'), DIFFICULTIES, 'all'),
    source: SOURCE_PATTERN.test(source) ? source : 'all',
    query: (params.get('q') ?? '').slice(0, MAX_QUERY_LENGTH),
    sort: pick(params.get('sort'), SORTS, 'featured'),
    hideStale: params.get('hide') === '1',
    status: pick(params.get('status'), STATUSES, 'all'),
    topic: pick(params.get('topic'), TOPICS, 'all'),
    employment: pick(params.get('emp'), EMPLOYMENTS, 'all'),
    level: pick(params.get('level'), LEVELS, 'all'),
    pcat: pick(params.get('pcat'), PROJECT_CATEGORIES, 'all'),
    pform: pick(params.get('pform'), PROJECT_PLATFORMS, 'all'),
    money: params.get('money') === '1',
    evidence: pick(params.get('evidence'), EVIDENCES, 'all'),
    band: pick(params.get('band'), BANDS, 'all'),
    channel: pick(params.get('channel'), CHANNELS, 'all'),
    outcome: pick(params.get('outcome'), OUTCOMES, 'all'),
    author: (params.get('author') ?? '').slice(0, MAX_AUTHOR_LENGTH),
    dchan: (params.get('dchan') ?? 'all').slice(0, MAX_DEAL_FILTER_LENGTH) || 'all',
    dcat: (params.get('dcat') ?? 'all').slice(0, MAX_DEAL_FILTER_LENGTH) || 'all',
    aisec: pick(params.get('aisec'), AI_SECTIONS, 'all'),
  }
}

// Only non-default values are written, so the plain homepage URL stays clean.
export function encodeFilters(state: FilterState): string {
  const params = new URLSearchParams()
  const put = (key: string, value: string, fallback: string) => {
    if (value && value !== fallback) params.set(key, value)
  }
  put('view', state.view, defaultFilters.view)
  put('kind', state.kind, defaultFilters.kind)
  put('cat', state.category, 'all')
  put('mode', state.mode, 'all')
  put('budget', state.budget, 'all')
  put('region', state.region, 'all')
  put('diff', state.difficulty, 'all')
  put('src', state.source, 'all')
  const query = state.query.trim().slice(0, MAX_QUERY_LENGTH)
  if (query) params.set('q', query)
  put('sort', state.sort, defaultFilters.sort)
  if (state.hideStale) params.set('hide', '1')
  put('status', state.status, 'all')
  put('topic', state.topic, 'all')
  put('emp', state.employment, 'all')
  put('level', state.level, 'all')
  put('pcat', state.pcat, 'all')
  put('pform', state.pform, 'all')
  if (state.money) params.set('money', '1')
  put('evidence', state.evidence, 'all')
  put('band', state.band, 'all')
  put('channel', state.channel, 'all')
  put('outcome', state.outcome, 'all')
  const author = (state.author || '').trim().slice(0, MAX_AUTHOR_LENGTH)
  if (author) params.set('author', author)
  put('dchan', (state.dchan || 'all').slice(0, MAX_DEAL_FILTER_LENGTH), 'all')
  put('dcat', (state.dcat || 'all').slice(0, MAX_DEAL_FILTER_LENGTH), 'all')
  put('aisec', state.aisec || 'all', 'all')
  const text = params.toString()
  return text ? `?${text}` : ''
}

// Validate an untrusted object (preset from localStorage) into a FilterState
// by round-tripping through the same allow-lists as URL decoding.
export function sanitizeFilters(value: unknown): FilterState {
  if (!value || typeof value !== 'object') return { ...defaultFilters }
  const raw = value as Record<string, unknown>
  const text = (key: string) => typeof raw[key] === 'string' ? raw[key] as string : null
  const source = text('source') ?? ''
  return {
    view: pick(text('view'), VIEWS, 'explore') as FilterView,
    kind: pick(text('kind'), KINDS, 'project') as FilterKind,
    category: pick(text('category'), FILTER_CATEGORIES, 'all'),
    mode: pick(text('mode'), MODES, 'all'),
    budget: pick(text('budget'), BUDGETS, 'all'),
    region: pick(text('region'), REGIONS, 'all'),
    difficulty: pick(text('difficulty'), DIFFICULTIES, 'all'),
    source: SOURCE_PATTERN.test(source) ? source : 'all',
    query: (text('query') ?? '').slice(0, MAX_QUERY_LENGTH),
    sort: pick(text('sort'), SORTS, 'featured'),
    hideStale: raw.hideStale === true,
    status: pick(text('status'), STATUSES, 'all'),
    topic: pick(text('topic'), TOPICS, 'all'),
    employment: pick(text('employment'), EMPLOYMENTS, 'all'),
    level: pick(text('level'), LEVELS, 'all'),
    pcat: pick(text('pcat'), PROJECT_CATEGORIES, 'all'),
    pform: pick(text('pform'), PROJECT_PLATFORMS, 'all'),
    money: raw.money === true,
    evidence: pick(text('evidence'), EVIDENCES, 'all'),
    band: pick(text('band'), BANDS, 'all'),
    channel: pick(text('channel'), CHANNELS, 'all'),
    outcome: pick(text('outcome'), OUTCOMES, 'all'),
    author: (text('author') ?? '').slice(0, MAX_AUTHOR_LENGTH),
    dchan: (text('dchan') ?? 'all').slice(0, MAX_DEAL_FILTER_LENGTH) || 'all',
    dcat: (text('dcat') ?? 'all').slice(0, MAX_DEAL_FILTER_LENGTH) || 'all',
    aisec: pick(text('aisec'), AI_SECTIONS, 'all'),
  }
}

export type FilterPreset = { name: string; filters: FilterState }

export const MAX_PRESETS = 20
export const MAX_PRESET_NAME_LENGTH = 30

export function parsePresets(value: unknown): FilterPreset[] {
  if (!Array.isArray(value)) return []
  const presets: FilterPreset[] = []
  const seen = new Set<string>()
  for (const entry of value) {
    if (!entry || typeof entry !== 'object') continue
    const raw = entry as Record<string, unknown>
    const name = typeof raw.name === 'string' ? raw.name.trim().slice(0, MAX_PRESET_NAME_LENGTH) : ''
    if (!name || seen.has(name)) continue
    seen.add(name)
    presets.push({ name, filters: sanitizeFilters(raw.filters) })
    if (presets.length >= MAX_PRESETS) break
  }
  return presets
}

export type PresetMatchItem = {
  kind: string; category: string; mode: string; budget: string; regions: string[]
  difficulty: string; sourceId?: string; signalTopic?: string
  employmentType?: string; level?: string
  revenueEvidence?: string; revenueBand?: string; growthChannels?: string[]; outcomeType?: string | null
  publishedAt?: string | null; firstSeen?: string | null; availability?: string
  title: string; subtitle?: string; platform?: string; skills: string[]
}

/** Does an item match a preset's filters? (for new-match badges) */
export function matchesPreset(item: PresetMatchItem, filters: FilterState): boolean {
  if (item.availability === 'expired' || item.availability === 'stale') return false
  if (item.kind !== filters.kind) return false
  if (filters.category !== 'all' && item.category !== filters.category) return false
  if (filters.mode !== 'all' && item.mode !== filters.mode) return false
  if (filters.budget !== 'all' && item.budget !== filters.budget) return false
  if (filters.region !== 'all' && !item.regions.includes(filters.region)) return false
  if (filters.difficulty !== 'all' && item.difficulty !== filters.difficulty) return false
  if (filters.source !== 'all' && item.sourceId !== filters.source) return false
  if (filters.topic !== 'all' && item.signalTopic !== filters.topic) return false
  if (filters.employment !== 'all' && item.employmentType !== filters.employment) return false
  if (filters.level !== 'all' && item.level !== filters.level) return false
  if (filters.evidence !== 'all' && item.revenueEvidence !== filters.evidence) return false
  if (filters.band !== 'all' && item.revenueBand !== filters.band) return false
  if (filters.channel !== 'all' && !(item.growthChannels || []).includes(filters.channel)) return false
  if (!matchesOutcomeFilter(item.outcomeType, filters.outcome)) return false
  const query = filters.query.trim().toLocaleLowerCase()
  if (query) {
    const haystack = [item.title, item.subtitle || '', item.platform || '', ...item.skills].join(' ').toLocaleLowerCase()
    if (!haystack.includes(query)) return false
  }
  return true
}

/** Count items matching a preset that appeared after the last visit. */
export function presetNewCount(items: PresetMatchItem[], filters: FilterState, lastVisit: number | null): number {
  if (lastVisit === null) return 0
  return items.filter(item => {
    const time = Date.parse(item.publishedAt || item.firstSeen || '')
    return Number.isFinite(time) && time > lastVisit && matchesPreset(item, filters)
  }).length
}
