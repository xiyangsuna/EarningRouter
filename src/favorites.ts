// Favorites export/import: pure helpers so they are unit-testable without a DOM.
//
// v1 files contain only opportunity ids. v2 files also carry the user's own
// follow-up status, notes and step progress — still local-only data, but the
// export note must warn that the file contains personal notes. Import accepts
// every historical shape (bare id array, v1 object, v2 object, bare entry
// array) and validates each entry field by field; nothing in the file is
// trusted beyond sanitized ids/status/notes/progress.
import { entryFor, sanitizeTrackingEntry } from './tracking.ts'
import { codedError, translate } from './i18n.ts'
import type { UiLang } from './i18n.ts'
import type { TrackingMap } from './tracking.ts'

export const FAVORITE_ID_PATTERN = /^[a-z0-9-]{1,100}$/
export const MAX_FAVORITES = 500
export const MAX_IMPORT_BYTES = 1000000

export function serializeFavorites(favorites: string[], lang: UiLang = 'zh'): string {
  const ids = [...new Set(favorites.filter(id => FAVORITE_ID_PATTERN.test(id)))].slice(0, MAX_FAVORITES)
  return JSON.stringify({
    app: 'EarningRouter', kind: 'favorites', version: 1,
    exportedAt: new Date().toISOString(), favorites: ids,
    note: translate(lang, 'export.favoritesNote'),
  }, null, 2)
}

export function serializeExport(favorites: string[], tracking: TrackingMap, lang: UiLang = 'zh'): string {
  const ids = [...new Set(favorites.filter(id => FAVORITE_ID_PATTERN.test(id)))].slice(0, MAX_FAVORITES)
  return JSON.stringify({
    app: 'EarningRouter', kind: 'favorites', version: 2,
    exportedAt: new Date().toISOString(),
    favorites: ids.map(id => {
      const entry = entryFor(tracking, id)
      return { id, status: entry.status, note: entry.note, stepsDone: entry.stepsDone, deadline: entry.deadline }
    }),
    note: translate(lang, 'export.favoritesTrackingNote'),
  }, null, 2)
}

export type ImportResult = { ids: string[]; tracking: TrackingMap; hasTracking: boolean }

export function parseImport(text: string): ImportResult {
  if (typeof text !== 'string' || text.length > MAX_IMPORT_BYTES) {
    throw codedError('error.fileTooBig1mb')
  }
  let value: unknown
  try { value = JSON.parse(text) } catch { throw codedError('error.fileNotJson') }
  const list = Array.isArray(value)
    ? value
    : (value as { favorites?: unknown } | null)?.favorites
  if (!Array.isArray(list)) throw codedError('error.fileNoFavorites')
  const ids: string[] = []
  const seen = new Set<string>()
  const tracking: TrackingMap = {}
  let hasTracking = false
  for (const entry of list.slice(0, MAX_FAVORITES * 2)) {
    let id: unknown
    let rawEntry: unknown = null
    if (typeof entry === 'string') id = entry
    else if (entry && typeof entry === 'object') {
      id = (entry as { id?: unknown }).id
      rawEntry = entry
    }
    if (typeof id !== 'string' || !FAVORITE_ID_PATTERN.test(id) || seen.has(id)) continue
    seen.add(id)
    ids.push(id)
    if (rawEntry) {
      const clean = sanitizeTrackingEntry(rawEntry)
      if (clean) { tracking[id] = clean; hasTracking = true }
    }
    if (ids.length >= MAX_FAVORITES) break
  }
  if (!ids.length) throw codedError('error.fileNoValidIds')
  return { ids, tracking, hasTracking }
}

export function parseFavorites(text: string): string[] {
  return parseImport(text).ids
}
