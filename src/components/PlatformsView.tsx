import { useMemo, useState } from 'react'
import { ArrowUpRight, Globe2 } from 'lucide-react'
import type { Opportunity } from '../data'
import { PLATFORM_REGISTRY, platformTierNames } from '../platformRegistry'
import type { PlatformTier } from '../platformRegistry'

// 全平台视图：所有赚钱相关平台分层呈现，接入层级如实标注，不冒充。
export default function PlatformsView({ items, onBrowsePlatform }: {
  items: Opportunity[]
  onBrowsePlatform: (platform: string) => void
}) {
  const [group, setGroup] = useState('all')
  const [tier, setTier] = useState('all')
  const groups = [...new Set(PLATFORM_REGISTRY.map(entry => entry.group))]
  const counts = useMemo(() => {
    const map = new Map<string, { projects: number; signals: number; entries: number }>()
    for (const entry of PLATFORM_REGISTRY) map.set(entry.name, { projects: 0, signals: 0, entries: 0 })
    for (const item of items) {
      const names = [item.projectPlatform, item.signalPlatform, item.platform].filter(Boolean) as string[]
      for (const name of names) {
        const bucket = map.get(name)
        if (!bucket) continue
        if (item.kind === 'project') bucket.projects += 1
        else if (item.kind === 'signal') bucket.signals += 1
        else if (item.kind === 'platform') bucket.entries += 1
        break
      }
    }
    return map
  }, [items])
  const visible = PLATFORM_REGISTRY.filter(entry =>
    (group === 'all' || entry.group === group) && (tier === 'all' || entry.tier === tier))
  const tierCounts = PLATFORM_REGISTRY.reduce<Record<string, number>>((acc, entry) => {
    acc[entry.tier] = (acc[entry.tier] || 0) + 1
    return acc
  }, {})

  return <div className="editorial-page platforms-page">
    <div className="eyebrow"><Globe2 size={15} />全平台聚合 · 分层接入</div>
    <h1>全网平台，<br />一个入口<span>看全。</span></h1>
    <p className="editorial-intro">
      共收录 {PLATFORM_REGISTRY.length} 个平台：真实项目卡 {tierCounts.project || 0} 个平台、
      自动收集 {tierCounts.auto || 0} 个、精选目录+直达 {tierCounts.directory || 0} 个、入口指南 {tierCounts.entry || 0} 个。
      能核验具体帖子的做项目卡，能自动收集的走 RSS/API/公开预览，只能目录的明确标注层级，不冒充、不抓取无公开接口的平台。
    </p>
    <div className="discovery-filters" role="group" aria-label="平台筛选">
      <label>平台分类<select aria-label="平台分类" value={group} onChange={event => setGroup(event.target.value)}>
        <option value="all">全部分类</option>{groups.map(value => <option key={value} value={value}>{value}</option>)}
      </select></label>
      <label>接入层级<select aria-label="接入层级" value={tier} onChange={event => setTier(event.target.value)}>
        <option value="all">全部层级</option>
        {(Object.keys(platformTierNames) as PlatformTier[]).map(value =>
          <option key={value} value={value}>{platformTierNames[value]}</option>)}
      </select></label>
    </div>
    {groups.filter(value => group === 'all' || value === group).map(groupName => {
      const entries = visible.filter(entry => entry.group === groupName)
      if (!entries.length) return null
      return <section key={groupName} className="platform-group" aria-label={groupName}>
        <h2>{groupName}<span>{entries.length} 个平台</span></h2>
        <div className="platform-grid">
          {entries.map(entry => {
            const count = counts.get(entry.name) || { projects: 0, signals: 0, entries: 0 }
            return <article className="platform-card" key={entry.name} data-platform={entry.name}>
              <div className="platform-card-head">
                <b>{entry.name}</b>
                <span className={`tier-tag tier-${entry.tier}`}>{platformTierNames[entry.tier]}</span>
              </div>
              <p>{entry.note}</p>
              <div className="platform-counts">
                <span>项目卡 <b>{count.projects}</b></span>
                <span>信号 <b>{count.signals}</b></span>
                <span>入口 <b>{count.entries}</b></span>
              </div>
              <div className="platform-actions">
                {count.projects > 0 &&
                  <button onClick={() => onBrowsePlatform(entry.name)}>看真实项目<ArrowUpRight size={13} /></button>}
                <a href={entry.url} target="_blank" rel="noopener noreferrer">官方主页<ArrowUpRight size={13} /></a>
                {entry.searchUrl &&
                  <a href={entry.searchUrl.replace('{q}', encodeURIComponent('副业'))} target="_blank" rel="noopener noreferrer">搜「副业」<ArrowUpRight size={13} /></a>}
              </div>
            </article>
          })}
        </div>
      </section>
    })}
  </div>
}
