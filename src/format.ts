// Shared display formatting for opportunity cards, detail and comparison.
// All formatters take an optional UI language (default 'zh' keeps the
// historical output for unit tests); numbers/dates go through Intl.
import type { Opportunity } from './data'
import { formatDateTime, formatNumber, translate } from './i18n.ts'
import type { MessageKey, UiLang } from './i18n.ts'

export const sourceStatusNames: Record<string, string> = {
  ready: '检查成功', pending: '等待检查', running: '正在采集', blocked: '访问受限',
  limited: '限流冷却', error: '检查失败', disabled: '未启用',
}

export const formatDate = (value?: string | null, lang: UiLang = 'zh') =>
  formatDateTime(value, lang)

export function salaryText(item: Opportunity, lang: UiLang = 'zh'): string {
  const salary = item.salary
  if (!salary || (!salary.min && !salary.max)) return translate(lang, 'format.salaryUndisclosed')
  const number = (value: number) => formatNumber(value, lang)
  const range = salary.min && salary.max
    ? `${number(salary.min)}–${number(salary.max)}`
    : salary.min
      ? translate(lang, 'format.salaryMin', { value: number(salary.min) })
      : translate(lang, 'format.salaryMax', { value: number(salary.max!) })
  const periodKey = `period.${salary.period}` as MessageKey
  const period = salary.period
    ? ` / ${translate(lang, periodKey) === periodKey ? salary.period : translate(lang, periodKey)}`
    : translate(lang, 'format.periodUndisclosed')
  return `${salary.currency || translate(lang, 'format.currencyUndisclosed')} ${range}${period}`
}

/** Approximate monthly CNY from salaryNorm, or '' when undisclosed. */
export function monthlySalaryText(item: Opportunity, lang: UiLang = 'zh'): string {
  const norm = item.salaryNorm
  if (!norm || (!norm.minMonthlyCNY && !norm.maxMonthlyCNY)) return ''
  const number = (value: number) => formatNumber(value, lang)
  if (norm.minMonthlyCNY && norm.maxMonthlyCNY && norm.minMonthlyCNY !== norm.maxMonthlyCNY) {
    return translate(lang, 'format.monthlyApprox', { min: number(norm.minMonthlyCNY), max: number(norm.maxMonthlyCNY) })
  }
  return translate(lang, 'format.monthlyApproxSingle', { value: number((norm.maxMonthlyCNY ?? norm.minMonthlyCNY)!) })
}

export const RISK_LEVEL_NAMES: Record<string, string> = { low: '低', medium: '中', high: '高' }
