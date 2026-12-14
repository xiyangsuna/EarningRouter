// v0.14 薅羊毛专区 + AI 搞钱专区视图。
// 薅羊毛：catalog 信号层羊毛 + hot.json 10 分钟轻量羊毛合并，
// 频道/分类/关键词/价格筛选，过期默认隐藏（可勾选查看）。
// AI 搞钱：四栏（AI新产品/可复刻应用/开源变现项目/每日情报）
// 聚合现有 AI 项目卡与新来源，工具目录/接单/PromptBase 人工入口卡。
import { useEffect, useMemo, useState } from 'react'
import { ArrowUpRight, Bot, ExternalLink, Gift, Info, RefreshCw, Search, TicketPercent } from 'lucide-react'
import type { Opportunity } from '../data'
import {
  dealCategories, dealChannels, dealExpiryLabel, dealExpiryState,
  filterDeals, mergeDeals,
} from '../deals'
import { aiSectionHint, aiSectionName, dealValueName, relativeTimeLabel, useLang } from '../i18n'
import type { DealItem } from '../deals'
import { AI_PLAYBOOK_CARDS, AI_SECTIONS, aiSectionCounts, aiSectionOf, filterAiItems } from '../ai'
import type { AiSection } from '../ai'

function useNowTick(): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 60_000)
    return () => window.clearInterval(timer)
  }, [])
  return now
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
  const { lang, t, fmtDate } = useLang()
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

  return <section className="deals-page" aria-label={t('deals.aria')}>
    <div className="eyebrow"><Gift size={15} />{t('deals.eyebrow')}</div>
    <h1>{t('deals.title')}<span className="heading-dot" /></h1>
    <p className="editorial-intro">{t('deals.intro', { note: t('hot.updateNote'), refreshed: hotGeneratedAt ? t('deals.refreshedAt', { date: fmtDate(hotGeneratedAt) }) : '' })}</p>
    <div className="hot-toolbar">
      <span className="hot-updated"><TicketPercent size={15} />{loading && !deals.length ? t('deals.loading') : t('deals.counts', { active: activeCount, total: deals.length })}</span>
      <button className="secondary-button hot-refresh" onClick={onRefreshHot}><RefreshCw size={14} />{t('deals.refresh')}</button>
    </div>
    <p className="hot-note"><Info size={13} />{t('deals.note')}</p>

    <div className="deal-filter-row" aria-label={t('deals.filtersAria')}>
      <label className="deal-filter"><span>{t('deals.channel')}</span>
        <select aria-label={t('deals.channelAria')} value={channel} onChange={event => onFilter({ dchan: event.target.value, dcat: 'all' })}>
          <option value="all">{t('deals.channelAll', { count: deals.length })}</option>
          {channels.map(entry => <option key={entry.name} value={entry.name}>{dealValueName(entry.name, lang)}{lang === 'en' ? ` (${entry.count})` : `（${entry.count}）`}</option>)}
        </select>
      </label>
      <label className="deal-filter"><span>{t('deals.category')}</span>
        <select aria-label={t('deals.categoryAria')} value={category} onChange={event => onFilter({ dcat: event.target.value })}>
          <option value="all">{t('deals.categoryAll')}</option>
          {categories.map(entry => <option key={entry.name} value={entry.name}>{dealValueName(entry.name, lang)}{lang === 'en' ? ` (${entry.count})` : `（${entry.count}）`}</option>)}
        </select>
      </label>
      <label className="deal-filter"><span>{t('deals.priceCap')}</span>
        <select aria-label={t('deals.priceCapAria')} value={maxPrice} onChange={event => setMaxPrice(event.target.value)}>
          <option value="all">{t('deals.priceAny')}</option>
          <option value="0">{t('deals.priceFree')}</option>
          <option value="10">{t('deals.priceWithin', { price: 10 })}</option>
          <option value="50">{t('deals.priceWithin', { price: 50 })}</option>
          <option value="100">{t('deals.priceWithin', { price: 100 })}</option>
          <option value="500">{t('deals.priceWithin', { price: 500 })}</option>
        </select>
      </label>
      <label className="search-box deal-search"><Search size={17} />
        <input type="search" aria-label={t('deals.searchAria')} placeholder={t('deals.searchPlaceholder')} value={query} onChange={event => setQuery(event.target.value)} />
      </label>
      <label className="hide-stale-toggle"><input type="checkbox" checked={showExpired} onChange={event => setShowExpired(event.target.checked)} />{t('deals.showExpired')}</label>
    </div>

    <div className="result-count"><span>{t('deals.found', { count: filtered.length })}{channel !== 'all' && <> · {dealValueName(channel, lang)}</>}{category !== 'all' && <> · {dealValueName(category, lang)}</>}</span>
      {(channel !== 'all' || category !== 'all' || query || maxPrice !== 'all') &&
        <button onClick={() => { onFilter({ dchan: 'all', dcat: 'all' }); setQuery(''); setMaxPrice('all') }}>{t('deals.clearFilters')}</button>}
    </div>

    {loading && !deals.length ? <div className="empty-state"><h3>{t('deals.loading')}</h3><p>{t('deals.loadingText')}</p></div> : filtered.length ? <ul className="deal-list">
      {filtered.slice(0, visible).map(deal => {
        const state = dealExpiryState(deal, now)
        const matched = deal.catalogId ? byId.get(deal.catalogId) : undefined
        return <li key={`${deal.id}-${deal.url}`} className={`deal-entry${state === 'expired' ? ' deal-expired' : ''}`}>
          <div className="deal-main">
            <a className="deal-title" href={deal.url} target="_blank" rel="noopener noreferrer">{deal.title}</a>
            <p className="deal-meta">
              <span className="deal-channel">{dealValueName(deal.channel || deal.platform, lang)}</span>
              {deal.category && deal.category !== deal.channel && <span>{dealValueName(deal.category, lang)}</span>}
              {deal.mall && <span>{deal.mall}</span>}
              {deal.author && <span>{deal.author}</span>}
              <span title={deal.publishedAt ? fmtDate(deal.publishedAt) : undefined}>{relativeTimeLabel(deal.publishedAt, now, lang)}</span>
              <span className={`deal-expiry deal-expiry-${state}`}>{dealExpiryLabel(deal, now, lang)}</span>
            </p>
            <p className="deal-links">
              <a href={deal.url} target="_blank" rel="noopener noreferrer">{t('hot.viewOriginal')}<ExternalLink size={13} /></a>
              {matched && <button className="text-button" onClick={() => onOpen(matched)}>{t('deals.viewDetail')}<ArrowUpRight size={13} /></button>}
            </p>
          </div>
          {deal.priceText && <div className="deal-price"><b>{deal.priceText}</b><small>{t('deals.priceNote')}</small></div>}
        </li>
      })}
    </ul> : <div className="empty-state"><span><Gift size={30} /></span><h3>{t('deals.emptyTitle')}</h3>
      <p>{t('deals.emptyText')}</p>
      <button className="primary-button" onClick={() => { onFilter({ dchan: 'all', dcat: 'all' }); setQuery(''); setMaxPrice('all'); setShowExpired(false) }}>{t('deals.clearFilters')}</button>
    </div>}
    {filtered.length > visible && <button className="secondary-button hot-more" onClick={() => setVisible(current => current + 40)}>{t('deals.more', { count: filtered.length - visible })}</button>}
  </section>
}

export function AiView({ items, section, onSection, onOpen }: {
  items: Opportunity[]
  section: string
  onSection: (section: string) => void
  onOpen: (item: Opportunity) => void
}) {
  const { lang, t, fmtDate } = useLang()
  const [query, setQuery] = useState('')
  const [visible, setVisible] = useState(30)
  const counts = useMemo(() => aiSectionCounts(items), [items])
  const active = (AI_SECTIONS.some(entry => entry.id === section) ? section : 'all') as AiSection | 'all'
  const filtered = useMemo(() => filterAiItems(items, active, query), [items, active, query])
  const hint = aiSectionHint(active, lang)

  useEffect(() => { setVisible(30) }, [active, query])

  return <section className="ai-page" aria-label={t('ai.aria')}>
    <div className="eyebrow"><Bot size={15} />{t('ai.eyebrow')}</div>
    <h1>{t('ai.title')}<span className="heading-dot" /></h1>
    <p className="editorial-intro">{t('ai.intro')}</p>

    <div className="kind-tabs" role="group" aria-label={t('ai.sectionsAria')}>
      {AI_SECTIONS.map(entry => <button key={entry.id} className={active === entry.id ? 'active' : ''}
        aria-pressed={active === entry.id} onClick={() => onSection(entry.id)}>
        {aiSectionName(entry.id, lang)}<span>{counts[entry.id]}</span></button>)}
    </div>
    <div className="kind-explanation">{hint}</div>
    <div className="deal-filter-row">
      <label className="search-box deal-search"><Search size={17} />
        <input type="search" aria-label={t('ai.searchAria')} placeholder={t('ai.searchPlaceholder')} value={query} onChange={event => setQuery(event.target.value)} />
      </label>
    </div>
    <div className="result-count"><span>{t('ai.found', { count: filtered.length })}</span>
      {query && <button onClick={() => setQuery('')}>{t('ai.clearSearch')}</button>}</div>

    {filtered.length ? <ul className="deal-list">
      {filtered.slice(0, visible).map(item => <li key={item.id} className="deal-entry">
        <div className="deal-main">
          <button className="deal-title ai-title" onClick={() => onOpen(item)}>{item.title}</button>
          <p className="deal-meta">
            <span className="deal-channel">{aiSectionName(aiSectionOf(item), lang)}</span>
            <span>{item.projectPlatform || item.signalPlatform || item.platform}</span>
            {(item.author || item.company || item.subtitle) && <span>{item.author || item.company || item.subtitle}</span>}
            {item.publishedAt && <span>{fmtDate(item.publishedAt)}</span>}
            {item.revenueClaim && <span className="weekly-claim">{item.revenueClaim}</span>}
          </p>
          {(item.descriptionExcerpt || item.description) &&
            <p className="ai-excerpt">{(item.descriptionExcerpt || item.description || '').slice(0, 180)}</p>}
          <p className="deal-links">
            {item.source?.url && <a href={item.source.url} target="_blank" rel="noopener noreferrer">{t('hot.viewOriginal')}<ExternalLink size={13} /></a>}
            <button className="text-button" onClick={() => onOpen(item)}>{t('deals.viewDetail')}<ArrowUpRight size={13} /></button>
          </p>
        </div>
      </li>)}
    </ul> : <div className="empty-state"><span><Bot size={30} /></span><h3>{t('ai.emptyTitle')}</h3>
      <p>{t('ai.emptyText')}</p>
      <button className="primary-button" onClick={() => { setQuery(''); onSection('all') }}>{t('ai.viewAll')}</button>
    </div>}
    {filtered.length > visible && <button className="secondary-button hot-more" onClick={() => setVisible(current => current + 30)}>{t('ai.more', { count: filtered.length - visible })}</button>}

    <h2 className="hot-section-title"><Bot size={18} />{t('ai.playbookTitle')}<span>{t('ai.playbookMeta')}</span></h2>
    <div className="ai-playbook-grid">
      {AI_PLAYBOOK_CARDS.map(card => <article key={card.name} className="ai-playbook-card">
        <span className="deal-channel">{lang === 'en' ? card.groupEn || card.group : card.group}</span>
        <h3><a href={card.url} target="_blank" rel="noopener noreferrer">{lang === 'en' ? card.nameEn || card.name : card.name}<ExternalLink size={13} /></a></h3>
        <p>{lang === 'en' ? card.playEn || card.play : card.play}</p>
        <p className="ai-playbook-caution">{lang === 'en' ? card.cautionEn || card.caution : card.caution}</p>
      </article>)}
    </div>
  </section>
}
