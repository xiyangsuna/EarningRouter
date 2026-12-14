import { useMemo, useState } from 'react'
import { Calculator as CalculatorIcon, ShieldCheck } from 'lucide-react'
import { estimateBreakEven, formatPayback } from '../calculator'
import { useLang } from '../i18n'
import type { MessageKey } from '../i18n'

const fields: { key: 'startupCost' | 'monthlyHours' | 'pricePerUnit' | 'unitsPerMonth' | 'monthlyCost'; labelKey: MessageKey; placeholderKey: MessageKey }[] = [
  { key: 'startupCost', labelKey: 'calc.field.startupCost', placeholderKey: 'calc.placeholder500' },
  { key: 'monthlyHours', labelKey: 'calc.field.monthlyHours', placeholderKey: 'calc.placeholder40' },
  { key: 'pricePerUnit', labelKey: 'calc.field.pricePerUnit', placeholderKey: 'calc.placeholder200' },
  { key: 'unitsPerMonth', labelKey: 'calc.field.unitsPerMonth', placeholderKey: 'calc.placeholder4' },
  { key: 'monthlyCost', labelKey: 'calc.field.monthlyCost', placeholderKey: 'calc.placeholder50' },
]

type FieldKey = typeof fields[number]['key']

// Break-even estimator: every input is the user's own assumption. The scam
// reminder stays visible whether or not a result is shown.
export default function Calculator() {
  const { lang, t, fmtNumber } = useLang()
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
  }, lang), [values, lang])
  const money = (value: number) => fmtNumber(value, { maximumFractionDigits: 0 })

  return <section className="calculator" aria-label={t('calc.aria')}>
    <h3><CalculatorIcon size={17} />{t('calc.title')}</h3>
    <p className="calculator-note">{t('calc.disclaimer')}{t('calc.unitNote')}</p>
    <div className="calculator-fields">
      {fields.map(field => <label key={field.key} className="calculator-field">
        <span>{t(field.labelKey)}</span>
        <input
          type="number" inputMode="decimal" min="0" placeholder={t(field.placeholderKey)}
          aria-label={t(field.labelKey)} value={values[field.key]}
          onChange={event => setValues(current => ({ ...current, [field.key]: event.target.value }))}
        />
      </label>)}
    </div>
    {filled && !result.valid && <p className="calculator-error" role="alert">{result.errors.join(lang === 'en' ? '; ' : '；')}</p>}
    {filled && result.valid && <div className="calculator-table-wrap"><table className="calculator-table">
      <thead><tr><th scope="col">{t('calc.colScenario')}</th><th scope="col">{t('calc.colRevenue')}</th><th scope="col">{t('calc.colNet')}</th><th scope="col">{t('calc.colPayback')}</th><th scope="col">{t('calc.colHourly')}</th></tr></thead>
      <tbody>{result.scenarios.map(scenario => <tr key={scenario.id}>
        <th scope="row">{scenario.label}</th>
        <td>{money(scenario.monthlyRevenue)}</td>
        <td className={scenario.monthlyNet < 0 ? 'negative' : ''}>{money(scenario.monthlyNet)}</td>
        <td>{formatPayback(scenario.paybackMonths, lang)}</td>
        <td>{scenario.hourlyRate === null ? t('calc.noHours') : money(scenario.hourlyRate)}</td>
      </tr>)}</tbody>
    </table></div>}
    {!filled && <p className="calculator-empty">{t('calc.empty')}</p>}
    <p className="calculator-scam"><ShieldCheck size={15} />{t('calc.scamReminder')}</p>
  </section>
}
