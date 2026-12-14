import { useMemo, useState } from 'react'
import { ArrowUpRight, Bookmark, Compass, ShieldCheck, TrendingUp } from 'lucide-react'
import type { Opportunity } from '../data'
import { aggregateDiscovery, discoveryItem, themeText } from '../discovery'
import type { MatchResult } from '../match'
import { budgetName, difficultyName, kindName, riskName, topicName, trendName, useLang } from '../i18n'

// 商机发现：基于本站真实收集数据（职位+信号+入口+参考模式）的主题聚合。
// 趋势为启发式标签，非市场调研；不编造市场规模/收益。
export default function DiscoveryView({ items, favorites, matches, profileFilled, onOpen, onSave, onFillProfile }: {
  items: Opportunity[]
  favorites: string[]
  matches: Map<string, MatchResult | null>
  profileFilled: boolean
  onOpen: (item: Opportunity) => void
  onSave: (id: string) => void
  onFillProfile: () => void
}) {
  const { lang, t, fmtDate } = useLang()
  const [direction, setDirection] = useState('all')
  const [budget, setBudget] = useState('all')
  const [difficulty, setDifficulty] = useState('all')
  const [risk, setRisk] = useState('all')
  const [sort, setSort] = useState('evidence')
  const [expanded, setExpanded] = useState<string | null>(null)

  const results = useMemo(() => aggregateDiscovery(items, Date.now(), lang), [items, lang])
  const byId = useMemo(() => new Map(items.map(item => [item.id, item])), [items])
  const directions = [...new Set(results.map(result => result.theme.direction))]
  const visible = results
    .filter(result =>
      (direction === 'all' || result.theme.direction === direction) &&
      (budget === 'all' || result.budget === budget) &&
      (difficulty === 'all' || result.difficulty === difficulty) &&
      (risk === 'all' || result.risk === risk))
    .sort((a, b) => sort === 'match'
      ? (matches.get(`discovery-${b.theme.id}`)?.score ?? -1) - (matches.get(`discovery-${a.theme.id}`)?.score ?? -1)
      : sort === 'recent'
        ? String(b.latestAt || '').localeCompare(String(a.latestAt || ''))
        : b.counts.total - a.counts.total)

  return <div className="editorial-page discovery-page">
    <div className="eyebrow"><Compass size={15} />{t('discovery.eyebrow')}</div>
    <h1>{t('discovery.title1')}<br />{t('discovery.title2')}<span>{t('discovery.title3')}</span></h1>
    <p className="editorial-intro">{t('discovery.intro')}</p>
    {!profileFilled && <div className="profile-banner"><TrendingUp size={16} /><span>{t('discovery.profileBanner')}</span><button onClick={onFillProfile}>{t('profileBanner.fill')}</button></div>}
    <div className="discovery-filters" role="group" aria-label={t('discovery.filtersAria')}>
      <label>{t('discovery.direction')}<select aria-label={t('discovery.directionAria')} value={direction} onChange={event => setDirection(event.target.value)}>
        <option value="all">{t('discovery.directionAll')}</option>{directions.map(value => <option key={value} value={value}>{topicName(value, lang)}</option>)}
      </select></label>
      <label>{t('discovery.budget')}<select aria-label={t('discovery.budgetAria')} value={budget} onChange={event => setBudget(event.target.value)}>
        <option value="all">{t('discovery.budgetAll')}</option>{['zero', 'low', 'medium', 'high', 'unknown'].map(key => <option key={key} value={key}>{budgetName(key, lang)}</option>)}
      </select></label>
      <label>{t('discovery.difficulty')}<select aria-label={t('discovery.difficultyAria')} value={difficulty} onChange={event => setDifficulty(event.target.value)}>
        <option value="all">{t('discovery.difficultyAll')}</option>{['入门', '进阶', '专业', '未知'].map(value => <option key={value} value={value}>{difficultyName(value, lang)}</option>)}
      </select></label>
      <label>{t('discovery.risk')}<select aria-label={t('discovery.riskAria')} value={risk} onChange={event => setRisk(event.target.value)}>
        <option value="all">{t('discovery.riskAll')}</option>{['较低', '中等', '较高', '未知'].map(value => <option key={value} value={value}>{riskName(value, lang)}</option>)}
      </select></label>
      <label>{t('discovery.sort')}<select aria-label={t('discovery.sortAria')} value={sort} onChange={event => {
        if (event.target.value === 'match' && !profileFilled) { onFillProfile(); return }
        setSort(event.target.value)
      }}>
        <option value="evidence">{t('discovery.sortEvidence')}</option>
        <option value="match">{t('discovery.sortMatch')}</option>
        <option value="recent">{t('discovery.sortRecent')}</option>
      </select></label>
    </div>
    <div className="discovery-grid">
      {visible.map(result => {
        const item = discoveryItem(result, lang)
        const text = themeText(result.theme, lang)
        const match = matches.get(item.id)
        const saved = favorites.includes(item.id)
        const isExpanded = expanded === result.theme.id
        return <article className="discovery-card" key={result.theme.id} data-discovery-id={result.theme.id}>
          <div className="discovery-card-head">
            <div>
              <h2>{text.name}</h2>
              <span>{topicName(result.theme.direction, lang)} · {t('discovery.suitable', { text: text.suitableFor })}</span>
            </div>
            <span className={`trend-tag trend-${result.trend}`}>{trendName(result.trend, lang)}</span>
          </div>
          <p>{text.description}</p>
          <div className="discovery-evidence-counts">
            <span>{t('discovery.countProjects')} <b>{result.counts.projects}</b></span>
            <span>{t('discovery.countSignals')} <b>{result.counts.signals}</b></span>
            <span>{t('discovery.countJobs')} <b>{result.counts.jobs}</b></span>
            <span>{t('discovery.countPlatforms')} <b>{result.counts.platforms}</b></span>
            <span>{t('discovery.countReferences')} <b>{result.counts.references}</b></span>
            <span>{t('discovery.countChannels')} <b>{result.channelCount}</b></span>
            <span>{t('discovery.latest')} <b>{result.latestAt ? fmtDate(result.latestAt) : t('discovery.none')}</b></span>
          </div>
          <p className="discovery-trend-note"><TrendingUp size={13} />{result.trendNote}</p>
          <div className="discovery-meta">
            <span>{t('discovery.metaBudget', { value: budgetName(result.budget, lang) })}</span>
            <span>{t('discovery.metaDifficulty', { value: difficultyName(result.difficulty, lang) })}</span>
            <span>{t('discovery.metaRisk', { value: riskName(result.risk, lang) })}</span>
            {match && <span className="match-tag">{t('discovery.matchTag', { score: match.score })}</span>}
          </div>
          <p className="discovery-scam"><ShieldCheck size={13} />{text.scamNote}</p>
          <div className="discovery-steps"><b>{t('discovery.firstSteps')}</b><ol>{text.firstSteps.map(step => <li key={step}>{step}</li>)}</ol></div>
          <div className="discovery-actions">
            <button className="secondary-button" aria-expanded={isExpanded} onClick={() => setExpanded(isExpanded ? null : result.theme.id)}>
              {isExpanded ? t('discovery.collapse') : t('discovery.viewEvidence', { count: result.evidence.length })}
            </button>
            <button className={`secondary-button ${saved ? 'is-saved' : ''}`} aria-pressed={saved} onClick={() => onSave(item.id)}>
              <Bookmark size={15} fill={saved ? 'currentColor' : 'none'} />{saved ? t('discovery.saved') : t('discovery.save')}
            </button>
          </div>
          {isExpanded && <ul className="discovery-evidence-list">
            {result.evidence.map(evidence => {
              const target = byId.get(evidence.id)
              return <li key={evidence.id}>
                <span className="evidence-kind">{kindName(evidence.kind, lang)}</span>
                {target
                  ? <button onClick={() => onOpen(target)}>{evidence.title}<ArrowUpRight size={13} /></button>
                  : <span>{evidence.title}</span>}
                <small>{evidence.platform}{evidence.publishedAt ? ` · ${fmtDate(evidence.publishedAt)}` : ''}</small>
              </li>
            })}
            {!result.evidence.length && <li>{t('discovery.noEvidence')}</li>}
          </ul>}
        </article>
      })}
    </div>
    {!visible.length && <div className="empty-state"><h3>{t('discovery.emptyTitle')}</h3><p>{t('discovery.emptyText')}</p></div>}
  </div>
}
