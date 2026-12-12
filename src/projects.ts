// 真实项目库（前端）：用户导入链接一键转项目卡，本地保存。
// 每张卡必须有原文链接；步骤为核验动作，原文方法未知时如实标注。
import type { Opportunity } from './data.ts'
import { detectSignalPlatform } from './signals.ts'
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
      steps: [
        `打开原文链接，核对作者的方法、条件与时间背景（出处：${platform} 原帖/原视频）`,
        '原文工具与成本未知，从原文里核对所需工具、账号资格与启动成本',
        '用最小成本复刻一遍核心动作，记录工时与真实回款',
        '验证有真实需求后再放大；出现付费解锁、押金、代收转账立即停下核验',
      ],
      stepSource: '导入卡步骤为核验动作，原文方法以原帖为准',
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
