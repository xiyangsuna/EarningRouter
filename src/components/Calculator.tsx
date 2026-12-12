import { useMemo, useState } from 'react'
import { Calculator as CalculatorIcon, ShieldCheck } from 'lucide-react'
import { CALCULATOR_DISCLAIMER, CALCULATOR_SCAM_REMINDER, estimateBreakEven, formatPayback } from '../calculator'

const fields = [
  { key: 'startupCost', label: '启动成本（一次性）', placeholder: '如 500' },
  { key: 'monthlyHours', label: '每月投入时间（小时）', placeholder: '如 40' },
  { key: 'pricePerUnit', label: '预期单价（每单/每件）', placeholder: '如 200' },
  { key: 'unitsPerMonth', label: '预期每月单量', placeholder: '如 4' },
  { key: 'monthlyCost', label: '每月固定成本（工具/材料/平台费）', placeholder: '如 50' },
] as const

type FieldKey = typeof fields[number]['key']

const money = (value: number) =>
  value.toLocaleString('zh-CN', { maximumFractionDigits: 0 })

// Break-even estimator: every input is the user's own assumption. The scam
// reminder stays visible whether or not a result is shown.
export default function Calculator() {
  const [values, setValues] = useState<Record<FieldKey, string>>({
    startupCost: '', monthlyHours: '', pricePerUnit: '', unitsPerMonth: '', monthlyCost: '',
  })
  const filled = fields.some(field => values[field.key].trim() !== '')
  const result = useMemo(() => estimateBreakEven({
    startupCost: Number(values.startupCost || 0),
    monthlyHours: Number(values.monthlyHours || 0),
    pricePerUnit: Number(values.pricePerUnit || 0),
    unitsPerMonth: Number(values.unitsPerMonth || 0),
    monthlyCost: Number(values.monthlyCost || 0),
  }), [values])

  return <section className="calculator" aria-label="成本回本测算">
    <h3><CalculatorIcon size={17} />成本回本测算（自填假设）</h3>
    <p className="calculator-note">{CALCULATOR_DISCLAIMER}金额单位自定，保持一致即可。</p>
    <div className="calculator-fields">
      {fields.map(field => <label key={field.key} className="calculator-field">
        <span>{field.label}</span>
        <input
          type="number" inputMode="decimal" min="0" placeholder={field.placeholder}
          aria-label={field.label} value={values[field.key]}
          onChange={event => setValues(current => ({ ...current, [field.key]: event.target.value }))}
        />
      </label>)}
    </div>
    {filled && !result.valid && <p className="calculator-error" role="alert">{result.errors.join('；')}</p>}
    {filled && result.valid && <div className="calculator-table-wrap"><table className="calculator-table">
      <thead><tr><th scope="col">情景</th><th scope="col">月收入假设</th><th scope="col">月净额</th><th scope="col">回本周期</th><th scope="col">折算时薪</th></tr></thead>
      <tbody>{result.scenarios.map(scenario => <tr key={scenario.id}>
        <th scope="row">{scenario.label}</th>
        <td>{money(scenario.monthlyRevenue)}</td>
        <td className={scenario.monthlyNet < 0 ? 'negative' : ''}>{money(scenario.monthlyNet)}</td>
        <td>{formatPayback(scenario.paybackMonths)}</td>
        <td>{scenario.hourlyRate === null ? '未填时间' : money(scenario.hourlyRate)}</td>
      </tr>)}</tbody>
    </table></div>}
    {!filled && <p className="calculator-empty">填入你自己的成本、单价与单量假设后，这里会给出保守/中性/乐观三种情景的回本周期与折算时薪。</p>}
    <p className="calculator-scam"><ShieldCheck size={15} />{CALCULATOR_SCAM_REMINDER}</p>
  </section>
}
