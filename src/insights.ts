// Pure UI insight helpers (no DOM, unit-testable): skill synonyms,
// similar opportunities, hot skills, search highlighting, recent searches.

const SYNONYMS: Record<string, string> = {
  reactjs: 'React', 'react.js': 'React', react: 'React',
  vuejs: 'Vue', 'vue.js': 'Vue', vue3: 'Vue', vue: 'Vue',
  nodejs: 'Node', 'node.js': 'Node', node: 'Node',
  golang: 'Go', k8s: 'Docker', kubernetes: 'Docker',
  postgres: 'SQL', postgresql: 'SQL', mysql: 'SQL',
  'machine learning': '机器学习', 'deep learning': '机器学习',
  'data analyst': '数据分析', 'data analysis': '数据分析',
  'product manager': '产品经理', 'product management': '产品经理',
  'graphic design': '平面设计', 'visual design': '平面设计',
  'ux design': 'UI/UX 设计', 'ui design': 'UI/UX 设计', 'product design': 'UI/UX 设计',
  'video editor': '视频剪辑', 'video editing': '视频剪辑',
  copywriting: '内容写作', 'content writing': '内容写作',
  'customer support': '客户服务', 'customer service': '客户服务',
  'software engineer': '编程', 'software developer': '编程',
  frontend: '编程', 'front-end': '编程', backend: '编程', 'back-end': '编程',
  'full stack': '编程', 'full-stack': '编程', 前端: '编程', 后端: '编程', 全栈: '编程',
  seo: '市场营销', marketing: '市场营销',
  客服: '客户服务', 文案: '内容写作', 剪辑: '视频剪辑',
}

/** Canonical form of a skill label (ReactJS -> React, 前端 -> 编程). */
export function canonicalSkill(skill: string): string {
  const key = skill.trim().toLowerCase()
  return SYNONYMS[key] ?? skill.trim()
}

export type InsightItem = {
  id: string
  category: string
  skills: string[]
  availability?: string
  kind?: string
}

/** Similar opportunities: shared canonical skills first, then category. */
export function similarItems<T extends InsightItem>(item: T, pool: T[], limit = 4): T[] {
  const mine = new Set(item.skills.map(skill => canonicalSkill(skill).toLowerCase()))
  return pool
    .filter(candidate => candidate.id !== item.id && candidate.availability !== 'expired')
    .map(candidate => {
      const shared = candidate.skills.filter(skill => mine.has(canonicalSkill(skill).toLowerCase())).length
      const score = shared * 10 + (candidate.category === item.category ? 3 : 0) + (candidate.kind === item.kind ? 1 : 0)
      return { candidate, score }
    })
    .filter(entry => entry.score >= 3)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map(entry => entry.candidate)
}

/** Most frequent canonical skills across items, for quick-filter chips. */
export function hotSkills(items: InsightItem[], limit = 8): { skill: string; count: number }[] {
  const counts = new Map<string, number>()
  for (const item of items) {
    for (const skill of new Set(item.skills.map(canonicalSkill))) {
      if (skill) counts.set(skill, (counts.get(skill) ?? 0) + 1)
    }
  }
  return [...counts.entries()]
    .map(([skill, count]) => ({ skill, count }))
    .sort((a, b) => b.count - a.count || a.skill.localeCompare(b.skill))
    .slice(0, limit)
}

/** Split text into highlighted / plain segments for a search query. */
export function highlightParts(text: string, query: string): { text: string; hit: boolean }[] {
  const needle = query.trim()
  if (!needle) return [{ text, hit: false }]
  const lower = text.toLocaleLowerCase()
  const target = needle.toLocaleLowerCase()
  const parts: { text: string; hit: boolean }[] = []
  let index = 0
  while (index < text.length) {
    const found = lower.indexOf(target, index)
    if (found === -1) { parts.push({ text: text.slice(index), hit: false }); break }
    if (found > index) parts.push({ text: text.slice(index, found), hit: false })
    parts.push({ text: text.slice(found, found + needle.length), hit: true })
    index = found + needle.length
  }
  return parts.filter(part => part.text)
}

export const MAX_RECENT_SEARCHES = 8

/** Parse recent searches from localStorage JSON. Never throws. */
export function parseRecentSearches(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  const seen = new Set<string>()
  const result: string[] = []
  for (const entry of value) {
    if (typeof entry !== 'string') continue
    const term = entry.trim().slice(0, 60)
    if (!term || seen.has(term.toLowerCase())) continue
    seen.add(term.toLowerCase())
    result.push(term)
    if (result.length >= MAX_RECENT_SEARCHES) break
  }
  return result
}

/** Add a term to the front of recent searches (deduped, capped). */
export function pushRecentSearch(current: string[], term: string): string[] {
  const clean = term.trim().slice(0, 60)
  if (clean.length < 2) return current
  return [clean, ...current.filter(entry => entry.toLowerCase() !== clean.toLowerCase())]
    .slice(0, MAX_RECENT_SEARCHES)
}
