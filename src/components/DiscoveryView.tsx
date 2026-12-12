import { useMemo, useState } from 'react'
import { ArrowUpRight, Bookmark, Compass, ShieldCheck, TrendingUp } from 'lucide-react'
import type { Opportunity } from '../data'
import { budgetNames, kindNames } from '../data'
import { aggregateDiscovery, discoveryItem } from '../discovery'
import type { MatchResult } from '../match'
import { formatDate } from '../format'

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
  const [direction, setDirection] = useState('all')
  const [budget, setBudget] = useState('all')
  const [difficulty, setDifficulty] = useState('all')
  const [risk, setRisk] = useState('all')
  const [sort, setSort] = useState('evidence')
  const [expanded, setExpanded] = useState<string | null>(null)

  const results = useMemo(() => aggregateDiscovery(items), [items])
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
    <div className="eyebrow"><Compass size={15} />商机发现 · 全网证据聚合</div>
    <h1>从全网信号里，<br />发现<span>值得验证的商机。</span></h1>
    <p className="editorial-intro">按主题聚合本站已收集的真实数据：全网信号、真实招募、平台入口与参考模式。趋势标签是基于发布时间新近度与频次的启发式判断，非市场调研结论；不编造市场规模与收益，样本少的主题如实标注。</p>
    {!profileFilled && <div className="profile-banner"><TrendingUp size={16} /><span>填个人画像后，可按「适合我的商机」排序（启发式匹配，非收益预测）。</span><button onClick={onFillProfile}>去填写画像</button></div>}
    <div className="discovery-filters" role="group" aria-label="商机筛选">
      <label>方向<select aria-label="商机方向" value={direction} onChange={event => setDirection(event.target.value)}>
        <option value="all">全部方向</option>{directions.map(value => <option key={value} value={value}>{value}</option>)}
      </select></label>
      <label>启动成本<select aria-label="商机启动成本" value={budget} onChange={event => setBudget(event.target.value)}>
        <option value="all">全部成本</option>{Object.entries(budgetNames).map(([key, name]) => <option key={key} value={key}>{name}</option>)}
      </select></label>
      <label>难度<select aria-label="商机难度" value={difficulty} onChange={event => setDifficulty(event.target.value)}>
        <option value="all">全部难度</option>{['入门', '进阶', '专业', '未知'].map(value => <option key={value} value={value}>{value}</option>)}
      </select></label>
      <label>风险<select aria-label="商机风险" value={risk} onChange={event => setRisk(event.target.value)}>
        <option value="all">全部风险</option>{['较低', '中等', '较高', '未知'].map(value => <option key={value} value={value}>{value}</option>)}
      </select></label>
      <label>排序<select aria-label="商机排序" value={sort} onChange={event => {
        if (event.target.value === 'match' && !profileFilled) { onFillProfile(); return }
        setSort(event.target.value)
      }}>
        <option value="evidence">证据最多</option>
        <option value="match">适合我的商机</option>
        <option value="recent">最近出现</option>
      </select></label>
    </div>
    <div className="discovery-grid">
      {visible.map(result => {
        const item = discoveryItem(result)
        const match = matches.get(item.id)
        const saved = favorites.includes(item.id)
        const isExpanded = expanded === result.theme.id
        return <article className="discovery-card" key={result.theme.id} data-discovery-id={result.theme.id}>
          <div className="discovery-card-head">
            <div>
              <h2>{result.theme.name}</h2>
              <span>{result.theme.direction} · 适合：{result.theme.suitableFor}</span>
            </div>
            <span className={`trend-tag trend-${result.trend}`}>{result.trend}</span>
          </div>
          <p>{result.theme.description}</p>
          <div className="discovery-evidence-counts">
            <span>真实项目 <b>{result.counts.projects}</b></span>
            <span>信号 <b>{result.counts.signals}</b></span>
            <span>真实职位 <b>{result.counts.jobs}</b></span>
            <span>平台入口 <b>{result.counts.platforms}</b></span>
            <span>参考模式 <b>{result.counts.references}</b></span>
            <span>覆盖渠道 <b>{result.channelCount}</b></span>
            <span>最近出现 <b>{result.latestAt ? formatDate(result.latestAt) : '暂无'}</b></span>
          </div>
          <p className="discovery-trend-note"><TrendingUp size={13} />{result.trendNote}</p>
          <div className="discovery-meta">
            <span>启动成本：{budgetNames[result.budget]}</span>
            <span>难度：{result.difficulty}</span>
            <span>风险：{result.risk}</span>
            {match && <span className="match-tag">匹配 {match.score} 分（启发式）</span>}
          </div>
          <p className="discovery-scam"><ShieldCheck size={13} />{result.theme.scamNote}</p>
          <div className="discovery-steps"><b>第一步行动</b><ol>{result.theme.firstSteps.map(step => <li key={step}>{step}</li>)}</ol></div>
          <div className="discovery-actions">
            <button className="secondary-button" aria-expanded={isExpanded} onClick={() => setExpanded(isExpanded ? null : result.theme.id)}>
              {isExpanded ? '收起证据' : `查看证据（${result.evidence.length} 条）`}
            </button>
            <button className={`secondary-button ${saved ? 'is-saved' : ''}`} aria-pressed={saved} onClick={() => onSave(item.id)}>
              <Bookmark size={15} fill={saved ? 'currentColor' : 'none'} />{saved ? '已收藏商机' : '收藏商机'}
            </button>
          </div>
          {isExpanded && <ul className="discovery-evidence-list">
            {result.evidence.map(evidence => {
              const target = byId.get(evidence.id)
              return <li key={evidence.id}>
                <span className="evidence-kind">{kindNames[evidence.kind as keyof typeof kindNames] || evidence.kind}</span>
                {target
                  ? <button onClick={() => onOpen(target)}>{evidence.title}<ArrowUpRight size={13} /></button>
                  : <span>{evidence.title}</span>}
                <small>{evidence.platform}{evidence.publishedAt ? ` · ${formatDate(evidence.publishedAt)}` : ''}</small>
              </li>
            })}
            {!result.evidence.length && <li>暂无证据，样本不足。</li>}
          </ul>}
        </article>
      })}
    </div>
    {!visible.length && <div className="empty-state"><h3>没有匹配的商机主题</h3><p>放宽方向、成本、难度或风险筛选再试。</p></div>}
  </div>
}
