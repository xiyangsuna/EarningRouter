// v0.10 借鉴头部站前端视图：周刊 Top 10、作者时间线、用户投稿、原帖嵌入。
import { useState } from 'react'
import { ArrowUpRight, BadgeCheck, BookOpen, CalendarDays, ExternalLink, Inbox, ShieldCheck, Sparkles, Trash2, UserRound } from 'lucide-react'
import type { Opportunity } from '../data'
import { BAND_NAMES, EVIDENCE_NAMES, OUTCOME_NAMES, authorTimeline, projectEvidence, weeklyTop10 } from '../evidence'
import { formatDate } from '../format'
import type { Submission } from '../submissions'

export function EvidenceBadge({ item }: { item: Opportunity }) {
  if (item.kind !== 'project') return null
  const ev = projectEvidence(item)
  return <span className={`evidence-badge evidence-${ev.tier}`} title={`${ev.tierNote}；${ev.bandNote}`}>
    {ev.tier === 'verified' && <BadgeCheck size={12} />}
    {EVIDENCE_NAMES[ev.tier]}{ev.band !== 'unknown' ? ` · ${BAND_NAMES[ev.band]}` : ''}
  </span>
}

export function WeeklyView({ items, onOpen, onAuthor }: {
  items: Opportunity[]
  onOpen: (item: Opportunity) => void
  onAuthor: (author: string) => void
}) {
  const top = weeklyTop10(items)
  return <div className="editorial-page weekly-page">
    <div className="eyebrow"><BookOpen size={15} />盈路周刊 · 学 ezindie 精选形态</div>
    <h1>本周搞钱帖子<span> Top 10</span></h1>
    <p className="editorial-intro">按新近度、收入证据强度与拆解完整度排序（同平台最多 2 条、同作者 1 条），含失败/零收入案例防幸存者偏差。每条给中文解读、编辑点评与原帖链接；收益口径逐条标注，非收益承诺。静态周刊页 <a href="./weekly.html">weekly.html</a> 与 RSS 同步更新。</p>
    <ol className="weekly-list">
      {top.map((item, index) => {
        const ev = projectEvidence(item)
        const note = item.detail?.credibilityNote
        return <li key={item.id} className="weekly-entry">
          <span className="weekly-rank">{index + 1}</span>
          <div>
            <button className="weekly-title" onClick={() => onOpen(item)}>{item.title}</button>
            <p className="weekly-meta">
              {item.projectPlatform || item.platform} · <button className="text-button author-link" onClick={() => item.author && onAuthor(item.author)}>{item.author}</button>
              {' · '}{item.publishedAt ? formatDate(item.publishedAt) : '日期未标注'}
              {' · '}<EvidenceBadge item={item} />
              {ev.outcome && <span className="outcome-tag">{OUTCOME_NAMES[ev.outcome]}</span>}
              {ev.channels.length > 0 && <span>渠道：{ev.channels.join('、')}</span>}
            </p>
            <p>{item.detail?.oneLiner || item.descriptionExcerpt || item.description}</p>
            {note && <p className="credibility-note"><ShieldCheck size={14} /><span>{note.trust} {note.doubt}</span></p>}
            <p className="weekly-claim">收益口径：{item.revenue}</p>
            <p className="weekly-links">
              {item.source && <a href={item.source.url} target="_blank" rel="noopener noreferrer">查看原帖（{item.author}）<ExternalLink size={13} /></a>}
              <button className="text-button" onClick={() => onOpen(item)}>盈路详情拆解<ArrowUpRight size={13} /></button>
            </p>
          </div>
        </li>
      })}
    </ol>
    {top.length === 0 && <p className="empty-state">本期暂无符合条件的搞钱帖子，数据加载后自动生成。</p>}
  </div>
}

export function AuthorView({ items, author, onOpen, onClose }: {
  items: Opportunity[]
  author: string
  onOpen: (item: Opportunity) => void
  onClose: () => void
}) {
  const timeline = authorTimeline(items, author)
  return <section className="author-panel" aria-label={`作者 ${timeline.author} 的项目时间线`}>
    <div className="author-panel-head">
      <span className="author-avatar"><UserRound size={20} /></span>
      <div>
        <h2>{timeline.author}</h2>
        <p>{timeline.items.length} 张项目卡 · {timeline.platforms.join('、') || '—'}
          {timeline.latestAt ? ` · 最近 ${formatDate(timeline.latestAt)}` : ' · 日期未标注'}
          {timeline.active && <span className="active-tag">持续更新中</span>}
        </p>
        <p className="author-note">单帖可造假，连续更新难造假：同一作者多帖串联看收入与方法的演变；同名频道/未标注作者按名称归组，需回原文核对是否为同一人。</p>
      </div>
      <button className="secondary-button" onClick={onClose}>关闭作者页</button>
    </div>
    <ol className="author-timeline">
      {timeline.items.map(item => {
        const ev = projectEvidence(item)
        return <li key={item.id}>
          <span className="timeline-date"><CalendarDays size={13} />{item.publishedAt ? formatDate(item.publishedAt) : '日期未标注'}</span>
          <div>
            <button className="weekly-title" onClick={() => onOpen(item)}>{item.title}</button>
            <p className="weekly-meta">{item.projectPlatform || item.platform} · {item.projectCategory} · <EvidenceBadge item={item} />
              {ev.outcome && <span className="outcome-tag">{OUTCOME_NAMES[ev.outcome]}</span>}</p>
            <p className="weekly-claim">收益口径：{item.revenue}</p>
          </div>
        </li>
      })}
    </ol>
    {timeline.items.length === 0 && <p>该作者暂无项目卡（数据加载中或名称不匹配）。</p>}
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
  return <section className="submission-panel" aria-label="投稿搞钱帖子">
    <h3><Inbox size={16} />投稿搞钱帖子</h3>
    <p>看到好帖子？粘贴 X / YouTube / 小红书 / 抖音 / B站 / 知乎等链接投稿。静态站无后端：投稿只存当前浏览器的待审队列，<b>不会自动发布</b>；导出投稿包后由站长逐条核验链接、作者与收益口径，审核通过才入精选项目卡。X/YouTube 会尝试公开 oEmbed 取作者与标题，失败只存链接。</p>
    <form onSubmit={event => {
      event.preventDefault()
      setBusy(true)
      void onSubmit(url, title, note).then(() => { setUrl(''); setTitle(''); setNote('') }).finally(() => setBusy(false))
    }}>
      <input type="url" aria-label="投稿链接" placeholder="粘贴帖子/视频链接（https://…）" value={url} onChange={event => setUrl(event.target.value)} required />
      <input type="text" aria-label="投稿标题" placeholder="标题（可选，oEmbed 能取到会自动填）" maxLength={160} value={title} onChange={event => setTitle(event.target.value)} />
      <input type="text" aria-label="投稿备注" placeholder="备注：为什么值得收录/收益口径（可选）" maxLength={500} value={note} onChange={event => setNote(event.target.value)} />
      <button className="primary-button" type="submit" disabled={busy}>{busy ? '校验中…' : '加入待审队列'}</button>
    </form>
    {submissions.length > 0 && <>
      <div className="submission-head"><span>待审队列 {submissions.length} 条（只存本地）</span>
        <button className="secondary-button" onClick={onExport}>导出投稿包（JSON+清单）</button></div>
      <ul className="submission-list">
        {submissions.map(s => <li key={s.id}>
          <a href={s.url} target="_blank" rel="noopener noreferrer">{s.title || s.url}</a>
          <span>{s.platform}{s.author ? ` · ${s.author}` : ''} · {s.submittedAt.slice(0, 10)} · 待审核{s.oembed === 'ok' ? ' · oEmbed 已取作者' : s.oembed === 'failed' ? ' · oEmbed 失败只存链接' : ''}</span>
          <button className="text-button" aria-label={`删除投稿${s.title || s.url}`} onClick={() => onRemove(s.id)}><Trash2 size={13} />删除</button>
        </li>)}
      </ul>
    </>}
  </section>
}

/** 原帖嵌入：默认无第三方脚本的原文卡；X 可选加载官方 widgets 嵌入。 */
export function OriginalPostEmbed({ item }: { item: Opportunity }) {
  const [loadX, setLoadX] = useState(false)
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
  return <section className="detail-section original-embed" aria-label="原帖">
    <h3><Sparkles size={16} />原帖</h3>
    {isX && loadX
      ? <blockquote className="twitter-tweet" data-lang="zh-cn">
          <p>{item.title} — {item.author}</p>
          <a href={item.source.url}>在 X 查看原帖</a>
        </blockquote>
      : <blockquote className={`original-card platform-${platform.toLowerCase().replace(/[^a-z]/g, '')}`}>
          <p className="original-card-head"><b>{platform}</b><span>{item.author || item.subtitle}</span>
            <span>{item.publishedAt ? formatDate(item.publishedAt) : '日期未标注'}</span></p>
          <p>{item.descriptionExcerpt || item.description || item.title}</p>
          <footer>
            <a href={item.source.url} target="_blank" rel="noopener noreferrer">在 {platform} 查看原文<ExternalLink size={13} /></a>
            {isX && <button className="text-button" onClick={loadWidgets}>加载 X 官方嵌入（第三方脚本）</button>}
          </footer>
        </blockquote>}
    <p className="detail-note">默认不加载第三方脚本；原帖是唯一一手来源，拆解与点评以原文为准。</p>
  </section>
}
