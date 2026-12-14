// v0.13 热点视图：Top 热点榜 + 实时流，数据来自 ./hot.json（后端每
// 10 分钟由 GitHub Actions 生成）。读取失败时用已加载 catalog 条目
// 本地打分兜底并明确标注；首页紧凑热点条（HotStrip）失败则隐藏，
// 不拖慢首屏、不用兜底冒充实时热点。
import { useEffect, useMemo, useState } from 'react'
import { ArrowRight, ArrowUpRight, ExternalLink, Flame, Info, Radio, RefreshCw } from 'lucide-react'
import type { Opportunity } from '../data'
import { EVIDENCE_NAMES } from '../evidence'
import type { RevenueEvidence } from '../evidence'
import { formatDate } from '../format'
import { HOT_KIND_NAMES, HOT_UPDATE_NOTE, fallbackHot, hotClockTime, relativeHotTime } from '../hot'
import type { HotItem, HotPayload } from '../hot'
import SummaryCard from './SummaryCard'

export type HotLoadStatus = 'loading' | 'ready' | 'failed'

const SOURCE_STATUS_NAMES: Record<string, string> = {
  ready: '正常', ok: '正常', success: '正常', running: '采集中',
  limited: '限流', blocked: '受限', error: '失败', failed: '失败', disabled: '未启用',
}

function useNowTick(): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 60_000)
    return () => window.clearInterval(timer)
  }, [])
  return now
}

function EvidenceChip({ evidence }: { evidence: string }) {
  if (!evidence) return null
  const known = evidence in EVIDENCE_NAMES
  return <span
    className={`evidence-badge evidence-${known ? evidence : 'unverified'}`}
    title={known ? '收入证据档：已验证=支付/后台同步证据，作者自述与未核验勿当可复刻结果' : '收入证据（后端标注）'}
  >{known ? EVIDENCE_NAMES[evidence as RevenueEvidence] : evidence}</span>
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
  return <p className="hot-meta">
    {item.platform && <span className="hot-platform">{item.platform}</span>}
    {item.kind && <span>{HOT_KIND_NAMES[item.kind] || item.kind}</span>}
    {item.author && <span>{item.author}</span>}
    <span title={item.publishedAt ? formatDate(item.publishedAt) : undefined}>{relativeHotTime(item.publishedAt, now)}</span>
    <EvidenceChip evidence={item.evidence} />
    {item.moneyKeywords.slice(0, 4).map(keyword => <span key={keyword} className="hot-keyword">{keyword}</span>)}
  </p>
}

function HotLinks({ item, matched, onOpen }: {
  item: HotItem
  matched: Opportunity | undefined
  onOpen: (item: Opportunity) => void
}) {
  if (!item.url && !matched) return null
  return <p className="hot-links">
    {item.url && <a href={item.url} target="_blank" rel="noopener noreferrer">查看原文<ExternalLink size={13} /></a>}
    {matched && <button className="text-button" onClick={() => onOpen(matched)}>站内详情拆解<ArrowUpRight size={13} /></button>}
  </p>
}

function ScoreBadge({ score }: { score: number }) {
  const clamped = Math.min(100, Math.max(0, score))
  return <span className="hot-score" title="热度分：新近度 + 搞钱关键词 + 收入证据 + 类型（0–100）">
    <b>{Math.round(clamped)}</b>
    <span className="hot-score-bar" aria-hidden="true"><span style={{ width: `${clamped}%` }} /></span>
    <small>热度</small>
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
  const [streamShown, setStreamShown] = useState(50)
  const fallback = useMemo(
    () => status === 'failed' && !data ? fallbackHot(items, { generatedAt: catalogGeneratedAt }) : null,
    [status, data, items, catalogGeneratedAt],
  )
  const effective = data ?? fallback
  const byId = useMemo(() => new Map(items.map(item => [item.id, item])), [items])
  const interval = effective?.intervalMinutes ?? 10
  const updateNote = interval === 10
    ? HOT_UPDATE_NOTE
    : `每${interval}分钟更新（GitHub Actions 定时，实际可能延迟数分钟）`

  return <div className="editorial-page hot-page">
    <div className="eyebrow"><Flame size={15} />热点 · 全网搞钱信号实时榜</div>
    <h1>正在发生的<span>搞钱热点</span></h1>
    <p className="editorial-intro">
      跨平台新帖/新视频按热度分排序（新近度 + 搞钱关键词 + 收入证据 + 类型），实时流按发布时间倒序。
      每条保留原文链接与作者，收益口径以证据徽标为准，非收益承诺。{updateNote}。
    </p>
    <div className="hot-toolbar">
      <span className="hot-updated">
        <span className={`sync-dot ${effective && !effective.fallback ? '' : 'working'}`} />
        {status === 'loading' && !effective
          ? '正在读取热点数据…'
          : effective
            ? <>{effective.fallback ? '本地兜底榜 · 数据生成于 ' : '更新于 '}{formatDate(effective.generatedAt)}（{relativeHotTime(effective.generatedAt, now)}）</>
            : '热点数据暂未读到'}
      </span>
      <button className="secondary-button hot-refresh" onClick={onRefresh} disabled={refreshing}>
        <RefreshCw size={14} />{refreshing ? '刷新中…' : '刷新热点'}
      </button>
    </div>

    {effective?.fallback && <div className="hot-fallback-note" role="note">
      <Info size={15} />
      <span>
        hot.json 暂未读到{error ? `（${error}）` : ''}，以下为<b>本地兜底</b>：
        用已加载的搞钱项目/信号条目按同一套热度分本地打分，更新时间以主数据为准，
        不是 10 分钟实时热点。热点文件就绪后刷新即可切换为实时榜。
      </span>
    </div>}
    {!effective?.fallback && effective?.note && <p className="hot-note"><Info size={13} />{effective.note}</p>}

    {effective && effective.sources.length > 0 && <div className="hot-sources" aria-label="热点采集来源状态">
      {effective.sources.map(source => <span
        key={source.name}
        className={`hot-source hot-source-${source.status || 'unknown'}`}
        title={`${source.name}：${SOURCE_STATUS_NAMES[source.status] || source.status || '状态未知'}，本轮 ${source.count} 条，耗时 ${source.ms}ms`}
      >{source.name} · {SOURCE_STATUS_NAMES[source.status] || source.status || '未知'} · {source.count} 条</span>)}
    </div>}

    {status === 'loading' && !effective && <div className="skeleton-grid hot-skeleton" role="status" aria-label="正在加载热点">
      {[0, 1, 2].map(index => <div className="skeleton-card" key={index}>
        <span className="skeleton-line short" /><span className="skeleton-line title" /><span className="skeleton-line" />
      </div>)}
      <p className="skeleton-note">正在读取 hot.json，不会用虚构热点填充…</p>
    </div>}

    {effective && effective.top.length === 0 && effective.stream.length === 0 && <div className="empty-state">
      <span><Flame size={30} /></span>
      <h3>{effective.fallback ? '暂无可兜底的条目' : '本轮暂无热点'}</h3>
      <p>{effective.fallback
        ? '主数据还没加载完，或已加载条目里没有带发布时间的项目/信号。稍后刷新，或先去发现项目逛逛。'
        : '这一轮采集没有命中搞钱关键词的新内容，下一轮（约 10 分钟后）再来看。'}</p>
      <button className="primary-button" onClick={onRefresh} disabled={refreshing}>重新读取<RefreshCw size={15} /></button>
    </div>}

    {effective && !effective.fallback && effective.domestic.count > 0 && <p className="hot-note" aria-label="本轮国内采集">
      本轮国内平台采集 <b>{effective.domestic.count}</b> 条（目标每10分钟 ≥{effective.domestic.target} 条）
      {Object.entries(effective.domestic.byPlatform).slice(0, 8).map(([name, count]) => <span key={name}> · {name} {count}</span>)}
    </p>}
    {effective && effective.discovered.length > 0 && <section aria-label="本轮新发现赚钱帖">
      <h2 className="hot-section-title"><Radio size={17} />本轮新发现赚钱帖<span>{effective.discovered.length} 条 · 每10分钟自动发现 · 双语总结</span></h2>
      <ol className="hot-list">
        {effective.discovered.slice(0, 30).map((item, index) => {
          const matched = item.id ? byId.get(item.id) : undefined
          return <li key={`${item.id || item.url}-${index}`} className="hot-entry">
            <span className="hot-stream-time">{relativeHotTime(item.publishedAt, now)}</span>
            <div className="hot-entry-main">
              <HotTitle item={item} matched={matched} onOpen={onOpen} className="hot-title" />
              <HotMeta item={item} now={now} />
              <SummaryCard item={item} compact />
              <HotLinks item={item} matched={matched} onOpen={onOpen} />
            </div>
            <ScoreBadge score={item.score} />
          </li>
        })}
      </ol>
    </section>}
    {effective && effective.top.length > 0 && <section aria-label="Top 热点榜">
      <h2 className="hot-section-title"><Flame size={17} />Top 热点榜<span>{effective.top.length} 条 · 按热度分</span></h2>
      <ol className="hot-list">
        {effective.top.map((item, index) => {
          const matched = item.id ? byId.get(item.id) : undefined
          return <li key={`${item.id || item.url}-${index}`} className={`hot-entry ${index < 3 ? 'hot-entry-top' : ''}`}>
            <span className="hot-rank" aria-label={`第 ${index + 1} 名`}>{index + 1}</span>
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

    {effective && effective.stream.length > 0 && <section aria-label="实时流">
      <h2 className="hot-section-title"><Radio size={17} />实时流<span>{effective.stream.length} 条 · 按发布时间</span></h2>
      <ol className="hot-list hot-stream">
        {effective.stream.slice(0, streamShown).map((item, index) => {
          const matched = item.id ? byId.get(item.id) : undefined
          return <li key={`${item.id || item.url}-${index}`} className="hot-entry">
            <span className="hot-stream-time" title={item.publishedAt ? formatDate(item.publishedAt) : undefined}>
              {relativeHotTime(item.publishedAt, now)}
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
      >加载更多实时流（还剩 {effective.stream.length - streamShown} 条）</button>}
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
  const byId = useMemo(() => new Map(items.map(item => [item.id, item])), [items])
  if (!data || data.fallback || data.top.length === 0) return null
  return <section className="hot-strip" aria-label="热点 Top 5">
    <div className="hot-strip-head">
      <span className="hot-strip-label"><Flame size={15} />热点 Top 5</span>
      <span className="hot-strip-updated" title={`${HOT_UPDATE_NOTE}；更新于 ${formatDate(data.generatedAt)}`}>
        {hotClockTime(data.generatedAt, now)} 更新 · {relativeHotTime(data.generatedAt, now)}
      </span>
      <button className="hot-strip-all" onClick={onViewAll}>查看全部热点<ArrowRight size={14} /></button>
    </div>
    <ol className="hot-strip-list">
      {data.top.slice(0, 5).map((item, index) => {
        const matched = item.id ? byId.get(item.id) : undefined
        return <li key={`${item.id || item.url}-${index}`} className="hot-strip-item">
          <span className="hot-strip-rank">{index + 1}</span>
          <div>
            <HotTitle item={item} matched={matched} onOpen={onOpen} className="hot-strip-title" />
            <p className="hot-strip-meta">
              {item.platform && <span>{item.platform}</span>}
              <span>{relativeHotTime(item.publishedAt, now)}</span>
              <span className="hot-strip-score">热度 {Math.round(item.score)}</span>
            </p>
          </div>
        </li>
      })}
    </ol>
  </section>
}
