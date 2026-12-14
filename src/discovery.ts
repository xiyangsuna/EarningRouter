// 商机发现：基于本站已收集真实数据（职位+全网信号+平台入口+参考模式）
// 的主题聚合。纯函数，可单测；build-data 时由真实收集数据计算产出并
// 嵌入 data.json，公网静态可用，前端也可结合本地导入信号重新聚合。
//
// 边界：不编造市场规模/收益数据。趋势标签（近期升温/稳定/新兴/样本少）
// 是基于本站收集数据的发布时间新近度与频次的启发式判断，非市场调研结论。
import type { Budget, CategoryId, Difficulty, Opportunity } from './data.ts'
import { topicName, translate, trendName } from './i18n.ts'
import type { UiLang } from './i18n.ts'

export type DiscoveryTheme = {
  id: string
  name: string
  nameEn: string
  direction: string
  category: CategoryId
  topics: string[]
  keywords: string[]
  description: string
  descriptionEn: string
  suitableFor: string
  suitableForEn: string
  scamNote: string
  scamNoteEn: string
  firstSteps: string[]
  firstStepsEn: string[]
}

/** 主题文案按语言取（en 缺失回退中文）。 */
export function themeText(theme: DiscoveryTheme, lang: UiLang): {
  name: string; description: string; suitableFor: string; scamNote: string; firstSteps: string[]
} {
  if (lang !== 'en') {
    return {
      name: theme.name, description: theme.description,
      suitableFor: theme.suitableFor, scamNote: theme.scamNote, firstSteps: theme.firstSteps,
    }
  }
  return {
    name: theme.nameEn || theme.name,
    description: theme.descriptionEn || theme.description,
    suitableFor: theme.suitableForEn || theme.suitableFor,
    scamNote: theme.scamNoteEn || theme.scamNote,
    firstSteps: theme.firstStepsEn?.length ? theme.firstStepsEn : theme.firstSteps,
  }
}

export const DISCOVERY_THEMES: DiscoveryTheme[] = [
  {
    id: 'ai-monetization', name: 'AI 应用与智能体变现', nameEn: 'AI Apps & Agent Monetization', direction: 'AI变现', category: 'digital',
    topics: ['AI变现'], keywords: ['ai', '人工智能', '智能体', 'agent', 'gpt', '大模型', '扣子', 'coze', 'poe', '提示词', 'prompt'],
    description: '用 AI 工具做应用、智能体、内容或服务：平台分成、订阅、接单交付三条路，先验证真实使用量再投入。',
    suitableFor: '会用 AI 工具、能把流程产品化的人；有垂直行业经验更佳。',
    scamNote: '常见骗局：卖「AI 赚钱课」保证收益、代运营托管、刷调用量套分成。先核验平台分成规则与退款政策。',
    firstSteps: ['选一个具体场景做最小智能体/工具，先给 5 个真实用户试用。', '核验目标平台的分成、审核与内容政策。', '记录调用成本与真实付费转化，再决定是否扩大。'],
    descriptionEn: 'Build apps, agents, content or services with AI tools: platform revenue share, subscriptions, and client delivery — validate real usage before investing.',
    suitableForEn: 'People who can use AI tools and productize workflows; vertical industry experience is a plus.',
    scamNoteEn: 'Common scams: "AI money courses" with guaranteed returns, managed-operation custody, fake usage to farm revenue share. Verify platform revenue-share rules and refund policies first.',
    firstStepsEn: ['Pick one concrete scenario and build a minimal agent/tool; trial it with 5 real users first.', 'Verify the target platform\'s revenue share, review and content policies.', 'Record usage costs and real paid conversion before deciding to scale.'],
  },
  {
    id: 'cross-border-ecommerce', name: '跨境电商与出海销售', nameEn: 'Cross-Border E-commerce & Global Selling', direction: '跨境电商', category: 'commerce',
    topics: ['跨境电商'], keywords: ['跨境', 'etsy', 'shopify', 'amazon', 'shopee', 'tiktok shop', 'temu', '速卖通', 'aliexpress', '独立站', '选品'],
    description: '通过跨境平台或独立站把商品卖给海外买家，核心是选品、物流与合规，不是开店本身。',
    suitableFor: '有供应链/选品能力、能处理英文客服与物流的人。',
    scamNote: '常见骗局：代运营保证出单、刷单返利、囤货加盟。先小批量测品，拒绝垫资刷单。',
    firstSteps: ['选一个细分品类，上架 3-5 个商品小批量测试。', '核验目标站点准入、物流时效、退货与税务。', '算清含物流/平台费/退货的真实毛利再补货。'],
    descriptionEn: 'Sell products to overseas buyers via cross-border platforms or independent stores. The core is product selection, logistics and compliance — not the store itself.',
    suitableForEn: 'People with supply-chain/product-selection skills who can handle English support and logistics.',
    scamNoteEn: 'Common scams: managed operations promising orders, brush-order rebates, inventory franchising. Test products in small batches and refuse advance-funded brush orders.',
    firstStepsEn: ['Pick one niche category and list 3–5 products for a small-batch test.', 'Verify target-market access, logistics times, returns and taxes.', 'Compute real margins including logistics/platform fees/returns before restocking.'],
  },
  {
    id: 'remote-skills', name: '远程技能服务', nameEn: 'Remote Skill Services', direction: '远程工作', category: 'freelance',
    topics: ['远程工作', '自由职业'], keywords: ['remote', '远程', 'freelance', '自由职业', 'contract', '兼职', '接单', 'developer', 'designer', 'engineer'],
    description: '把编程、设计、写作、运营等技能卖给全球客户：远程全职、合同制与自由接单并存，证据以真实招募为主。',
    suitableFor: '有可交付技能、能英文沟通、希望地点自由的人。',
    scamNote: '常见骗局：入职付费培训、代收转账、支票买设备。核验公司主体与合同，拒绝先付费。',
    firstSteps: ['整理作品集与一页英文自我介绍。', '从证据里的真实职位挑 3 条核验地区与合同类型。', '先完成一笔小额真实交付并记录工时与回款。'],
    descriptionEn: 'Sell coding, design, writing and ops skills to global clients: remote full-time, contract and freelance work co-exist; evidence is mostly real job listings.',
    suitableForEn: 'People with deliverable skills who can communicate in English and want location freedom.',
    scamNoteEn: 'Common scams: paid pre-job training, pass-through transfers, check-funded equipment. Verify the company entity and contract; refuse upfront payments.',
    firstStepsEn: ['Prepare a portfolio and a one-page English self-introduction.', 'Pick 3 real jobs from the evidence and verify region and contract type.', 'Complete one small real delivery first and record hours and payout.'],
  },
  {
    id: 'creator-commerce', name: '创作者内容与带货', nameEn: 'Creator Content & Commerce', direction: '内容创作', category: 'content',
    topics: ['内容创作'], keywords: ['抖音', '小红书', '视频号', '快手', 'b站', 'youtube', '直播', '带货', '创作者', '博主', '短视频'],
    description: '靠持续内容积累受众，再通过广告、带货佣金、会员或服务变现；信号层精选账号是主要观察样本。',
    suitableFor: '能持续输出、愿意露脸或做垂直内容的人。',
    scamNote: '常见骗局：卖涨粉课保证变现、刷量、MCN 保底陷阱。先看平台官方激励与带货规则。',
    firstSteps: ['选一个垂直方向，连续发布 20 条验证选题。', '核验平台创作者激励与带货准入规则。', '用真实转化数据决定是否投入设备与投流。'],
    descriptionEn: 'Build an audience with consistent content, then monetize via ads, commerce commissions, memberships or services. Curated signal accounts are the main observation samples.',
    suitableForEn: 'People who can publish consistently and are willing to appear on camera or go vertical.',
    scamNoteEn: 'Common scams: follower-growth courses promising monetization, fake engagement, MCN guarantee traps. Check official platform incentives and commerce rules first.',
    firstStepsEn: ['Pick one vertical direction and publish 20 pieces to validate topics.', 'Verify platform creator incentives and commerce access rules.', 'Use real conversion data to decide on equipment and ad spend.'],
  },
  {
    id: 'local-services', name: '本地生活服务', nameEn: 'Local Life Services', direction: '本地生意', category: 'local',
    topics: ['本地生意'], keywords: ['本地', '上门', '配送', '骑手', '家政', '维修', '宠物', '陪诊', '收纳', '搬家', '美团', '饿了么', '滴滴', '货拉拉'],
    description: '解决身边真实需求：配送、家政、维修、宠物、陪诊等，靠口碑与复购，启动成本相对可控。',
    suitableFor: '动手能力强、愿意跑线下、想快速获得现金流的人。',
    scamNote: '常见骗局：加盟押金、买设备包订单、刷单垫付。先核验平台官方招募与劳动保障。',
    firstSteps: ['从官方入口核验当地招募与资格要求。', '先兼职试跑一周，记录真实时薪与成本。', '积累评价后再考虑全职或扩品类。'],
    descriptionEn: 'Solve real nearby needs: delivery, housekeeping, repair, pets, medical accompaniment — reputation and repeat orders, with relatively controllable startup costs.',
    suitableForEn: 'Hands-on people willing to work offline who want fast cash flow.',
    scamNoteEn: 'Common scams: franchise deposits, equipment-for-orders schemes, brush-order advances. Verify official platform recruitment and labor protections first.',
    firstStepsEn: ['Verify local recruitment and eligibility from official entries.', 'Trial part-time for a week and record real hourly pay and costs.', 'Consider full-time or more categories only after building reviews.'],
  },
  {
    id: 'small-business', name: '实体小生意', nameEn: 'Small Physical Businesses', direction: '本地生意', category: 'retail',
    topics: ['本地生意'], keywords: ['市集', '夜市', '摊位', '烘焙', '咖啡', '花艺', '二手', '寄售', '售货机', '团购', '小店'],
    description: '市集摊位、预约烘焙、社区团购等小规模实体生意，先小规模试卖验证人流与复购再投入固定成本。',
    suitableFor: '有手艺或选品眼光、能接受线下经营节奏的人。',
    scamNote: '常见骗局：加盟保证回本、点位转让费、囤货压资金。先核验许可与场地合同。',
    firstSteps: ['用市集/预约制小规模试卖，验证复购。', '核验食品/经营许可、场地与水电条件。', '算清租金人工损耗后再签长期合同。'],
    descriptionEn: 'Market stalls, appointment baking, community group-buying and other small physical businesses: validate foot traffic and repeat purchases at small scale before fixed costs.',
    suitableForEn: 'People with a craft or product eye who can accept offline operating rhythms.',
    scamNoteEn: 'Common scams: franchises guaranteeing payback, location transfer fees, inventory lock-in. Verify licenses and venue contracts first.',
    firstStepsEn: ['Trial-sell at markets or by appointment at small scale to validate repeat purchases.', 'Verify food/business licenses, venue and utility conditions.', 'Compute rent, labor and spoilage before signing a long contract.'],
  },
  {
    id: 'digital-products', name: '数字产品与模板', nameEn: 'Digital Products & Templates', direction: '副业', category: 'digital',
    topics: ['副业'], keywords: ['模板', 'notion', '电子书', '素材', 'gumroad', 'payhip', '数字产品', '课程', 'udemy', 'teachable'],
    description: '把方法、模板、素材、课程做成可复制交付的数字产品，制作一次持续销售，获客是主要成本。',
    suitableFor: '有可沉淀的方法/素材、愿意做内容获客的人。',
    scamNote: '常见骗局：卖「被动收入课」、刷销量、盗版素材转卖。注意版权与平台分成规则。',
    firstSteps: ['先免费发布一个小模板验证下载与反馈。', '核验销售平台收款国家与分成。', '用真实销量决定是否做完整产品线。'],
    descriptionEn: 'Turn methods, templates, assets and courses into replicable digital products: create once, sell continuously. Acquisition is the main cost.',
    suitableForEn: 'People with reusable methods/assets willing to do content-led acquisition.',
    scamNoteEn: 'Common scams: "passive income courses", fake sales, resold pirated assets. Mind copyright and platform revenue-share rules.',
    firstStepsEn: ['Release one small template free to validate downloads and feedback.', 'Verify the sales platform\'s payout countries and revenue share.', 'Use real sales to decide on a full product line.'],
  },
  {
    id: 'side-hustle-tasks', name: '副业任务与平台接单', nameEn: 'Side-Hustle Tasks & Platform Gigs', direction: '副业', category: 'tasks',
    topics: ['副业', '自由职业'], keywords: ['副业', '兼职', '猪八戒', '程序员客栈', 'upwork', 'fiverr', '标注', '转写', '用户测试', '接单'],
    description: '用碎片时间在平台接任务：技能接单、数据标注、用户测试等，门槛低但供给不稳定。',
    suitableFor: '时间碎片化、想先验证副业收入的人。',
    scamNote: '常见骗局：刷单返利、垫付、付费解锁任务。只在平台内结算，拒绝平台外私下交易。',
    firstSteps: ['注册 1-2 个官方平台，完善资料与样品。', '先接小额任务验证结算周期。', '记录时薪，低于底线就换方向。'],
    descriptionEn: 'Use fragmented time on platform tasks: skill gigs, data labeling, user testing — low thresholds but unstable supply.',
    suitableForEn: 'People with fragmented time who want to validate side income first.',
    scamNoteEn: 'Common scams: brush-order rebates, advances, pay-to-unlock tasks. Settle inside platforms only; refuse off-platform private deals.',
    firstStepsEn: ['Register on 1–2 official platforms and complete your profile and samples.', 'Take small tasks first to validate settlement cycles.', 'Track your hourly rate; switch direction below your floor.'],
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
export function aggregateDiscovery(items: Opportunity[], now = Date.now(), lang: UiLang = 'zh'): DiscoveryResult[] {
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
      trendNote = translate(lang, 'discovery.trendNote.few', { count: matched.length })
    } else if (recent7 >= 3 && recent30 > 0 && recent7 / recent30 >= 0.4) {
      trend = '近期升温'
      trendNote = translate(lang, 'discovery.trendNote.rising', { recent7, recent30, percent: Math.round(recent7 / recent30 * 100) })
    } else if (recent30 >= 3 && dated.length > 0 && recent30 / dated.length >= 0.6) {
      trend = '新兴'
      trendNote = translate(lang, 'discovery.trendNote.emerging', { recent30, dated: dated.length })
    } else {
      trend = '稳定'
      trendNote = translate(lang, 'discovery.trendNote.stable', { recent30 })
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
export function discoveryItem(result: DiscoveryResult, lang: UiLang = 'zh'): Opportunity {
  const { theme, counts } = result
  const text = themeText(theme, lang)
  const channelsText = result.channels.length
    ? result.channels.join(lang === 'en' ? ', ' : '、')
    : translate(lang, 'discovery.none')
  return {
    id: `discovery-${theme.id}`,
    title: text.name,
    subtitle: translate(lang, 'discovery.itemSubtitle', {
      direction: topicName(theme.direction, lang), trend: trendName(result.trend, lang),
    }),
    description: `${text.description}\n\n${translate(lang, 'discovery.itemEvidence', {
      projects: counts.projects, signals: counts.signals, jobs: counts.jobs,
      platforms: counts.platforms, references: counts.references, channels: channelsText,
    })}${result.trendNote}`,
    category: theme.category,
    platform: translate(lang, 'discovery.itemPlatform'),
    mark: '', color: '#e9f4ef', mode: theme.category === 'local' || theme.category === 'retail' ? 'hybrid' : 'online',
    budget: result.budget, regions: ['global'], difficulty: result.difficulty,
    skills: theme.keywords.slice(0, 6),
    revenue: translate(lang, 'discovery.itemRevenue'),
    settlement: translate(lang, 'discovery.itemSettlement'),
    risk: result.risk === '未知' ? '中等' : result.risk,
    riskNote: text.scamNote,
    steps: text.firstSteps,
    featured: false, kind: 'reference', sourceId: 'discovery',
    locationText: translate(lang, 'discovery.itemLocation', { text: text.suitableFor }),
    publishedAt: result.latestAt,
  }
}
