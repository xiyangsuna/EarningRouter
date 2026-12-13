// 真实项目库（前端）：用户导入链接一键转项目卡，本地保存。
// 每张卡必须有原文链接；步骤为核验动作，原文方法未知时如实标注。
import type { Opportunity } from './data.ts'
import { detectSignalPlatform } from './signals.ts'
import { authorKeyOf, deriveEvidence, deriveOutcome, extractGrowthChannels, parseMonthlyRevenueUSD, revenueBandOf } from './evidence.ts'
import type { ImportedSignal } from './signals.ts'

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
export function importedProjectItems(signals: ImportedSignal[]): Opportunity[] {
  return signals.map(signal => {
    const platform = detectSignalPlatform(signal.url)?.platform || '其他'
    const title = signal.title || `${platform} 收藏项目（未命名）`
    const category = classifyProjectCategory(`${title} ${signal.topic} ${signal.tags.join(' ')}`)
    // 打卡清单（steps）与 detail.firstWeek 共用同一组核验动作文案，
    // 保证详情页「按天计划」与下方打卡下标一一对应。
    const steps = [
      `打开原文链接，核对作者的方法、条件与时间背景（出处：${platform} 原帖/原视频）`,
      '原文工具与成本未知，从原文里核对所需工具、账号资格与启动成本',
      '用最小成本复刻一遍核心动作，记录工时与真实回款',
      '验证有真实需求后再放大；出现付费解锁、押金、代收转账立即停下核验',
    ]
    return {
      id: `project-imported-${signal.id.replace(/^imported-/, '')}`,
      title,
      subtitle: `我的导入 · ${platform}`,
      description: signal.note || '你导入的真实项目链接。本站不抓取链接内容，打开原文查看作者的方法与条件。',
      category: CATEGORY_MAP[category],
      projectCategory: category,
      projectPlatform: platform,
      platform,
      author: '我的导入',
      mark: platform.slice(0, 1),
      color: '#eef6f0',
      mode: 'online',
      budget: 'unknown',
      regions: ['global'],
      difficulty: '未知',
      skills: [category, ...signal.tags],
      revenue: '原文收益未核验（未知）',
      revenueClaim: null,
      settlement: '以原文平台结算规则为准；本站不经手资金',
      risk: '中等',
      riskNote: '自己导入的链接也要核验作者主体、付费话术与退款规则',
      steps,
      stepSource: '导入卡步骤为核验动作，原文方法以原帖为准',
      // 导入卡不抓取原文内容：深度拆解只能如实标未知（infoLevel limited），
      // 作者做法/启动条件/成本/时间线留空不渲染，第一周只给核验动作。
      detail: {
        oneLiner: '未知：这是你导入的真实项目链接，本站未抓取原文内容，项目具体做什么请打开原文确认。',
        businessModel: '未知：原文的变现方式未经核验，不要按标题或收益话术推断；先在原文核对谁付费、为什么付费、通过什么渠道结算。',
        // 作者做法未知，不编造：这里给的是从原文还原做法的核验动作。
        howAuthorDid: [
          { step: '作者具体做法未知：打开原文，逐段记录作者实际做过的动作，不要按标题推断', source: `${platform} 原文（待你核对）` },
          { step: '把原文里可验证的证据（数据、截图、时间）与宣传话术分开标注，再决定是否复刻', source: '核验动作，非作者自述' },
        ],
        prerequisites: { skills: [], tools: [], accounts: [], budget: '' },
        costRevenue: { startup: '', fixed: '', incomeSources: [] },
        timeline: [],
        pitfalls: [
          '原文的方法、成本与收益均未经本站核验，标题里的数字不能当作可复刻的结果。',
          '出现付费解锁、入职押金、代收转账或要求提供验证码/银行卡信息，立即停下核验主体与退款规则。',
        ],
        firstWeek: [
          { day: '第 1 天', action: steps[0] },
          { day: '第 1–2 天', action: steps[1] },
          { day: '第 3–5 天', action: steps[2] },
          { day: '第 6–7 天', action: steps[3] },
        ],
        infoLevel: 'limited',
        credibilityNote: {
          trust: '可信点：这是你自己导入的原文链接，可直接打开核对作者与发布时间。',
          doubt: '存疑点：本站未抓取原文，收益与方法均未核验，标题数字不能当可复刻结果。',
        },
      },
      revenueEvidence: deriveEvidence(null).tier,
      revenueEvidenceNote: deriveEvidence(null).note,
      monthlyRevenueUSD: parseMonthlyRevenueUSD(null).value,
      revenueBand: revenueBandOf(parseMonthlyRevenueUSD(null).value),
      revenueBandNote: parseMonthlyRevenueUSD(null).note,
      growthChannels: extractGrowthChannels(`${title} ${signal.topic} ${signal.tags.join(' ')}`),
      outcomeType: deriveOutcome(title, signal.note || '', null),
      authorKey: authorKeyOf('我的导入'),
      source: { name: `${platform} 原文 · 我的导入`, url: signal.url },
      featured: false,
      kind: 'project',
      origin: 'imported',
      verifiedAt: signal.addedAt?.slice(0, 10),
      publishedAt: signal.addedAt,
      locationText: '以原文地区与资格为准，需自行核验',
      employmentType: '真实项目',
      level: '未披露',
      availability: 'listed',
    } satisfies Opportunity
  })
}
