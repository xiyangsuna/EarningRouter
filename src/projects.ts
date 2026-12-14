// 真实项目库（前端）：用户导入链接一键转项目卡，本地保存。
// 每张卡必须有原文链接；步骤为核验动作，原文方法未知时如实标注。
import type { Opportunity } from './data.ts'
import { detectSignalPlatform } from './signals.ts'
import { authorKeyOf, deriveEvidence, deriveOutcome, extractGrowthChannels, parseMonthlyRevenueUSD, revenueBandOf } from './evidence.ts'
import type { ImportedSignal } from './signals.ts'
import { translate } from './i18n.ts'
import type { UiLang } from './i18n.ts'

export const PROJECT_CATEGORY_RULES: [string, RegExp][] = [
  ['跨境电商', /dropship|shopify|amazon|etsy|跨境|外贸|独立站|temu|速卖通/i],
  ['AI工具变现', /\bai\b|chatgpt|claude|人工智能|智能体|自动化/i],
  ['数字产品', /digital product|template|ebook|kdp|saas|app|模板|电子书|数字产品/i],
  ['内容带货', /tiktok|带货|短视频|直播|小红书|抖音|粉丝|内容/i],
  ['实体小生意', /摆摊|开店|加盟|实体|小吃|市集/i],
  ['本地服务', /家教|本地|上门|维修|保洁|摄影/i],
  ['平台任务', /标注|任务|问卷|survey/i],
  ['技能接单', /freelanc|接单|设计|剪辑|翻译|开发|编程|写作/i],
  ['远程工作', /remote|远程|招聘/i],
]

export function classifyProjectCategory(text: string): string {
  for (const [name, pattern] of PROJECT_CATEGORY_RULES) {
    if (pattern.test(text)) return name
  }
  return '技能接单'
}

const CATEGORY_MAP: Record<string, Opportunity['category']> = {
  'AI工具变现': 'digital', '跨境电商': 'commerce', '内容带货': 'content',
  '技能接单': 'freelance', '数字产品': 'digital', '本地服务': 'local',
  '实体小生意': 'retail', '平台任务': 'tasks', '远程工作': 'freelance',
}

/** Imported link -> project card (local only, no content fetching). */
export function importedProjectItems(signals: ImportedSignal[], lang: UiLang = 'zh'): Opportunity[] {
  return signals.map(signal => {
    const platform = detectSignalPlatform(signal.url)?.platform || translate(lang, 'import.otherPlatform')
    const title = signal.title || translate(lang, 'import.projectTitle', { platform })
    const category = classifyProjectCategory(`${title} ${signal.topic} ${signal.tags.join(' ')}`)
    // 打卡清单（steps）与 detail.firstWeek 共用同一组核验动作文案，
    // 保证详情页「按天计划」与下方打卡下标一一对应。
    const steps = [
      translate(lang, 'import.projectStep1', { platform }),
      translate(lang, 'import.projectStep2'),
      translate(lang, 'import.projectStep3'),
      translate(lang, 'import.projectStep4'),
    ]
    return {
      id: `project-imported-${signal.id.replace(/^imported-/, '')}`,
      title,
      subtitle: translate(lang, 'import.projectSubtitle', { platform }),
      description: signal.note || translate(lang, 'import.projectDesc'),
      category: CATEGORY_MAP[category],
      projectCategory: category,
      projectPlatform: platform,
      platform,
      author: translate(lang, 'import.myImport'),
      mark: platform.slice(0, 1),
      color: '#eef6f0',
      mode: 'online',
      budget: 'unknown',
      regions: ['global'],
      difficulty: '未知',
      skills: [category, ...signal.tags],
      revenue: translate(lang, 'import.projectRevenue'),
      revenueClaim: null,
      settlement: translate(lang, 'import.projectSettlement'),
      risk: '中等',
      riskNote: translate(lang, 'import.projectRiskNote'),
      steps,
      stepSource: translate(lang, 'import.projectStepSource'),
      // 导入卡不抓取原文内容：深度拆解只能如实标未知（infoLevel limited），
      // 作者做法/启动条件/成本/时间线留空不渲染，第一周只给核验动作。
      detail: {
        oneLiner: translate(lang, 'import.projectOneLiner'),
        businessModel: translate(lang, 'import.projectBusinessModel'),
        // 作者做法未知，不编造：这里给的是从原文还原做法的核验动作。
        howAuthorDid: [
          { step: translate(lang, 'import.projectHow1'), source: translate(lang, 'import.projectHow1Source', { platform }) },
          { step: translate(lang, 'import.projectHow2'), source: translate(lang, 'import.projectHow2Source') },
        ],
        prerequisites: { skills: [], tools: [], accounts: [], budget: '' },
        costRevenue: { startup: '', fixed: '', incomeSources: [] },
        timeline: [],
        pitfalls: [
          translate(lang, 'import.projectPitfall1'),
          translate(lang, 'import.projectPitfall2'),
        ],
        firstWeek: [
          { day: translate(lang, 'import.day1'), action: steps[0] },
          { day: translate(lang, 'import.day12'), action: steps[1] },
          { day: translate(lang, 'import.day35'), action: steps[2] },
          { day: translate(lang, 'import.day67'), action: steps[3] },
        ],
        infoLevel: 'limited',
        credibilityNote: {
          trust: translate(lang, 'import.projectTrust'),
          doubt: translate(lang, 'import.projectDoubt'),
        },
      },
      revenueEvidence: deriveEvidence(null, lang).tier,
      revenueEvidenceNote: deriveEvidence(null, lang).note,
      monthlyRevenueUSD: parseMonthlyRevenueUSD(null, '', lang).value,
      revenueBand: revenueBandOf(parseMonthlyRevenueUSD(null, '', lang).value),
      revenueBandNote: parseMonthlyRevenueUSD(null, '', lang).note,
      growthChannels: extractGrowthChannels(`${title} ${signal.topic} ${signal.tags.join(' ')}`),
      outcomeType: deriveOutcome(title, signal.note || '', null),
      authorKey: authorKeyOf('我的导入'),
      source: { name: translate(lang, 'import.projectSource', { platform }), url: signal.url },
      featured: false,
      kind: 'project',
      origin: 'imported',
      verifiedAt: signal.addedAt?.slice(0, 10),
      publishedAt: signal.addedAt,
      locationText: translate(lang, 'import.projectLocation'),
      employmentType: translate(lang, 'import.projectEmployment'),
      level: '未披露',
      availability: 'listed',
    } satisfies Opportunity
  })
}
