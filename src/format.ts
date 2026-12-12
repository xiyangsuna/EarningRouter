// Shared display formatting for opportunity cards, detail and comparison.
import type { Opportunity } from './data'

export const sourceStatusNames: Record<string, string> = {
  ready: '检查成功', pending: '等待检查', running: '正在采集', blocked: '访问受限',
  limited: '限流冷却', error: '检查失败', disabled: '未启用',
}

export const formatDate = (value?: string | null) =>
  value ? new Date(value).toLocaleString('zh-CN', { hour12: false }) : '尚无记录'

export function salaryText(item: Opportunity): string {
  const salary = item.salary
  if (!salary || (!salary.min && !salary.max)) return '来源未披露'
  const periodNames: Record<string, string> = {
    annual: '年', yearly: '年', monthly: '月', weekly: '周', hourly: '小时', fortnightly: '两周',
  }
  const range = salary.min && salary.max
    ? `${salary.min.toLocaleString()}–${salary.max.toLocaleString()}`
    : salary.min ? `最低 ${salary.min.toLocaleString()}` : `最高 ${salary.max!.toLocaleString()}`
  return `${salary.currency || '币种未披露'} ${range}${salary.period ? ` / ${periodNames[salary.period] || salary.period}` : ' · 周期未披露'}`
}

/** Approximate monthly CNY from salaryNorm, or '' when undisclosed. */
export function monthlySalaryText(item: Opportunity): string {
  const norm = item.salaryNorm
  if (!norm || (!norm.minMonthlyCNY && !norm.maxMonthlyCNY)) return ''
  const format = (value: number) => `¥${value.toLocaleString()}`
  if (norm.minMonthlyCNY && norm.maxMonthlyCNY && norm.minMonthlyCNY !== norm.maxMonthlyCNY) {
    return `约 ${format(norm.minMonthlyCNY)}–${format(norm.maxMonthlyCNY)}/月`
  }
  return `约 ${format((norm.maxMonthlyCNY ?? norm.minMonthlyCNY)!)}/月`
}

export const RISK_LEVEL_NAMES: Record<string, string> = { low: '低', medium: '中', high: '高' }
