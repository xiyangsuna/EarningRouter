// Break-even estimator (pure, unit-testable). Every number is a user-filled
// assumption; the output is arithmetic on those assumptions, never a promise
// of orders, income or payback. The UI must label it that way and keep the
// anti-scam reminder visible next to the result.

import { translate } from './i18n.ts'
import type { MessageKey, UiLang } from './i18n.ts'

export type CalculatorInput = {
  startupCost: number // one-off cost to start, user's own estimate
  monthlyHours: number // hours per month the user plans to spend
  pricePerUnit: number // assumed price per order/unit
  unitsPerMonth: number // assumed orders/units per month
  monthlyCost: number // recurring monthly cost (tools, fees, materials…)
}

export type Scenario = {
  id: 'conservative' | 'base' | 'optimistic'
  label: string
  unitsPerMonth: number
  monthlyRevenue: number
  monthlyNet: number
  // Months until cumulative net covers the startup cost.
  // 0 = no startup cost to recover; null = never breaks even at this pace.
  paybackMonths: number | null
  hourlyRate: number | null // monthlyNet / monthlyHours; null when hours = 0
  annualNet: number
}

export type CalculatorResult = {
  valid: boolean
  errors: string[]
  scenarios: Scenario[]
}

export const CALCULATOR_DISCLAIMER = '测算完全基于你自填的假设（单价、单量、成本、时间），不是收入承诺或回本保证；真实单量与价格需用小规模试运行验证。'
export const CALCULATOR_SCAM_REMINDER = '防骗提醒：如果对方承诺「保证回本 / 保证单量 / 稳赚」，或要求先交押金、培训费、解锁费再给订单，直接停下核验——正规平台不会这样承诺。'

const SCENARIO_FACTORS: { id: Scenario['id']; labelKey: MessageKey; factor: number }[] = [
  { id: 'conservative', labelKey: 'calc.scenario.conservative', factor: 0.5 },
  { id: 'base', labelKey: 'calc.scenario.base', factor: 1 },
  { id: 'optimistic', labelKey: 'calc.scenario.optimistic', factor: 1.5 },
]

function fieldError(nameKey: MessageKey, value: number, lang: UiLang): string | null {
  const name = translate(lang, nameKey)
  if (typeof value !== 'number' || !Number.isFinite(value)) return translate(lang, 'calc.errorNumber', { name })
  if (value < 0) return translate(lang, 'calc.errorNegative', { name })
  if (value > 1e9) return translate(lang, 'calc.errorTooBig', { name })
  return null
}

export function estimateBreakEven(input: CalculatorInput, lang: UiLang = 'zh'): CalculatorResult {
  const errors = [
    fieldError('calc.field.startupCost', input.startupCost, lang),
    fieldError('calc.field.monthlyHours', input.monthlyHours, lang),
    fieldError('calc.field.pricePerUnit', input.pricePerUnit, lang),
    fieldError('calc.field.unitsPerMonth', input.unitsPerMonth, lang),
    fieldError('calc.field.monthlyCost', input.monthlyCost, lang),
  ].filter((error): error is string => Boolean(error))
  if (errors.length) return { valid: false, errors, scenarios: [] }

  const scenarios = SCENARIO_FACTORS.map(({ id, labelKey, factor }) => {
    const label = translate(lang, labelKey)
    const unitsPerMonth = input.unitsPerMonth * factor
    const monthlyRevenue = unitsPerMonth * input.pricePerUnit
    const monthlyNet = monthlyRevenue - input.monthlyCost
    const paybackMonths = input.startupCost === 0
      ? 0
      : monthlyNet > 0 ? input.startupCost / monthlyNet : null
    return {
      id, label, unitsPerMonth, monthlyRevenue, monthlyNet, paybackMonths,
      hourlyRate: input.monthlyHours > 0 ? monthlyNet / input.monthlyHours : null,
      annualNet: monthlyNet * 12,
    }
  })
  return { valid: true, errors: [], scenarios }
}

export function formatPayback(months: number | null, lang: UiLang = 'zh'): string {
  if (months === null) return translate(lang, 'calc.paybackNever')
  if (months === 0) return translate(lang, 'calc.paybackNone')
  if (months < 1) return translate(lang, 'calc.paybackWithinMonth')
  return translate(lang, 'calc.paybackMonths', { months: Math.ceil(months) })
}
