import { useEffect, useRef } from 'react'
import { Scale, Trash2, X } from 'lucide-react'
import { budgetName, categoryName, difficultyName, kindName, modeName, regionName, riskName, useLang } from '../i18n'
import type { Opportunity } from '../data'
import { salaryText } from '../format'
import type { MatchResult } from '../match'

// Side-by-side comparison of 2-3 opportunities. The table scrolls
// horizontally on small screens with the row label column pinned.
export default function ComparePanel({ items, matches, onClose, onClear, onRemove, onOpen }: {
  items: Opportunity[]
  matches: Map<string, MatchResult | null>
  onClose: () => void
  onClear: () => void
  onRemove: (id: string) => void
  onOpen: (item: Opportunity) => void
}) {
  const closeRef = useRef<HTMLButtonElement>(null)
  const { lang, t } = useLang()
  useEffect(() => {
    closeRef.current?.focus()
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose() }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [onClose])

  const rows: { label: string; value: (item: Opportunity) => string }[] = [
    { label: t('compare.row.type'), value: item => `${kindName(item.kind, lang)} · ${categoryName(item.category, lang)}` },
    { label: t('compare.row.mode'), value: item => modeName(item.mode, lang) },
    { label: t('compare.row.match'), value: item => matches.get(item.id) ? t('compare.matchScore', { score: matches.get(item.id)!.score }) : t('compare.noProfile') },
    { label: t('compare.row.cost'), value: item => item.kind === 'job' ? t('compare.salaryDeclared', { salary: salaryText(item, lang) }) : budgetName(item.budget, lang) },
    { label: t('compare.row.region'), value: item => item.kind === 'job' ? (item.locationText || t('compare.undisclosed')) : item.regions.map(region => regionName(region, lang)).join(lang === 'en' ? ', ' : '、') },
    { label: t('compare.row.difficulty'), value: item => difficultyName(item.difficulty, lang) },
    { label: t('compare.row.risk'), value: item => riskName(item.risk, lang) },
    { label: t('compare.row.revenue'), value: item => `${item.revenue}${lang === 'en' ? '; ' : '；'}${item.settlement}` },
    { label: t('compare.row.status'), value: item => item.availability === 'expired' ? t('compare.statusExpired') : item.availability === 'stale' ? t('compare.statusStale') : t('compare.statusCurrent') },
  ]

  return <div className="modal-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) onClose() }}>
    <div className="detail-modal compare-modal" role="dialog" aria-modal="true" aria-label={t('compare.aria')}>
      <div className="detail-top">
        <span className="detail-eyebrow"><Scale size={14} /> {t('compare.title', { count: items.length })}</span>
        <button ref={closeRef} className="icon-button" aria-label={t('compare.close')} onClick={onClose}><X size={21} /></button>
      </div>
      <p className="compare-note">{t('compare.note')}</p>
      <div className="compare-table-wrap">
        <table className="compare-table">
          <thead><tr>
            <th scope="col">{t('compare.item')}</th>
            {items.map(item => <th scope="col" key={item.id}>
              <button className="compare-title" onClick={() => onOpen(item)}>{item.title}</button>
              <span className="compare-platform">{item.platform}</span>
              <button className="text-button danger" aria-label={t('compare.removeAria', { title: item.title })} onClick={() => onRemove(item.id)}>{t('compare.remove')}</button>
            </th>)}
          </tr></thead>
          <tbody>
            {rows.map(row => <tr key={row.label}>
              <th scope="row">{row.label}</th>
              {items.map(item => <td key={item.id}>{row.value(item)}</td>)}
            </tr>)}
            <tr>
              <th scope="row">{t('compare.steps')}</th>
              {items.map(item => <td key={item.id}><ol className="compare-steps">
                {item.steps.map(step => <li key={step}>{step}</li>)}
              </ol></td>)}
            </tr>
          </tbody>
        </table>
      </div>
      <div className="detail-actions">
        <button className="secondary-button" onClick={onClear}><Trash2 size={15} />{t('compare.clearAll')}</button>
        <button className="primary-button" onClick={onClose}>{t('compare.continue')}</button>
      </div>
    </div>
  </div>
}
