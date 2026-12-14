// Follow-up tracking for saved opportunities (pure, unit-testable).
// Stored only in the browser's localStorage; export files therefore contain
// the user's own notes and must be labelled as such.

import { followStatusName, translate } from './i18n.ts'
import type { UiLang } from './i18n.ts'

export type FollowStatus = 'interested' | 'preparing' | 'applied' | 'talking' | 'dropped'

export const FOLLOW_STATUSES: FollowStatus[] = ['interested', 'preparing', 'applied', 'talking', 'dropped']
export const FOLLOW_STATUS_NAMES: Record<FollowStatus, string> = {
  interested: '感兴趣',
  preparing: '准备中',
  applied: '已申请',
  talking: '沟通中',
  dropped: '已放弃',
}

export type TrackingEntry = {
  status: FollowStatus
  note: string
  stepsDone: boolean[]
  updatedAt: string | null
  deadline: string | null // YYYY-MM-DD follow-up deadline, local only
}

export type TrackingMap = Record<string, TrackingEntry>

export const TRACKING_ID_PATTERN = /^[a-z0-9-]{1,100}$/
export const MAX_TRACKING_ENTRIES = 500
export const MAX_NOTE_LENGTH = 500
export const MAX_STEPS = 12

export const defaultTrackingEntry = (): TrackingEntry => ({
  status: 'interested', note: '', stepsDone: [], updatedAt: null, deadline: null,
})

// Validate one untrusted entry (localStorage / import file). Returns null
// when there is nothing usable; individual bad fields fall back to defaults
// instead of rejecting the whole entry.
export function sanitizeTrackingEntry(value: unknown): TrackingEntry | null {
  if (!value || typeof value !== 'object') return null
  const raw = value as Record<string, unknown>
  const status = FOLLOW_STATUSES.includes(raw.status as FollowStatus)
    ? raw.status as FollowStatus : 'interested'
  const note = typeof raw.note === 'string' ? raw.note.slice(0, MAX_NOTE_LENGTH) : ''
  const stepsDone = Array.isArray(raw.stepsDone)
    ? raw.stepsDone.slice(0, MAX_STEPS).map(step => step === true) : []
  const updatedAt = typeof raw.updatedAt === 'string' && Number.isFinite(Date.parse(raw.updatedAt))
    ? raw.updatedAt : null
  const deadline = typeof raw.deadline === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(raw.deadline)
    && Number.isFinite(Date.parse(raw.deadline)) ? raw.deadline : null
  return { status, note, stepsDone, updatedAt, deadline }
}

export function parseTracking(value: unknown): TrackingMap {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
  const result: TrackingMap = {}
  for (const [id, entry] of Object.entries(value as Record<string, unknown>)) {
    if (!TRACKING_ID_PATTERN.test(id)) continue
    const clean = sanitizeTrackingEntry(entry)
    if (clean) result[id] = clean
    if (Object.keys(result).length >= MAX_TRACKING_ENTRIES) break
  }
  return result
}

export function entryFor(tracking: TrackingMap, id: string): TrackingEntry {
  return tracking[id] ?? defaultTrackingEntry()
}

export function stepProgress(entry: TrackingEntry, totalSteps: number): { done: number; total: number; percent: number } {
  const total = Math.max(0, totalSteps)
  const done = entry.stepsDone.slice(0, total).filter(Boolean).length
  return { done, total, percent: total ? Math.round((done / total) * 100) : 0 }
}

// Index of the first unfinished step, or -1 when all done / no steps.
export function nextStepIndex(entry: TrackingEntry, totalSteps: number): number {
  for (let index = 0; index < totalSteps; index++) {
    if (!entry.stepsDone[index]) return index
  }
  return -1
}

export type ReportItem = { id: string; title: string; platform?: string; steps: string[]; source?: { url: string } }

/**
 * Weekly follow-up report as Markdown, generated locally from the user's
 * own tracking data. Contains personal notes — the UI must warn on export.
 */
export function buildWeeklyReport(items: ReportItem[], tracking: TrackingMap, date = new Date(), lang: UiLang = 'zh'): string {
  const lines: string[] = [
    translate(lang, 'report.title', { date: date.toISOString().slice(0, 10) }),
    '',
    translate(lang, 'report.intro'),
    '',
  ]
  if (!items.length) {
    lines.push(translate(lang, 'report.empty'), '')
    return lines.join('\n')
  }
  for (const status of FOLLOW_STATUSES) {
    const group = items.filter(item => entryFor(tracking, item.id).status === status)
    if (!group.length) continue
    lines.push(translate(lang, 'report.group', { status: followStatusName(status, lang), count: group.length }), '')
    for (const item of group) {
      const entry = entryFor(tracking, item.id)
      const progress = stepProgress(entry, item.steps.length)
      const next = nextStepIndex(entry, item.steps.length)
      lines.push(`### ${item.title}${item.platform ? ` · ${item.platform}` : ''}`)
      lines.push(translate(lang, 'report.progress', { done: progress.done, total: progress.total }))
      lines.push(translate(lang, 'report.next', { step: next >= 0 ? item.steps[next] : translate(lang, 'report.allDone') }))
      if (entry.deadline) lines.push(translate(lang, 'report.deadline', {
        date: entry.deadline,
        suffix: deadlineState(entry.deadline) === 'overdue'
          ? translate(lang, 'report.overdue')
          : deadlineState(entry.deadline) === 'due-soon' ? translate(lang, 'report.dueSoon') : '',
      }))
      if (entry.note) lines.push(translate(lang, 'report.note', { note: entry.note }))
      if (item.source?.url) lines.push(translate(lang, 'report.source', { url: item.source.url }))
      lines.push('')
    }
  }
  return lines.join('\n')
}

/** Deadline urgency for badges: overdue / due within 3 days / later / none. */
export function deadlineState(deadline: string | null, now = new Date()): 'overdue' | 'due-soon' | 'later' | null {
  if (!deadline) return null
  const target = Date.parse(`${deadline}T23:59:59`)
  if (!Number.isFinite(target)) return null
  const diff = target - now.getTime()
  if (diff < 0) return 'overdue'
  if (diff <= 3 * 86400000) return 'due-soon'
  return 'later'
}
