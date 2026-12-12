// Personal profile + heuristic match scoring (pure, unit-testable, no DOM,
// no runtime imports so `node --test` can import this .ts directly).
//
// The score is an explainable heuristic over the dimensions the user filled
// in. It is NOT a hiring probability, order probability or income forecast,
// and the UI must say so wherever a score is shown.
import { canonicalSkill } from './insights.ts'

export type ProfileBudget = '' | 'zero' | 'low' | 'medium' | 'high'
export type ProfileRegion = '' | 'CN' | 'NA' | 'EU' | 'APAC' | 'LATAM' | 'MENA'
export type ModePreference = 'any' | 'online' | 'offline'
export type RiskPreference = '' | 'low' | 'medium' | 'high'

export type Profile = {
  skills: string[]
  region: ProfileRegion
  budget: ProfileBudget
  weeklyHours: number | null
  modePreference: ModePreference
  riskPreference: RiskPreference
}

export const emptyProfile: Profile = {
  skills: [], region: '', budget: '', weeklyHours: null,
  modePreference: 'any', riskPreference: '',
}

// Skill chips offered in the profile form; users can also add custom keywords.
export const SKILL_OPTIONS: string[] = [
  '编程', '平面设计', '视频剪辑', '写作', '文案', '外语', '英语沟通', '教学',
  '客户服务', '营销', '摄影', '手工制作', '餐饮', '维修', '数据分析', '表格',
  '办公软件', '内容创作', '社群运营', '选品', '宠物照护', '清洁', '园艺', '动手能力',
]

export const MAX_PROFILE_SKILLS = 20
export const MAX_SKILL_LENGTH = 24

const REGIONS: ProfileRegion[] = ['CN', 'NA', 'EU', 'APAC', 'LATAM', 'MENA']
const BUDGETS: ProfileBudget[] = ['zero', 'low', 'medium', 'high']

export function sanitizeSkills(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  const seen = new Set<string>()
  const skills: string[] = []
  for (const entry of value) {
    if (typeof entry !== 'string') continue
    const skill = entry.trim().slice(0, MAX_SKILL_LENGTH)
    if (!skill || seen.has(skill.toLocaleLowerCase())) continue
    seen.add(skill.toLocaleLowerCase())
    skills.push(skill)
    if (skills.length >= MAX_PROFILE_SKILLS) break
  }
  return skills
}

// Validate anything read back from localStorage / import files. Never throws.
export function parseProfile(value: unknown): Profile {
  if (!value || typeof value !== 'object') return { ...emptyProfile, skills: [] }
  const raw = value as Record<string, unknown>
  const hours = typeof raw.weeklyHours === 'number' && Number.isFinite(raw.weeklyHours)
    ? Math.min(80, Math.max(0, Math.round(raw.weeklyHours))) : null
  return {
    skills: sanitizeSkills(raw.skills),
    region: REGIONS.includes(raw.region as ProfileRegion) ? raw.region as ProfileRegion : '',
    budget: BUDGETS.includes(raw.budget as ProfileBudget) ? raw.budget as ProfileBudget : '',
    weeklyHours: hours && hours > 0 ? hours : null,
    modePreference: raw.modePreference === 'online' || raw.modePreference === 'offline'
      ? raw.modePreference : 'any',
    riskPreference: raw.riskPreference === 'low' || raw.riskPreference === 'medium' || raw.riskPreference === 'high'
      ? raw.riskPreference : '',
  }
}

// A profile counts as filled when at least one dimension is set. With an
// empty profile the UI must guide the user to fill it instead of showing a
// fabricated score.
export function isProfileFilled(profile: Profile): boolean {
  return profile.skills.length > 0 || profile.region !== '' || profile.budget !== ''
    || profile.weeklyHours !== null || profile.modePreference !== 'any'
    || profile.riskPreference !== ''
}

// Structural subset of an opportunity the scorer needs (avoids importing
// data.ts at runtime).
export type MatchableItem = {
  title: string
  subtitle?: string
  description?: string
  platform?: string
  mode: string
  budget: string
  regions: string[]
  difficulty: string
  skills: string[]
  risk: string
  availability?: string
  kind?: string
  timezoneText?: string
  salaryNorm?: { minMonthlyCNY: number | null; maxMonthlyCNY: number | null } | null
}

export type MatchResult = {
  score: number // 0-100 heuristic, rounded
  reasons: string[] // human-readable positives / neutrals
  warnings: string[] // human-readable mismatches to verify
}

const BUDGET_ORDER: Record<string, number> = { zero: 0, low: 1, medium: 2, high: 3 }
const RISK_ORDER: Record<string, number> = { '较低': 0, '中等': 1, '较高': 2 }
const RISK_PREFERENCE_ORDER: Record<string, number> = { low: 0, medium: 1, high: 2 }
export const REGION_LABELS: Record<string, string> = {
  global: '明确全球远程', CN: '中国大陆', NA: '北美', EU: '欧洲', APAC: '亚太',
  LATAM: '拉美', MENA: '非洲 / 中东', unknown: '地区待核验',
}
export const BUDGET_LABELS: Record<string, string> = {
  zero: '无需新增资金', low: '低于 $100', medium: '$100–1,000', high: '$1,000 以上',
  unknown: '来源未披露',
}

function skillHits(profile: Profile, item: MatchableItem): string[] {
  const haystack = [item.title, item.subtitle ?? '', item.description ?? '',
    item.platform ?? '', ...item.skills].join(' ').toLocaleLowerCase()
  const itemCanonical = new Set(item.skills.map(skill => canonicalSkill(skill).toLocaleLowerCase()))
  return profile.skills.filter(skill => {
    const needle = skill.toLocaleLowerCase()
    // Synonym-aware: profile "ReactJS" hits item skill "React",
    // profile "前端" hits item skill "编程".
    if (itemCanonical.has(canonicalSkill(skill).toLocaleLowerCase())) return true
    return haystack.includes(needle)
      || item.skills.some(tag => tag.toLocaleLowerCase().includes(needle)
        || needle.includes(tag.toLocaleLowerCase()))
  })
}

// Representative UTC offsets per profile region, for timezone-fit notes.
const REGION_UTC: Record<string, number[]> = {
  CN: [8], NA: [-8, -7, -6, -5, -4], EU: [0, 1, 2], APAC: [8, 9, 10],
  LATAM: [-6, -5, -4, -3], MENA: [2, 3, 4],
}

function timezoneNote(profile: Profile, item: MatchableItem): string | null {
  if (!profile.region || !item.timezoneText) return null
  const match = item.timezoneText.match(/UTC 时区：([-\d,\s]+)/)
  if (!match) return null
  const offsets = match[1].split(',').map(value => Number(value.trim())).filter(Number.isFinite)
  if (!offsets.length) return null
  const mine = REGION_UTC[profile.region] ?? []
  const compatible = offsets.some(offset => mine.some(own => Math.abs(offset - own) <= 3))
  return compatible
    ? `时区要求（UTC ${offsets.join('/')}）与${REGION_LABELS[profile.region]}工作时间大致兼容`
    : `时区要求（UTC ${offsets.join('/')}）与${REGION_LABELS[profile.region]}时差较大，确认能否配合对方工作时间`
}

// Returns null when the profile is empty (no fake score). Otherwise scores
// only the filled dimensions and renormalizes to 0-100, so a partial profile
// is not punished for dimensions the user never answered.
export function scoreOpportunity(profile: Profile, item: MatchableItem): MatchResult | null {
  if (!isProfileFilled(profile)) return null
  const reasons: string[] = []
  const warnings: string[] = []
  let earned = 0
  let possible = 0
  const add = (weight: number, ratio: number) => {
    possible += weight
    earned += weight * Math.min(1, Math.max(0, ratio))
  }

  if (profile.skills.length) {
    const hits = skillHits(profile, item)
    add(35, hits.length / profile.skills.length)
    if (hits.length) reasons.push(`技能命中：${hits.join('、')}`)
    else warnings.push('未命中你填写的技能/关键词，需确认能否迁移已有经验')
  }

  if (profile.budget) {
    const itemBudget = BUDGET_ORDER[item.budget]
    const limit = BUDGET_ORDER[profile.budget]
    if (item.kind === 'job') {
      // Jobs need no startup capital; compare against disclosed salary
      // instead of pretending the unknown budget is a cost.
      add(20, 1)
      const monthly = item.salaryNorm?.maxMonthlyCNY ?? item.salaryNorm?.minMonthlyCNY
      if (monthly) reasons.push(`职位无需启动资金；来源声明薪资折算约 ¥${monthly.toLocaleString()}/月（固定汇率估算，非到手收入）`)
      else warnings.push('职位无需启动资金，但薪资来源未披露，申请前确认报酬与结算周期')
    } else if (itemBudget === undefined) {
      add(20, 0.5)
      warnings.push('启动成本来源未披露，投入前先核验实际费用')
    } else if (itemBudget <= limit) {
      add(20, 1)
      reasons.push(`启动成本（${BUDGET_LABELS[item.budget]}）在你的预算上限内`)
    } else if (itemBudget === limit + 1) {
      add(20, 0.4)
      warnings.push(`启动成本（${BUDGET_LABELS[item.budget]}）略超你的预算上限`)
    } else {
      add(20, 0)
      warnings.push(`启动成本（${BUDGET_LABELS[item.budget]}）明显超出你的预算上限`)
    }
  }

  if (profile.region) {
    if (item.regions.includes('global')) {
      add(20, 1)
      reasons.push('明确全球远程，地区限制相对少（仍需核验收款与税务）')
    } else if (item.regions.includes(profile.region)) {
      add(20, 1)
      reasons.push(`适用地区包含${REGION_LABELS[profile.region]}`)
    } else if (!item.regions.length || item.regions.includes('unknown')) {
      add(20, 0.5)
      warnings.push('地区/资格待核验，确认你所在地能否申请与收款')
    } else {
      add(20, 0)
      warnings.push(`地区可能不符：该机会标注为${item.regions.map(r => REGION_LABELS[r] ?? r).join('、')}`)
    }
    const tz = timezoneNote(profile, item)
    if (tz) (tz.includes('大致兼容') ? reasons : warnings).push(tz)
  }

  if (profile.modePreference !== 'any') {
    const label = profile.modePreference === 'online' ? '线上' : '线下实体'
    if (item.mode === profile.modePreference) {
      add(10, 1)
      reasons.push(`形式符合你的${label}偏好`)
    } else if (item.mode === 'hybrid') {
      add(10, 0.7)
      reasons.push(`线上+线下混合，可部分按${label}方式开展`)
    } else {
      add(10, 0)
      warnings.push(`形式与你的${label}偏好不符`)
    }
  }

  if (profile.riskPreference) {
    const itemRisk = RISK_ORDER[item.risk]
    const tolerance = RISK_PREFERENCE_ORDER[profile.riskPreference]
    if (itemRisk === undefined) {
      add(10, 0.5)
      warnings.push('相对风险未标注，投入前自行评估')
    } else if (itemRisk <= tolerance) {
      add(10, 1)
      reasons.push(`相对风险「${item.risk}」在你的可接受范围内`)
    } else if (itemRisk === tolerance + 1) {
      add(10, 0.3)
      warnings.push(`相对风险「${item.risk}」高于你的风险偏好`)
    } else {
      add(10, 0)
      warnings.push(`相对风险「${item.risk}」明显高于你的风险偏好`)
    }
  }

  if (profile.weeklyHours !== null) {
    const hours = profile.weeklyHours
    if (item.difficulty === '入门') {
      add(5, 1)
      reasons.push('入门门槛，碎片时间也能先小规模试')
    } else if (item.difficulty === '进阶') {
      add(5, hours >= 5 ? 1 : hours >= 2 ? 0.6 : 0.3)
      if (hours < 5) warnings.push(`进阶门槛，你每周约 ${hours} 小时，起步节奏可能偏慢`)
      else reasons.push(`每周约 ${hours} 小时，够推进进阶门槛的起步`)
    } else if (item.difficulty === '专业') {
      add(5, hours >= 10 ? 1 : hours >= 5 ? 0.6 : 0.25)
      if (hours < 10) warnings.push(`专业门槛通常需要持续投入，你每周约 ${hours} 小时需量力而行`)
      else reasons.push(`每周约 ${hours} 小时，接近专业门槛的持续投入需求`)
    } else {
      add(5, 0.6)
      warnings.push('上手门槛未知，先看原始说明评估所需时间')
    }
  }

  let score = possible ? (earned / possible) * 100 : 0
  if (item.availability === 'expired') {
    score *= 0.5
    warnings.push('该机会已过期/下架，匹配分已降权，仅供回看')
  } else if (item.availability === 'stale') {
    score *= 0.85
    warnings.push('旧快照数据，匹配分已降权，请重新核验当前状态')
  }
  return { score: Math.round(Math.min(100, Math.max(0, score))), reasons, warnings }
}

export const MATCH_DISCLAIMER = '匹配分是基于你填写画像的启发式排序（技能/预算/地区/形式/风险/时间），不是录用概率、订单概率或收入预测；资格与成本仍需逐条核验。'
