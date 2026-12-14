import { useMemo, useState } from 'react'
import { ArrowUpRight, Globe2 } from 'lucide-react'
import type { Opportunity } from '../data'
import { PLATFORM_REGISTRY } from '../platformRegistry'
import { platformGroupName, platformTierName, useLang } from '../i18n'
import type { PlatformTier } from '../platformRegistry'

// 全平台视图：所有赚钱相关平台分层呈现，接入层级如实标注，不冒充。
export default function PlatformsView({ items, onBrowsePlatform }: {
  items: Opportunity[]
  onBrowsePlatform: (platform: string) => void
}) {
  const { lang, t } = useLang()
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
    <div className="eyebrow"><Globe2 size={15} />{t('platforms.eyebrow')}</div>
    <h1>{t('platforms.title1')}<br />{t('platforms.title2')}<span>{t('platforms.title3')}</span></h1>
    <p className="editorial-intro">
      {t('platforms.intro', {
        total: PLATFORM_REGISTRY.length, project: tierCounts.project || 0,
        auto: tierCounts.auto || 0, directory: tierCounts.directory || 0, entry: tierCounts.entry || 0,
      })}
    </p>
    <div className="discovery-filters" role="group" aria-label={t('platforms.filtersAria')}>
      <label>{t('platforms.group')}<select aria-label={t('platforms.groupAria')} value={group} onChange={event => setGroup(event.target.value)}>
        <option value="all">{t('platforms.groupAll')}</option>{groups.map(value => <option key={value} value={value}>{platformGroupName(value, lang)}</option>)}
      </select></label>
      <label>{t('platforms.tier')}<select aria-label={t('platforms.tierAria')} value={tier} onChange={event => setTier(event.target.value)}>
        <option value="all">{t('platforms.tierAll')}</option>
        {(['project', 'auto', 'directory', 'entry'] as PlatformTier[]).map(value =>
          <option key={value} value={value}>{platformTierName(value, lang)}</option>)}
      </select></label>
    </div>
    {groups.filter(value => group === 'all' || value === group).map(groupName => {
      const entries = visible.filter(entry => entry.group === groupName)
      if (!entries.length) return null
      return <section key={groupName} className="platform-group" aria-label={platformGroupName(groupName, lang)}>
        <h2>{platformGroupName(groupName, lang)}<span>{t('platforms.groupCount', { count: entries.length })}</span></h2>
        <div className="platform-grid">
          {entries.map(entry => {
            const count = counts.get(entry.name) || { projects: 0, signals: 0, entries: 0 }
            return <article className="platform-card" key={entry.name} data-platform={entry.name}>
              <div className="platform-card-head">
                <b>{entry.name}</b>
                <span className={`tier-tag tier-${entry.tier}`}>{platformTierName(entry.tier, lang)}</span>
              </div>
              <p>{lang === 'en' ? entry.noteEn || entry.note : entry.note}</p>
              <div className="platform-counts">
                <span>{t('platforms.countProjects')} <b>{count.projects}</b></span>
                <span>{t('platforms.countSignals')} <b>{count.signals}</b></span>
                <span>{t('platforms.countEntries')} <b>{count.entries}</b></span>
              </div>
              <div className="platform-actions">
                {count.projects > 0 &&
                  <button onClick={() => onBrowsePlatform(entry.name)}>{t('platforms.viewProjects')}<ArrowUpRight size={13} /></button>}
                <a href={entry.url} target="_blank" rel="noopener noreferrer">{t('platforms.official')}<ArrowUpRight size={13} /></a>
                {entry.searchUrl &&
                  <a href={entry.searchUrl.replace('{q}', encodeURIComponent(lang === 'en' ? 'side hustle' : '副业'))} target="_blank" rel="noopener noreferrer">{t('platforms.searchSideHustle')}<ArrowUpRight size={13} /></a>}
              </div>
            </article>
          })}
        </div>
      </section>
    })}
  </div>
}
