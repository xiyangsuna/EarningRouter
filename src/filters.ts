// Filter state <-> URL query encoding + named presets (pure, unit-testable).
//
// Design: filters live in the query string (?kind=job&cat=freelance&q=设计),
// the open detail keeps using the hash (#project/<id>), so a shared link can
// carry both: /?kind=job#project/remoteok-abc. Decoding validates every
// parameter against an allow-list; anything unknown falls back to defaults
// instead of breaking the page. Shared links contain filters only — never
// profile, favorites or notes.

export type FilterView = 'explore' | 'saved' | 'guide' | 'sources' | 'action'
export type FilterKind = 'platform' | 'job' | 'reference'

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
}

export const defaultFilters: FilterState = {
  view: 'explore', kind: 'platform', category: 'all', mode: 'all',
  budget: 'all', region: 'all', difficulty: 'all', source: 'all',
  query: '', sort: 'featured', hideStale: false, status: 'all',
}

// Keep in sync with src/data.ts (a unit test cross-checks the category ids).
export const FILTER_CATEGORIES = ['freelance', 'digital', 'commerce', 'content', 'local', 'retail', 'rental', 'tasks']
const VIEWS: FilterView[] = ['explore', 'saved', 'guide', 'sources', 'action']
const KINDS: FilterKind[] = ['platform', 'job', 'reference']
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
    kind: pick(params.get('kind'), KINDS, 'platform') as FilterKind,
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
    kind: pick(text('kind'), KINDS, 'platform') as FilterKind,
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
