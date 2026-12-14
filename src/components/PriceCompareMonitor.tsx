// 全网监控：订阅（目标价/降价/补货）、10 分钟轮次检查、站内通知、
// 按渠道价格历史曲线（SVG）、推送 Webhook 配置接口。状态存
// localStorage（priceCompare.parseMonitorState 清洗），后端实测演示
// 订阅与提醒一并展示。
import { useEffect, useMemo, useState } from 'react'
import { Bell, Play, Trash2 } from 'lucide-react'
import {
  PRICE_MONITOR_KEY, bestPoints, formatDateTime, formatMoney, historySeries,
  parseMonitorState, pt, runMonitorTick, subscriptionId,
} from '../priceCompare'
import type { Comparison, HistoryPoint, PriceMonitorState, PriceSnapshot } from '../priceCompare'

const COLORS = ['#267452', '#b07d2b', '#5b7fa6', '#a65b7f', '#6b8e4e', '#7f6ba6']

function loadState(): PriceMonitorState {
  try { return parseMonitorState(JSON.parse(window.localStorage.getItem(PRICE_MONITOR_KEY) ?? 'null')) }
  catch { return parseMonitorState(null) }
}

function HistoryChart({ points, lang }: { points: HistoryPoint[]; lang: 'zh' | 'en' }) {
  const series = useMemo(() => historySeries(points), [points])
  const all = series.flatMap(s => s.points)
  if (!all.length) return <p className="pc-sub">{pt(lang, 'price.historyEmpty')}</p>
  const prices = all.map(p => p.price)
  const rawMin = Math.min(...prices)
  const rawMax = Math.max(...prices)
  const pricePad = (rawMax - rawMin || rawMax * 0.05 || 1) * 0.15
  const min = rawMin - pricePad
  const max = rawMax + pricePad
  const times = all.map(p => Date.parse(p.at)).filter(Number.isFinite)
  const rawTMin = Math.min(...times)
  const rawTMax = Math.max(...times)
  // 最小时间窗 1 小时：相邻轮次的点不会被拉满整幅宽度
  const tSpan = Math.max(rawTMax - rawTMin, 3_600_000)
  const tMin = rawTMin - (tSpan - (rawTMax - rawTMin)) / 2
  const width = 640
  const height = 180
  const left = 76
  const right = 16
  const top = 14
  const bottom = 22
  const x = (at: string) => left + ((Date.parse(at) - tMin) / tSpan) * (width - left - right)
  const y = (price: number) => height - bottom - ((price - min) / (max - min)) * (height - top - bottom)
  return <div>
    <svg viewBox={`0 0 ${width} ${height}`} width="100%" role="img" aria-label={pt(lang, 'price.history')} style={{ background: 'var(--pc-chart-bg, transparent)' }}>
      <line x1={left} y1={height - bottom} x2={width - right} y2={height - bottom} stroke="#cfddd2" />
      <text x={left - 6} y={y(rawMax) + 4} fontSize="11" fill="#85908b" textAnchor="end">{formatMoney(rawMax, lang)}</text>
      <text x={left - 6} y={y(rawMin) + 4} fontSize="11" fill="#85908b" textAnchor="end">{formatMoney(rawMin, lang)}</text>
      {series.map((entry, seriesIndex) => <g key={entry.channel}>
        {entry.points.length > 1 && <polyline fill="none" stroke={COLORS[seriesIndex % COLORS.length]} strokeWidth="2"
          points={entry.points.map(p => `${x(p.at)},${y(p.price)}`).join(' ')} />}
        {entry.points.map((p, i) => <circle key={i} cx={x(p.at)} cy={y(p.price)} r="3.5" fill={COLORS[seriesIndex % COLORS.length]} />)}
      </g>)}
    </svg>
    <div className="pc-legend">
      {series.map((entry, i) => <span key={entry.channel} style={{ marginRight: 14 }}>
        <span style={{ color: COLORS[i % COLORS.length] }}>●</span> {entry.channel}
        {' · '}{formatMoney(entry.points[entry.points.length - 1]?.price, lang)}
        {' · '}{formatDateTime(entry.points[entry.points.length - 1]?.at, lang)}
      </span>)}
    </div>
  </div>
}

export default function PriceCompareMonitor({ snapshot, comparison, lang }: {
  snapshot: PriceSnapshot | null; comparison: Comparison | null; lang: 'zh' | 'en'
}) {
  const t = (key: Parameters<typeof pt>[1], vars?: Record<string, string | number>) => pt(lang, key, vars)
  const [state, setState] = useState<PriceMonitorState>(() => loadState())
  const [target, setTarget] = useState('')
  const [dropAlert, setDropAlert] = useState(true)
  const [restockAlert, setRestockAlert] = useState(false)
  const [webhook, setWebhook] = useState(state.pushWebhook)
  const [message, setMessage] = useState('')

  useEffect(() => {
    try { window.localStorage.setItem(PRICE_MONITOR_KEY, JSON.stringify(state)) } catch { /* private mode */ }
  }, [state])

  // 10 分钟轮次：页面打开期间定时检查（与后端 PRICE_TICK_SECONDS 同频）。
  useEffect(() => {
    if (!snapshot) return
    const timer = window.setInterval(() => {
      setState(current => runMonitorTick(current, snapshot.comparisons).state)
    }, 10 * 60 * 1000)
    return () => window.clearInterval(timer)
  }, [snapshot])

  const currentQuery = comparison?.query.keyword ?? ''
  const currentBest = comparison ? bestPoints(comparison) : []
  const bestPrice = currentBest.reduce<number | null>((acc, p) =>
    p.landedPrice !== null && (acc === null || p.landedPrice < acc) ? p.landedPrice : acc, null)

  function subscribe() {
    if (!currentQuery) return
    const targetPrice = target.trim() ? Number(target) : null
    const id = subscriptionId(currentQuery, Number.isFinite(targetPrice) ? targetPrice : null)
    setState(current => {
      const exists = current.subscriptions.some(s => s.id === id)
      const sub = {
        id, query: currentQuery, specKey: '', targetPrice: Number.isFinite(targetPrice) ? targetPrice : null,
        dropAlert, restockAlert, channels: [], active: true,
        createdAt: new Date().toISOString(), lastCheckedAt: null,
      }
      const subscriptions = exists
        ? current.subscriptions.map(s => (s.id === id ? { ...sub, createdAt: s.createdAt } : s))
        : [sub, ...current.subscriptions]
      const next = { ...current, subscriptions }
      return snapshot ? runMonitorTick(next, snapshot.comparisons).state : next
    })
    setMessage(t('price.subscribed'))
  }

  function runTick() {
    if (!snapshot) return
    const result = runMonitorTick(state, snapshot.comparisons)
    setState(result.state)
    setMessage(t('price.tickDone', { count: result.fired.length }))
    if (state.pushWebhook && result.fired.length) {
      for (const alert of result.fired) {
        void fetch(state.pushWebhook, {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ text: alert.message, alert }),
        }).catch(() => { /* push failure keeps in-app alert */ })
      }
    }
  }

  function saveWebhook() {
    setState(current => ({ ...current, pushWebhook: webhook.trim() }))
    setMessage(t('price.pushSaved'))
  }

  const demo = snapshot?.monitorDemo
  const allHistory = useMemo(() => Object.values(state.history).flat(), [state.history])

  return <div>
    <p className="pc-sub">{t('price.monitorIntro')}</p>
    <div className="pc-weights" style={{ alignItems: 'end' }}>
      <label>{t('price.targetPrice')}
        <input type="number" min="0" step="0.01" value={target}
          placeholder={bestPrice !== null ? String(bestPrice) : ''}
          onChange={event => setTarget(event.target.value)} />
      </label>
      <label style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
        <input type="checkbox" checked={dropAlert} onChange={event => setDropAlert(event.target.checked)} />{t('price.dropAlert')}
      </label>
      <label style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
        <input type="checkbox" checked={restockAlert} onChange={event => setRestockAlert(event.target.checked)} />{t('price.restockAlert')}
      </label>
      <button className="pc-btn" onClick={subscribe} disabled={!currentQuery}><Bell size={15} />{t('price.subscribe')}</button>
      <button className="pc-btn secondary" onClick={runTick} disabled={!snapshot}><Play size={15} />{t('price.runTick')}</button>
    </div>
    {message && <p className="pc-sub" role="status">{message}</p>}

    <h3 style={{ fontSize: 14, marginTop: 16 }}>{t('price.mySubs')}</h3>
    {state.subscriptions.length === 0 && <p className="pc-sub">{t('price.noSubs')}</p>}
    {state.subscriptions.map(sub => <div key={sub.id} className="pc-line" style={{ borderBottom: '1px solid #eef2ef', padding: '8px 0' }}>
      <span><b>{sub.query}</b>
        {sub.targetPrice !== null && <> · {t('price.targetPrice')} {formatMoney(sub.targetPrice, lang)}</>}
        {' · '}{sub.lastCheckedAt ? t('price.lastChecked', { date: formatDateTime(sub.lastCheckedAt, lang) }) : t('price.neverChecked')}
      </span>
      <button className="pc-link" onClick={() => setState(current => ({
        ...current, subscriptions: current.subscriptions.filter(s => s.id !== sub.id),
      }))}><Trash2 size={13} />{t('price.unsubscribe')}</button>
    </div>)}

    <h3 style={{ fontSize: 14, marginTop: 18 }}>{t('price.history')}</h3>
    <HistoryChart points={allHistory} lang={lang} />

    <h3 style={{ fontSize: 14, marginTop: 18 }}>{t('price.alerts')}</h3>
    {state.alerts.length === 0 && !demo && <p className="pc-sub">{t('price.noAlerts')}</p>}
    {state.alerts.map(alert => <div key={alert.id} className="pc-line" style={{ borderBottom: '1px solid #eef2ef', padding: '7px 0' }}>
      <span><span className="pc-badge">{t(`price.alert.${alert.kind}` as Parameters<typeof pt>[1])}</span> {alert.message}</span>
      <span>{formatDateTime(alert.createdAt, lang)}</span>
    </div>)}
    {demo && <div style={{ marginTop: 12 }}>
      <p className="pc-sub">{t('price.demoNote')}: {demo.note}</p>
      {demo.alerts.map(alert => <div key={alert.id} className="pc-line" style={{ borderBottom: '1px solid #eef2ef', padding: '7px 0' }}>
        <span><span className="pc-badge">{t(`price.alert.${alert.kind}` as Parameters<typeof pt>[1])}</span> {alert.message}</span>
        <span>{formatDateTime(alert.createdAt, lang)}</span>
      </div>)}
      <HistoryChart points={demo.history} lang={lang} />
    </div>}

    <div className="pc-weights" style={{ alignItems: 'end', marginTop: 18 }}>
      <label style={{ flex: '1 1 300px' }}>{t('price.pushWebhook')}
        <input type="url" value={webhook} onChange={event => setWebhook(event.target.value)} placeholder="https://…" />
      </label>
      <button className="pc-btn secondary" onClick={saveWebhook}>{t('price.pushSaved').split('，')[0]}</button>
    </div>
  </div>
}
