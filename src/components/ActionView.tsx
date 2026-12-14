import { ArrowRight, Bookmark, ListChecks, Target } from 'lucide-react'
import type { Opportunity } from '../data'
import type { Profile } from '../match'
import { FOLLOW_STATUSES, buildWeeklyReport, entryFor, nextStepIndex, stepProgress } from '../tracking'
import { followStatusName, useLang } from '../i18n'
import type { TrackingMap } from '../tracking'
import Calculator from './Calculator'
import ProfileForm from './ProfileForm'

// 「我的行动」: profile, follow-up overview and the break-even estimator —
// the path from browsing opportunities to actually doing the next step.
export default function ActionView({ profile, onProfileChange, onClearProfile, savedItems, tracking, onOpen, onExplore, onSaved }: {
  profile: Profile
  onProfileChange: (profile: Profile) => void
  onClearProfile: () => void
  savedItems: Opportunity[]
  tracking: TrackingMap
  onOpen: (item: Opportunity) => void
  onExplore: () => void
  onSaved: () => void
}) {
  const { lang, t } = useLang()
  const active = savedItems.filter(item => entryFor(tracking, item.id).status !== 'dropped')
  function exportWeeklyReport() {
    const blob = new Blob([buildWeeklyReport(savedItems, tracking, new Date(), lang)], { type: 'text/markdown' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url; link.download = 'earningrouter-weekly-report.md'; link.click()
    URL.revokeObjectURL(url)
  }
  const counts = FOLLOW_STATUSES.map(status => ({
    status,
    count: savedItems.filter(item => entryFor(tracking, item.id).status === status).length,
  }))

  return <div className="action-page">
    <div className="eyebrow"><Target size={15} />{t('action.eyebrow')}</div>
    <h1>{t('action.title1')}<br />{t('action.title2')}<span>{t('action.title3')}</span></h1>
    <p className="editorial-intro">{t('action.intro')}</p>

    <ProfileForm profile={profile} onChange={onProfileChange} onClear={onClearProfile} />

    <section className="action-overview" aria-label={t('action.overview')}>
      <div className="profile-form-head">
        <h2><ListChecks size={19} />{t('action.overview')}</h2>
        <span className="action-overview-actions">
          <button className="text-button" onClick={exportWeeklyReport} disabled={!savedItems.length}>{t('action.exportReport')}</button>
          <button className="text-button" onClick={onSaved}>{t('action.toSaved')}<ArrowRight size={14} /></button>
        </span>
      </div>
      <div className="status-counts">
        {counts.map(({ status, count }) => <div key={status} className={`status-count status-${status}`}>
          <b>{count}</b><span>{followStatusName(status, lang)}</span>
        </div>)}
      </div>
      {active.length ? <div className="action-list">
        {active.map(item => {
          const entry = entryFor(tracking, item.id)
          const progress = stepProgress(entry, item.steps.length)
          const next = nextStepIndex(entry, item.steps.length)
          return <article className="action-row" key={item.id}>
            <div className="action-row-main">
              <button className="action-row-title" onClick={() => onOpen(item)}>{item.title}</button>
              <span className={`status-pill follow-${entry.status}`}>{followStatusName(entry.status, lang)}</span>
              <p>{next >= 0 ? t('action.nextStep', { step: item.steps[next] }) : t('action.allDone')}</p>
            </div>
            <div className="action-progress" aria-label={t('action.progressAria', { done: progress.done, total: progress.total })}>
              <span>{t('action.stepsUnit', { done: progress.done, total: progress.total })}</span>
              <div className="progress-bar"><span style={{ width: `${progress.percent}%` }} /></div>
            </div>
          </article>
        })}
      </div> : <div className="empty-state compact">
        <span><Bookmark size={26} /></span>
        <h3>{t('action.emptyTitle')}</h3>
        <p>{t('action.emptyText')}</p>
        <button className="primary-button" onClick={onExplore}>{t('action.exploreCta')}<ArrowRight size={16} /></button>
      </div>}
    </section>

    <Calculator />
  </div>
}
