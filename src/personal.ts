// 全部个人数据导出/导入（纯逻辑）：画像、预设、收藏、跟进、导入信号、
// 隐藏列表、最近搜索。全部只存浏览器 localStorage；导出文件含个人备注，
// UI 必须警告妥善保管。导入逐字段校验，不信任文件内容。
import { parseImport, serializeExport } from './favorites.ts'
import { codedError, translate } from './i18n.ts'
import type { UiLang } from './i18n.ts'
import { parseProfile } from './match.ts'
import type { Profile } from './match.ts'
import { parsePresets } from './filters.ts'
import type { FilterPreset } from './filters.ts'
import { parseImportedSignals } from './signals.ts'
import type { ImportedSignal } from './signals.ts'
import { parseRecentSearches } from './insights.ts'
import type { TrackingMap } from './tracking.ts'

export type PersonalData = {
  profile: Profile
  presets: FilterPreset[]
  favorites: string[]
  tracking: TrackingMap
  importedSignals: ImportedSignal[]
  hidden: string[]
  recentSearches: string[]
}

export const PERSONAL_KEYS = [
  'earningrouter-favorites-v1',
  'earningrouter-profile-v1',
  'earningrouter-tracking-v1',
  'earningrouter-presets-v1',
  'earningrouter-compare-v1',
  'earningrouter-theme-v1',
  'earningrouter-recent-search-v1',
  'earningrouter-last-visit-v1',
  'earningrouter-hidden-v1',
  'earningrouter-imported-signals-v1',
] as const

const ID_PATTERN = /^[a-z0-9-]{1,100}$/
const parseIds = (value: unknown): string[] => Array.isArray(value)
  ? [...new Set(value.filter((id): id is string => typeof id === 'string' && ID_PATTERN.test(id)))].slice(0, 500)
  : []

export function serializePersonalData(data: PersonalData, lang: UiLang = 'zh'): string {
  return JSON.stringify({
    app: 'EarningRouter', kind: 'personal-data', version: 3,
    exportedAt: new Date().toISOString(),
    profile: data.profile,
    presets: data.presets,
    // Reuse the v2 favorites shape (ids + follow-up + notes + deadline).
    favoritesExport: JSON.parse(serializeExport(data.favorites, data.tracking)),
    importedSignals: data.importedSignals,
    hidden: data.hidden,
    recentSearches: data.recentSearches,
    note: translate(lang, 'export.personalNote'),
  }, null, 2)
}

export function parsePersonalData(text: string): PersonalData {
  if (typeof text !== 'string' || text.length > 2000000) throw codedError('error.fileTooBig2mb')
  let value: unknown
  try { value = JSON.parse(text) } catch { throw codedError('error.fileNotJson') }
  if (!value || typeof value !== 'object') throw codedError('error.fileInvalid')
  const raw = value as Record<string, unknown>
  if (raw.kind !== 'personal-data') throw codedError('error.fileNotPersonal')
  const favoritesPart = raw.favoritesExport
    ? parseImport(JSON.stringify(raw.favoritesExport))
    : { ids: [], tracking: {} as TrackingMap, hasTracking: false }
  return {
    profile: parseProfile(raw.profile),
    presets: parsePresets(raw.presets),
    favorites: favoritesPart.ids,
    tracking: favoritesPart.tracking,
    importedSignals: parseImportedSignals(raw.importedSignals),
    hidden: parseIds(raw.hidden),
    recentSearches: parseRecentSearches(raw.recentSearches),
  }
}

export function parseHidden(value: unknown): string[] {
  return parseIds(value)
}
