// v0.13 热点视图：Top 热点榜 + 实时流，数据来自 ./hot.json（后端每
// 10 分钟由 GitHub Actions 生成）。读取失败时用已加载 catalog 条目
// 本地打分兜底并明确标注；首页紧凑热点条（HotStrip）失败则隐藏，
// 不拖慢首屏、不用兜底冒充实时热点。
import { useEffect, useMemo, useState } from 'react'
import { ArrowRight, ArrowUpRight, ExternalLink, Flame, Info, Radio, RefreshCw } from 'lucide-react'
import type { Opportunity } from '../data'
import { calibrateHotTop, fallbackHot, hotClockTime, relativeHotTime } from '../hot'
import { evidenceName, hotKindName, sourceStatusName, useLang } from '../i18n'
import type { HotItem, HotPayload } from '../hot'
import SummaryCard from './SummaryCard'

export type HotLoadStatus = 'loading' | 'ready' | 'failed'

function useNowTick(): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 60_000)
    return () => window.clearInterval(timer)
  }, [])
  return now
}

function EvidenceChip({ evidence }: { evidence: string }) {
  const { lang, t } = useLang()
  if (!evidence) return null
  const known = ['verified', 'author-claimed', 'unverified'].includes(evidence)
  return <span
    className={`evidence-badge evidence-${known ? evidence : 'unverified'}`}
    title={known ? t('hot.evidenceTitle') : t('hot.evidenceBackend')}
  >{known ? evidenceName(evidence, lang) : evidence}</span>
}

/** 标题点击：id 能匹配站内条目开详情，否则新窗口跳原文。 */
function HotTitle({ item, matched, onOpen, className }: {
  item: HotItem
  matched: Opportunity | undefined
  onOpen: (item: Opportunity) => void
  className: string
}) {
  if (matched) return <button className={className} onClick={() => onOpen(matched)}>{item.title}</button>
  if (item.url) return <a className={className} href={item.url} target="_blank" rel="noopener noreferrer">{item.title}</a>
  return <span className={className}>{item.title}</span>
}

function HotMeta({ item, now }: { item: HotItem; now: number }) {
  const { lang, fmtDate } = useLang()
  return <p className="hot-meta">
    {item.platform && <span className="hot-platform">{item.platform}</span>}
    {item.kind && <span>{hotKindName(item.kind, lang)}</span>}
    {item.author && <span>{item.author}</span>}
    <span title={item.publishedAt ? fmtDate(item.publishedAt) : undefined}>{relativeHotTime(item.publishedAt, now, lang)}</span>
    <EvidenceChip evidence={item.evidence} />
    {item.moneyKeywords.slice(0, 4).map(keyword => <span key={keyword} className="hot-keyword">{keyword}</span>)}
  </p>
}

function HotLinks({ item, matched, onOpen }: {
  item: HotItem
  matched: Opportunity | undefined
  onOpen: (item: Opportunity) => void
}) {
  const { t } = useLang()
  if (!item.url && !matched) return null
  return <p className="hot-links">
    {item.url && <a href={item.url} target="_blank" rel="noopener noreferrer">{t('hot.viewOriginal')}<ExternalLink size={13} /></a>}
    {matched && <button className="text-button" onClick={() => onOpen(matched)}>{t('hot.viewDetail')}<ArrowUpRight size={13} /></button>}
  </p>
}

function ScoreBadge({ score }: { score: number }) {
  const { t } = useLang()
  const clamped = Math.min(100, Math.max(0, score))
  return <span className="hot-score" title={t('hot.scoreTitle')}>
    <b>{Math.round(clamped)}</b>
    <span className="hot-score-bar" aria-hidden="true"><span style={{ width: `${clamped}%` }} /></span>
    <small>{t('hot.score')}</small>
  </span>
}

export function HotView({ data, status, error, refreshing, items, catalogGeneratedAt, onOpen, onRefresh }: {
  data: HotPayload | null
  status: HotLoadStatus
  error: string
  refreshing: boolean
  items: Opportunity[]
  catalogGeneratedAt?: string
  onOpen: (item: Opportunity) => void
  onRefresh: () => void
}) {
  const now = useNowTick()
  const { lang, contentLang, setContentLang, t, fmtDate } = useLang()
  const [streamShown, setStreamShown] = useState(50)
  const fallback = useMemo(
    () => status === 'failed' && !data ? fallbackHot(items, { generatedAt: catalogGeneratedAt, lang }) : null,
    [status, data, items, catalogGeneratedAt, lang],
  )
  const effective = data ?? fallback
  const calibratedTop = useMemo(
    () => effective ? calibrateHotTop(effective.top) : [],
    [effective],
  )
  const byId = useMemo(() => new Map(items.map(item => [item.id, item])), [items])
  const interval = effective?.intervalMinutes ?? 10
  const updateNote = interval === 10
    ? t('hot.updateNote')
    : t('hot.updateNoteInterval', { interval })

  return <div className="editorial-page hot-page">
    <div className="eyebrow"><Flame size={15} />{t('hot.eyebrow')}</div>
    <h1>{t('hot.title1')}<span>{t('hot.title2')}</span></h1>
    <p className="editorial-intro">
      {t('hot.intro', { note: updateNote })}
    </p>
    <div className="hot-toolbar">
      <span className="hot-updated">
        <span className={`sync-dot ${effective && !effective.fallback ? '' : 'working'}`} />
        {status === 'loading' && !effective
          ? t('hot.loading')
          : effective
            ? <>{effective.fallback
              ? t('hot.fallbackAt', { date: fmtDate(effective.generatedAt), relative: relativeHotTime(effective.generatedAt, now, lang) })
              : t('hot.updatedAt', { date: fmtDate(effective.generatedAt), relative: relativeHotTime(effective.generatedAt, now, lang) })}</>
            : t('hot.notLoaded')}
      </span>
      <button className="secondary-button hot-refresh" onClick={onRefresh} disabled={refreshing}>
        <RefreshCw size={14} />{refreshing ? t('hot.refreshing') : t('hot.refresh')}
      </button>
    </div>

    {effective?.fallback && <div className="hot-fallback-note" role="note">
      <Info size={15} />
      <span>
        {t('hot.fallbackNote', { error: error ? t('hot.fallbackError', { error }) : '' })}
      </span>
    </div>}
    {!effective?.fallback && effective?.note && <p className="hot-note"><Info size={13} />{effective.note}</p>}

    {effective && effective.sources.length > 0 && <div className="hot-sources" aria-label={t('hot.sourcesAria')}>
      {effective.sources.map(source => <span
        key={source.name}
        className={`hot-source hot-source-${source.status || 'unknown'}`}
        title={t('hot.sourceTitle', { name: source.name, status: source.status ? sourceStatusName(source.status, lang) : t('hot.statusUnknown'), count: source.count, ms: source.ms })}
      >{t('hot.sourceLine', { name: source.name, status: source.status ? sourceStatusName(source.status, lang) : t('hot.unknown'), count: source.count })}</span>)}
    </div>}

    {status === 'loading' && !effective && <div className="skeleton-grid hot-skeleton" role="status" aria-label={t('hot.skeletonAria')}>
      {[0, 1, 2].map(index => <div className="skeleton-card" key={index}>
        <span className="skeleton-line short" /><span className="skeleton-line title" /><span className="skeleton-line" />
      </div>)}
      <p className="skeleton-note">{t('hot.skeletonNote')}</p>
    </div>}

    {effective && effective.top.length === 0 && effective.stream.length === 0 && <div className="empty-state">
      <span><Flame size={30} /></span>
      <h3>{effective.fallback ? t('hot.emptyFallbackTitle') : t('hot.emptyTitle')}</h3>
      <p>{effective.fallback ? t('hot.emptyFallbackText') : t('hot.emptyText')}</p>
      <button className="primary-button" onClick={onRefresh} disabled={refreshing}>{t('hot.reload')}<RefreshCw size={15} /></button>
    </div>}

    {effective && !effective.fallback && effective.domestic.count > 0 && <p className="hot-note" aria-label={t('hot.domesticAria')}>
      {t('hot.domestic', { count: effective.domestic.count, target: effective.domestic.target })}
      {Object.entries(effective.domestic.byPlatform).slice(0, 8).map(([name, count]) => <span key={name}> · {name} {count}</span>)}
    </p>}
    {effective && effective.discovered.length > 0 && <section aria-label={t('hot.discoveredAria')}>
      <h2 className="hot-section-title"><Radio size={17} />{t('hot.discoveredTitle')}<span>{t('hot.discoveredMeta', { count: effective.discovered.length })}</span></h2>
      <ol className="hot-list">
        {effective.discovered.slice(0, 30).map((item, index) => {
          const matched = item.id ? byId.get(item.id) : undefined
          return <li key={`${item.id || item.url}-${index}`} className="hot-entry">
            <span className="hot-stream-time">{relativeHotTime(item.publishedAt, now, lang)}</span>
            <div className="hot-entry-main">
              <HotTitle item={item} matched={matched} onOpen={onOpen} className="hot-title" />
              <HotMeta item={item} now={now} />
              <SummaryCard item={item} compact lang={contentLang} onLangChange={setContentLang} />
              <HotLinks item={item} matched={matched} onOpen={onOpen} />
            </div>
            <ScoreBadge score={item.score} />
          </li>
        })}
      </ol>
    </section>}
    {effective && effective.top.length > 0 && <section aria-label={t('hot.topAria')}>
      <h2 className="hot-section-title"><Flame size={17} />{t('hot.topTitle')}<span>{t('hot.topMeta', { count: effective.top.length })}</span></h2>
      <ol className="hot-list">
        {calibratedTop.map((item, index) => {
          const matched = item.id ? byId.get(item.id) : undefined
          return <li key={`${item.id || item.url}-${index}`} className={`hot-entry ${index < 3 ? 'hot-entry-top' : ''}`}>
            <span className="hot-rank" aria-label={t('hot.rankAria', { n: index + 1 })}>{index + 1}</span>
            <div className="hot-entry-main">
              <HotTitle item={item} matched={matched} onOpen={onOpen} className="hot-title" />
              <HotMeta item={item} now={now} />
              <HotLinks item={item} matched={matched} onOpen={onOpen} />
            </div>
            <ScoreBadge score={item.score} />
          </li>
        })}
      </ol>
    </section>}

    {effective && effective.stream.length > 0 && <section aria-label={t('hot.streamAria')}>
      <h2 className="hot-section-title"><Radio size={17} />{t('hot.streamTitle')}<span>{t('hot.streamMeta', { count: effective.stream.length })}</span></h2>
      <ol className="hot-list hot-stream">
        {effective.stream.slice(0, streamShown).map((item, index) => {
          const matched = item.id ? byId.get(item.id) : undefined
          return <li key={`${item.id || item.url}-${index}`} className="hot-entry">
            <span className="hot-stream-time" title={item.publishedAt ? fmtDate(item.publishedAt) : undefined}>
              {relativeHotTime(item.publishedAt, now, lang)}
            </span>
            <div className="hot-entry-main">
              <HotTitle item={item} matched={matched} onOpen={onOpen} className="hot-title" />
              <HotMeta item={item} now={now} />
              <HotLinks item={item} matched={matched} onOpen={onOpen} />
            </div>
            <ScoreBadge score={item.score} />
          </li>
        })}
      </ol>
      {effective.stream.length > streamShown && <button
        className="secondary-button hot-more"
        onClick={() => setStreamShown(current => current + 50)}
      >{t('hot.moreStream', { count: effective.stream.length - streamShown })}</button>}
    </section>}
  </div>
}

/**
 * 首页（explore）顶部紧凑热点条：Top 5 + 更新时间 + 查看全部。
 * hot.json 异步小文件加载，失败/未就绪/兜底时整条隐藏，不占首屏。
 */
export function HotStrip({ data, items, onOpen, onViewAll }: {
  data: HotPayload | null
  items: Opportunity[]
  onOpen: (item: Opportunity) => void
  onViewAll: () => void
}) {
  const now = useNowTick()
  const { lang, t, fmtDate } = useLang()
  const byId = useMemo(() => new Map(items.map(item => [item.id, item])), [items])
  if (!data || data.fallback || data.top.length === 0) return null
  return <section className="hot-strip" aria-label={t('hot.stripAria')}>
    <div className="hot-strip-head">
      <span className="hot-strip-label"><Flame size={15} />{t('hot.stripLabel')}</span>
      <span className="hot-strip-updated" title={t('hot.stripTitle', { note: t('hot.updateNote'), date: fmtDate(data.generatedAt) })}>
        {t('hot.stripUpdated', { clock: hotClockTime(data.generatedAt, now, lang), relative: relativeHotTime(data.generatedAt, now, lang) })}
      </span>
      <button className="hot-strip-all" onClick={onViewAll}>{t('hot.viewAll')}<ArrowRight size={14} /></button>
    </div>
    <ol className="hot-strip-list">
      {calibrateHotTop(data.top).slice(0, 5).map((item, index) => {
        const matched = item.id ? byId.get(item.id) : undefined
        return <li key={`${item.id || item.url}-${index}`} className="hot-strip-item">
          <span className="hot-strip-rank">{index + 1}</span>
          <div>
            <HotTitle item={item} matched={matched} onOpen={onOpen} className="hot-strip-title" />
            <p className="hot-strip-meta">
              {item.platform && <span>{item.platform}</span>}
              <span>{relativeHotTime(item.publishedAt, now, lang)}</span>
              <span className="hot-strip-score">{t('hot.stripScore', { score: Math.round(item.score) })}</span>
            </p>
          </div>
        </li>
      })}
    </ol>
  </section>
}
