import { ArrowRight, Bookmark, ListChecks, Target } from 'lucide-react'
import type { Opportunity } from '../data'
import type { Profile } from '../match'
import { FOLLOW_STATUSES, FOLLOW_STATUS_NAMES, buildWeeklyReport, entryFor, nextStepIndex, stepProgress } from '../tracking'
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
  const active = savedItems.filter(item => entryFor(tracking, item.id).status !== 'dropped')
  function exportWeeklyReport() {
    const blob = new Blob([buildWeeklyReport(savedItems, tracking)], { type: 'text/markdown' })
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
    <div className="eyebrow"><Target size={15} />我的行动</div>
    <h1>从看机会，<br />到<span>真正走出第一步。</span></h1>
    <p className="editorial-intro">先填画像看清哪些机会更适合你，再把收藏推进到准备、申请与沟通；每条机会的起步步骤都可以打卡。画像、状态、备注与进度只保存在当前浏览器。</p>

    <ProfileForm profile={profile} onChange={onProfileChange} onClear={onClearProfile} />

    <section className="action-overview" aria-label="跟进总览">
      <div className="profile-form-head">
        <h2><ListChecks size={19} />跟进总览</h2>
        <span className="action-overview-actions">
          <button className="text-button" onClick={exportWeeklyReport} disabled={!savedItems.length}>导出跟进周报（含备注）</button>
          <button className="text-button" onClick={onSaved}>去我的收藏管理<ArrowRight size={14} /></button>
        </span>
      </div>
      <div className="status-counts">
        {counts.map(({ status, count }) => <div key={status} className={`status-count status-${status}`}>
          <b>{count}</b><span>{FOLLOW_STATUS_NAMES[status]}</span>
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
              <span className={`status-pill follow-${entry.status}`}>{FOLLOW_STATUS_NAMES[entry.status]}</span>
              <p>{next >= 0 ? `下一步：${item.steps[next]}` : '起步步骤已全部打卡，记得复盘真实成本与回款。'}</p>
            </div>
            <div className="action-progress" aria-label={`起步进度 ${progress.done}/${progress.total}`}>
              <span>{progress.done}/{progress.total} 步</span>
              <div className="progress-bar"><span style={{ width: `${progress.percent}%` }} /></div>
            </div>
          </article>
        })}
      </div> : <div className="empty-state compact">
        <span><Bookmark size={26} /></span>
        <h3>还没有正在跟进的机会</h3>
        <p>在发现页收藏感兴趣的机会，或打开详情勾选第一步，这里就会出现你的行动清单。</p>
        <button className="primary-button" onClick={onExplore}>去发现项目<ArrowRight size={16} /></button>
      </div>}
    </section>

    <Calculator />
  </div>
}
