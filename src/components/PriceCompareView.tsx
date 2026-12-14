// 全网比价视图：搜索框、渠道卡片（到手价排序）、优惠明细展开、
// 多维雷达、证据链、渠道覆盖与数据源报表。文案全走 priceCompare.pt
// 词条（zh/en），金额/日期走 Intl 本地化。样式为组件内 <style>
// 作用域（不改全局 styles.css），移动端单列布局。
import { useEffect, useMemo, useState } from 'react'
import { Bell, ChevronDown, ChevronUp, ExternalLink, Info, RefreshCw, Scale, Search, Share2, ShieldCheck, TrendingDown } from 'lucide-react'
import { useLang } from '../i18n'
import {
  SCORE_DIMS, channelSearchUrl, decodePriceParams, encodePriceParams, findComparison,
  formatDateTime, formatMoney, formatNumber, formatPercent, loadPriceSnapshot, pt,
  radarPoints, scoreOffers, sortByLanded,
} from '../priceCompare'
import type { Comparison, Offer, PriceSnapshot, PriceWeights, SpecGroup } from '../priceCompare'
import PriceCompareMonitor from './PriceCompareMonitor'

const PRICE_CSS = `
.pc-page{max-width:1180px;margin:0 auto;padding:8px 2px 48px}
.pc-hero{background:#eef5ef;border:1px solid #e1ebe2;border-radius:13px;padding:22px}
.pc-hero h1{font-size:clamp(22px,3vw,32px);color:#25392c;margin:8px 0}
.pc-eyebrow{display:flex;gap:8px;align-items:center;color:#52775d;font-size:12px;letter-spacing:1px}
.pc-intro{color:#5d6f63;font-size:13px;line-height:1.8;max-width:820px}
.pc-search{display:flex;gap:10px;margin-top:16px;flex-wrap:wrap}
.pc-search input{flex:1 1 260px;min-height:44px;border:1px solid #cfddd2;border-radius:8px;padding:0 14px;background:#fff;color:#27332f}
.pc-btn{display:inline-flex;align-items:center;gap:7px;min-height:44px;padding:0 16px;border-radius:8px;background:#267452;color:#fff;border:1px solid #267452;font-size:13px}
.pc-btn.secondary{background:#fff;color:#267452}
.pc-btn:disabled{opacity:.5}
.pc-meta{display:flex;gap:14px;flex-wrap:wrap;margin-top:12px;font-size:12px;color:#718077}
.pc-disclaimer{display:flex;gap:8px;align-items:center;margin-top:12px;font-size:12px;color:#8a6d3b;background:#fdf6e3;border:1px solid #f0e2b6;border-radius:8px;padding:8px 12px}
.pc-toolbar{display:flex;gap:10px;flex-wrap:wrap;align-items:center;margin:18px 0 6px}
.pc-chip{border:1px solid #d7e2d9;background:#fff;border-radius:999px;padding:6px 12px;font-size:12px;color:#466650}
.pc-chip.active{background:#267452;color:#fff;border-color:#267452}
.pc-weights{display:flex;gap:12px;flex-wrap:wrap;background:#fff;border:1px solid #e6ebe8;border-radius:10px;padding:12px 14px;margin:10px 0}
.pc-weights label{display:flex;flex-direction:column;gap:4px;font-size:12px;color:#5d6f63;min-width:104px}
.pc-weights input[type=range]{width:104px}
.pc-rec{background:#fff;border:1px solid #bcd8c4;border-left:4px solid #267452;border-radius:10px;padding:16px;margin:16px 0}
.pc-rec h3{color:#1c523c;font-size:16px}
.pc-rec-price{font-size:26px;font-weight:700;color:#1c523c}
.pc-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(300px,1fr));gap:14px;margin-top:12px}
.pc-card{background:#fff;border:1px solid #e6ebe8;border-radius:11px;padding:15px;display:flex;flex-direction:column;gap:8px}
.pc-card.best{border-color:#267452;box-shadow:0 4px 18px #26745214}
.pc-card-head{display:flex;justify-content:space-between;gap:8px;align-items:flex-start}
.pc-channel{font-weight:700;color:#24372d}
.pc-badge{font-size:11px;border-radius:999px;padding:3px 8px;background:#eaf3ee;color:#267452;white-space:nowrap}
.pc-badge.low{background:#fdf6e3;color:#8a6d3b}
.pc-title{font-size:13px;line-height:1.6;color:#35443a}
.pc-landed{font-size:24px;font-weight:700;color:#1c523c}
.pc-sub{font-size:12px;color:#85908b;line-height:1.7}
.pc-dims{display:grid;grid-template-columns:1fr 1fr;gap:4px 12px;font-size:12px;color:#5d6f63}
.pc-bar{height:5px;background:#edf2ee;border-radius:3px;overflow:hidden;margin-top:2px}
.pc-bar span{display:block;height:100%;background:#4a8d63}
.pc-lines{border-top:1px dashed #e0e8e1;padding-top:8px;font-size:12px}
.pc-line{display:flex;justify-content:space-between;gap:10px;padding:3px 0;color:#466650}
.pc-line small{color:#93a198}
.pc-link{display:inline-flex;gap:5px;align-items:center;color:#267452;font-size:12px}
.pc-section{margin-top:26px}
.pc-section h2{font-size:17px;color:#34463a;display:flex;gap:8px;align-items:center}
.pc-table{width:100%;border-collapse:collapse;background:#fff;border:1px solid #e6ebe8;border-radius:10px;overflow:hidden;font-size:12px;margin-top:10px}
.pc-table th,.pc-table td{padding:9px 11px;border-bottom:1px solid #eef2ef;text-align:left;vertical-align:top}
.pc-radar{display:flex;gap:18px;flex-wrap:wrap;align-items:flex-start;background:#fff;border:1px solid #e6ebe8;border-radius:11px;padding:16px;margin-top:12px}
.pc-legend{font-size:12px;color:#5d6f63;line-height:2}
.pc-empty{background:#fff;border:1px dashed #cfddd2;border-radius:11px;padding:26px;text-align:center;color:#718077;font-size:13px;margin-top:16px}
.pc-group-label{font-size:13px;color:#52775d;margin-top:20px}
html[data-theme=dark] .pc-hero{background:#1d2b22;border-color:#2c4433}
html[data-theme=dark] .pc-hero h1{color:#e6f2e9}
html[data-theme=dark] .pc-intro,html[data-theme=dark] .pc-meta,html[data-theme=dark] .pc-sub{color:#a9bcb0}
html[data-theme=dark] .pc-card,html[data-theme=dark] .pc-rec,html[data-theme=dark] .pc-weights,html[data-theme=dark] .pc-radar,html[data-theme=dark] .pc-table,html[data-theme=dark] .pc-empty{background:#1a2420;border-color:#2c3a32}
html[data-theme=dark] .pc-title,html[data-theme=dark] .pc-channel,html[data-theme=dark] .pc-section h2{color:#dbe7de}
html[data-theme=dark] .pc-search input{background:#121a16;color:#e6f2e9;border-color:#2c4433}
@media (max-width:640px){.pc-grid{grid-template-columns:1fr}.pc-search{flex-direction:column}.pc-search input{flex:none;height:44px}.pc-btn{justify-content:center}.pc-table{font-size:11px}.pc-table th,.pc-table td{padding:7px 8px}}
`

function statusKey(status: string) {
  return (['official', 'live_public', 'needs_key', 'blocked_public', 'ok', 'error', 'timeout'].includes(status)
    ? `price.status.${status}` : 'price.status.error') as Parameters<typeof pt>[1]
}

function OfferCard({ offer, best, cheapest, lang }: {
  offer: Offer; best: boolean; cheapest: boolean; lang: 'zh' | 'en'
}) {
  const [open, setOpen] = useState(false)
  const t = (key: Parameters<typeof pt>[1], vars?: Record<string, string | number>) => pt(lang, key, vars)
  const landed = offer.landed
  return <article className={`pc-card ${best ? 'best' : ''}`}>
    <div className="pc-card-head">
      <span className="pc-channel">{offer.channelName || offer.channel}</span>
      <span>
        {best && <span className="pc-badge">{t('price.bestBadge')}</span>}
        {cheapest && <span className="pc-badge low">{t('price.lowestBadge')}</span>}
      </span>
    </div>
    <p className="pc-title">{offer.title}</p>
    <div>
      <span className="pc-landed">{formatMoney(landed.landedPrice, lang)}</span>
      <span className="pc-sub"> {t('price.landed')}</span>
      {offer.listPrice && landed.landedPrice !== null && offer.listPrice > landed.landedPrice
        && <div className="pc-sub">{t('price.listPrice')} {formatMoney(offer.listPrice, lang)}</div>}
      {landed.possiblePrice !== null && <div className="pc-sub">{t('price.possible', { price: formatMoney(landed.possiblePrice, lang) })}</div>}
    </div>
    <div className="pc-sub">
      {t('price.score')} {offer.score.total ?? t('price.noData')} · {t('price.coverage')} {formatPercent(offer.score.coverage, lang)}
      {offer.shopName && <> · {t('price.shop')} {offer.shopName}</>}
      {offer.sales !== null && <> · {t('price.sales', { count: formatNumber(offer.sales, lang) })}</>}
      {offer.reviewCount !== null && <> · {t('price.reviews', { count: formatNumber(offer.reviewCount, lang) })}</>}
      {offer.goodRate !== null && <> · {t('price.goodRate', { rate: formatPercent(offer.goodRate > 1 ? offer.goodRate / 100 : offer.goodRate, lang) })}</>}
      {' · '}{offer.inStock === null ? t('price.stockUnknown') : offer.inStock ? t('price.inStock') : t('price.outStock')}
    </div>
    <div className="pc-dims">
      {SCORE_DIMS.map(dim => <div key={dim}>
        <span>{t(`price.dim.${dim}` as Parameters<typeof pt>[1])} {offer.score.dims[dim] ?? t('price.noData')}</span>
        <div className="pc-bar"><span style={{ width: `${offer.score.dims[dim] ?? 0}%` }} /></div>
      </div>)}
    </div>
    <button className="pc-link" onClick={() => setOpen(v => !v)} aria-expanded={open}>
      {t('price.couponDetail')} {open ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
    </button>
    {open && <div className="pc-lines">
      {landed.lines.map((line, index) => <div className="pc-line" key={index}>
        <span>{line.kind === 'price' ? t('price.landed') : line.label}
          {line.threshold !== null && line.threshold !== undefined && <small> · {t('price.threshold', { value: formatMoney(line.threshold, lang) })}</small>}
          {line.expiresAt && <small> · {t('price.expires', { date: formatDateTime(line.expiresAt, lang) })}</small>}
          <small> · {line.verified ? t('price.verified') : t('price.unverified')}</small>
          {line.claimPath && <small> · {t('price.claimPath')}: {line.claimPath}</small>}
        </span>
        <span>{line.amount === null ? t('price.noData') : formatMoney(line.amount, lang)}</span>
      </div>)}
    </div>}
    <div className="pc-sub">{t('price.source')}: {offer.source} · {t('price.fetchedAt', { date: formatDateTime(offer.fetchedAt, lang) })}</div>
    {offer.url && <a className="pc-link" href={offer.url} target="_blank" rel="noopener noreferrer">{t('price.viewDeal')}<ExternalLink size={13} /></a>}
  </article>
}

function GroupSection({ group, weights, lang }: { group: SpecGroup; weights: PriceWeights; lang: 'zh' | 'en' }) {
  const t = (key: Parameters<typeof pt>[1], vars?: Record<string, string | number>) => pt(lang, key, vars)
  const scored = useMemo(() => scoreOffers(group.offers, weights), [group.offers, weights])
  const byLanded = useMemo(() => sortByLanded(scored), [scored])
  const best = scored.find(o => o.landed.landedPrice !== null) ?? null
  const cheapest = byLanded.find(o => o.landed.landedPrice !== null) ?? null
  const radarOffers = scored.filter(o => o.landed.landedPrice !== null).slice(0, 3)
  const colors = ['#267452', '#b07d2b', '#5b7fa6']
  return <section>
    <p className="pc-group-label">{t('price.groupLabel')}: {group.label}</p>
    {best && <div className="pc-rec">
      <h3>{t('price.recommend')}: {best.channelName}</h3>
      <p><span className="pc-rec-price">{formatMoney(best.landed.landedPrice, lang)}</span>
        <span className="pc-sub"> · {t('price.score')} {best.score.total ?? t('price.noData')}
          {cheapest && cheapest !== best && <> · {t('price.cheapest')} {cheapest.channelName} {formatMoney(cheapest.landed.landedPrice, lang)}</>}
        </span></p>
      <p className="pc-sub">{best.title}</p>
      <ul className="pc-sub">
        {cheapest === best && <li>{t('price.reasonLowest', { price: formatMoney(best.landed.landedPrice, lang) })}</li>}
        {(() => {
          const strong = SCORE_DIMS.filter(dim => (best.score.dims[dim] ?? 0) >= 80)
          const missing = SCORE_DIMS.filter(dim => best.score.dims[dim] === null)
          return <>
            {strong.length > 0 && <li>{t('price.reasonStrengths', { dims: strong.map(dim => t(`price.dim.${dim}` as Parameters<typeof pt>[1])).join(lang === 'en' ? ', ' : '、') })}</li>}
            {missing.length > 0 && <li>{t('price.reasonMissing', { dims: missing.map(dim => t(`price.dim.${dim}` as Parameters<typeof pt>[1])).join(lang === 'en' ? ', ' : '、') })}</li>}
            <li>{t('price.reasonCoverage', { coverage: `${Math.round(best.score.coverage * 100)}%` })}</li>
          </>
        })()}
      </ul>
    </div>}
    <div className="pc-grid">
      {byLanded.map(offer => <OfferCard key={`${offer.channel}-${offer.url}-${offer.title}`} offer={offer}
        best={best === offer} cheapest={cheapest === offer} lang={lang} />)}
    </div>
    {radarOffers.length > 1 && <div className="pc-radar">
      <div>
        <h3 style={{ fontSize: 14 }}>{t('price.radar')}</h3>
        <svg width="160" height="160" viewBox="0 0 120 120" role="img" aria-label={t('price.radar')}>
          {[46, 32, 18].map(r => <polygon key={r} points={SCORE_DIMS.map((_, i) => {
            const a = (Math.PI * 2 * i) / SCORE_DIMS.length - Math.PI / 2
            return `${60 + r * Math.cos(a)},${60 + r * Math.sin(a)}`
          }).join(' ')} fill="none" stroke="#d7e2d9" />)}
          {radarOffers.map((offer, i) => <polygon key={i} points={radarPoints(offer)} fill={colors[i]} fillOpacity="0.18" stroke={colors[i]} strokeWidth="1.6" />)}
        </svg>
      </div>
      <div className="pc-legend">
        {radarOffers.map((offer, i) => <div key={i}><span style={{ color: colors[i] }}>●</span> {offer.channelName} · {formatMoney(offer.landed.landedPrice, lang)} · {t('price.score')} {offer.score.total ?? t('price.noData')}</div>)}
        <div>{SCORE_DIMS.map(dim => t(`price.dim.${dim}` as Parameters<typeof pt>[1])).join(' / ')}</div>
        {radarOffers.some(o => SCORE_DIMS.some(dim => o.score.dims[dim] === null)) && <div className="pc-sub">{t('price.radarNote')}</div>}
      </div>
    </div>}
    {group.recommendation && <div className="pc-section">
      <h2><ShieldCheck size={16} />{t('price.evidence')}</h2>
      <table className="pc-table"><thead><tr>
        <th>{t('price.channel')}</th><th>{t('price.landed')}</th><th>{t('price.score')}</th><th>{t('price.source')}</th><th>{t('price.fetchedAt', { date: '' }).replace(/[:：]?\s*$/, '')}</th>
      </tr></thead><tbody>
        {group.recommendation.evidence.map((entry, i) => <tr key={i}>
          <td>{entry.channel}</td><td>{formatMoney(entry.landedPrice, lang)}</td>
          <td>{entry.score ?? t('price.noData')} · {formatPercent(entry.coverage, lang)}</td>
          <td>{entry.source}</td><td>{formatDateTime(entry.fetchedAt, lang)}</td>
        </tr>)}
      </tbody></table>
    </div>}
  </section>
}

export default function PriceCompareView({ initialKeyword }: { initialKeyword?: string }) {
  const { lang } = useLang()
  const t = (key: Parameters<typeof pt>[1], vars?: Record<string, string | number>) => pt(lang, key, vars)
  const [snapshot, setSnapshot] = useState<PriceSnapshot | null>(null)
  const [loadError, setLoadError] = useState('')
  const [keyword, setKeyword] = useState(() => initialKeyword ?? decodePriceParams(window.location.search).keyword)
  const [weights, setWeights] = useState<PriceWeights>(() => decodePriceParams(window.location.search).weights)
  const [searched, setSearched] = useState(keyword)
  const [toast, setToast] = useState('')

  useEffect(() => {
    let cancelled = false
    loadPriceSnapshot((url, init) => fetch(url, { ...init, signal: AbortSignal.timeout(20000) }))
      .then(data => { if (!cancelled) setSnapshot(data) })
      .catch(error => { if (!cancelled) setLoadError(error instanceof Error ? error.message : String(error)) })
    return () => { cancelled = true }
  }, [])

  useEffect(() => {
    const url = window.location.pathname + encodePriceParams(searched, weights, lang)
    window.history.replaceState(null, '', url)
  }, [searched, weights, lang])

  const comparison: Comparison | null = useMemo(
    () => (snapshot ? findComparison(snapshot, searched) : null), [snapshot, searched])
  const channels = snapshot?.channels ?? comparison?.channels ?? []

  function runSearch() { setSearched(keyword.trim()) }
  async function share() {
    const url = window.location.href
    try { await navigator.clipboard.writeText(url); setToast(t('price.shared')) }
    catch { setToast(url) }
  }

  return <div className="pc-page">
    <style>{PRICE_CSS}</style>
    <section className="pc-hero">
      <p className="pc-eyebrow"><Scale size={15} />{t('price.eyebrow')}</p>
      <h1>{t('price.title')}</h1>
      <p className="pc-intro">{t('price.intro')}</p>
      <form className="pc-search" onSubmit={event => { event.preventDefault(); runSearch() }}>
        <input type="search" value={keyword} onChange={event => setKeyword(event.target.value)}
          placeholder={t('price.searchPlaceholder')} aria-label={t('price.searchPlaceholder')} />
        <button className="pc-btn" type="submit"><Search size={16} />{t('price.search')}</button>
        <button className="pc-btn secondary" type="button" onClick={share}><Share2 size={15} />{t('price.share')}</button>
      </form>
      <div className="pc-meta">
        {snapshot && <span>{t('price.snapshotAt', { date: formatDateTime(snapshot.generatedAt, lang), minutes: snapshot.intervalMinutes })}</span>}
        <span>{t('price.snapshotNote')}</span>
        <span>{t('price.langNote')}</span>
      </div>
      <p className="pc-disclaimer"><Info size={14} />{t('price.disclaimer')}</p>
      {toast && <p className="pc-meta" role="status">{toast}</p>}
    </section>

    <div className="pc-toolbar" aria-label={t('price.weights')}>
      <button className={`pc-chip ${weights.priceOnly ? 'active' : ''}`}
        onClick={() => setWeights(w => ({ ...w, priceOnly: !w.priceOnly }))}>
        <TrendingDown size={13} /> {t('price.priceOnly')}
      </button>
      <span className="pc-sub">{t('price.customWeights')}</span>
    </div>
    {!weights.priceOnly && <div className="pc-weights">
      {SCORE_DIMS.map(dim => <label key={dim}>
        {t(`price.dim.${dim}` as Parameters<typeof pt>[1])} · {weights[dim]}
        <input type="range" min="0" max="100" step="5" value={weights[dim]}
          onChange={event => setWeights(w => ({ ...w, [dim]: Number(event.target.value) }))} />
      </label>)}
    </div>}

    {!snapshot && !loadError && <div className="pc-empty" role="status">{t('price.searching')}</div>}
    {loadError && <div className="pc-empty" role="alert">{t('price.noSnapshot')} ({loadError})</div>}
    {snapshot && !comparison && <div className="pc-empty">{t('price.noResult')}</div>}

    {comparison && <>
      <div className="pc-meta" style={{ marginTop: 14 }}>
        <span>{t('price.channelCount', { count: formatNumber(comparison.coverage.channelCount, lang) })}</span>
        <span>{t('price.offerCount', { count: formatNumber(comparison.coverage.offerCount, lang) })}</span>
        <span>{t('price.groupCount', { count: formatNumber(comparison.coverage.groupCount, lang) })}</span>
        <span>{t('price.dropped', { count: formatNumber(comparison.droppedLowMatch, lang) })}</span>
        <span>{t('price.accessories', { count: formatNumber(comparison.accessories.length, lang) })}</span>
      </div>
      {comparison.groups.map(group => <GroupSection key={group.specKey} group={group} weights={weights} lang={lang} />)}
    </>}

    <section className="pc-section">
      <h2><Bell size={16} />{t('price.monitor')}</h2>
      <PriceCompareMonitor snapshot={snapshot} comparison={comparison} lang={lang} />
    </section>

    <section className="pc-section">
      <h2><Scale size={16} />{t('price.channels')}</h2>
      <table className="pc-table"><thead><tr>
        <th>{t('price.channels')}</th><th>{t('price.sources')}</th><th>{t('price.channelSearch')}</th>
      </tr></thead><tbody>
        {channels.map(channel => <tr key={channel.id}>
          <td><b>{channel.name}</b><div className="pc-sub">{channel.officialApi}</div></td>
          <td>{t(statusKey(channel.status))}<div className="pc-sub">{channel.note}</div>
            {channel.missingKeys && channel.missingKeys.length > 0 && <div className="pc-sub">{channel.missingKeys.join(', ')}</div>}</td>
          <td>{channel.searchUrl && <a className="pc-link" href={channelSearchUrl(channel, searched || keyword)} target="_blank" rel="noopener noreferrer">{t('price.channelSearch')}<ExternalLink size={12} /></a>}</td>
        </tr>)}
      </tbody></table>
      {comparison && comparison.sources.length > 0 && <>
        <h2 style={{ marginTop: 18 }}><RefreshCw size={16} />{t('price.sources')}</h2>
        <div className="pc-meta">
          {comparison.sources.map(source => <span key={source.name}>{t('price.sourceLine', {
            name: source.name, status: t(statusKey(source.status)),
            count: formatNumber(source.count, lang), ms: formatNumber(source.ms, lang),
          })}{source.note ? ` · ${source.note}` : ''}</span>)}
        </div>
      </>}
    </section>
  </div>
}
