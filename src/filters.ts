// Filter state <-> URL query encoding + named presets (pure, unit-testable).
//
// Design: filters live in the query string (?kind=job&cat=freelance&q=设计),
// the open detail keeps using the hash (#project/<id>), so a shared link can
// carry both: /?kind=job#project/remoteok-abc. Decoding validates every
// parameter against an allow-list; anything unknown falls back to defaults
// instead of breaking the page. Shared links contain filters only — never
// profile, favorites or notes.

export type FilterView = 'explore' | 'discovery' | 'platforms' | 'saved' | 'guide' | 'sources' | 'action'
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
}

export const defaultFilters: FilterState = {
  view: 'explore', kind: 'project', category: 'all', mode: 'all',
  budget: 'all', region: 'all', difficulty: 'all', source: 'all',
  query: '', sort: 'featured', hideStale: false, status: 'all', topic: 'all', employment: 'all', level: 'all', pcat: 'all', pform: 'all', money: false,
}

// Keep in sync with src/data.ts (a unit test cross-checks the category ids).
export const FILTER_CATEGORIES = ['freelance', 'digital', 'commerce', 'content', 'local', 'retail', 'rental', 'tasks']
const VIEWS: FilterView[] = ['explore', 'discovery', 'platforms', 'saved', 'guide', 'sources', 'action']
const KINDS: FilterKind[] = ['project', 'platform', 'job', 'reference', 'signal']
const PROJECT_CATEGORIES = ['AI工具变现', '跨境电商', '内容带货', '技能接单', '数字产品', '本地服务', '实体小生意', '平台任务', '远程工作']
const PROJECT_PLATFORMS = ['X', 'Telegram', 'YouTube', '小红书', '抖音', 'B站', '知乎', 'Hacker News', 'Product Hunt', 'GitHub', 'Reddit', '微博', '即刻']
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
