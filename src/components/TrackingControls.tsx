import { useEffect, useRef, useState } from 'react'
import { Check } from 'lucide-react'
import { FOLLOW_STATUSES, MAX_NOTE_LENGTH } from '../tracking'
import { followStatusName, useLang } from '../i18n'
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
  const { lang, t } = useLang()

  return <div className="tracking-controls">
    <label className="tracking-status"><span>{t('tracking.status')}</span>
      <select aria-label={t('tracking.statusAria', { title })} value={entry.status}
        onChange={event => onChange({ status: event.target.value as FollowStatus })}>
        {FOLLOW_STATUSES.map(status => <option key={status} value={status}>{followStatusName(status, lang)}</option>)}
      </select>
    </label>
    <label className="tracking-note"><span>{t('tracking.note')}</span>
      <textarea
        aria-label={t('tracking.noteAria', { title })} rows={2} maxLength={MAX_NOTE_LENGTH}
        placeholder={t('tracking.notePlaceholder')}
        value={draft}
        onChange={event => { dirty.current = true; setDraft(event.target.value) }}
      />
    </label>
    <label className="tracking-deadline"><span>{t('tracking.deadline')}</span>
      <input type="date" aria-label={t('tracking.deadlineAria', { title })} value={entry.deadline || ''}
        onChange={event => onChange({ deadline: event.target.value || null })} />
    </label>
    {noteChanged && <button className="secondary-button tracking-save"
      onClick={() => { dirty.current = false; onChange({ note: draft.slice(0, MAX_NOTE_LENGTH) }) }}>
      <Check size={14} />{t('tracking.saveNote')}
    </button>}
  </div>
}
