import { useEffect, useRef, useState } from 'react'
import { Check } from 'lucide-react'
import { FOLLOW_STATUSES, FOLLOW_STATUS_NAMES, MAX_NOTE_LENGTH } from '../tracking'
import type { FollowStatus, TrackingEntry } from '../tracking'

// Follow-up status + personal note for one saved opportunity. Notes are
// local-only personal data; saving is explicit so half-typed text is not
// persisted or exported by accident.
export default function TrackingControls({ title, entry, onChange }: {
  title: string
  entry: TrackingEntry
  onChange: (patch: Partial<TrackingEntry>) => void
}) {
  const [draft, setDraft] = useState(entry.note)
  const dirty = useRef(false)
  useEffect(() => { if (!dirty.current) setDraft(entry.note) }, [entry.note])
  const noteChanged = draft !== entry.note

  return <div className="tracking-controls">
    <label className="tracking-status"><span>跟进状态</span>
      <select aria-label={`${title}的跟进状态`} value={entry.status}
        onChange={event => onChange({ status: event.target.value as FollowStatus })}>
        {FOLLOW_STATUSES.map(status => <option key={status} value={status}>{FOLLOW_STATUS_NAMES[status]}</option>)}
      </select>
    </label>
    <label className="tracking-note"><span>我的备注（仅存本地，导出文件会包含）</span>
      <textarea
        aria-label={`${title}的备注`} rows={2} maxLength={MAX_NOTE_LENGTH}
        placeholder="如：已核验收款方式；等作品集补齐后申请；联系人/截止日期…"
        value={draft}
        onChange={event => { dirty.current = true; setDraft(event.target.value) }}
      />
    </label>
    <label className="tracking-deadline"><span>截止日期（到期提醒徽标）</span>
      <input type="date" aria-label={`${title}的截止日期`} value={entry.deadline || ''}
        onChange={event => onChange({ deadline: event.target.value || null })} />
    </label>
    {noteChanged && <button className="secondary-button tracking-save"
      onClick={() => { dirty.current = false; onChange({ note: draft.slice(0, MAX_NOTE_LENGTH) }) }}>
      <Check size={14} />保存备注
    </button>}
  </div>
}
