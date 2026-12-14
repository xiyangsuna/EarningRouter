// 性能线文案兼容垫片：值已迁入 i18n.ts 词条表（perf.*）。
// 调用方应改用 useLang().t('perf.*')；本对象保留中文默认，
// 避免打断既有 import（App/FreshnessBar 已改走 t()）。
import { translate } from './i18n.ts'

export const PERF_STRINGS = {
  loadingAuthor: translate('zh', 'perf.loadingAuthor'),
  loadingSubmission: translate('zh', 'perf.loadingSubmission'),
  loadingDeals: translate('zh', 'perf.loadingDeals'),
  loadingAi: translate('zh', 'perf.loadingAi'),
  loadingWeekly: translate('zh', 'perf.loadingWeekly'),
  loadingDiscovery: translate('zh', 'perf.loadingDiscovery'),
  loadingPlatforms: translate('zh', 'perf.loadingPlatforms'),
  loadingAction: translate('zh', 'perf.loadingAction'),
  shardErrorPrefix: '部分数据分片读取失败：',
  shardErrorSuffix: '。已加载内容可继续浏览。',
  shardRetry: translate('zh', 'perf.shardRetry'),
  filterOpen: translate('zh', 'perf.filterOpen'),
  filterClose: translate('zh', 'perf.filterClose'),
  freshnessTitle: translate('zh', 'perf.freshnessTitle'),
  freshnessCadence: translate('zh', 'perf.freshnessCadence'),
  freshnessHotFallback: translate('zh', 'perf.freshnessHotFallback'),
  freshnessMoreSources: (count: number) => translate('zh', 'perf.freshnessMore', { count }),
  freshnessNoSources: translate('zh', 'perf.freshnessNoSources'),
  hotRound: (age: string, interval: number, ok: number, total: number) =>
    translate('zh', 'perf.hotRound', { age, interval, ok, total }),
  shardLoadingBanner: (kindName: string, loaded: number, total: number) =>
    translate('zh', 'perf.shardLoading', { kind: kindName, loaded, total }),
  shardSkeletonNote: (kindName: string, total: number) =>
    translate('zh', 'perf.shardSkeleton', {
      kind: kindName,
      total: total ? translate('zh', 'perf.shardSkeletonTotal', { total }) : '',
    }),
} as const
