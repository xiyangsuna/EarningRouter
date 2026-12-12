// Favorites export/import: pure helpers so they are unit-testable without a DOM.
// Export contains only opportunity ids (no personal data); import validates
// every id and never trusts file contents beyond the id list.
export const FAVORITE_ID_PATTERN = /^[a-z0-9-]{1,100}$/
export const MAX_FAVORITES = 500

export function serializeFavorites(favorites: string[]): string {
  const ids = [...new Set(favorites.filter(id => FAVORITE_ID_PATTERN.test(id)))].slice(0, MAX_FAVORITES)
  return JSON.stringify({
    app: 'EarningRouter', kind: 'favorites', version: 1,
    exportedAt: new Date().toISOString(), favorites: ids,
    note: '仅含机会 id，不含个人数据；导入后仍需自行核验每条机会的资格与风险。',
  }, null, 2)
}

export function parseFavorites(text: string): string[] {
  let value: unknown
  try { value = JSON.parse(text) } catch { throw new Error('文件不是有效的 JSON') }
  const list = Array.isArray(value)
    ? value
    : (value as { favorites?: unknown } | null)?.favorites
  if (!Array.isArray(list)) throw new Error('文件中没有 favorites 列表')
  const ids = [...new Set(list.filter((id): id is string =>
    typeof id === 'string' && FAVORITE_ID_PATTERN.test(id)))]
  if (!ids.length) throw new Error('文件中没有有效的收藏 id')
  return ids.slice(0, MAX_FAVORITES)
}
