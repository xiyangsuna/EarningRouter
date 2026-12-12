// Follow-up tracking for saved opportunities (pure, unit-testable).
// Stored only in the browser's localStorage; export files therefore contain
// the user's own notes and must be labelled as such.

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
}

export type TrackingMap = Record<string, TrackingEntry>

export const TRACKING_ID_PATTERN = /^[a-z0-9-]{1,100}$/
export const MAX_TRACKING_ENTRIES = 500
export const MAX_NOTE_LENGTH = 500
export const MAX_STEPS = 12

export const defaultTrackingEntry = (): TrackingEntry => ({
  status: 'interested', note: '', stepsDone: [], updatedAt: null,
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
  return { status, note, stepsDone, updatedAt }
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
