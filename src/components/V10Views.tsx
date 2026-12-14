// v0.10 借鉴头部站前端视图：周刊 Top 10、作者时间线、用户投稿、原帖嵌入。
import { useState } from 'react'
import { ArrowUpRight, BadgeCheck, BookOpen, CalendarDays, ExternalLink, Inbox, ShieldCheck, Sparkles, Trash2, UserRound } from 'lucide-react'
import type { Opportunity } from '../data'
import { authorTimeline, projectEvidence, weeklyTop10 } from '../evidence'
import { bandName, channelName, evidenceName, outcomeName, pcatName, useLang } from '../i18n'
import type { Submission } from '../submissions'

export function EvidenceBadge({ item }: { item: Opportunity }) {
  const { lang } = useLang()
  if (item.kind !== 'project') return null
  const ev = projectEvidence(item, lang)
  return <span className={`evidence-badge evidence-${ev.tier}`} title={`${ev.tierNote}${lang === 'en' ? '; ' : '；'}${ev.bandNote}`}>
    {ev.tier === 'verified' && <BadgeCheck size={12} />}
    {evidenceName(ev.tier, lang)}{ev.band !== 'unknown' ? ` · ${bandName(ev.band, lang)}` : ''}
  </span>
}

export function WeeklyView({ items, onOpen, onAuthor }: {
  items: Opportunity[]
  onOpen: (item: Opportunity) => void
  onAuthor: (author: string) => void
}) {
  const { lang, t, fmtDate } = useLang()
  const top = weeklyTop10(items)
  return <div className="editorial-page weekly-page">
    <div className="eyebrow"><BookOpen size={15} />{t('weekly.eyebrow')}</div>
    <h1>{t('weekly.title1')}<span>{t('weekly.title2')}</span></h1>
    <p className="editorial-intro">{t('weekly.intro').split('weekly.html')[0]}<a href="./weekly.html">weekly.html</a>{t('weekly.intro').split('weekly.html')[1] ?? ''}</p>
    <ol className="weekly-list">
      {top.map((item, index) => {
        const ev = projectEvidence(item, lang)
        const note = item.detail?.credibilityNote
        return <li key={item.id} className="weekly-entry">
          <span className="weekly-rank">{index + 1}</span>
          <div>
            <button className="weekly-title" onClick={() => onOpen(item)}>{item.title}</button>
            <p className="weekly-meta">
              {item.projectPlatform || item.platform} · <button className="text-button author-link" onClick={() => item.author && onAuthor(item.author)}>{item.author}</button>
              {' · '}{item.publishedAt ? fmtDate(item.publishedAt) : t('weekly.noDate')}
              {' · '}<EvidenceBadge item={item} />
              {ev.outcome && <span className="outcome-tag">{outcomeName(ev.outcome, lang)}</span>}
              {ev.channels.length > 0 && <span>{t('weekly.channels', { channels: ev.channels.map(channel => channelName(channel, lang)).join(lang === 'en' ? ', ' : '、') })}</span>}
            </p>
            <p>{item.detail?.oneLiner || item.descriptionExcerpt || item.description}</p>
            {note && <p className="credibility-note"><ShieldCheck size={14} /><span>{note.trust} {note.doubt}</span></p>}
            <p className="weekly-claim">{t('weekly.claim', { revenue: item.revenue })}</p>
            <p className="weekly-links">
              {item.source && <a href={item.source.url} target="_blank" rel="noopener noreferrer">{t('weekly.viewOriginal', { author: item.author ?? '' })}<ExternalLink size={13} /></a>}
              <button className="text-button" onClick={() => onOpen(item)}>{t('weekly.viewDetail')}<ArrowUpRight size={13} /></button>
            </p>
          </div>
        </li>
      })}
    </ol>
    {top.length === 0 && <p className="empty-state">{t('weekly.empty')}</p>}
  </div>
}

export function AuthorView({ items, author, onOpen, onClose }: {
  items: Opportunity[]
  author: string
  onOpen: (item: Opportunity) => void
  onClose: () => void
}) {
  const { lang, t, fmtDate } = useLang()
  const timeline = authorTimeline(items, author)
  return <section className="author-panel" aria-label={t('author.aria', { author: timeline.author })}>
    <div className="author-panel-head">
      <span className="author-avatar"><UserRound size={20} /></span>
      <div>
        <h2>{timeline.author}</h2>
        <p>{t('author.meta', { count: timeline.items.length, platforms: timeline.platforms.join(lang === 'en' ? ', ' : '、') || '—' })}
          {timeline.latestAt ? t('author.latest', { date: fmtDate(timeline.latestAt) }) : t('author.noDate')}
          {timeline.active && <span className="active-tag">{t('author.active')}</span>}
        </p>
        <p className="author-note">{t('author.note')}</p>
      </div>
      <button className="secondary-button" onClick={onClose}>{t('author.close')}</button>
    </div>
    <ol className="author-timeline">
      {timeline.items.map(item => {
        const ev = projectEvidence(item, lang)
        return <li key={item.id}>
          <span className="timeline-date"><CalendarDays size={13} />{item.publishedAt ? fmtDate(item.publishedAt) : t('weekly.noDate')}</span>
          <div>
            <button className="weekly-title" onClick={() => onOpen(item)}>{item.title}</button>
            <p className="weekly-meta">{item.projectPlatform || item.platform} · {pcatName(item.projectCategory || '', lang)} · <EvidenceBadge item={item} />
              {ev.outcome && <span className="outcome-tag">{outcomeName(ev.outcome, lang)}</span>}</p>
            <p className="weekly-claim">{t('weekly.claim', { revenue: item.revenue })}</p>
          </div>
        </li>
      })}
    </ol>
    {timeline.items.length === 0 && <p>{t('author.empty')}</p>}
  </section>
}

export function SubmissionPanel({ submissions, onSubmit, onRemove, onExport }: {
  submissions: Submission[]
  onSubmit: (url: string, title: string, note: string) => Promise<void>
  onRemove: (id: string) => void
  onExport: () => void
}) {
  const [url, setUrl] = useState('')
  const [title, setTitle] = useState('')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const { t } = useLang()
  return <section className="submission-panel" aria-label={t('submission.aria')}>
    <h3><Inbox size={16} />{t('submission.title')}</h3>
    <p>{t('submission.intro')}</p>
    <form onSubmit={event => {
      event.preventDefault()
      setBusy(true)
      void onSubmit(url, title, note).then(() => { setUrl(''); setTitle(''); setNote('') }).finally(() => setBusy(false))
    }}>
      <input type="url" aria-label={t('submission.urlAria')} placeholder={t('submission.urlPlaceholder')} value={url} onChange={event => setUrl(event.target.value)} required />
      <input type="text" aria-label={t('submission.titleAria')} placeholder={t('submission.titlePlaceholder')} maxLength={160} value={title} onChange={event => setTitle(event.target.value)} />
      <input type="text" aria-label={t('submission.noteAria')} placeholder={t('submission.notePlaceholder')} maxLength={500} value={note} onChange={event => setNote(event.target.value)} />
      <button className="primary-button" type="submit" disabled={busy}>{busy ? t('submission.checking') : t('submission.add')}</button>
    </form>
    {submissions.length > 0 && <>
      <div className="submission-head"><span>{t('submission.queue', { count: submissions.length })}</span>
        <button className="secondary-button" onClick={onExport}>{t('submission.export')}</button></div>
      <ul className="submission-list">
        {submissions.map(s => <li key={s.id}>
          <a href={s.url} target="_blank" rel="noopener noreferrer">{s.title || s.url}</a>
          <span>{s.platform}{s.author ? ` · ${s.author}` : ''} · {s.submittedAt.slice(0, 10)} · {t('submission.pending')}{s.oembed === 'ok' ? t('submission.oembedOk') : s.oembed === 'failed' ? t('submission.oembedFailed') : ''}</span>
          <button className="text-button" aria-label={t('submission.deleteAria', { title: s.title || s.url })} onClick={() => onRemove(s.id)}><Trash2 size={13} />{t('submission.delete')}</button>
        </li>)}
      </ul>
    </>}
  </section>
}

/** 原帖嵌入：默认无第三方脚本的原文卡；X 可选加载官方 widgets 嵌入。 */
export function OriginalPostEmbed({ item }: { item: Opportunity }) {
  const [loadX, setLoadX] = useState(false)
  const { lang, t, fmtDate } = useLang()
  if (!item.source) return null
  const platform = item.projectPlatform || item.platform
  const isX = platform === 'X' && /x\.com|twitter\.com/.test(item.source.url)
  const loadWidgets = () => {
    setLoadX(true)
    const w = window as unknown as { twttr?: { widgets?: { load: () => void } } }
    if (w.twttr?.widgets) { w.twttr.widgets.load(); return }
    const script = document.createElement('script')
    script.src = 'https://platform.twitter.com/widgets.js'
    script.async = true
    script.onload = () => w.twttr?.widgets?.load()
    document.body.appendChild(script)
  }
  return <section className="detail-section original-embed" aria-label={t('embed.aria')}>
    <h3><Sparkles size={16} />{t('embed.title')}</h3>
    {isX && loadX
      ? <blockquote className="twitter-tweet" data-lang={lang === 'en' ? 'en' : 'zh-cn'}>
          <p>{item.title} — {item.author}</p>
          <a href={item.source.url}>{t('embed.viewOnX')}</a>
        </blockquote>
      : <blockquote className={`original-card platform-${platform.toLowerCase().replace(/[^a-z]/g, '')}`}>
          <p className="original-card-head"><b>{platform}</b><span>{item.author || item.subtitle}</span>
            <span>{item.publishedAt ? fmtDate(item.publishedAt) : t('weekly.noDate')}</span></p>
          <p>{item.descriptionExcerpt || item.description || item.title}</p>
          <footer>
            <a href={item.source.url} target="_blank" rel="noopener noreferrer">{t('embed.viewOn', { platform })}<ExternalLink size={13} /></a>
            {isX && <button className="text-button" onClick={loadWidgets}>{t('embed.loadX')}</button>}
          </footer>
        </blockquote>}
    <p className="detail-note">{t('embed.note')}</p>
  </section>
}
