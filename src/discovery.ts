// 商机发现：基于本站已收集真实数据（职位+全网信号+平台入口+参考模式）
// 的主题聚合。纯函数，可单测；build-data 时由真实收集数据计算产出并
// 嵌入 data.json，公网静态可用，前端也可结合本地导入信号重新聚合。
//
// 边界：不编造市场规模/收益数据。趋势标签（近期升温/稳定/新兴/样本少）
// 是基于本站收集数据的发布时间新近度与频次的启发式判断，非市场调研结论。
import type { Budget, CategoryId, Difficulty, Opportunity } from './data.ts'

export type DiscoveryTheme = {
  id: string
  name: string
  direction: string
  category: CategoryId
  topics: string[]
  keywords: string[]
  description: string
  suitableFor: string
  scamNote: string
  firstSteps: string[]
}

export const DISCOVERY_THEMES: DiscoveryTheme[] = [
  {
    id: 'ai-monetization', name: 'AI 应用与智能体变现', direction: 'AI变现', category: 'digital',
    topics: ['AI变现'], keywords: ['ai', '人工智能', '智能体', 'agent', 'gpt', '大模型', '扣子', 'coze', 'poe', '提示词', 'prompt'],
    description: '用 AI 工具做应用、智能体、内容或服务：平台分成、订阅、接单交付三条路，先验证真实使用量再投入。',
    suitableFor: '会用 AI 工具、能把流程产品化的人；有垂直行业经验更佳。',
    scamNote: '常见骗局：卖「AI 赚钱课」保证收益、代运营托管、刷调用量套分成。先核验平台分成规则与退款政策。',
    firstSteps: ['选一个具体场景做最小智能体/工具，先给 5 个真实用户试用。', '核验目标平台的分成、审核与内容政策。', '记录调用成本与真实付费转化，再决定是否扩大。'],
  },
  {
    id: 'cross-border-ecommerce', name: '跨境电商与出海销售', direction: '跨境电商', category: 'commerce',
    topics: ['跨境电商'], keywords: ['跨境', 'etsy', 'shopify', 'amazon', 'shopee', 'tiktok shop', 'temu', '速卖通', 'aliexpress', '独立站', '选品'],
    description: '通过跨境平台或独立站把商品卖给海外买家，核心是选品、物流与合规，不是开店本身。',
    suitableFor: '有供应链/选品能力、能处理英文客服与物流的人。',
    scamNote: '常见骗局：代运营保证出单、刷单返利、囤货加盟。先小批量测品，拒绝垫资刷单。',
    firstSteps: ['选一个细分品类，上架 3-5 个商品小批量测试。', '核验目标站点准入、物流时效、退货与税务。', '算清含物流/平台费/退货的真实毛利再补货。'],
  },
  {
    id: 'remote-skills', name: '远程技能服务', direction: '远程工作', category: 'freelance',
    topics: ['远程工作', '自由职业'], keywords: ['remote', '远程', 'freelance', '自由职业', 'contract', '兼职', '接单', 'developer', 'designer', 'engineer'],
    description: '把编程、设计、写作、运营等技能卖给全球客户：远程全职、合同制与自由接单并存，证据以真实招募为主。',
    suitableFor: '有可交付技能、能英文沟通、希望地点自由的人。',
    scamNote: '常见骗局：入职付费培训、代收转账、支票买设备。核验公司主体与合同，拒绝先付费。',
    firstSteps: ['整理作品集与一页英文自我介绍。', '从证据里的真实职位挑 3 条核验地区与合同类型。', '先完成一笔小额真实交付并记录工时与回款。'],
  },
  {
    id: 'creator-commerce', name: '创作者内容与带货', direction: '内容创作', category: 'content',
    topics: ['内容创作'], keywords: ['抖音', '小红书', '视频号', '快手', 'b站', 'youtube', '直播', '带货', '创作者', '博主', '短视频'],
    description: '靠持续内容积累受众，再通过广告、带货佣金、会员或服务变现；信号层精选账号是主要观察样本。',
    suitableFor: '能持续输出、愿意露脸或做垂直内容的人。',
    scamNote: '常见骗局：卖涨粉课保证变现、刷量、MCN 保底陷阱。先看平台官方激励与带货规则。',
    firstSteps: ['选一个垂直方向，连续发布 20 条验证选题。', '核验平台创作者激励与带货准入规则。', '用真实转化数据决定是否投入设备与投流。'],
  },
  {
    id: 'local-services', name: '本地生活服务', direction: '本地生意', category: 'local',
    topics: ['本地生意'], keywords: ['本地', '上门', '配送', '骑手', '家政', '维修', '宠物', '陪诊', '收纳', '搬家', '美团', '饿了么', '滴滴', '货拉拉'],
    description: '解决身边真实需求：配送、家政、维修、宠物、陪诊等，靠口碑与复购，启动成本相对可控。',
    suitableFor: '动手能力强、愿意跑线下、想快速获得现金流的人。',
    scamNote: '常见骗局：加盟押金、买设备包订单、刷单垫付。先核验平台官方招募与劳动保障。',
    firstSteps: ['从官方入口核验当地招募与资格要求。', '先兼职试跑一周，记录真实时薪与成本。', '积累评价后再考虑全职或扩品类。'],
  },
  {
    id: 'small-business', name: '实体小生意', direction: '本地生意', category: 'retail',
    topics: ['本地生意'], keywords: ['市集', '夜市', '摊位', '烘焙', '咖啡', '花艺', '二手', '寄售', '售货机', '团购', '小店'],
    description: '市集摊位、预约烘焙、社区团购等小规模实体生意，先小规模试卖验证人流与复购再投入固定成本。',
    suitableFor: '有手艺或选品眼光、能接受线下经营节奏的人。',
    scamNote: '常见骗局：加盟保证回本、点位转让费、囤货压资金。先核验许可与场地合同。',
    firstSteps: ['用市集/预约制小规模试卖，验证复购。', '核验食品/经营许可、场地与水电条件。', '算清租金人工损耗后再签长期合同。'],
  },
  {
    id: 'digital-products', name: '数字产品与模板', direction: '副业', category: 'digital',
    topics: ['副业'], keywords: ['模板', 'notion', '电子书', '素材', 'gumroad', 'payhip', '数字产品', '课程', 'udemy', 'teachable'],
    description: '把方法、模板、素材、课程做成可复制交付的数字产品，制作一次持续销售，获客是主要成本。',
    suitableFor: '有可沉淀的方法/素材、愿意做内容获客的人。',
    scamNote: '常见骗局：卖「被动收入课」、刷销量、盗版素材转卖。注意版权与平台分成规则。',
    firstSteps: ['先免费发布一个小模板验证下载与反馈。', '核验销售平台收款国家与分成。', '用真实销量决定是否做完整产品线。'],
  },
  {
    id: 'side-hustle-tasks', name: '副业任务与平台接单', direction: '副业', category: 'tasks',
    topics: ['副业', '自由职业'], keywords: ['副业', '兼职', '猪八戒', '程序员客栈', 'upwork', 'fiverr', '标注', '转写', '用户测试', '接单'],
    description: '用碎片时间在平台接任务：技能接单、数据标注、用户测试等，门槛低但供给不稳定。',
    suitableFor: '时间碎片化、想先验证副业收入的人。',
    scamNote: '常见骗局：刷单返利、垫付、付费解锁任务。只在平台内结算，拒绝平台外私下交易。',
    firstSteps: ['注册 1-2 个官方平台，完善资料与样品。', '先接小额任务验证结算周期。', '记录时薪，低于底线就换方向。'],
  },
]

export type DiscoveryEvidence = {
  id: string
  kind: string
  title: string
  platform: string
  publishedAt: string | null
}

export type DiscoveryResult = {
  theme: DiscoveryTheme
  counts: { signals: number; projects: number; jobs: number; platforms: number; references: number; total: number }
  channels: string[]
  channelCount: number
  latestAt: string | null
  recent7: number
  recent30: number
  trend: '近期升温' | '稳定' | '新兴' | '样本少'
  trendNote: string
  budget: Budget
  difficulty: Difficulty
  risk: '较低' | '中等' | '较高' | '未知'
  evidence: DiscoveryEvidence[]
}

const DAY = 86400000

function matchesTheme(item: Opportunity, theme: DiscoveryTheme): boolean {
  if (item.signalTopic && theme.topics.includes(item.signalTopic)) return true
  if (item.category === theme.category && (item.kind === 'platform' || item.kind === 'reference')) return true
  const haystack = [item.title || '', item.subtitle || '', item.platform || '', item.kind === 'job' ? '' : (item.description || item.descriptionExcerpt || ''), ...(item.skills || [])]
    .join(' ').toLocaleLowerCase()
  return theme.keywords.some(keyword => {
    const needle = keyword.toLocaleLowerCase()
    // Short ASCII keywords (ai, gpt) need word boundaries, else "available"
    // and "email" would count as AI evidence.
    if (/^[a-z0-9]+$/.test(needle) && needle.length <= 3) {
      return new RegExp(`(?<![a-z0-9])${needle}(?![a-z0-9])`).test(haystack)
    }
    return haystack.includes(needle)
  })
}

function mode<T extends string>(values: T[], fallback: T): T {
  const counts = new Map<T, number>()
  for (const value of values) counts.set(value, (counts.get(value) || 0) + 1)
  return [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? fallback
}

/** Aggregate real collected items into discovery themes. Pure. */
export function aggregateDiscovery(items: Opportunity[], now = Date.now()): DiscoveryResult[] {
  return DISCOVERY_THEMES.map(theme => {
    const matched = items.filter(item => item.availability !== 'expired' && matchesTheme(item, theme))
    const dated = matched
      .map(item => Date.parse(item.publishedAt || ''))
      .filter(time => Number.isFinite(time))
    const recent7 = dated.filter(time => time >= now - 7 * DAY).length
    const recent30 = dated.filter(time => time >= now - 30 * DAY).length
    const latest = dated.length ? Math.max(...dated) : null
    let trend: DiscoveryResult['trend']
    let trendNote: string
    if (matched.length < 5) {
      trend = '样本少'
      trendNote = `本站仅收集到 ${matched.length} 条相关证据，样本不足以判断趋势。`
    } else if (recent7 >= 3 && recent30 > 0 && recent7 / recent30 >= 0.4) {
      trend = '近期升温'
      trendNote = `近 7 天新增 ${recent7} 条，占近 30 天 ${recent30} 条的 ${Math.round(recent7 / recent30 * 100)}%（本站收集数据启发式，非市场调研）。`
    } else if (recent30 >= 3 && dated.length > 0 && recent30 / dated.length >= 0.6) {
      trend = '新兴'
      trendNote = `相关证据大多出现在近 30 天（${recent30}/${dated.length} 条有发布时间），可能是新兴方向（启发式判断）。`
    } else {
      trend = '稳定'
      trendNote = `证据持续出现，近 30 天 ${recent30} 条，未见明显加速（本站收集数据启发式）。`
    }
    const references = matched.filter(item => item.kind === 'reference')
    const evidence = [...matched]
      .sort((a, b) => Number(b.kind === 'project') - Number(a.kind === 'project') || String(b.publishedAt || '').localeCompare(String(a.publishedAt || '')))
      .slice(0, 12)
      .map(item => ({
        id: item.id, kind: item.kind, title: item.title, platform: item.platform,
        publishedAt: item.publishedAt ?? null,
      }))
    return {
      theme,
      counts: {
        signals: matched.filter(item => item.kind === 'signal').length,
        projects: matched.filter(item => item.kind === 'project').length,
        jobs: matched.filter(item => item.kind === 'job').length,
        platforms: matched.filter(item => item.kind === 'platform').length,
        references: references.length,
        total: matched.length,
      },
      channels: [...new Set(matched.map(item => item.platform))].slice(0, 12),
      channelCount: new Set(matched.map(item => item.platform)).size,
      latestAt: latest ? new Date(latest).toISOString() : null,
      recent7, recent30, trend, trendNote,
      budget: references.length ? mode(references.map(item => item.budget), 'unknown') : 'unknown',
      difficulty: references.length ? mode(references.map(item => item.difficulty), '未知') : '未知',
      risk: references.length ? mode(references.map(item => item.risk), '未知') : '未知',
      evidence,
    }
  }).sort((a, b) => b.counts.total - a.counts.total)
}

/** Discovery result as an Opportunity so favorites/tracking/match reuse. */
export function discoveryItem(result: DiscoveryResult): Opportunity {
  const { theme, counts } = result
  return {
    id: `discovery-${theme.id}`,
    title: theme.name,
    subtitle: `商机发现 · ${theme.direction} · ${result.trend}`,
    description: `${theme.description}\n\n证据聚合（本站真实收集数据）：真实项目卡 ${counts.projects} 张、信号 ${counts.signals} 条、真实职位 ${counts.jobs} 条、平台入口 ${counts.platforms} 个、参考模式 ${counts.references} 条，覆盖渠道：${result.channels.join('、') || '暂无'}。${result.trendNote}`,
    category: theme.category,
    platform: '商机发现',
    mark: '', color: '#e9f4ef', mode: theme.category === 'local' || theme.category === 'retail' ? 'hybrid' : 'online',
    budget: result.budget, regions: ['global'], difficulty: result.difficulty,
    skills: theme.keywords.slice(0, 6),
    revenue: '见证据中的入口/模式说明，非收益承诺',
    settlement: '商机聚合不构成交易或收益承诺；投入前核验主体、合同、许可与退款规则。',
    risk: result.risk === '未知' ? '中等' : result.risk,
    riskNote: theme.scamNote,
    steps: theme.firstSteps,
    featured: false, kind: 'reference', sourceId: 'discovery',
    locationText: `适合人群：${theme.suitableFor}`,
    publishedAt: result.latestAt,
  }
}
