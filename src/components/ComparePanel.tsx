import { useEffect, useRef } from 'react'
import { Scale, Trash2, X } from 'lucide-react'
import { budgetNames, categories, kindNames, modeNames, regionNames } from '../data'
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
  useEffect(() => {
    closeRef.current?.focus()
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose() }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [onClose])

  const rows: { label: string; value: (item: Opportunity) => string }[] = [
    { label: '类型', value: item => `${kindNames[item.kind]} · ${categories.find(cat => cat.id === item.category)?.name ?? ''}` },
    { label: '形式', value: item => modeNames[item.mode] },
    { label: '匹配分（启发式）', value: item => matches.get(item.id) ? `${matches.get(item.id)!.score} 分` : '未填画像，不评分' },
    { label: '启动成本 / 薪资', value: item => item.kind === 'job' ? `来源声明薪资：${salaryText(item)}` : budgetNames[item.budget] },
    { label: '地区', value: item => item.kind === 'job' ? (item.locationText || '来源未披露') : item.regions.map(region => regionNames[region]).join('、') },
    { label: '上手难度', value: item => item.difficulty },
    { label: '相对风险', value: item => item.risk },
    { label: '收入与结算', value: item => `${item.revenue}；${item.settlement}` },
    { label: '状态', value: item => item.availability === 'expired' ? '已过期 / 下架' : item.availability === 'stale' ? '旧快照，需重新核验' : '当前目录内' },
  ]

  return <div className="modal-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) onClose() }}>
    <div className="detail-modal compare-modal" role="dialog" aria-modal="true" aria-label="机会对比">
      <div className="detail-top">
        <span className="detail-eyebrow"><Scale size={14} /> 机会对比（{items.length} 条）</span>
        <button ref={closeRef} className="icon-button" aria-label="关闭对比" onClick={onClose}><X size={21} /></button>
      </div>
      <p className="compare-note">对比只并排展示目录已有信息与你的画像匹配启发分，不代表收益高低；成本、资格与结算仍需逐条核验原始来源。</p>
      <div className="compare-table-wrap">
        <table className="compare-table">
          <thead><tr>
            <th scope="col">对比项</th>
            {items.map(item => <th scope="col" key={item.id}>
              <button className="compare-title" onClick={() => onOpen(item)}>{item.title}</button>
              <span className="compare-platform">{item.platform}</span>
              <button className="text-button danger" aria-label={`从对比移除${item.title}`} onClick={() => onRemove(item.id)}>移除</button>
            </th>)}
          </tr></thead>
          <tbody>
            {rows.map(row => <tr key={row.label}>
              <th scope="row">{row.label}</th>
              {items.map(item => <td key={item.id}>{row.value(item)}</td>)}
            </tr>)}
            <tr>
              <th scope="row">起步步骤</th>
              {items.map(item => <td key={item.id}><ol className="compare-steps">
                {item.steps.map(step => <li key={step}>{step}</li>)}
              </ol></td>)}
            </tr>
          </tbody>
        </table>
      </div>
      <div className="detail-actions">
        <button className="secondary-button" onClick={onClear}><Trash2 size={15} />清除对比</button>
        <button className="primary-button" onClick={onClose}>继续探索</button>
      </div>
    </div>
  </div>
}
