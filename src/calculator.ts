// Break-even estimator (pure, unit-testable). Every number is a user-filled
// assumption; the output is arithmetic on those assumptions, never a promise
// of orders, income or payback. The UI must label it that way and keep the
// anti-scam reminder visible next to the result.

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

const SCENARIO_FACTORS: { id: Scenario['id']; label: string; factor: number }[] = [
  { id: 'conservative', label: '保守（单量×0.5）', factor: 0.5 },
  { id: 'base', label: '中性（按自填单量）', factor: 1 },
  { id: 'optimistic', label: '乐观（单量×1.5）', factor: 1.5 },
]

function fieldError(name: string, value: number): string | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return `${name}需要填写数字`
  if (value < 0) return `${name}不能为负数`
  if (value > 1e9) return `${name}数值过大，请检查单位`
  return null
}

export function estimateBreakEven(input: CalculatorInput): CalculatorResult {
  const errors = [
    fieldError('启动成本', input.startupCost),
    fieldError('每月投入时间', input.monthlyHours),
    fieldError('预期单价', input.pricePerUnit),
    fieldError('预期每月单量', input.unitsPerMonth),
    fieldError('每月固定成本', input.monthlyCost),
  ].filter((error): error is string => Boolean(error))
  if (errors.length) return { valid: false, errors, scenarios: [] }

  const scenarios = SCENARIO_FACTORS.map(({ id, label, factor }) => {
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

export function formatPayback(months: number | null): string {
  if (months === null) return '按此假设无法回本（月净额≤0）'
  if (months === 0) return '无启动成本需回本'
  if (months < 1) return '约 1 个月内'
  return `约 ${Math.ceil(months)} 个月`
}
