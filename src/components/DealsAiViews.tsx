// v0.14 薅羊毛专区 + AI 搞钱专区视图。
// 薅羊毛：catalog 信号层羊毛 + hot.json 10 分钟轻量羊毛合并，
// 频道/分类/关键词/价格筛选，过期默认隐藏（可勾选查看）。
// AI 搞钱：四栏（AI新产品/可复刻应用/开源变现项目/每日情报）
// 聚合现有 AI 项目卡与新来源，工具目录/接单/PromptBase 人工入口卡。
import { useEffect, useMemo, useState } from 'react'
import { ArrowUpRight, Bot, ExternalLink, Gift, Info, RefreshCw, Search, TicketPercent } from 'lucide-react'
import type { Opportunity } from '../data'
import { formatDate } from '../format'
import {
  DEAL_NOTE, dealCategories, dealChannels, dealExpiryLabel, dealExpiryState,
  filterDeals, mergeDeals,
} from '../deals'
import type { DealItem } from '../deals'
import { AI_PLAYBOOK_CARDS, AI_SECTIONS, aiSectionCounts, aiSectionOf, filterAiItems } from '../ai'
import type { AiSection } from '../ai'
import { HOT_UPDATE_NOTE } from '../hot'

function useNowTick(): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 60_000)
    return () => window.clearInterval(timer)
  }, [])
  return now
}

function relativeTime(iso: string | null, now: number): string {
  const stamp = Date.parse(iso || '')
  if (!Number.isFinite(stamp)) return '时间以原文为准'
  const minutes = Math.max(0, Math.round((now - stamp) / 60_000))
  if (minutes < 1) return '刚刚'
  if (minutes < 60) return `${minutes} 分钟前`
  const hours = Math.round(minutes / 60)
  if (hours < 48) return `${hours} 小时前`
  return formatDate(iso)
}

export function DealsView({ items, hotDeals, hotGeneratedAt, channel, category, onFilter, onOpen, onRefreshHot, loading = false }: {
  loading?: boolean
  items: Opportunity[]
  hotDeals: DealItem[]
  hotGeneratedAt: string | null
  channel: string
  category: string
  onFilter: (patch: { dchan?: string; dcat?: string }) => void
  onOpen: (item: Opportunity) => void
  onRefreshHot: () => void
}) {
  const now = useNowTick()
  const [query, setQuery] = useState('')
  const [showExpired, setShowExpired] = useState(false)
  const [maxPrice, setMaxPrice] = useState<string>('all')
  const [visible, setVisible] = useState(40)
  const deals = useMemo(() => mergeDeals(items, hotDeals), [items, hotDeals])
  const channels = useMemo(() => dealChannels(deals), [deals])
  const categories = useMemo(() => dealCategories(deals, channel), [deals, channel])
  const filtered = useMemo(() => filterDeals(deals, {
    channel, category, query, showExpired,
    maxPrice: maxPrice === 'all' ? null : Number(maxPrice),
  }, now), [deals, channel, category, query, showExpired, maxPrice, now])
  const activeCount = useMemo(
    () => deals.filter(deal => dealExpiryState(deal, now) !== 'expired').length,
    [deals, now])
  const byId = useMemo(() => new Map(items.map(item => [item.id, item])), [items])

  useEffect(() => { setVisible(40) }, [channel, category, query, showExpired, maxPrice])

  return <section className="deals-page" aria-label="薅羊毛专区">
    <div className="eyebrow"><Gift size={15} />线报酷（含葫芦侠/赚客吧）· 什么值得买 · DealNews · 限免</div>
    <h1>薅羊毛<span className="heading-dot" /></h1>
    <p className="editorial-intro">好价、线报与限免聚合：只存标题/价格/链接/日期/来源，回链原文核对。{HOT_UPDATE_NOTE}，羊毛随热点轮次刷新{hotGeneratedAt ? `，最近刷新 ${formatDate(hotGeneratedAt)}` : ''}。</p>
    <div className="hot-toolbar">
      <span className="hot-updated"><TicketPercent size={15} />{loading && !deals.length ? '羊毛加载中…' : `有效羊毛 ${activeCount} 条 · 全部 ${deals.length} 条（含已过期）`}</span>
      <button className="secondary-button hot-refresh" onClick={onRefreshHot}><RefreshCw size={14} />刷新羊毛</button>
    </div>
    <p className="hot-note"><Info size={13} />{DEAL_NOTE}</p>

    <div className="deal-filter-row" aria-label="薅羊毛筛选">
      <label className="deal-filter"><span>频道</span>
        <select aria-label="羊毛频道" value={channel} onChange={event => onFilter({ dchan: event.target.value, dcat: 'all' })}>
          <option value="all">全部频道（{deals.length}）</option>
          {channels.map(entry => <option key={entry.name} value={entry.name}>{entry.name}（{entry.count}）</option>)}
        </select>
      </label>
      <label className="deal-filter"><span>分类</span>
        <select aria-label="羊毛分类" value={category} onChange={event => onFilter({ dcat: event.target.value })}>
          <option value="all">全部分类</option>
          {categories.map(entry => <option key={entry.name} value={entry.name}>{entry.name}（{entry.count}）</option>)}
        </select>
      </label>
      <label className="deal-filter"><span>价格上限</span>
        <select aria-label="价格上限" value={maxPrice} onChange={event => setMaxPrice(event.target.value)}>
          <option value="all">不限价格</option>
          <option value="0">免费/0元</option>
          <option value="10">¥10 以内</option>
          <option value="50">¥50 以内</option>
          <option value="100">¥100 以内</option>
          <option value="500">¥500 以内</option>
        </select>
      </label>
      <label className="search-box deal-search"><Search size={17} />
        <input type="search" aria-label="搜索羊毛" placeholder="搜索羊毛，如：红包、免费、京东" value={query} onChange={event => setQuery(event.target.value)} />
      </label>
      <label className="hide-stale-toggle"><input type="checkbox" checked={showExpired} onChange={event => setShowExpired(event.target.checked)} />显示已过期</label>
    </div>

    <div className="result-count"><span>找到 <b>{filtered.length}</b> 条羊毛{channel !== 'all' && <> · {channel}</>}{category !== 'all' && <> · {category}</>}</span>
      {(channel !== 'all' || category !== 'all' || query || maxPrice !== 'all') &&
        <button onClick={() => { onFilter({ dchan: 'all', dcat: 'all' }); setQuery(''); setMaxPrice('all') }}>清除筛选</button>}
    </div>

    {loading && !deals.length ? <div className="empty-state"><h3>羊毛加载中…</h3><p>正在加载线报数据，马上就好。</p></div> : filtered.length ? <ul className="deal-list">
      {filtered.slice(0, visible).map(deal => {
        const state = dealExpiryState(deal, now)
        const matched = deal.catalogId ? byId.get(deal.catalogId) : undefined
        return <li key={`${deal.id}-${deal.url}`} className={`deal-entry${state === 'expired' ? ' deal-expired' : ''}`}>
          <div className="deal-main">
            <a className="deal-title" href={deal.url} target="_blank" rel="noopener noreferrer">{deal.title}</a>
            <p className="deal-meta">
              <span className="deal-channel">{deal.channel || deal.platform}</span>
              {deal.category && deal.category !== deal.channel && <span>{deal.category}</span>}
              {deal.mall && <span>{deal.mall}</span>}
              {deal.author && <span>{deal.author}</span>}
              <span title={deal.publishedAt ? formatDate(deal.publishedAt) : undefined}>{relativeTime(deal.publishedAt, now)}</span>
              <span className={`deal-expiry deal-expiry-${state}`}>{dealExpiryLabel(deal, now)}</span>
            </p>
            <p className="deal-links">
              <a href={deal.url} target="_blank" rel="noopener noreferrer">查看原文<ExternalLink size={13} /></a>
              {matched && <button className="text-button" onClick={() => onOpen(matched)}>站内详情<ArrowUpRight size={13} /></button>}
            </p>
          </div>
          {deal.priceText && <div className="deal-price"><b>{deal.priceText}</b><small>到手价以原文为准</small></div>}
        </li>
      })}
    </ul> : <div className="empty-state"><span><Gift size={30} /></span><h3>暂时没有匹配的羊毛</h3>
      <p>羊毛过期很快，试试清除筛选，或等下一轮 10 分钟刷新。</p>
      <button className="primary-button" onClick={() => { onFilter({ dchan: 'all', dcat: 'all' }); setQuery(''); setMaxPrice('all'); setShowExpired(false) }}>清除筛选</button>
    </div>}
    {filtered.length > visible && <button className="secondary-button hot-more" onClick={() => setVisible(current => current + 40)}>加载更多（还有 {filtered.length - visible} 条）</button>}
  </section>
}

export function AiView({ items, section, onSection, onOpen }: {
  items: Opportunity[]
  section: string
  onSection: (section: string) => void
  onOpen: (item: Opportunity) => void
}) {
  const [query, setQuery] = useState('')
  const [visible, setVisible] = useState(30)
  const counts = useMemo(() => aiSectionCounts(items), [items])
  const active = (AI_SECTIONS.some(entry => entry.id === section) ? section : 'all') as AiSection | 'all'
  const filtered = useMemo(() => filterAiItems(items, active, query), [items, active, query])
  const hint = AI_SECTIONS.find(entry => entry.id === active)?.hint || ''

  useEffect(() => { setVisible(30) }, [active, query])

  return <section className="ai-page" aria-label="AI搞钱专区">
    <div className="eyebrow"><Bot size={15} />Product Hunt AI · Hugging Face · GitHub · AI 周刊</div>
    <h1>AI 搞钱<span className="heading-dot" /></h1>
    <p className="editorial-intro">AI 新产品、可复刻应用、开源变现项目与每日情报四栏聚合，并入现有 AI 项目卡。热度与 star 不代表收入，复刻/商用先核对许可与真实需求。</p>

    <div className="kind-tabs" role="group" aria-label="AI搞钱栏目">
      {AI_SECTIONS.map(entry => <button key={entry.id} className={active === entry.id ? 'active' : ''}
        aria-pressed={active === entry.id} onClick={() => onSection(entry.id)}>
        {entry.name}<span>{counts[entry.id]}</span></button>)}
    </div>
    <div className="kind-explanation">{hint}</div>
    <div className="deal-filter-row">
      <label className="search-box deal-search"><Search size={17} />
        <input type="search" aria-label="搜索AI搞钱" placeholder="搜索 AI 产品、项目或情报" value={query} onChange={event => setQuery(event.target.value)} />
      </label>
    </div>
    <div className="result-count"><span>找到 <b>{filtered.length}</b> 条</span>
      {query && <button onClick={() => setQuery('')}>清除搜索</button>}</div>

    {filtered.length ? <ul className="deal-list">
      {filtered.slice(0, visible).map(item => <li key={item.id} className="deal-entry">
        <div className="deal-main">
          <button className="deal-title ai-title" onClick={() => onOpen(item)}>{item.title}</button>
          <p className="deal-meta">
            <span className="deal-channel">{AI_SECTIONS.find(entry => entry.id === aiSectionOf(item))?.name}</span>
            <span>{item.projectPlatform || item.signalPlatform || item.platform}</span>
            {(item.author || item.company || item.subtitle) && <span>{item.author || item.company || item.subtitle}</span>}
            {item.publishedAt && <span>{formatDate(item.publishedAt)}</span>}
            {item.revenueClaim && <span className="weekly-claim">{item.revenueClaim}</span>}
          </p>
          {(item.descriptionExcerpt || item.description) &&
            <p className="ai-excerpt">{(item.descriptionExcerpt || item.description || '').slice(0, 180)}</p>}
          <p className="deal-links">
            {item.source?.url && <a href={item.source.url} target="_blank" rel="noopener noreferrer">查看原文<ExternalLink size={13} /></a>}
            <button className="text-button" onClick={() => onOpen(item)}>站内详情<ArrowUpRight size={13} /></button>
          </p>
        </div>
      </li>)}
    </ul> : <div className="empty-state"><span><Bot size={30} /></span><h3>暂时没有匹配的 AI 条目</h3>
      <p>试试更短的关键词，或切换栏目。</p>
      <button className="primary-button" onClick={() => { setQuery(''); onSection('all') }}>看全部</button>
    </div>}
    {filtered.length > visible && <button className="secondary-button hot-more" onClick={() => setVisible(current => current + 30)}>加载更多（还有 {filtered.length - visible} 条）</button>}

    <h2 className="hot-section-title"><Bot size={18} />入口玩法卡<span>无官方接口的平台只做入口+玩法，不抓取内容</span></h2>
    <div className="ai-playbook-grid">
      {AI_PLAYBOOK_CARDS.map(card => <article key={card.name} className="ai-playbook-card">
        <span className="deal-channel">{card.group}</span>
        <h3><a href={card.url} target="_blank" rel="noopener noreferrer">{card.name}<ExternalLink size={13} /></a></h3>
        <p>{card.play}</p>
        <p className="ai-playbook-caution">{card.caution}</p>
      </article>)}
    </div>
  </section>
}
