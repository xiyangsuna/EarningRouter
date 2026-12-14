// 数据新鲜度条（v0.17）：明示各源上次成功时间与延迟。
// 数据来自 catalog.sources（lastSuccess/intervalMs/status）与
// hot.json（generatedAt + sources 状态/条数/耗时）。字段缺失时
// 优雅降级为「未标注」，不冒充新鲜；过期条目的降权/隐藏口径与
// freshness.ts 的 isStaleOrExpired 一致（列表排序已处理）。
import { useEffect, useState } from 'react'
import { Clock3 } from 'lucide-react'
import type { Catalog } from '../data'
import { catalogAgeLabel, relativeAge, sourceFreshness } from '../freshness'
import { sourceStatusName, useLang } from '../i18n'
import type { HotPayload } from '../hot'

function useNowTick(intervalMs = 60_000): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), intervalMs)
    return () => window.clearInterval(timer)
  }, [intervalMs])
  return now
}

export default function FreshnessBar({ catalog, hot }: {
  catalog: Catalog | null
  hot: HotPayload | null
}) {
  const now = useNowTick()
  const { lang, t, fmtDate } = useLang()
  if (!catalog && !hot) return null
  const sources = [...(catalog?.sources ?? [])]
    .filter(source => !source.disabled)
    .map(source => ({ source, freshness: sourceFreshness(source, now, lang) }))
    .sort((a, b) => (b.freshness.lagMs ?? -1) - (a.freshness.lagMs ?? -1))
  const visible = sources.slice(0, 10)
  const hiddenCount = sources.length - visible.length
  const hotOk = hot ? hot.sources.filter(source => source.status === 'ok').length : 0
  return <section className="freshness-bar" aria-label={t('perf.freshnessTitle')}>
    <div className="freshness-head">
      <span className="freshness-title"><Clock3 size={14} />{t('perf.freshnessTitle')}</span>
      {catalog && <span>{catalogAgeLabel(catalog.generatedAt, now, lang)} · {t('perf.freshnessCadence')}</span>}
      {hot && !hot.fallback && <span>{t('perf.hotRound', { age: relativeAge(Math.max(0, now - Date.parse(hot.generatedAt)), lang), interval: hot.intervalMinutes, ok: hotOk, total: hot.sources.length })}</span>}
      {hot?.fallback && <span>{t('perf.freshnessHotFallback')}</span>}
    </div>
    {visible.length > 0 && <ul className="freshness-sources">
      {visible.map(({ source, freshness }) => <li
        key={source.id}
        className={`freshness-chip freshness-${freshness.state}`}
        title={`${t('freshness.sourceTitle', { name: source.name, status: sourceStatusName(source.status || '', lang) || t('freshness.unknown'), label: freshness.label })}${source.nextRun ? t('freshness.nextRun', { date: fmtDate(source.nextRun) }) : ''}`}
      >
        <span className="freshness-dot" aria-hidden="true" />
        <b>{source.name}</b>
        <span>{freshness.label}</span>
      </li>)}
      {hiddenCount > 0 && <li className="freshness-chip freshness-more">{t('perf.freshnessMore', { count: hiddenCount })}</li>}
    </ul>}
    {catalog && visible.length === 0 && <p className="freshness-empty">{t('perf.freshnessNoSources')}</p>}
  </section>
}
