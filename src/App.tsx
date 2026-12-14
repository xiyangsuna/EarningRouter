import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { LucideIcon } from 'lucide-react'
import { ArrowRight, ArrowUpRight, BadgeCheck, Bookmark, BookOpen, Bot, Boxes, Briefcase, Check, ChevronDown, ChevronLeft, ChevronRight, Code2, Compass, ExternalLink, Flame, Gift, Globe2, GraduationCap, HandCoins, HeartHandshake, Info, Laptop, Link2, MapPin, Menu, Package, Palette, Route, Moon, EyeOff, Radio, Scale, Search, ShieldCheck, ShoppingBag, SlidersHorizontal, Sparkles, Store, Sun, Target, Wallet, X } from 'lucide-react'
import { categories, compiledDate, opportunities as references, projectCategories, projectPlatforms, signalTopics } from './data'
import {
  LANG_PARAM, bandName, budgetName, categoryName, categoryShort, channelName, difficultyName,
  employmentName, evidenceName, followStatusName, freshnessName, kindName, levelName, modeName,
  outcomeName, pcatName, platformName, regionName, riskLevelName, safetyFlags, signalOriginName, skillName,
  sourceStatusName, topicName, useLang,
} from './i18n'
import type { MessageKey } from './i18n'
import type { Budget, Catalog, CategoryId, Opportunity, Region, SourceState } from './data'
import { parseImport, serializeExport } from './favorites'
import { compareMatchResults, emptyProfile, isProfileFilled, parseProfile, scoreOpportunity } from './match'
import type { MatchResult, Profile } from './match'
import { FOLLOW_STATUSES, deadlineState, entryFor, parseTracking, stepProgress } from './tracking'
import type { FollowStatus, TrackingEntry, TrackingMap } from './tracking'
import { FAILURE_ZONE_OUTCOME, decodeFilters, defaultFilters, encodeFilters, matchesOutcomeFilter, parsePresets, presetNewCount } from './filters'
import type { FilterPreset, FilterState, FilterView } from './filters'
import { freshnessOf, isStaleOrExpired } from './freshness'
import { monthlySalaryText, salaryText } from './format'
import { highlightParts, hotSkills, parseRecentSearches, pushRecentSearch, similarItems } from './insights'
import { catalogModeLabel, createDetailLoader, kindsInManifest, loadCatalog, loadShardItems, mergeDetails, mergeShardItems } from './catalog'
import type { CatalogMode, DetailLoader, ShardRef } from './catalog'
import { rankDefault } from './ranking'
import FreshnessBar from './components/FreshnessBar'
import { DIRECTORY_PLATFORMS, SIGNAL_KEYWORDS, createImportedSignal, directoryItems, importedItems, keywordSearchUrl, parseImportedSignals } from './signals'
import type { ImportedSignal } from './signals'
import { PERSONAL_KEYS, parseHidden, parsePersonalData, serializePersonalData } from './personal'
import { aggregateDiscovery, discoveryItem } from './discovery'
import { importedProjectItems } from './projects'
import TrackingControls from './components/TrackingControls'
import { GROWTH_CHANNELS, projectEvidence, weeklyTop10 } from './evidence'
import { createSubmission, fetchOembed, parseSubmissions, serializeSubmissionPackage, submissionPackageMarkdown } from './submissions'
import type { Submission } from './submissions'
import { HotStrip, HotView } from './components/HotView'

// v0.17 JS 分包：deals/ai/weekly 与作者/投稿/原帖嵌入视图按需动态加载，
// 首屏只带 explore 必需代码（EvidenceBadge 在每张卡上出现，保持常驻）。
const DealsView = lazy(() => import('./components/DealsAiViews').then(module => ({ default: module.DealsView })))
const AiView = lazy(() => import('./components/DealsAiViews').then(module => ({ default: module.AiView })))
const WeeklyView = lazy(() => import('./components/V10Views').then(module => ({ default: module.WeeklyView })))
const AuthorView = lazy(() => import('./components/V10Views').then(module => ({ default: module.AuthorView })))
const SubmissionPanel = lazy(() => import('./components/V10Views').then(module => ({ default: module.SubmissionPanel })))
const OriginalPostEmbed = lazy(() => import('./components/V10Views').then(module => ({ default: module.OriginalPostEmbed })))
const DiscoveryView = lazy(() => import('./components/DiscoveryView'))
const PlatformsView = lazy(() => import('./components/PlatformsView'))
const ActionView = lazy(() => import('./components/ActionView'))
const Calculator = lazy(() => import('./components/Calculator'))
const ComparePanel = lazy(() => import('./components/ComparePanel'))
// 全网比价视图（?view=price）：filters.ts 的 FilterView 未含 price，
// 故在 App 层以独立 priceView 状态接线（最小 diff，不动筛选体系）。
const PriceCompareView = lazy(() => import('./components/PriceCompareView'))
import { pt as pricePt } from './priceCompare'

function EvidenceBadge({ item }: { item: Opportunity }) {
  const { lang } = useLang()
  if (item.kind !== 'project') return null
  const ev = projectEvidence(item, lang)
  return <span className={`evidence-badge evidence-${ev.tier}`} title={`${ev.tierNote}${lang === 'en' ? '; ' : '；'}${ev.bandNote}`}>
    {ev.tier === 'verified' && <BadgeCheck size={12} />}
    {evidenceName(ev.tier, lang)}{ev.band !== 'unknown' ? ` · ${bandName(ev.band, lang)}` : ''}
  </span>
}

function ViewSkeleton({ label }: { label: string }) {
  return <div className="skeleton-grid view-skeleton" role="status" aria-label={label}>
    {[0, 1, 2].map(index => <div className="skeleton-card" key={index}><span className="skeleton-line short" /><span className="skeleton-line title" /><span className="skeleton-line" /><span className="skeleton-line short" /></div>)}
    <p className="skeleton-note">{label}</p>
  </div>
}
import SummaryCard from './components/SummaryCard'
import type { HotLoadStatus } from './components/HotView'
import { hotClockTime, loadHot } from './hot'
import type { HotPayload } from './hot'

type View = FilterView
const categoryIcons: Record<CategoryId, LucideIcon> = { freelance: Code2, digital: Boxes, commerce: ShoppingBag, content: Palette, local: HeartHandshake, retail: Store, rental: Package, tasks: HandCoins, jobs: Briefcase, deals: Gift }
const storageKey = 'earningrouter-favorites-v1'
const profileKey = 'earningrouter-profile-v1'
const trackingKey = 'earningrouter-tracking-v1'
const presetsKey = 'earningrouter-presets-v1'
const lastVisitKey = 'earningrouter-last-visit-v1'
const compareKey = 'earningrouter-compare-v1'
const themeKey = 'earningrouter-theme-v1'
const recentSearchKey = 'earningrouter-recent-search-v1'
const hiddenKey = 'earningrouter-hidden-v1'
const importedSignalsKey = 'earningrouter-imported-signals-v1'
const submissionsKey = 'earningrouter-submissions-v1'
type ThemeChoice = 'system' | 'light' | 'dark'
const budgetOrder: Budget[] = ['zero', 'low', 'medium', 'high', 'unknown']
const MAX_COMPARE = 3

function loadJSON(key: string): unknown {
  try { return JSON.parse(localStorage.getItem(key) ?? 'null') } catch { return null }
}
function saveJSON(key: string, value: unknown) {
  try { localStorage.setItem(key, JSON.stringify(value)) } catch { /* private mode: session still works */ }
}
function pageNumbers(current: number, count: number) {
  return [...new Set([1, count, current - 1, current, current + 1].filter(number => number >= 1 && number <= count))].sort((a, b) => a - b)
}
const navigation: { id: View; icon: LucideIcon }[] = [
  { id: 'explore', icon: Compass },
  { id: 'hot', icon: Flame },
  { id: 'deals', icon: Gift },
  { id: 'ai', icon: Bot },
  { id: 'discovery', icon: Sparkles },
  { id: 'weekly', icon: BookOpen },
  { id: 'platforms', icon: Globe2 },
  { id: 'action', icon: Target },
  { id: 'saved', icon: Bookmark },
  { id: 'guide', icon: Route },
  { id: 'sources', icon: ShieldCheck },
]
const navLabelKey = (id: View): MessageKey => `nav.${id}` as MessageKey

/** encodeFilters 的结果并入 lang 参数（?lang=en 可分享，切换不丢筛选）。 */
function withLangParam(encoded: string, lang: string): string {
  const params = new URLSearchParams(encoded)
  params.set(LANG_PARAM, lang)
  const query = params.toString()
  return query ? `?${query}` : ''
}

function Logo({ small = false }: { small?: boolean }) {
  return <div className={`brand ${small ? 'small' : ''}`}><span className="brand-symbol"><Route size={25} strokeWidth={2.4} /></span><div><strong>盈路<span className="brand-dot">.</span></strong><span className="brand-english">EARNING ROUTER</span></div></div>
}

function GlobeArtwork() {
  const { t } = useLang()
  return <div className="globe-art" aria-hidden="true">
    <div className="globe-orbit orbit-one" /><div className="globe-orbit orbit-two" />
    <svg className="globe-svg" viewBox="0 0 300 300" fill="none">
      <defs><clipPath id="globe-clip"><circle cx="150" cy="150" r="105" /></clipPath><radialGradient id="globe-fill" cx=".35" cy=".3"><stop stopColor="#f5fff8" /><stop offset="1" stopColor="#cfe7d8" /></radialGradient></defs>
      <circle cx="150" cy="150" r="105" fill="url(#globe-fill)" stroke="#85b79a" strokeWidth="1" />
      <g clipPath="url(#globe-clip)" stroke="#8abca1" strokeWidth=".7" opacity=".55"><ellipse cx="150" cy="150" rx="72" ry="105" /><ellipse cx="150" cy="150" rx="32" ry="105" /><ellipse cx="150" cy="150" rx="105" ry="34" /><ellipse cx="150" cy="150" rx="105" ry="72" /><path d="M45 150h210M150 45v210" /></g>
      <g clipPath="url(#globe-clip)" fill="#579b77" opacity=".8"><path d="m63 84 28-9 14 10 17-3 8 13-12 16-3 20-17 4-4 18-12-5-8-24-18-5-5-17Zm39 74 18-5 16 12 4 22-11 18-6 24-12 4-6-24-9-19ZM157 66l16 5 3 14-15 9-16-9Zm-7 37 18-13 26 3 14-7 32 16 13 22-19 10-19-7-13 9-15-4-6-17-17 4-4 15-14-3-7-12Zm8 41 20-6 19 17-4 27-15 24-15-8-5-28-10-16Zm50 41 20-5 18 11 3 16-24 8-19-9Z" /></g>
      <path d="M71 137q81-75 163 25" stroke="#286e4c" strokeWidth="1.5" strokeDasharray="4 5" /><path d="M109 192q58-65 98-66" stroke="#286e4c" strokeWidth="1.5" strokeDasharray="4 5" />
      <g fill="#fff" stroke="#2b7653" strokeWidth="3"><circle cx="73" cy="135" r="4" /><circle cx="109" cy="190" r="4" /><circle cx="208" cy="127" r="4" /><circle cx="233" cy="160" r="4" /></g>
    </svg>
    <div className="floating-note note-online"><span className="note-icon"><Laptop size={17} /></span><div><b>{t('hero.noteOnline.title')}</b><small>{t('hero.noteOnline.text')}</small></div></div>
    <div className="floating-note note-offline"><span className="note-icon orange"><Store size={17} /></span><div><b>{t('hero.noteOffline.title')}</b><small>{t('hero.noteOffline.text')}</small></div></div>
    <span className="globe-dot dot-one" /><span className="globe-dot dot-two" /><span className="globe-spark"><Sparkles size={18} /></span>
  </div>
}

function App() {
  const { lang, setLang, t, fmtDate, localizeError } = useLang()
  const [filters, setFilters] = useState<FilterState>(() => decodeFilters(window.location.search))
  const [priceView, setPriceView] = useState(() => new URLSearchParams(window.location.search).get('view') === 'price')
  const { view, kind, category, mode, budget, region, difficulty, source: sourceFilter, query, sort, hideStale, status: statusFilter, topic, employment, level, pcat, pform, money, evidence, band, channel, outcome, author: authorFilter, dchan, dcat, aisec } = filters
  const [page, setPage] = useState(1)
  const [mobileMenu, setMobileMenu] = useState(false)
  const [toast, setToast] = useState('')
  const [catalog, setCatalog] = useState<Catalog | null>(null)
  const [catalogMode, setCatalogMode] = useState<CatalogMode | null>(null)
  const catalogModeRef = useRef<CatalogMode | null>(null)
  const lastStaticLoadRef = useRef(0)
  const [loadError, setLoadError] = useState<unknown>(null)
  const [loadVersion, setLoadVersion] = useState(0)
  // v0.13 热点：hot.json 小文件异步加载，不阻塞首屏；失败时首页热点条
  // 隐藏、热点页用本地 catalog 打分兜底（见 components/HotView）。
  const [hotData, setHotData] = useState<HotPayload | null>(null)
  const [hotStatus, setHotStatus] = useState<HotLoadStatus>('loading')
  const [hotError, setHotError] = useState<unknown>(null)
  const [hotRefreshing, setHotRefreshing] = useState(false)
  const hotDataRef = useRef<HotPayload | null>(null)
  const refreshHotRef = useRef<() => void>(() => {})
  const [selected, setSelected] = useState<Opportunity | null>(null)
  const [compareOpen, setCompareOpen] = useState(false)
  const [presetName, setPresetName] = useState('')
  const [hidden, setHidden] = useState<string[]>(() => parseHidden(loadJSON(hiddenKey)))
  const [importedSignals, setImportedSignals] = useState<ImportedSignal[]>(() => parseImportedSignals(loadJSON(importedSignalsKey)))
  const [submissions, setSubmissions] = useState<Submission[]>(() => parseSubmissions(loadJSON(submissionsKey)))
  const opportunities = useMemo(() => [...(catalog?.items ?? []), ...references, ...directoryItems(undefined, lang), ...importedItems(importedSignals, lang), ...importedProjectItems(importedSignals, lang)], [catalog, importedSignals, lang])
  const discoveryItems = useMemo(() => aggregateDiscovery(opportunities, Date.now(), lang).map(result => discoveryItem(result, lang)), [opportunities, lang])
  const allItems = useMemo(() => [...opportunities, ...(catalog?.archived ?? []), ...discoveryItems], [opportunities, catalog, discoveryItems])
  const [favorites, setFavorites] = useState<string[]>(() => {
    const value = loadJSON(storageKey)
    return Array.isArray(value) ? value.filter((id): id is string => typeof id === 'string' && /^[a-z0-9-]{1,100}$/.test(id)) : []
  })
  const [profile, setProfile] = useState<Profile>(() => parseProfile(loadJSON(profileKey)))
  const [tracking, setTracking] = useState<TrackingMap>(() => parseTracking(loadJSON(trackingKey)))
  const [presets, setPresets] = useState<FilterPreset[]>(() => parsePresets(loadJSON(presetsKey)))
  const [compareIds, setCompareIds] = useState<string[]>(() => {
    const value = loadJSON(compareKey)
    return Array.isArray(value) ? value.filter((id): id is string => typeof id === 'string' && /^[a-z0-9-]{1,100}$/.test(id)).slice(0, MAX_COMPARE) : []
  })
  const [theme, setTheme] = useState<ThemeChoice>(() => {
    const value = loadJSON(themeKey)
    return value === 'light' || value === 'dark' ? value : 'system'
  })
  const [recentSearches, setRecentSearches] = useState<string[]>(() => parseRecentSearches(loadJSON(recentSearchKey)))
  // v0.17 分片懒加载：索引先渲染，职位/信号/项目溢出分片按视图加载，
  // 首屏后空闲预取。loadedKinds/loadingKinds 驱动骨架屏与计数口径。
  const [loadedKinds, setLoadedKinds] = useState<ReadonlySet<string>>(new Set())
  const [loadingKinds, setLoadingKinds] = useState<ReadonlySet<string>>(new Set())
  const [shardError, setShardError] = useState<unknown>(null)
  const loadedShardFilesRef = useRef<Set<string>>(new Set())
  const shardPromisesRef = useRef<Map<string, Promise<void>>>(new Map())
  const catalogStampRef = useRef('')
  const prefetchStartedRef = useRef(false)
  const hashEnsuredRef = useRef('')
  // 详情单片路由：按 id 哈希只拉 1 片并缓存（见 catalog.createDetailLoader）。
  const [loadedDetailIds, setLoadedDetailIds] = useState<ReadonlySet<string>>(new Set())
  const [pendingDetailId, setPendingDetailId] = useState('')
  const detailLoaderRef = useRef<{ stamp: string; loader: DetailLoader } | null>(null)
  const detailFetchRef = useRef<Set<string>>(new Set())
  const [filtersOpen, setFiltersOpen] = useState(false)
  const [lastVisit] = useState<number | null>(() => {
    const value = loadJSON(lastVisitKey)
    return typeof value === 'number' && Number.isFinite(value) ? value : null
  })
  const resultsRef = useRef<HTMLElement>(null)
  const lastFocused = useRef<HTMLElement | null>(null)
  const modalRef = useRef<HTMLDivElement>(null)
  const profileFilled = isProfileFilled(profile)
  const matches = useMemo(() => {
    const map = new Map<string, MatchResult | null>()
    for (const item of allItems) map.set(item.id, profileFilled ? scoreOpportunity(profile, item, lang) : null)
    return map
  }, [allItems, profile, profileFilled, lang])

  function patchFilters(patch: Partial<FilterState>, resetPage = true) {
    setFilters(current => ({ ...current, ...patch }))
    if (resetPage) setPage(1)
  }

  useEffect(() => { saveJSON(lastVisitKey, Date.now()) }, [])
  useEffect(() => {
    saveJSON(themeKey, theme)
    const media = window.matchMedia('(prefers-color-scheme: dark)')
    const apply = () => {
      const dark = theme === 'dark' || (theme === 'system' && media.matches)
      document.documentElement.dataset.theme = dark ? 'dark' : 'light'
    }
    apply()
    media.addEventListener('change', apply)
    return () => media.removeEventListener('change', apply)
  }, [theme])
  useEffect(() => { saveJSON(recentSearchKey, recentSearches) }, [recentSearches])
  const shardManifest: ShardRef[] = useMemo(() => catalog?.shards ?? [], [catalog])
  const manifestKinds = useMemo(() => kindsInManifest(shardManifest), [shardManifest])

  const getDetailLoader = useCallback((): DetailLoader | null => {
    if (catalogMode !== 'static' || !catalog) return null
    if (!detailLoaderRef.current || detailLoaderRef.current.stamp !== catalog.generatedAt) {
      detailLoaderRef.current = {
        stamp: catalog.generatedAt,
        loader: createDetailLoader(
          (url, init) => fetch(url, { ...init, signal: AbortSignal.timeout(20000) }),
          { detailsFiles: catalog.detailsFiles },
        ),
      }
    }
    return detailLoaderRef.current.loader
  }, [catalog, catalogMode])

  const ensureKinds = useCallback((kinds: string[]): Promise<void> => {
    const manifest = shardManifest
    if (!manifest.length || catalogMode !== 'static') return Promise.resolve()
    const wanted = [...new Set(kinds)].filter(kind => manifestKinds.includes(kind))
    const jobs = wanted.map(kind => {
      const existing = shardPromisesRef.current.get(kind)
      if (existing) return existing
      const files = manifest.filter(shard => shard.kind === kind && !loadedShardFilesRef.current.has(shard.file))
      if (!files.length) {
        setLoadedKinds(current => new Set(current).add(kind))
        return Promise.resolve()
      }
      setLoadingKinds(current => new Set(current).add(kind))
      const job = (async () => {
        try {
          const payloads = await Promise.all(files.map(async shard => ({
            shard,
            items: await loadShardItems(
              (url, init) => fetch(url, { ...init, signal: AbortSignal.timeout(30000) }),
              shard,
            ),
          })))
          for (const { shard, items } of payloads) {
            loadedShardFilesRef.current.add(shard.file)
            setCatalog(current => current ? mergeShardItems(current, kind, items) : current)
          }
          setLoadedKinds(current => new Set(current).add(kind))
          setShardError(null)
        } catch (error) {
          setShardError(error)
          shardPromisesRef.current.delete(kind)
        } finally {
          setLoadingKinds(current => { const next = new Set(current); next.delete(kind); return next })
        }
      })()
      shardPromisesRef.current.set(kind, job)
      return job
    })
    return Promise.all(jobs).then(() => undefined)
  }, [catalogMode, manifestKinds, shardManifest])

  // 按视图懒加载分片：explore 按当前 kind，收藏/行动/羊毛/AI/周刊/
  // 发现/热点需要跨 kind 数据，进入时补齐。
  useEffect(() => {
    if (!catalog || catalogMode !== 'static' || !manifestKinds.length) return
    if (catalogStampRef.current !== catalog.generatedAt) {
      catalogStampRef.current = catalog.generatedAt
      loadedShardFilesRef.current = new Set()
      shardPromisesRef.current = new Map()
      setLoadedKinds(new Set())
      setLoadedDetailIds(new Set())
      detailFetchRef.current = new Set()
      prefetchStartedRef.current = false
    }
    const all = manifestKinds
    // project 首屏由索引头（Top 500）直接渲染，分片只在用户深入
    // 筛选/搜索/翻页时或空闲预取时加载，首屏请求只有索引+hot。
    const projectDeepUse = query.trim() !== '' || category !== 'all' || mode !== 'all'
      || pcat !== 'all' || pform !== 'all' || evidence !== 'all' || band !== 'all'
      || channel !== 'all' || outcome !== 'all' || money || Boolean(authorFilter)
      || sort !== 'featured' || page > 1
    const need = view === 'explore'
      ? (kind === 'project' ? (projectDeepUse ? ['project'] : []) : [kind])
      : view === 'platforms'
        ? ['project']
        : view === 'guide' || view === 'sources'
          ? []
          : all
    if (need.length) void ensureKinds(need)
  }, [authorFilter, band, catalog, catalogMode, category, channel, ensureKinds, evidence, kind, manifestKinds, mode, money, outcome, page, pcat, pform, query, sort, view])

  // 首屏渲染后空闲预取其余分片（项目→职位→信号→归档），串行低优先级，
  // 不阻塞首屏；用户进入对应视图时 ensureKinds 会复用同一 Promise。
  useEffect(() => {
    if (!catalog || catalogMode !== 'static' || !manifestKinds.length || prefetchStartedRef.current) return
    prefetchStartedRef.current = true
    let cancelled = false
    const run = async () => {
      for (const kindName of ['project', 'job', 'signal', 'archived']) {
        if (cancelled) return
        if (manifestKinds.includes(kindName)) await ensureKinds([kindName])
        await new Promise(resolve => window.setTimeout(resolve, 350))
      }
    }
    // 先让首屏完成渲染再预取，避免预取请求挤占首屏带宽/主线程。
    let idle = 0
    const delay = window.setTimeout(() => {
      idle = window.requestIdleCallback
        ? window.requestIdleCallback(() => { void run() }, { timeout: 10000 })
        : window.setTimeout(() => { void run() }, 500)
    }, 4000)
    return () => {
      cancelled = true
      window.clearTimeout(delay)
      if (window.cancelIdleCallback && idle) window.cancelIdleCallback(idle)
    }
  }, [catalog, catalogMode, ensureKinds, manifestKinds])

  // 分享链接直达未加载分片的详情时，先补齐分片再由 syncFromUrl 打开。
  useEffect(() => {
    if (!catalog || catalogMode !== 'static' || !manifestKinds.length) return
    const hash = window.location.hash
    if (!hash.startsWith('#project/') || hashEnsuredRef.current === hash) return
    if (allItems.some(item => `#project/${item.id}` === hash)) return
    hashEnsuredRef.current = hash
    void ensureKinds(manifestKinds)
  }, [allItems, catalog, catalogMode, ensureKinds, manifestKinds])

  // 详情单片加载：打开详情只拉该 id 所在分片并缓存；周刊只拉 Top10
  // 所在分片。失败时保留摘要与原文链接，不空白。
  useEffect(() => {
    const loader = getDetailLoader()
    if (!loader) return
    const applyDetails = (ids: string[], details: Record<string, unknown>) => {
      const found = ids.filter(id => details[id])
      if (found.length) {
        setCatalog(current => current
          ? mergeDetails(current, { generatedAt: '', details: details as never })
          : current)
      }
      setLoadedDetailIds(current => new Set([...current, ...ids]))
    }
    if (selected?.hasDetail && !loadedDetailIds.has(selected.id) && !detailFetchRef.current.has(selected.id)) {
      const id = selected.id
      detailFetchRef.current.add(id)
      setPendingDetailId(id)
      void loader.loadForId(id)
        .then(detail => applyDetails([id], detail ? { [id]: detail } : {}))
        .catch(() => applyDetails([id], {}))
        .finally(() => setPendingDetailId(current => current === id ? '' : current))
    }
    if (view === 'weekly') {
      const ids = weeklyTop10(opportunities).map(item => item.id)
        .filter(id => !loadedDetailIds.has(id) && !detailFetchRef.current.has(id))
      if (ids.length) {
        for (const id of ids) detailFetchRef.current.add(id)
        void loader.loadForIds(ids)
          .then(payload => applyDetails(ids, payload.details))
          .catch(() => applyDetails(ids, {}))
      }
    }
  }, [getDetailLoader, loadedDetailIds, opportunities, selected, view])
  useEffect(() => {
    const controller = new AbortController()
    let busy = false
    const load = async (force = false) => {
      if (busy) return
      // Public snapshot only changes hourly; don't re-download it every minute.
      if (!force && catalogModeRef.current === 'static' && Date.now() - lastStaticLoadRef.current < 10 * 60000) return
      busy = true
      try {
        const { catalog: data, mode } = await loadCatalog(
          (url, init) => fetch(url, { ...init, signal: AbortSignal.any([controller.signal, AbortSignal.timeout(20000)]) }),
          { preferredMode: catalogModeRef.current },
        )
        if (!controller.signal.aborted) {
          catalogModeRef.current = mode
          if (mode === 'static') lastStaticLoadRef.current = Date.now()
          setCatalogMode(mode)
          // 同一快照的周期刷新不覆盖已懒加载合并的分片/详情。
          setCatalog(current => current && current.generatedAt === data.generatedAt && current.mode === data.mode ? current : data)
          setLoadError(null)
        }
      } catch (error) {
        if (!controller.signal.aborted) setLoadError(error)
      } finally { busy = false }
    }
    void load(true)
    const timer = window.setInterval(() => void load(), 60000)
    return () => { controller.abort(); window.clearInterval(timer) }
  }, [loadVersion])
  // 热点每 10 分钟一轮：首屏异步拉一次，之后每 5 分钟静默刷新；
  // 刷新失败保留上一轮数据，只有从未读到时才进入兜底状态。
  useEffect(() => {
    let cancelled = false
    let busy = false
    const load = async (manual = false) => {
      if (busy) return
      busy = true
      if (manual) setHotRefreshing(true)
      try {
        const payload = await loadHot((url, init) => fetch(url, { ...init, signal: AbortSignal.timeout(15000) }))
        if (cancelled) return
        hotDataRef.current = payload
        setHotData(payload); setHotStatus('ready'); setHotError(null)
      } catch (error) {
        if (cancelled) return
        setHotError(error)
        if (!hotDataRef.current) setHotStatus('failed')
        else if (manual) setToast(t('toast.hotRefreshFailed', { message: localizeError(error) }))
      } finally {
        busy = false
        if (!cancelled) setHotRefreshing(false)
      }
    }
    refreshHotRef.current = () => void load(true)
    void load()
    const timer = window.setInterval(() => void load(), 5 * 60000)
    return () => { cancelled = true; window.clearInterval(timer) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lang])
  async function checkUpdates() {
    try {
      const response = await fetch('/api/refresh', { method: 'POST', headers: { 'X-EarningRouter-Action': 'refresh' } })
      const data = await response.json() as { message?: string; error?: string }
      setToast(data.message || data.error || t('toast.checkedUpdates'))
      setLoadVersion(current => current + 1)
    } catch { setToast(t('toast.backendUnreachable')) }
  }
  useEffect(() => { saveJSON(storageKey, favorites) }, [favorites])
  useEffect(() => { saveJSON(profileKey, profile) }, [profile])
  useEffect(() => { saveJSON(trackingKey, tracking) }, [tracking])
  useEffect(() => { saveJSON(presetsKey, presets) }, [presets])
  useEffect(() => { saveJSON(compareKey, compareIds) }, [compareIds])
  useEffect(() => { saveJSON(hiddenKey, hidden) }, [hidden])
  useEffect(() => { saveJSON(importedSignalsKey, importedSignals) }, [importedSignals])
  useEffect(() => { saveJSON(submissionsKey, submissions) }, [submissions])
  useEffect(() => {
    const update = (event: StorageEvent) => {
      if (event.key === storageKey) {
        const value = loadJSON(storageKey)
        if (Array.isArray(value)) setFavorites(value.filter((id): id is string => typeof id === 'string' && /^[a-z0-9-]{1,100}$/.test(id)))
      }
      if (event.key === trackingKey) setTracking(parseTracking(loadJSON(trackingKey)))
      if (event.key === profileKey) setProfile(parseProfile(loadJSON(profileKey)))
    }
    window.addEventListener('storage', update)
    return () => window.removeEventListener('storage', update)
  }, [])
  useEffect(() => {
    if (!toast) return
    const timer = window.setTimeout(() => setToast(''), 3200)
    return () => window.clearTimeout(timer)
  }, [toast])
  // Filters live in the query string, the open detail in the hash: a shared
  // link can carry both, and refreshing keeps both.
  useEffect(() => {
    if (priceView) return // 比价视图自管 ?view=price&q=&w=&lang= 参数
    const url = window.location.pathname + withLangParam(encodeFilters(filters), lang) + (selected ? `#project/${selected.id}` : '')
    window.history.replaceState(null, '', url)
  }, [filters, selected, lang, priceView])
  useEffect(() => {
    const syncFromUrl = () => {
      setPriceView(new URLSearchParams(window.location.search).get('view') === 'price')
      setFilters(decodeFilters(window.location.search))
      const item = allItems.find(entry => `#project/${entry.id}` === window.location.hash) ?? null
      setSelected(current => current && item && current.id === item.id && current.description === item.description && current.detail === item.detail && current.steps === item.steps ? current : item)
    }
    syncFromUrl()
    window.addEventListener('popstate', syncFromUrl)
    return () => window.removeEventListener('popstate', syncFromUrl)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [allItems])
  useEffect(() => {
    if (!selected) return
    lastFocused.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    modalRef.current?.focus()
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') closeDetail()
      if (event.key === 'Tab') {
        const focusable = modalRef.current?.querySelectorAll<HTMLElement>('button, a[href], input, select, textarea, [tabindex="0"]')
        if (!focusable?.length) return
        const first = focusable[0]
        const last = focusable[focusable.length - 1]
        if (event.shiftKey && (document.activeElement === first || document.activeElement === modalRef.current)) { event.preventDefault(); last.focus() }
        else if (!event.shiftKey && (document.activeElement === last || document.activeElement === modalRef.current)) { event.preventDefault(); first.focus() }
      }
    }
    document.addEventListener('keydown', onKey)
    return () => { document.body.style.overflow = previousOverflow; document.removeEventListener('keydown', onKey); lastFocused.current?.focus() }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected])

  function resetFilters() { patchFilters({ ...defaultFilters, view, kind }) }
  function navigate(next: View) { setPriceView(false); setSelected(null); patchFilters({ view: next }); setMobileMenu(false); window.scrollTo({ top: 0, behavior: 'smooth' }) }
  function openPrice() { setSelected(null); setPriceView(true); setMobileMenu(false); window.scrollTo({ top: 0, behavior: 'smooth' }) }
  function toggleFavorite(id: string) {
    const saved = favorites.includes(id)
    setFavorites(current => saved ? current.filter(item => item !== id) : [...current, id])
    setToast(saved ? t('toast.unfavorite') : t('toast.favorite'))
  }
  function updateTracking(id: string, patch: Partial<TrackingEntry>) {
    setTracking(current => ({ ...current, [id]: { ...entryFor(current, id), ...patch, updatedAt: new Date().toISOString() } }))
  }
  function toggleStep(item: Opportunity, index: number) {
    if (!favorites.includes(item.id)) setFavorites(current => [...current, item.id])
    const entry = entryFor(tracking, item.id)
    const stepsDone = item.steps.map((_, stepIndex) => stepIndex === index ? !entry.stepsDone[stepIndex] : Boolean(entry.stepsDone[stepIndex]))
    updateTracking(item.id, { stepsDone })
  }
  function toggleCompare(id: string) {
    if (compareIds.includes(id)) { setCompareIds(current => current.filter(entry => entry !== id)); return }
    if (compareIds.length >= MAX_COMPARE) { setToast(t('toast.compareMax', { max: MAX_COMPARE })); return }
    setCompareIds(current => [...current, id])
    setToast(t('toast.compareAdded'))
  }
  function exportFavorites() {
    const blob = new Blob([serializeExport(favorites, tracking, lang)], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url; link.download = 'earningrouter-favorites.json'; link.click()
    URL.revokeObjectURL(url)
    setToast(t('toast.exportedFavorites', { count: favorites.length }))
  }
  async function importFavorites(file: File) {
    try {
      const result = parseImport(await file.text())
      setFavorites(current => [...new Set([...current, ...result.ids])])
      if (result.hasTracking) setTracking(current => ({ ...current, ...result.tracking }))
      setToast(result.hasTracking
        ? t('toast.importedFavoritesTracking', { count: result.ids.length })
        : t('toast.importedFavorites', { count: result.ids.length }))
    } catch (error) { setToast(t('toast.importFailed', { message: localizeError(error) })) }
  }
  function openDetail(item: Opportunity) {
    setSelected(item)
    window.history.pushState(null, '', window.location.pathname + withLangParam(encodeFilters(filters), lang) + `#project/${item.id}`)
  }
  function closeDetail() { setSelected(null) }
  function exploreAll() { patchFilters({ ...defaultFilters }); window.setTimeout(() => resultsRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 0) }
  function savePreset() {
    const name = presetName.trim().slice(0, 30)
    if (!name) { setToast(t('toast.presetNameFirst')); return }
    setPresets(current => [...current.filter(preset => preset.name !== name), { name, filters }].slice(-20))
    setPresetName('')
    setToast(t('toast.presetSaved', { name }))
  }
  async function copyShareLink() {
    const url = window.location.href
    try { await navigator.clipboard.writeText(url); setToast(t('toast.linkCopied')) }
    catch { setToast(t('toast.linkCopyFailed', { url })) }
  }

  function hideItem(id: string) {
    setHidden(current => [...new Set([...current, id])])
    setToast(t('toast.hidden'))
  }
  const [importUrl, setImportUrl] = useState('')
  const [importTitle, setImportTitle] = useState('')
  const [importTopic, setImportTopic] = useState<string>('副业')
  function submitImportedSignal() {
    try {
      const signal = createImportedSignal({ url: importUrl, title: importTitle, topic: importTopic })
      setImportedSignals(current => [signal, ...current.filter(entry => entry.id !== signal.id)].slice(0, 200))
      setImportUrl(''); setImportTitle('')
      setToast(t('toast.signalImported'))
    } catch (error) { setToast(localizeError(error)) }
  }
  async function submitSubmission(url: string, title: string, note: string) {
    try {
      const oembed = await fetchOembed(url)
      const submission = createSubmission({
        url, title: title || oembed?.title || '', note,
        author: oembed?.author || '', oembed: oembed ? 'ok' : 'failed',
      })
      setSubmissions(current => [submission, ...current.filter(entry => entry.id !== submission.id)].slice(0, 100))
      setToast(oembed ? t('toast.submissionOembed', { author: oembed.author || '—' }) : t('toast.submissionPlain'))
    } catch (error) { setToast(localizeError(error)) }
  }
  function exportSubmissions() {
    const blob = new Blob([serializeSubmissionPackage(submissions, lang)], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url; link.download = 'earningrouter-submissions.json'; link.click()
    URL.revokeObjectURL(url)
    const md = new Blob([submissionPackageMarkdown(submissions, lang)], { type: 'text/markdown' })
    const mdUrl = URL.createObjectURL(md)
    const mdLink = document.createElement('a')
    mdLink.href = mdUrl; mdLink.download = 'earningrouter-submissions.md'; mdLink.click()
    URL.revokeObjectURL(mdUrl)
    setToast(t('toast.submissionsExported', { count: submissions.length }))
  }
  function exportPersonal() {
    const blob = new Blob([serializePersonalData({ profile, presets, favorites, tracking, importedSignals, hidden, recentSearches }, lang)], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url; link.download = 'earningrouter-personal-data.json'; link.click()
    URL.revokeObjectURL(url)
    setToast(t('toast.personalExported'))
  }
  async function importPersonal(file: File) {
    try {
      const data = parsePersonalData(await file.text())
      setProfile(data.profile); setPresets(data.presets)
      setFavorites(current => [...new Set([...current, ...data.favorites])])
      setTracking(current => ({ ...current, ...data.tracking }))
      setImportedSignals(current => [...data.importedSignals, ...current.filter(entry => !data.importedSignals.some(item => item.id === entry.id))].slice(0, 200))
      setHidden(current => [...new Set([...current, ...data.hidden])])
      setRecentSearches(data.recentSearches)
      setToast(t('toast.personalImported'))
    } catch (error) { setToast(t('toast.importFailed', { message: localizeError(error) })) }
  }
  function clearPersonal() {
    if (!window.confirm(t('confirm.clearPersonal'))) return
    for (const key of PERSONAL_KEYS) { try { localStorage.removeItem(key) } catch { /* ignore */ } }
    setFavorites([]); setProfile({ ...emptyProfile, skills: [] }); setTracking({}); setPresets([])
    setCompareIds([]); setHidden([]); setImportedSignals([]); setRecentSearches([]); setSubmissions([])
    setToast(t('toast.personalCleared'))
  }

  const filtered = useMemo(() => {
    const search = query.trim().toLocaleLowerCase()
    const result = (view === 'saved' ? allItems : opportunities).filter(item =>
      (view !== 'saved' || favorites.includes(item.id)) &&
      (view === 'saved' || item.kind === kind) &&
      (view === 'saved' || !hidden.includes(item.id)) &&
      (view !== 'saved' || statusFilter === 'all' || entryFor(tracking, item.id).status === statusFilter) &&
      (!hideStale || !isStaleOrExpired(item)) &&
      (sourceFilter === 'all' || item.sourceId === sourceFilter) &&
      (category === 'all' || item.category === category) &&
      (mode === 'all' || item.mode === mode) &&
      // 职位没有启动成本/门槛字段：这两个筛选只作用于平台/参考/信号，治理假筛选
      (budget === 'all' || item.kind !== 'reference' || item.budget === budget) &&
      (region === 'all' || item.kind === 'project' || item.kind === 'platform' || item.regions.includes(region as Region)) &&
      (difficulty === 'all' || item.kind !== 'reference' || item.difficulty === difficulty) &&
      (topic === 'all' || item.signalTopic === topic) &&
      (employment === 'all' || item.employmentType === employment) &&
      (level === 'all' || item.level === level) &&
      (pcat === 'all' || item.projectCategory === pcat) &&
      (pform === 'all' || item.projectPlatform === pform) &&
      (!money || (item.moneyKeywords?.length ?? 0) > 0) &&
      (evidence === 'all' || (item.kind === 'project' && projectEvidence(item).tier === evidence)) &&
      (band === 'all' || (item.kind === 'project' && projectEvidence(item).band === band)) &&
      (channel === 'all' || (item.kind === 'project' && projectEvidence(item).channels.includes(channel))) &&
      (outcome === 'all' || (item.kind === 'project' && matchesOutcomeFilter(projectEvidence(item).outcome, outcome))) &&
      (!authorFilter || (item.kind === 'project' && (item.author || '').toLocaleLowerCase() === authorFilter.toLocaleLowerCase())) &&
      (!search || [item.title, item.subtitle, item.description, item.platform, categories.find(cat => cat.id === item.category)?.name, ...item.skills].join(' ').toLocaleLowerCase().includes(search)),
    )
    if (sort === 'match') result.sort((a, b) => compareMatchResults(matches.get(a.id), matches.get(b.id)))
    else if (sort === 'budget') result.sort((a, b) => budgetOrder.indexOf(a.budget) - budgetOrder.indexOf(b.budget))
    else if (sort === 'name') result.sort((a, b) => a.title.localeCompare(b.title, 'zh-CN'))
    else if (sort === 'latest') result.sort((a, b) => (Date.parse(b.publishedAt || b.changedAt || '') || 0) - (Date.parse(a.publishedAt || a.changedAt || '') || 0))
    // 默认排序：新鲜度加权 + 平台多样性（见 ranking.ts），过期/旧快照沉底。
    else return rankDefault(result, Date.now())
    // Expired / stale snapshots always sink below current items.
    return [...result.filter(item => !isStaleOrExpired(item)), ...result.filter(item => isStaleOrExpired(item))]
  }, [view, favorites, tracking, statusFilter, hideStale, category, mode, budget, region, difficulty, query, sort, matches, opportunities, allItems, kind, sourceFilter, hidden, topic, employment, level, pcat, pform, money, evidence, band, channel, outcome, authorFilter])
  const pageCount = Math.max(1, Math.ceil(filtered.length / 9))
  const currentPage = Math.min(page, pageCount)
  const pageItems = filtered.slice((currentPage - 1) * 9, currentPage * 9)
  // 分片计数口径：未加载完时用索引 stats 报总数（本地导入/目录另计），
  // 加载完后用实际条数；骨架屏只在当前 kind 无任何已加载条目时出现，
  // 已有首屏头条目时改为顶部加载条提示结果将自动更新。
  const kindFullyLoaded = (value: string) => !manifestKinds.includes(value) || loadedKinds.has(value)
  const kindTotal = (value: string) => {
    const loaded = opportunities.filter(item => item.kind === value).length
    if (kindFullyLoaded(value) || !catalog) return loaded
    const statsTotal = value === 'job' ? catalog.stats.jobs
      : value === 'signal' ? (catalog.stats.signals ?? loaded)
        : value === 'project' ? (catalog.stats.projects ?? loaded)
          : value === 'platform' ? catalog.stats.platforms
            : loaded
    return Math.max(statsTotal, loaded)
  }
  const currentKindPending = view === 'explore' && !kindFullyLoaded(kind)
  const currentKindLoadedCount = opportunities.filter(item => item.kind === kind).length
  const showShardSkeleton = currentKindPending && currentKindLoadedCount === 0
  const kindShardTotal = shardManifest.filter(shard => shard.kind === kind).reduce((sum, shard) => sum + (shard.count ?? 0), 0)
  const filterCount = [category, mode, budget, region, difficulty, sourceFilter, topic, employment, level, pcat, pform, evidence, band, channel, outcome].filter(value => value !== 'all').length + Number(Boolean(query.trim())) + Number(hideStale) + Number(money) + Number(Boolean(authorFilter))
  const currentNav = navigation.find(item => item.id === view)!
  const currentItems = view === 'saved' ? allItems.filter(item => favorites.includes(item.id)) : opportunities.filter(item => item.kind === kind)
  const unavailableFavorites = favorites.filter(id => !allItems.some(item => item.id === id))
  const compareItems = compareIds.map(id => allItems.find(item => item.id === id)).filter((item): item is Opportunity => Boolean(item))
  const savedItems = allItems.filter(item => favorites.includes(item.id))
  const statusCounts = FOLLOW_STATUSES.map(status => ({ status, count: savedItems.filter(item => entryFor(tracking, item.id).status === status).length }))
  const hotSkillChips = useMemo(() => hotSkills(opportunities.filter(item => item.kind === 'job'), 8), [opportunities])

  const renderCard = (item: Opportunity) => <ProjectCard
    key={item.id} item={item}
    saved={favorites.includes(item.id)}
    match={matches.get(item.id) ?? null}
    freshness={freshnessOf(item, lastVisit, Date.now())}
    compareChecked={compareIds.includes(item.id)}
    query={query}
    status={view === 'saved' ? entryFor(tracking, item.id).status : null}
    progress={view === 'saved' ? stepProgress(entryFor(tracking, item.id), item.steps.length) : null}
    onSave={() => toggleFavorite(item.id)}
    onCompare={() => toggleCompare(item.id)}
    onOpen={() => openDetail(item)}
    onHide={() => hideItem(item.id)}
    onAuthor={author => { patchFilters({ view: 'explore', kind: 'project', author }); window.scrollTo({ top: 0, behavior: 'smooth' }) }}
    deadline={view === 'saved' ? entryFor(tracking, item.id).deadline : null}
  />

  return <div className="app-shell">
    {mobileMenu && <button className="sidebar-scrim" aria-label={t('nav.close')} onClick={() => setMobileMenu(false)} />}
    <aside className={`sidebar ${mobileMenu ? 'open' : ''}`}>
      <a href="#" className="brand-link" aria-label={t('brand.home')} onClick={event => { event.preventDefault(); navigate('explore') }}><Logo /></a>
      <div className="sidebar-tagline">{t('brand.tagline')}</div>
      <div className="nav-section-label">{t('nav.myExplore')}</div>
      <nav className="main-nav" aria-label={t('nav.main')}>{navigation.map(({ id, icon: Icon }) => <button key={id} className={view === id ? 'active' : ''} title={id === 'hot' ? (hotData && !hotData.fallback ? t('nav.hotTitleUpdated', { note: t('hot.updateNote'), date: fmtDate(hotData.generatedAt) }) : t('nav.hotTitle', { note: t('hot.updateNote') })) : undefined} onClick={() => navigate(id)}><Icon size={19} /><span>{t(navLabelKey(id))}</span>{id === 'hot' && (hotData && !hotData.fallback
        ? <span className="nav-hot-time" aria-label={t('nav.hotUpdatedAt', { date: fmtDate(hotData.generatedAt) })}>{hotClockTime(hotData.generatedAt, Date.now(), lang)}</span>
        : <span className="nav-counter" aria-label={t('hot.updateNote')}>10′</span>)}{id === 'saved' && favorites.length > 0 && <span className="nav-counter">{favorites.length}</span>}{id === 'explore' && <span className="nav-active-dot" />}</button>)}<button className={priceView ? 'active' : ''} onClick={openPrice}><Scale size={19} /><span>{pricePt(lang, 'price.nav')}</span></button></nav>
      <nav className="main-nav money-nav" aria-label={t('nav.zones')}><button className={money && view === 'explore' ? 'active' : ''} onClick={() => { patchFilters({ ...defaultFilters, view: 'explore', kind: 'project', money: true, sort: 'latest' }); setMobileMenu(false) }}><Sparkles size={19} /><span>{t('nav.moneyPosts')}</span><span className="nav-counter">{opportunities.filter(item => item.kind === 'project' && (item.moneyKeywords?.length ?? 0) > 0).length}</span></button><button className={outcome === FAILURE_ZONE_OUTCOME && view === 'explore' ? 'active' : ''} onClick={() => { patchFilters({ ...defaultFilters, view: 'explore', kind: 'project', outcome: FAILURE_ZONE_OUTCOME, sort: 'latest' }); setMobileMenu(false) }}><ShieldCheck size={19} /><span>{t('nav.failureZone')}</span><span className="nav-counter">{opportunities.filter(item => item.kind === 'project' && matchesOutcomeFilter(projectEvidence(item).outcome, FAILURE_ZONE_OUTCOME)).length}</span></button></nav>
      <div className="nav-section-label category-label">{t('nav.categories')}<span>{categories.length}</span></div>
      <nav className="category-nav" aria-label={t('nav.categories')}>{categories.map(cat => { const Icon = categoryIcons[cat.id]; return <button key={cat.id} className={category === cat.id && (view === 'explore' || view === 'saved') ? 'selected' : ''} onClick={() => { patchFilters({ view: 'explore', category: cat.id }); setMobileMenu(false); window.setTimeout(() => resultsRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 0) }}><Icon size={17} /><span>{categoryName(cat.id, lang)}</span><span className="category-count">{currentItems.filter(item => item.category === cat.id).length}</span></button> })}</nav>
      <div className="sidebar-bottom"><div className="sidebar-callout"><span className="callout-icon"><SproutIcon /></span><b>{t('brand.callout.title')}</b><p>{t('brand.callout.text')}</p><button onClick={() => navigate('guide')}>{t('brand.callout.cta')}<ArrowUpRight size={15} /></button></div><div className="sidebar-foot"><Globe2 size={14} /><span>{t('brand.foot')}</span></div></div>
    </aside>

    <div className="main-shell">
      <header className="topbar"><div className="breadcrumb"><button className="mobile-menu icon-button" aria-label={t('nav.open')} onClick={() => setMobileMenu(true)}><Menu size={21} /></button><Compass size={16} /><span>{t('topbar.workbench')}</span><ChevronRight size={14} /><strong>{priceView ? pricePt(lang, 'price.nav') : t(navLabelKey(currentNav.id))}</strong></div><div className="topbar-right"><span className="coverage-label"><span />{t('topbar.coverage')}</span><span className="topbar-divider" /><span className="language lang-switch" role="group" aria-label={t('lang.switch')}><Globe2 size={16} /><button type="button" className={`lang-switch-btn${lang === 'zh' ? ' active' : ''}`} aria-pressed={lang === 'zh'} onClick={() => setLang('zh')}>{t('lang.zh')}</button><button type="button" className={`lang-switch-btn${lang === 'en' ? ' active' : ''}`} aria-pressed={lang === 'en'} onClick={() => setLang('en')}>{t('lang.en')}</button></span><button className="icon-button theme-toggle" aria-label={t('topbar.theme', { name: t(theme === 'system' ? 'theme.system' : theme === 'dark' ? 'theme.dark' : 'theme.light') })} title={t('topbar.themeTitle', { name: t(theme === 'system' ? 'theme.system' : theme === 'dark' ? 'theme.dark' : 'theme.light') })} onClick={() => setTheme(current => current === 'system' ? 'dark' : current === 'dark' ? 'light' : 'system')}>{theme === 'dark' ? <Sun size={17} /> : <Moon size={17} />}</button><button className="avatar" aria-label={t('topbar.myAction')} onClick={() => navigate('action')}>E</button></div></header>
      <main>
        {loadError != null && <div className="data-alert" role="alert"><Info size={17} /><span>{localizeError(loadError)}{lang === 'en' ? ' ' : '。'}{catalog ? t('alert.snapshot') : t('alert.noFake')}</span><button onClick={() => setLoadVersion(current => current + 1)}>{t('alert.reconnect')}</button></div>}
        {priceView && <Suspense fallback={<ViewSkeleton label={pricePt(lang, 'price.searching')} />}><PriceCompareView /></Suspense>}
        {!priceView && (view === 'explore' || view === 'saved') && <>
          {view === 'explore' && <HotStrip data={hotData} items={opportunities} onOpen={openDetail} onViewAll={() => navigate('hot')} />}
          {view === 'explore' ? <section className="hero"><div className="hero-copy"><div className="eyebrow"><span /><span>{t('hero.eyebrow')}</span><ArrowUpRight size={13} /></div><h1>{t('hero.title1')}<br />{t('hero.title2')}<span>{t('hero.title3')}</span></h1><p>{t('hero.intro')}</p><div className="hero-actions"><button className="primary-button" onClick={exploreAll}>{t('hero.exploreAll')}<ArrowRight size={16} /></button><button className="hero-guide" onClick={() => navigate('action')}>{t('hero.fillProfile')}<ArrowUpRight size={15} /></button></div></div><GlobeArtwork /></section> : <section className="saved-hero"><div className="eyebrow"><Bookmark size={15} />{t('saved.eyebrow')}</div><h1>{t('saved.title')}<span>.</span></h1><p>{t('saved.intro')}</p><span className="saved-total">{favorites.length}<small>{t('saved.totalUnit')}</small></span><div className="guide-actions"><button className="secondary-button" onClick={exportFavorites} disabled={!favorites.length}>{t('saved.export')}</button><label className="secondary-button">{t('saved.import')}<input type="file" accept="application/json,.json" hidden onChange={event => { const file = event.target.files?.[0]; if (file) void importFavorites(file); event.target.value = '' }} /></label><button className="secondary-button" onClick={() => navigate('action')}>{t('saved.toAction')}<Target size={15} /></button><button className="secondary-button" onClick={exportPersonal}>{t('saved.exportPersonal')}</button><label className="secondary-button">{t('saved.importPersonal')}<input type="file" accept="application/json,.json" hidden onChange={event => { const file = event.target.files?.[0]; if (file) void importPersonal(file); event.target.value = '' }} /></label><button className="secondary-button danger" onClick={clearPersonal}>{t('saved.clearPersonal')}</button></div></section>}
          <div className="stat-strip"><div><span className="stat-icon"><Compass size={19} /></span><div><strong>{kindTotal('project')}</strong><span>{t('stat.projects')}</span></div></div><div><span className="stat-icon purple"><Boxes size={19} /></span><div><strong>{catalog?.stats.jobs ?? '—'}</strong><span>{t('stat.jobs')}</span></div></div><div><span className="stat-icon blue"><Globe2 size={19} /></span><div><strong>{catalog?.stats.connectedFeeds ?? '—'}<span className="stat-word"> / {catalog?.stats.feedTotal || '—'}</span></strong><span>{t('stat.feeds')}</span></div></div><div><span className="stat-icon orange"><Radio size={19} /></span><div><strong>{kindTotal('signal')}</strong><span>{t('stat.signals')}</span></div></div></div>
          <div className="sync-banner"><span><span className={`sync-dot ${catalog?.scheduler.activeSources.length ? 'working' : ''}`} />{!catalog ? t('sync.loading') : catalogMode === 'static' ? t('sync.staticUpdated', { date: fmtDate(catalog.generatedAt) }) : catalog.scheduler.activeSources.length ? t('sync.checking', { count: catalog.scheduler.activeSources.length }) : t('sync.localRunning')}<small>{catalogMode === 'static' ? t('sync.staticNote') : t('sync.localNote')}</small></span><button onClick={() => navigate('sources')}>{t('sync.viewSources')}<ArrowUpRight size={14} /></button></div>
          <FreshnessBar catalog={catalog} hot={hotData} />
          {shardError != null && <div className="data-alert" role="alert"><Info size={17} /><span>{t('perf.shardError', { error: localizeError(shardError) })}</span><button onClick={() => void ensureKinds(manifestKinds)}>{t('perf.shardRetry')}</button></div>}
          {view === 'explore' && (profileFilled
            ? <div className="profile-banner filled"><Target size={16} /><span>{t('profileBanner.filled')}</span><button onClick={() => patchFilters({ sort: 'match' })}>{t('profileBanner.sortMatch')}</button><button onClick={() => navigate('action')}>{t('profileBanner.edit')}</button></div>
            : <div className="profile-banner"><Target size={16} /><span>{t('profileBanner.empty')}</span><button onClick={() => navigate('action')}>{t('profileBanner.fill')}</button></div>)}
          <section className={`directory ${filtersOpen ? 'filters-open' : ''}`} ref={resultsRef}>
            <div className="section-heading"><div><h2>{view === 'saved' ? t('dir.savedTitle') : t('dir.exploreTitle')}<span className="heading-dot" /></h2><p>{view === 'saved' ? t('dir.savedIntro') : t('dir.exploreIntro')}</p></div><span className="curation-label"><ShieldCheck size={14} />{t('dir.curation')}</span></div>
            {view === 'explore' && <div className="kind-tabs" role="group" aria-label={t('dir.kindTabs')}>{(['project', 'job', 'signal', 'platform', 'reference'] as const).map(value => <button key={value} className={kind === value ? 'active' : ''} aria-pressed={kind === value} onClick={() => patchFilters({ ...defaultFilters, view, kind: value, query, sort })}>{kindName(value, lang)}<span>{kindTotal(value)}</span></button>)}</div>}
            {view === 'saved' && <div className="kind-tabs status-tabs" role="group" aria-label={t('dir.statusTabs')}>
              <button className={statusFilter === 'all' ? 'active' : ''} aria-pressed={statusFilter === 'all'} onClick={() => patchFilters({ status: 'all' })}>{t('dir.all')}<span>{savedItems.length}</span></button>
              {statusCounts.map(({ status, count }) => <button key={status} className={statusFilter === status ? 'active' : ''} aria-pressed={statusFilter === status} onClick={() => patchFilters({ status })}>{followStatusName(status, lang)}<span>{count}</span></button>)}
            </div>}
            <div className="kind-explanation">{view === 'saved' ? t('dir.kindExplain.saved') : t(`dir.kindExplain.${kind}` as MessageKey)}</div>
            <div className="search-row"><label className="search-box"><Search size={20} /><input type="search" aria-label={t('search.aria')} placeholder={t('search.placeholder')} value={query} onChange={event => patchFilters({ query: event.target.value })} onKeyDown={event => { if (event.key === 'Enter') setRecentSearches(current => pushRecentSearch(current, query)) }} onBlur={() => setRecentSearches(current => pushRecentSearch(current, query))} /><kbd>{t('search.button')}</kbd></label><div className="filter-indicator"><SlidersHorizontal size={17} />{t('search.filters')}{filterCount > 0 && <span>{filterCount}</span>}</div><button type="button" className="mobile-filter-toggle" aria-expanded={filtersOpen} onClick={() => setFiltersOpen(current => !current)}><SlidersHorizontal size={16} />{filtersOpen ? t('perf.filterClose') : t('perf.filterOpen')}{filterCount > 0 && <span>{filterCount}</span>}</button></div>
            {(recentSearches.length > 0 || hotSkillChips.length > 0) && <div className="search-chips" aria-label={t('search.chipsAria')}>
              {recentSearches.length > 0 && <><span>{t('search.recent')}</span>{recentSearches.map(term => <button key={term} className="search-chip" onClick={() => patchFilters({ query: term })}>{term}</button>)}<button className="text-button" onClick={() => setRecentSearches([])}>{t('search.clear')}</button></>}
              {hotSkillChips.length > 0 && <><span>{t('search.hotSkills')}</span>{hotSkillChips.map(({ skill, count }) => <button key={skill} className="search-chip skill" onClick={() => { patchFilters({ query: skill }); setRecentSearches(current => pushRecentSearch(current, skill)) }}>{skillName(skill, lang)}<small>{count}</small></button>)}</>}
            </div>}
            <div className="filter-row">{kind !== 'project' && kind !== 'platform' && <FilterSelect icon={MapPin} label={t('filter.region')} value={region} onChange={value => patchFilters({ region: value })} options={[['all', t('filter.regionAll')], ...['global', 'CN', 'NA', 'EU', 'APAC', 'LATAM', 'MENA', 'unknown'].map(value => [value, regionName(value, lang)])]} />}{kind === 'job'
              ? <><FilterSelect icon={Wallet} label={t('filter.employment')} value={employment} onChange={value => patchFilters({ employment: value })} options={[['all', t('filter.employmentAll')], ...['全职', '兼职', '合同制', '自由职业', '实习', '远程', '未披露'].map(value => [value, employmentName(value, lang)])]} /><FilterSelect icon={GraduationCap} label={t('filter.level')} value={level} onChange={value => patchFilters({ level: value })} options={[['all', t('filter.levelAll')], ...['入门', '中级', '高级', '专家/负责人', '未披露'].map(value => [value, levelName(value, lang)])]} /></>
              : kind === 'reference' ? <><FilterSelect icon={Wallet} label={t('filter.budget')} value={budget} onChange={value => patchFilters({ budget: value })} options={[['all', t('filter.budgetAll')], ...budgetOrder.map(value => [value, budgetName(value, lang)])]} /><FilterSelect icon={GraduationCap} label={t('filter.difficulty')} value={difficulty} onChange={value => patchFilters({ difficulty: value })} options={['all', '入门', '进阶', '专业', '未知'].map(value => [value, value === 'all' ? t('filter.difficultyAll') : difficultyName(value, lang)])} /></> : null}{kind === 'signal'
              ? <FilterSelect icon={Radio} label={t('filter.topic')} value={topic} onChange={value => patchFilters({ topic: value })} options={[['all', t('filter.topicAll')], ...signalTopics.map(value => [value, topicName(value, lang)])]} />
              : <FilterSelect icon={Boxes} label={t('filter.category')} value={category} onChange={value => patchFilters({ category: value })} options={[['all', t('filter.categoryAll')], ...categories.map(cat => [cat.id, categoryName(cat.id, lang)])]} />}</div>
            {view === 'explore' && kind === 'project' && <div className="filter-row project-filter-row" aria-label={t('filter.projectFilters')}>
              <FilterSelect icon={Boxes} label={t('filter.pcat')} value={pcat} onChange={value => patchFilters({ pcat: value })} options={[['all', t('filter.pcatAll', { count: currentItems.length })], ...projectCategories.map(value => [value, `${pcatName(value, lang)}${lang === 'en' ? ` (${currentItems.filter(item => item.projectCategory === value).length})` : `（${currentItems.filter(item => item.projectCategory === value).length}）`}`])]} />
              <label className="hide-stale-toggle money-toggle"><input type="checkbox" checked={money} onChange={event => patchFilters({ money: event.target.checked })} />{t('filter.moneyOnly')}</label>
              <FilterSelect icon={Radio} label={t('filter.pform')} value={pform} onChange={value => patchFilters({ pform: value })} options={[['all', t('filter.pformAll')], ...projectPlatforms.map(value => [value, `${platformName(value, lang)}${lang === 'en' ? ` (${currentItems.filter(item => item.projectPlatform === value).length})` : `（${currentItems.filter(item => item.projectPlatform === value).length}）`}`])]} />
            </div>}
            {view === 'explore' && kind === 'project' && <div className="filter-row project-filter-row" aria-label={t('filter.evidenceFilters')}>
              <FilterSelect icon={ShieldCheck} label={t('filter.evidence')} value={evidence} onChange={value => patchFilters({ evidence: value })} options={[['all', t('filter.evidenceAll')], ...['verified', 'author-claimed', 'unverified'].map(value => [value, `${evidenceName(value, lang)}${lang === 'en' ? ` (${currentItems.filter(item => projectEvidence(item).tier === value).length})` : `（${currentItems.filter(item => projectEvidence(item).tier === value).length}）`}`])]} />
              <FilterSelect icon={Wallet} label={t('filter.band')} value={band} onChange={value => patchFilters({ band: value })} options={[['all', t('filter.bandAll')], ...['zero', 'lt1k', '1k-10k', 'gt10k', 'unknown'].map(value => [value, `${bandName(value, lang)}${lang === 'en' ? ` (${currentItems.filter(item => projectEvidence(item).band === value).length})` : `（${currentItems.filter(item => projectEvidence(item).band === value).length}）`}`])]} />
              <FilterSelect icon={Sparkles} label={t('filter.channel')} value={channel} onChange={value => patchFilters({ channel: value })} options={[['all', t('filter.channelAll')], ...GROWTH_CHANNELS.map(value => [value, `${channelName(value, lang)}${lang === 'en' ? ` (${currentItems.filter(item => projectEvidence(item).channels.includes(value)).length})` : `（${currentItems.filter(item => projectEvidence(item).channels.includes(value)).length}）`}`])]} />
              <FilterSelect icon={BookOpen} label={t('filter.outcome')} value={outcome} onChange={value => patchFilters({ outcome: value })} options={[['all', t('filter.outcomeAll')], [FAILURE_ZONE_OUTCOME, t('filter.outcomeFailureZone', { count: currentItems.filter(item => matchesOutcomeFilter(projectEvidence(item).outcome, FAILURE_ZONE_OUTCOME)).length })], ...['failure', 'zero-revenue', 'retrospective'].map(value => [value, `${outcomeName(value, lang)}${lang === 'en' ? ` (${currentItems.filter(item => projectEvidence(item).outcome === value).length})` : `（${currentItems.filter(item => projectEvidence(item).outcome === value).length}）`}`])]} />
            </div>}
            {view === 'explore' && kind === 'project' && authorFilter && <Suspense fallback={<ViewSkeleton label={t('perf.loadingAuthor')} />}><AuthorView
              items={opportunities} author={authorFilter}
              onOpen={openDetail}
              onClose={() => patchFilters({ author: '' })}
            /></Suspense>}
            {view === 'explore' && kind === 'project' && <Suspense fallback={<ViewSkeleton label={t('perf.loadingSubmission')} />}><SubmissionPanel
              submissions={submissions}
              onSubmit={submitSubmission}
              onRemove={id => setSubmissions(current => current.filter(entry => entry.id !== id))}
              onExport={exportSubmissions}
            /></Suspense>}
            {view === 'explore' && kind === 'signal' && <section className="signal-panel" aria-label={t('signal.panelAria')}>
              <div className="signal-keywords"><b>{t('signal.keywordTitle')}</b><span>{t('signal.keywordNote')}</span>
                {DIRECTORY_PLATFORMS.map(platform => <div className="signal-keyword-row" key={platform}><span>{platform}</span>{SIGNAL_KEYWORDS.map(keyword => <a key={keyword} href={keywordSearchUrl(platform, keyword)} target="_blank" rel="noopener noreferrer">{keyword}</a>)}</div>)}
              </div>
              <form className="signal-import" onSubmit={event => { event.preventDefault(); submitImportedSignal() }}>
                <b>{t('signal.importTitle')}</b><span>{t('signal.importNote')}</span>
                <input type="url" aria-label={t('signal.urlAria')} placeholder={t('signal.urlPlaceholder')} value={importUrl} onChange={event => setImportUrl(event.target.value)} required />
                <input type="text" aria-label={t('signal.titleAria')} placeholder={t('signal.titlePlaceholder')} value={importTitle} maxLength={160} onChange={event => setImportTitle(event.target.value)} />
                <label>{t('signal.topicLabel')}<select aria-label={t('filter.topic')} value={importTopic} onChange={event => setImportTopic(event.target.value)}>{signalTopics.map(value => <option key={value} value={value}>{topicName(value, lang)}</option>)}</select></label>
                <button className="primary-button" type="submit">{t('signal.import')}</button>
              </form>
            </section>}
            <div className="filter-tools">
              {new Set(currentItems.map(item => item.sourceId).filter(Boolean)).size > 1 && <FilterSelect icon={Globe2} label={t('filter.source')} value={sourceFilter} onChange={value => patchFilters({ source: value })} options={[["all", t('filter.sourceAll')], ...Array.from(new Map(currentItems.filter(item => item.sourceId).map(item => [item.sourceId!, platformName(item.platform, lang)])).entries())]} />}
              <label className="hide-stale-toggle"><input type="checkbox" checked={hideStale} onChange={event => patchFilters({ hideStale: event.target.checked })} />{t('filter.hideStale')}</label>
              <button className="text-button" onClick={() => void copyShareLink()}><Link2 size={14} />{t('filter.copyLink')}</button>
            </div>
            <div className="preset-bar" aria-label={t('filter.presets')}>
              <span>{t('filter.presetLabel')}</span>
              {presets.map(preset => <span className="preset-chip" key={preset.name}>
                <button onClick={() => { setFilters(preset.filters); setPage(1); setToast(t('toast.presetApplied', { name: preset.name })) }}>{preset.name}{presetNewCount(opportunities, preset.filters, lastVisit) > 0 && <span className="preset-new-badge">{t('filter.presetNew', { count: presetNewCount(opportunities, preset.filters, lastVisit) })}</span>}</button>
                <button aria-label={t('filter.presetDelete', { name: preset.name })} onClick={() => setPresets(current => current.filter(entry => entry.name !== preset.name))}><X size={12} /></button>
              </span>)}
              <input type="text" value={presetName} maxLength={30} aria-label={t('filter.presetNameAria')} placeholder={t('filter.presetPlaceholder')}
                onChange={event => setPresetName(event.target.value)}
                onKeyDown={event => { if (event.key === 'Enter') savePreset() }} />
              <button className="secondary-button preset-save" onClick={savePreset}>{t('filter.presetSave')}</button>
            </div>
            <div className="results-toolbar"><div className="mode-tabs" role="group" aria-label={t('filter.modeAria')}>{(['all', 'online', 'offline', 'hybrid'] as const).map(value => <button key={value} aria-pressed={mode === value} className={mode === value ? 'active' : ''} onClick={() => patchFilters({ mode: value })}>{value === 'all' ? t('filter.modeAll') : modeName(value, lang)}{value === 'all' && <span>{currentItems.length}</span>}</button>)}</div><label className="sort-select">{t('filter.sort')}<select aria-label={t('filter.sortAria')} value={sort} onChange={event => {
              if (event.target.value === 'match' && !profileFilled) { setToast(t('toast.sortMatchFirst')); navigate('action'); return }
              patchFilters({ sort: event.target.value })
            }}><option value="featured">{t('sort.featured')}</option><option value="match">{t('sort.match')}</option><option value="latest">{t('sort.latest')}</option><option value="budget">{t('sort.budget')}</option><option value="name">{t('sort.name')}</option></select><ChevronDown size={13} /></label></div>
            <div className="result-count"><span>{t('result.found', { count: filtered.length, unit: view === 'saved' ? t('result.savedUnit') : t('result.unit') })}{category !== 'all' && <span className="category-context"> · {categoryName(category, lang)}</span>}</span>{hidden.length > 0 && view === 'explore' && <button onClick={() => { setHidden([]); setToast(t('toast.restoredHidden')) }}><EyeOff size={13} />{t('result.hiddenRestore', { count: hidden.length })}</button>}{filterCount > 0 ? <button onClick={resetFilters}><X size={13} />{t('result.clearFilters')}</button> : <span className="cost-note"><Info size={12} />{kind === 'reference' ? t('result.costNoteReference') : t('result.costNoteOther')}</span>}</div>
            {currentKindPending && !showShardSkeleton && <div className="shard-loading-banner" role="status">{t('perf.shardLoading', { kind: kindName(kind, lang), loaded: currentKindLoadedCount, total: kindTotal(kind) })}</div>}
            {view === 'saved' && unavailableFavorites.length > 0 && <div className="unavailable-favorites">{unavailableFavorites.map(id => <div key={id}><Info size={14} /><span>{t('result.unavailable', { id })}</span><button onClick={() => toggleFavorite(id)}>{t('result.removeFavorite')}</button></div>)}</div>}
            {showShardSkeleton ? <div className="skeleton-grid" role="status" aria-label={t('perf.shardSkeletonAria', { kind: kindName(kind, lang) })}>{[0, 1, 2, 3, 4, 5].map(index => <div className="skeleton-card" key={index}><span className="skeleton-line short" /><span className="skeleton-line title" /><span className="skeleton-line" /><span className="skeleton-line" /><span className="skeleton-line short" /></div>)}<p className="skeleton-note">{t('perf.shardSkeleton', { kind: kindName(kind, lang), total: kindShardTotal ? t('perf.shardSkeletonTotal', { total: kindShardTotal }) : '' })}</p></div>
            : !catalog && kind !== 'reference' && view !== 'saved' && loadError == null ? <div className="skeleton-grid" role="status" aria-label={t('result.loadingReal')}>{[0, 1, 2, 3, 4, 5].map(index => <div className="skeleton-card" key={index}><span className="skeleton-line short" /><span className="skeleton-line title" /><span className="skeleton-line" /><span className="skeleton-line" /><span className="skeleton-line short" /></div>)}<p className="skeleton-note">{t('result.loadingRealNote')}</p></div>
              : pageItems.length ? (view === 'saved' && statusFilter === 'all'
                ? FOLLOW_STATUSES.map(status => {
                    const group = pageItems.filter(item => entryFor(tracking, item.id).status === status)
                    if (!group.length) return null
                    return <section className="saved-group" key={status} aria-label={t('result.groupAria', { status: followStatusName(status, lang) })}>
                      <h3 className="saved-group-title"><span className={`status-pill follow-${status}`}>{followStatusName(status, lang)}</span><span>{t('result.groupUnit', { count: group.length })}</span></h3>
                      <div className="project-grid">{group.map(item => <div className="saved-card-wrap" key={item.id}>{renderCard(item)}<TrackingControls title={item.title} entry={entryFor(tracking, item.id)} onChange={patch => updateTracking(item.id, patch)} /></div>)}</div>
                    </section>
                  })
                : <div className="project-grid">{pageItems.map(item => view === 'saved'
                    ? <div className="saved-card-wrap" key={item.id}>{renderCard(item)}<TrackingControls title={item.title} entry={entryFor(tracking, item.id)} onChange={patch => updateTracking(item.id, patch)} /></div>
                    : renderCard(item))}</div>)
              : <div className="empty-state"><span>{view === 'saved' && !favorites.length ? <Bookmark size={30} /> : <Search size={30} />}</span><h3>{view === 'saved' && !favorites.length ? t('empty.savedTitle') : t('empty.noMatchTitle')}</h3><p>{view === 'saved' && !favorites.length ? t('empty.savedText') : t('empty.noMatchText')}</p><button className="primary-button" onClick={view === 'saved' && !favorites.length ? () => navigate('explore') : resetFilters}>{view === 'saved' && !favorites.length ? t('empty.explore') : t('result.clearFilters')}<ArrowRight size={16} /></button></div>}
            {filtered.length > 9 && <div className="pagination"><span>{t('page.showing', { from: (currentPage - 1) * 9 + 1, to: Math.min(currentPage * 9, filtered.length), total: filtered.length })}</span><div><button aria-label={t('page.prev')} disabled={currentPage === 1} onClick={() => setPage(currentPage - 1)}><ChevronLeft size={16} /></button>{pageNumbers(currentPage, pageCount).map((number, index, numbers) => <span className="page-number" key={number}>{index > 0 && number - numbers[index - 1] > 1 && <span className="page-ellipsis">…</span>}<button aria-label={t('page.number', { n: number })} aria-current={currentPage === number ? 'page' : undefined} className={currentPage === number ? 'active' : ''} onClick={() => setPage(number)}>{number}</button></span>)}<button aria-label={t('page.next')} disabled={currentPage === pageCount} onClick={() => setPage(currentPage + 1)}><ChevronRight size={16} /></button></div></div>}
          </section>
          <section className="bottom-banner"><span className="banner-icon"><BookOpen size={23} /></span><div><b>{t('banner.title')}</b><p>{t('banner.text')}</p></div><button onClick={() => navigate('sources')}>{t('banner.cta')}<ArrowUpRight size={15} /></button></section>
        </>}
        {!priceView && view === 'hot' && <><FreshnessBar catalog={catalog} hot={hotData} /><HotView
          data={hotData}
          status={hotStatus}
          error={hotError != null ? localizeError(hotError) : ''}
          refreshing={hotRefreshing}
          items={opportunities}
          catalogGeneratedAt={catalog?.generatedAt}
          onOpen={openDetail}
          onRefresh={() => refreshHotRef.current()}
        /></>}
        {!priceView && view === 'deals' && <Suspense fallback={<ViewSkeleton label={t('perf.loadingDeals')} />}><DealsView
          loading={!catalog || loadingKinds.size > 0}
          items={opportunities}
          hotDeals={hotData?.deals ?? []}
          hotGeneratedAt={hotData && !hotData.fallback ? hotData.generatedAt : null}
          channel={dchan}
          category={dcat}
          onFilter={patch => patchFilters(patch)}
          onOpen={openDetail}
          onRefreshHot={() => refreshHotRef.current()}
        /></Suspense>}
        {!priceView && view === 'ai' && <Suspense fallback={<ViewSkeleton label={t('perf.loadingAi')} />}><AiView
          items={opportunities}
          section={aisec}
          onSection={section => patchFilters({ aisec: section })}
          onOpen={openDetail}
        /></Suspense>}
        {!priceView && view === 'weekly' && <Suspense fallback={<ViewSkeleton label={t('perf.loadingWeekly')} />}><WeeklyView
          items={opportunities}
          onOpen={openDetail}
          onAuthor={author => patchFilters({ view: 'explore', kind: 'project', author })}
        /></Suspense>}
        {!priceView && view === 'discovery' && <Suspense fallback={<ViewSkeleton label={t('perf.loadingDiscovery')} />}><DiscoveryView
          items={opportunities}
          favorites={favorites}
          matches={matches}
          profileFilled={profileFilled}
          onOpen={openDetail}
          onSave={toggleFavorite}
          onFillProfile={() => navigate('action')}
        /></Suspense>}
        {!priceView && view === 'platforms' && <Suspense fallback={<ViewSkeleton label={t('perf.loadingPlatforms')} />}><PlatformsView
          items={opportunities}
          onBrowsePlatform={platform => { patchFilters({ view: 'explore', kind: 'project', pform: platform, pcat: 'all' }); window.scrollTo({ top: 0, behavior: 'smooth' }) }}
        /></Suspense>}
        {!priceView && view === 'action' && <Suspense fallback={<ViewSkeleton label={t('perf.loadingAction')} />}><ActionView
          profile={profile}
          onProfileChange={setProfile}
          onClearProfile={() => { setProfile({ ...emptyProfile, skills: [] }); setToast(t('toast.profileCleared')) }}
          savedItems={savedItems}
          tracking={tracking}
          onOpen={openDetail}
          onExplore={() => navigate('explore')}
          onSaved={() => navigate('saved')}
        /></Suspense>}
        {!priceView && view === 'guide' && <Guide onExplore={exploreAll} onAction={() => navigate('action')} onBudget={() => patchFilters({ view: 'explore', kind: 'reference', budget: 'zero', category: 'all', mode: 'all', region: 'all', difficulty: 'all', source: 'all', query: '' })} />}
        {!priceView && view === 'sources' && <Sources catalog={catalog} mode={catalogMode} onCheck={checkUpdates} />}
        <footer className="footer"><div><Route size={15} /><b>盈路</b><span>{t('footer.tagline')}</span></div><span>{catalog ? t('sync.footerData', { mode: catalogModeLabel(catalogMode, lang), date: fmtDate(catalog.generatedAt) }) : t('sync.footerConnecting')}<span className="footer-dot">·</span>{t('sync.footerNote')}</span></footer>
      </main>
    </div>

    {compareIds.length > 0 && !compareOpen && <div className="compare-bar" role="region" aria-label={t('compare.barAria')}>
      <span><Scale size={15} />{t('compare.selected', { count: compareIds.length, max: MAX_COMPARE })}{compareItems.length ? `${lang === 'en' ? ': ' : '：'}${compareItems.map(item => item.title).join(lang === 'en' ? ', ' : '、')}` : ''}</span>
      <button className="primary-button" disabled={compareItems.length < 2} onClick={() => setCompareOpen(true)}>{t('compare.sideBySide')}</button>
      <button className="text-button" onClick={() => setCompareIds([])}>{t('compare.clear')}</button>
    </div>}
    {compareOpen && compareItems.length >= 2 && <Suspense fallback={null}><ComparePanel
      items={compareItems}
      matches={matches}
      onClose={() => setCompareOpen(false)}
      onClear={() => { setCompareIds([]); setCompareOpen(false) }}
      onRemove={id => { toggleCompare(id); if (compareItems.length <= 2) setCompareOpen(false) }}
      onOpen={item => { setCompareOpen(false); openDetail(item) }}
    /></Suspense>}
    {selected && <div className="modal-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) closeDetail() }}><div className="detail-modal" ref={modalRef} role="dialog" aria-modal="true" aria-labelledby="detail-title" tabIndex={-1}><div className="detail-top"><span className="detail-eyebrow">{t('detail.eyebrow', { category: categoryName(selected.category, lang) })}</span><button className="icon-button" aria-label={t('detail.close')} onClick={closeDetail}><X size={21} /></button></div><DetailBody
      item={selected}
      saved={favorites.includes(selected.id)}
      match={matches.get(selected.id) ?? null}
      profileFilled={profileFilled}
      freshness={freshnessOf(selected, lastVisit, Date.now())}
      trackingEntry={entryFor(tracking, selected.id)}
      compareChecked={compareIds.includes(selected.id)}
      onSave={() => toggleFavorite(selected.id)}
      onCompare={() => toggleCompare(selected.id)}
      onTrackingChange={patch => updateTracking(selected.id, patch)}
      onToggleStep={index => toggleStep(selected, index)}
      onFillProfile={() => { closeDetail(); navigate('action') }}
      similar={selected.detail?.relatedIds?.length ? selected.detail.relatedIds.map(id => opportunities.find(entry => entry.id === id)).filter((entry): entry is Opportunity => Boolean(entry)) : similarItems(selected, opportunities, 4)}
      detailsPending={catalogMode === 'static' && Boolean(selected.hasDetail) && (pendingDetailId === selected.id || !loadedDetailIds.has(selected.id))}
      onOpenSimilar={item => openDetail(item)}
      onAuthor={author => { closeDetail(); patchFilters({ view: 'explore', kind: 'project', author }); window.scrollTo({ top: 0, behavior: 'smooth' }) }}
    /></div></div>}
    {toast && <div className="toast" role="status"><Check size={16} />{toast}</div>}
  </div>
}

function SproutIcon() { return <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d="M12 21v-9M12 15C4 15 3 9 3 5c6 0 9 2 9 7M12 12c0-7 4-9 9-9 0 6-3 9-9 9" /></svg> }

function FilterSelect({ icon: Icon, label, value, onChange, options }: { icon: LucideIcon; label: string; value: string; onChange: (value: string) => void; options: string[][] }) {
  return <label className={`filter-select ${value !== 'all' ? 'has-value' : ''}`}><Icon size={16} /><span className="filter-label">{label}</span><select aria-label={label} value={value} onChange={event => onChange(event.target.value)}>{options.map(([key, text]) => <option key={key} value={key}>{text}</option>)}</select><ChevronDown size={13} /></label>
}

function PlatformIcon({ item }: { item: Opportunity }) {
  const Icon = categoryIcons[item.category]
  return <span className={`platform-icon platform-${item.platform.toLowerCase().replace(/[^a-z]/g, '')}`} style={{ backgroundColor: item.color }}>{item.mark ? <span>{item.mark}</span> : <Icon size={23} />}</span>
}

function Highlight({ text, query }: { text: string; query: string }) {
  return <>{highlightParts(text, query).map((part, index) => part.hit
    ? <mark key={index} className="search-hit">{part.text}</mark>
    : <span key={index}>{part.text}</span>)}</>
}

function ProjectCard({ item, saved, match, freshness, compareChecked, status, progress, query, onSave, onCompare, onOpen, onHide, deadline, onAuthor }: {
  item: Opportunity; saved: boolean; match: MatchResult | null; freshness: 'new' | 'updated' | null; query: string
  compareChecked: boolean; status: FollowStatus | null; progress: { done: number; total: number; percent: number } | null
  onSave: () => void; onCompare: () => void; onOpen: () => void; onHide: () => void; deadline: string | null
  onAuthor: (author: string) => void
}) {
  const deadlineInfo = deadlineState(deadline)
  const { lang, contentLang, setContentLang, t, fmtDate } = useLang()
  const ev = item.kind === 'project' ? projectEvidence(item, lang) : null
  return <article className={`project-card kind-${item.kind}`} data-project-id={item.id}><div className="card-top"><PlatformIcon item={item} /><div className="card-platform"><b>{item.platform}</b><span>{categoryShort(item.category, lang)}</span></div>
    <button className={`compare-button ${compareChecked ? 'checked' : ''}`} aria-label={`${compareChecked ? t('card.compareRemove') : t('card.compareAdd')}${item.title}`} aria-pressed={compareChecked} title={t('card.compareTitle')} onClick={onCompare}><Scale size={16} /></button>
    <button className="compare-button" aria-label={t('card.hideAria', { title: item.title })} title={t('card.hide')} onClick={onHide}><EyeOff size={16} /></button>
    <button className={`save-button ${saved ? 'saved' : ''}`} aria-label={`${saved ? t('card.unsave') : t('card.save')}${item.title}`} aria-pressed={saved} onClick={onSave}><Bookmark size={18} fill={saved ? 'currentColor' : 'none'} /></button></div>
    <button className="card-title-button" onClick={onOpen}><h3><Highlight text={item.title} query={query} /></h3><p><Highlight text={item.subtitle} query={query} /></p></button>
    <div className="card-tags"><span className={`mode-tag ${item.mode}`}><span />{modeName(item.mode, lang)}</span><span>{kindName(item.kind, lang)}</span>
      {freshness && <span className={`fresh-tag fresh-${freshness}`}>{freshnessName(freshness, lang)}</span>}
      {match && <span className="match-tag" title={[...match.reasons, ...match.warnings].join(lang === 'en' ? '; ' : '；')}>{t('card.matchScore', { score: match.score })}</span>}
      {status && <span className={`status-pill follow-${status}`}>{followStatusName(status, lang)}</span>}
      {item.kind === 'signal' && item.origin && <span className={`origin-tag origin-${item.origin}`}>{signalOriginName(item.origin, lang)}</span>}
      {item.kind === 'signal' && item.signalTopic && <span>{topicName(item.signalTopic, lang)}</span>}
      {item.kind === 'project' && <span>{pcatName(item.projectCategory || '', lang)}</span>}
      {item.kind === 'project' && <EvidenceBadge item={item} />}
      {ev?.outcome && <span className="outcome-tag">{outcomeName(ev.outcome, lang)}</span>}
      {ev && ev.channels.slice(0, 2).map(ch => <span key={ch} className="channel-tag">{channelName(ch, lang)}</span>)}
      {deadline && deadlineInfo && <span className={`deadline-tag deadline-${deadlineInfo}`}>{deadlineInfo === 'overdue' ? t('card.deadlineOverdue', { date: deadline }) : t('card.deadline', { date: deadline })}</span>}
      {item.riskAssessment?.level === 'high' && <span className="risk-tag risk-high">{t('card.riskHigh')}</span>}
      {item.riskAssessment?.level === 'medium' && <span className="risk-tag risk-medium">{t('card.riskMedium')}</span>}
      {item.alsoSources && item.alsoSources.length > 0 && <span className="also-source-tag">{t('card.alsoSources', { count: item.alsoSources.length + 1 })}</span>}
      {item.availability === 'expired' && <span className="expired-tag">{t('card.expired')}</span>}{item.availability === 'stale' && <span className="expired-tag">{t('card.stale')}</span>}</div>
    {(item.kind === 'project' || item.kind === 'signal') && <SummaryCard item={item} compact lang={contentLang} onLangChange={setContentLang} />}
    {item.skills.length > 0 && <div className="card-skills">{item.skills.slice(0, 4).map(skill => <span key={skill}>{skillName(skill, lang)}</span>)}</div>}
    {match && (match.reasons[0] || match.warnings[0]) && <p className="card-match-note">{match.reasons[0] ?? match.warnings[0]}</p>}
    <div className="card-metadata"><div><Wallet size={13} /><span>{item.kind === 'job' ? t('card.salaryLabel') : item.kind === 'project' ? t('card.revenueClaim') : item.kind === 'signal' ? t('card.signalTopic') : t('card.startupCost')}</span><b>{item.kind === 'job' ? (monthlySalaryText(item, lang) || salaryText(item, lang)) : item.kind === 'project' ? item.revenue : item.kind === 'signal' ? topicName(item.signalTopic || '', lang) : budgetName(item.budget, lang)}</b></div><div><MapPin size={13} /><span>{item.kind === 'job' ? t('card.location') : item.kind === 'project' || item.kind === 'signal' ? t('card.publishedAt') : t('card.verifyState')}</span><b>{item.kind === 'job' ? item.locationText : item.kind === 'project' || item.kind === 'signal' ? (item.publishedAt ? fmtDate(item.publishedAt) : t('card.curated')) : item.kind === 'platform' ? sourceStatusName(item.sourceStatus || 'pending', lang) : t('card.manualReference')}</b></div>
      {progress && progress.total > 0 && <div><ListProgressIcon /><span>{t('card.progress')}</span><b>{t('card.stepsUnit', { done: progress.done, total: progress.total })}</b></div>}</div>
    <div className="card-bottom"><span className="source-indicator">{item.kind === 'job' || item.kind === 'signal' ? <ShieldCheck size={12} /> : <Info size={12} />}{item.kind === 'project' && item.author ? <>{item.projectPlatform} · <button className="text-button author-link" aria-label={t('card.viewAuthor', { author: item.author })} onClick={() => onAuthor(item.author!)}>{item.author}</button> · {t('card.originalLinkable')}</> : item.kind === 'project' ? `${item.projectPlatform} · ${t('card.originalLinkable')}` : item.kind === 'job' ? t('card.sourcePrefix', { platform: item.platform }) : item.kind === 'signal' ? `${item.platform} · ${item.origin && item.origin !== 'curated' ? signalOriginName(item.origin, lang) : t('card.signalFallback')}` : item.kind === 'platform' ? t('card.officialEntry') : t('card.referenceModel')}</span><button onClick={onOpen} aria-label={t('card.viewDetail', { title: item.title })}>{t('card.learn')}<ArrowUpRight size={14} /></button></div></article>
}
function ListProgressIcon() { return <Check size={13} /> }

function DetailBody({ item, saved, match, profileFilled, freshness, trackingEntry, compareChecked, onSave, onCompare, onTrackingChange, onToggleStep, onFillProfile, similar, detailsPending, onOpenSimilar, onAuthor }: {
  item: Opportunity; saved: boolean; match: MatchResult | null; profileFilled: boolean
  freshness: 'new' | 'updated' | null; trackingEntry: TrackingEntry; compareChecked: boolean
  onSave: () => void; onCompare: () => void; onTrackingChange: (patch: Partial<TrackingEntry>) => void
  onToggleStep: (index: number) => void; onFillProfile: () => void
  similar: Opportunity[]; detailsPending: boolean; onOpenSimilar: (item: Opportunity) => void
  onAuthor: (author: string) => void
}) {
  const progress = stepProgress(trackingEntry, item.steps.length)
  const { lang, contentLang, setContentLang, t, fmtDate } = useLang()
  // v0.8 项目深度拆解：detail 由后端生成、经 details.json 懒加载合并。
  // 运行时数据可能缺字段/类型不齐，这里统一清洗：空数组、空字符串与
  // 「原文未披露」类占位一律不渲染对应小节，不占位凑数。无 detail 的
  // 项目卡（旧数据）走原有渲染，不受影响。
  const rawDetail = item.kind === 'project' && item.detail && typeof item.detail === 'object' ? item.detail : undefined
  const cleanText = (value: unknown) => typeof value === 'string' ? value.trim() : ''
  const meaningful = (value: unknown) => {
    const text = cleanText(value)
    return /^(原文)?(未披露|未知|未提及|暂无|无|—|-+)$/.test(text) ? '' : text
  }
  const cleanList = (value: unknown) => Array.isArray(value) ? value.map(entry => meaningful(entry)).filter(Boolean) : []
  const detail = rawDetail ? {
    oneLiner: meaningful(rawDetail.oneLiner),
    businessModel: meaningful(rawDetail.businessModel),
    howAuthorDid: (Array.isArray(rawDetail.howAuthorDid) ? rawDetail.howAuthorDid : [])
      .map(entry => ({ step: cleanText(entry?.step), source: cleanText(entry?.source) }))
      .filter(entry => entry.step),
    prerequisites: {
      skills: cleanList(rawDetail.prerequisites?.skills),
      tools: cleanList(rawDetail.prerequisites?.tools),
      accounts: cleanList(rawDetail.prerequisites?.accounts),
      budget: meaningful(rawDetail.prerequisites?.budget),
    },
    costRevenue: {
      startup: meaningful(rawDetail.costRevenue?.startup),
      fixed: meaningful(rawDetail.costRevenue?.fixed),
      incomeSources: cleanList(rawDetail.costRevenue?.incomeSources),
    },
    timeline: cleanList(rawDetail.timeline),
    pitfalls: cleanList(rawDetail.pitfalls),
    firstWeek: (Array.isArray(rawDetail.firstWeek) ? rawDetail.firstWeek : [])
      .map(entry => ({ day: cleanText(entry?.day), action: cleanText(entry?.action) }))
      .filter(entry => entry.action),
    limited: rawDetail.infoLevel === 'limited',
    credibilityNote: rawDetail.credibilityNote && cleanText(rawDetail.credibilityNote.trust) && cleanText(rawDetail.credibilityNote.doubt)
      ? { trust: cleanText(rawDetail.credibilityNote.trust), doubt: cleanText(rawDetail.credibilityNote.doubt) }
      : undefined,
  } : undefined
  const ev = item.kind === 'project' ? projectEvidence(item, lang) : null
  const platformName = item.projectPlatform || item.platform
  const originLabel = item.origin === 'curated' ? signalOriginName('curated', lang) : item.origin === 'imported' ? signalOriginName('imported', lang) : t('detail.fact.originAuto')
  const description = cleanText(item.description)
  const showWhat = Boolean(detail && (detail.oneLiner || detail.businessModel || description))
  const prerequisiteGroups = detail ? [
    { label: t('detail.group.skills'), values: detail.prerequisites.skills },
    { label: t('detail.group.tools'), values: detail.prerequisites.tools },
    { label: t('detail.group.accounts'), values: detail.prerequisites.accounts },
  ].filter(group => group.values.length > 0) : []
  const showPrerequisites = Boolean(detail && (prerequisiteGroups.length > 0 || detail.prerequisites.budget))
  const showCost = Boolean(detail && (detail.costRevenue.startup || detail.costRevenue.fixed || detail.costRevenue.incomeSources.length > 0))
  const showPitfalls = Boolean(detail && (detail.pitfalls.length > 0 || cleanText(item.riskNote)))
  const showFirstWeek = Boolean(detail && (detail.firstWeek.length > 0 || item.steps.length > 0))
  // 目录锚点只列实际渲染的小节；id 带项目 id 前缀保证唯一。点击用
  // scrollIntoView 在 modal 内滚动（不用 href="#…"，避免冲掉详情的
  // #project/<id> 路由 hash）。
  // similar 池跨 kind；项目详情标题为「相关真实项目」，只展示项目卡，
  // 避免把参考模式/职位混进真实项目列表（relatedIds 由后端 similar 机制承接）。
  const relatedItems = item.kind === 'project' ? similar.filter(entry => entry.kind === 'project') : similar
  const sectionId = (key: string) => `pd-${item.id}-${key}`
  const tocItems = detail ? [
    { key: 'credibility', label: t('detail.credibility'), show: Boolean(detail.credibilityNote) },
    { key: 'what', label: t('detail.what'), show: showWhat },
    { key: 'how', label: t('detail.howAuthor'), show: detail.howAuthorDid.length > 0 },
    { key: 'prerequisites', label: t('detail.prerequisites'), show: showPrerequisites },
    { key: 'cost', label: t('detail.costRevenue'), show: showCost },
    { key: 'timeline', label: t('detail.timeline'), show: detail.timeline.length > 0 },
    { key: 'pitfalls', label: t('detail.pitfalls'), show: showPitfalls },
    { key: 'first-week', label: t('detail.firstWeek'), show: showFirstWeek },
    { key: 'related', label: t('detail.relatedProjects'), show: relatedItems.length > 0 },
  ].filter(entry => entry.show) : []
  const scrollToSection = (key: string) => {
    const target = document.getElementById(sectionId(key))
    if (!target) return
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    target.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', block: 'start' })
    target.focus({ preventScroll: true })
  }
  // 打卡体系不变：仍按 steps 下标走 trackingEntry.stepsDone。后端保证
  // steps 即第一周清单文案，firstWeek 只做按天分组展示、不重复打卡。
  const stepsContent = <>
    {detail
      ? <h4 className="detail-subheading">{t('detail.checklist')}{progress.total ? t('detail.checklistProgress', { done: progress.done, total: progress.total }) : ''}</h4>
      : <h3><Route size={17} />{item.kind === 'project' ? t('detail.howProject') : t('detail.howSteps')}{progress.total ? t('detail.howProgress', { done: progress.done, total: progress.total }) : ''}{lang === 'en' ? ')' : '）'}</h3>}
    {item.stepSource && <p className="detail-note"><Info size={13} />{item.stepSource}</p>}
    <ol className="steps-list checkable">{item.steps.map((step, index) => <li key={`${index}-${step}`}>
      <label className={trackingEntry.stepsDone[index] ? 'done' : ''}>
        <input type="checkbox" checked={Boolean(trackingEntry.stepsDone[index])} aria-label={t('detail.checkStep', { n: index + 1, step })} onChange={() => onToggleStep(index)} />
        <span className="step-number">{index + 1}</span><p>{step}</p>
      </label></li>)}</ol>
    <p className="detail-note"><Info size={13} />{t('detail.checkNote')}</p>
  </>
  const settlementSection = <section className="detail-section"><h3><Wallet size={17} />{t('detail.settlement')}</h3><p>{item.settlement}</p></section>
  const similarSection = relatedItems.length > 0
    ? <section className="detail-section similar-section project-detail-section" id={detail ? sectionId('related') : undefined} tabIndex={detail ? -1 : undefined}>
        <h3><Sparkles size={16} />{item.kind === 'project' ? t('detail.relatedProjects') : t('detail.similar')}</h3>
        <div className="similar-list">{relatedItems.map(entry => <button key={entry.id} onClick={() => onOpenSimilar(entry)}><b>{entry.title}</b><span>{entry.kind === 'project'
          ? `${entry.projectPlatform || entry.platform} · ${entry.projectCategory ? pcatName(entry.projectCategory, lang) : kindName(entry.kind, lang)}${entry.author ? ` · ${entry.author}` : ''}`
          : `${entry.platform} · ${entry.skills.slice(0, 3).map(skill => skillName(skill, lang)).join(lang === 'en' ? ', ' : '、') || kindName(entry.kind, lang)}`}</span></button>)}</div>
      </section>
    : null
  return <>
    <div className="detail-heading"><PlatformIcon item={item} /><div><h2 id="detail-title">{item.title}</h2><p>{item.subtitle}</p></div></div>
    {(item.kind === 'project' || item.kind === 'signal') && <SummaryCard item={item} lang={contentLang} onLangChange={setContentLang} />}
    <div className="detail-tags"><span>{item.platform}</span><span>{modeName(item.mode, lang)}</span><span>{kindName(item.kind, lang)}</span>
      {freshness && <span className={`fresh-tag fresh-${freshness}`}>{freshnessName(freshness, lang)}</span>}
      {match && <span className="match-tag">{t('card.matchScoreHeuristic', { score: match.score })}</span>}
      {item.availability === 'expired' && <span>{t('card.expired')}</span>}{item.availability === 'stale' && <span>{t('detail.staleRecheck')}</span>}</div>
    {profileFilled && match ? <section className="match-panel" aria-label={t('detail.matchPanel')}>
      <h3><Target size={16} />{t('detail.whyScore')}</h3>
      {match.reasons.length > 0 && <ul className="match-reasons">{match.reasons.map(reason => <li key={reason}><Check size={13} />{reason}</li>)}</ul>}
      {match.warnings.length > 0 && <ul className="match-warnings">{match.warnings.map(warning => <li key={warning}><Info size={13} />{warning}</li>)}</ul>}
      <p className="match-disclaimer">{t('match.disclaimer')}</p>
    </section> : <p className="match-panel empty"><Target size={15} />{t('detail.noProfile')}<button className="text-button" onClick={onFillProfile}>{t('detail.fillProfile')}</button></p>}
    {item.kind === 'job' && <div className="detail-facts"><div><span>{t('detail.fact.company')}</span><b>{item.company}</b></div><div><span>{t('detail.fact.employmentLevel')}</span><b>{employmentName(item.employmentType || '', lang)} / {levelName(item.level || '', lang)}</b></div><div><span>{t('detail.fact.salary')}</span><b>{salaryText(item, lang)}</b></div><div><span>{t('detail.fact.regionLimit')}</span><b>{item.locationText}</b></div><div><span>{t('detail.fact.published')}</span><b>{fmtDate(item.publishedAt)}</b></div><div><span>{t('detail.fact.expires')}</span><b>{item.expiresAt ? fmtDate(item.expiresAt) : t('detail.fact.expiresUnknown')}</b></div></div>}
    {detail && <>
      {item.source && <p className="project-source-cta prominent"><a className="primary-button project-original-button" href={item.source.url} target="_blank" rel="noopener noreferrer">{t('detail.viewOriginalOn', { platform: platformName })}<ExternalLink size={16} /></a><span>{t('detail.originalNote')}</span></p>}
      <div className="detail-facts project-key-facts">
        {cleanText(item.author) && <div><span>{t('detail.fact.author')}</span><b>{item.author}</b><button className="text-button author-link" onClick={() => item.author && onAuthor(item.author)}>{t('detail.viewAuthorAll')}</button></div>}
        <div><span>{t('detail.fact.platform')}</span><b>{platformName}</b></div>
        {cleanText(item.projectCategory) && <div><span>{t('detail.fact.category')}</span><b>{pcatName(item.projectCategory || '', lang)}</b></div>}
        <div><span>{t('detail.fact.publishedAt')}</span><b>{item.publishedAt ? fmtDate(item.publishedAt) : t('detail.fact.noDate')}</b></div>
        <div><span>{t('detail.fact.verifiedOrigin')}</span><b>{item.verifiedAt ? `${item.verifiedAt} · ${originLabel}` : originLabel}</b></div>
        {cleanText(item.revenue) && <div><span>{t('detail.fact.revenue')}</span><b>{item.revenue}</b>{item.revenueClaim && <small>{t('detail.fact.revenueNote')}</small>}</div>}
        <div><span>{t('detail.fact.budget')}</span><b>{budgetName(item.budget, lang)}</b></div>
        <div><span>{t('detail.fact.difficulty')}</span><b>{difficultyName(item.difficulty, lang)}</b></div>
        {ev && <div><span>{t('detail.fact.evidenceBand')}</span><b><EvidenceBadge item={item} /></b><small>{ev.tierNote}{lang === 'en' ? '; ' : '；'}{ev.bandNote}</small></div>}
        {ev && ev.channels.length > 0 && <div><span>{t('detail.fact.channels')}</span><b>{ev.channels.map(ch => channelName(ch, lang)).join(lang === 'en' ? ', ' : '、')}</b></div>}
        {ev?.outcome && <div><span>{t('detail.fact.outcome')}</span><b>{outcomeName(ev.outcome, lang)}</b></div>}
      </div>
      {detail.credibilityNote && <section className="credibility-panel project-detail-section" id={sectionId('credibility')} tabIndex={-1} aria-label={t('detail.credibility')}>
        <h3><ShieldCheck size={16} />{t('detail.credibility')}</h3>
        <p className="credibility-trust">{detail.credibilityNote.trust}</p>
        <p className="credibility-doubt">{detail.credibilityNote.doubt}</p>
      </section>}
      {detail.limited && <p className="project-limited-note" role="note"><Info size={14} />{t('detail.limited')}</p>}
    </>}
    {item.kind === 'project' && !detail && <div className="detail-facts"><div><span>{t('detail.fact.author')}</span><b>{item.author}</b></div><div><span>{t('detail.fact.platformCategory')}</span><b>{item.projectPlatform} · {pcatName(item.projectCategory || '', lang)}</b></div><div><span>{t('detail.fact.publishedAt')}</span><b>{item.publishedAt ? fmtDate(item.publishedAt) : t('detail.fact.noDate')}</b></div><div><span>{t('detail.fact.verifiedOrigin')}</span><b>{item.verifiedAt || '—'} · {originLabel}</b></div><div><span>{t('detail.fact.revenue')}</span><b>{item.revenue}</b></div><div><span>{t('detail.fact.budget')} / {t('detail.fact.difficulty')}</span><b>{budgetName(item.budget, lang)} / {difficultyName(item.difficulty, lang)}</b></div></div>}
    {item.kind === 'project' && !detail && item.source && <p className="project-source-cta"><a className="primary-button" href={item.source.url} target="_blank" rel="noopener noreferrer">{t('detail.openPost')}<ExternalLink size={15} /></a><span>{t('detail.howNote')}</span></p>}
    {item.kind === 'signal' && <div className="detail-facts"><div><span>{t('detail.fact.signalPlatform')}</span><b>{item.signalPlatform || item.platform}</b></div><div><span>{t('detail.fact.origin')}</span><b>{item.origin ? signalOriginName(item.origin, lang) : signalOriginName('auto', lang)}</b></div><div><span>{t('detail.fact.signalTopic')}</span><b>{topicName(item.signalTopic || '', lang)}</b></div><div><span>{t('detail.fact.publishedAt')}</span><b>{item.publishedAt ? fmtDate(item.publishedAt) : t('detail.fact.curatedNoDate')}</b></div></div>}
    {item.kind !== 'job' && item.kind !== 'signal' && item.kind !== 'project' && <div className="detail-facts"><div><span>{item.kind === 'reference' ? t('detail.fact.budgetEstimate') : t('detail.fact.budget')}</span><b>{budgetName(item.budget, lang)}</b></div><div><span>{t('detail.fact.threshold')}</span><b>{difficultyName(item.difficulty, lang)}</b></div><div><span>{t('detail.fact.revenueWay')}</span><b>{item.revenue}</b></div><div><span>{t('detail.fact.regionVerify')}</span><b>{item.locationText}</b></div></div>}
    {item.kind === 'job' && monthlySalaryText(item, lang) && <p className="salary-norm-note"><Wallet size={14} />{t('detail.salaryNorm', { salary: salaryText(item, lang), monthly: monthlySalaryText(item, lang) })}<b>{monthlySalaryText(item, lang)}</b>{t('detail.salaryNormNote')}</p>}
    {item.skills.length > 0 && <div className="detail-skills" aria-label={t('detail.skillsAria')}>{item.skills.map(skill => <span key={skill}>{skillName(skill, lang)}</span>)}</div>}
    {item.riskAssessment && item.riskAssessment.level !== 'low' && <section className={`risk-assessment risk-${item.riskAssessment.level}`} aria-label={t('detail.riskAssessment')}>
      <h3><ShieldCheck size={16} />{t('detail.riskTitle', { level: riskLevelName(item.riskAssessment.level, lang) })}</h3>
      <ul>{item.riskAssessment.reasons.map(reason => <li key={reason}>{reason}</li>)}</ul>
      <p>{t('detail.riskNote')}</p>
    </section>}
    {detail && tocItems.length > 1 && <nav className="detail-toc" aria-label={t('detail.toc')}>{tocItems.map(entry =>
      <button key={entry.key} type="button" onClick={() => scrollToSection(entry.key)}>{entry.label}</button>)}</nav>}
    {detail
      ? showWhat && <section className="detail-section project-detail-section" id={sectionId('what')} tabIndex={-1}>
          <h3><BookOpen size={17} />{t('detail.what')}</h3>
          {detail.oneLiner && <p className="project-one-liner">{detail.oneLiner}</p>}
          {detail.businessModel && detail.businessModel !== detail.oneLiner && <div className="detail-subblock">
            <h4 className="detail-subheading">{t('detail.businessModel')}</h4><p>{detail.businessModel}</p></div>}
          {description && description !== detail.oneLiner && description !== detail.businessModel && <div className="detail-subblock">
            <h4 className="detail-subheading">{t('detail.excerpt')}</h4>
            <p className="original-description">{description}{detailsPending && item.hasDetail ? t('detail.loadingFull') : ''}</p></div>}
        </section>
      : <section className="detail-section"><h3><BookOpen size={17} />{item.kind === 'job' ? t('detail.jobOriginal') : item.kind === 'project' ? t('detail.projectDesc') : item.kind === 'signal' ? t('detail.signalDesc') : t('detail.manualDesc')}</h3><p className="original-description">{item.description || t('detail.noDesc')}{detailsPending && item.hasDetail ? t('detail.loadingFull') : ''}</p></section>}
    {detail && detail.howAuthorDid.length > 0 && <section className="detail-section project-detail-section" id={sectionId('how')} tabIndex={-1}>
      <h3><Route size={17} />{t('detail.howAuthor')}</h3>
      <ol className="how-author-list">{detail.howAuthorDid.map((entry, index) => <li key={`${index}-${entry.step}`}>
        <span className="step-number">{index + 1}</span>
        <div><p>{entry.step}</p>{entry.source && <small>{t('detail.sourceOf', { source: entry.source })}</small>}</div>
      </li>)}</ol>
    </section>}
    {detail && showPrerequisites && <section className="detail-section project-detail-section" id={sectionId('prerequisites')} tabIndex={-1}>
      <h3><GraduationCap size={17} />{t('detail.prerequisites')}</h3>
      <div className="detail-card-grid">
        {prerequisiteGroups.map(group => <div className="detail-mini-card" key={group.label}>
          <span>{group.label}</span>
          <div className="detail-chip-list">{group.values.map(value => <span key={value}>{value}</span>)}</div>
        </div>)}
        {detail.prerequisites.budget && <div className="detail-mini-card"><span>{t('detail.group.budget')}</span><p>{detail.prerequisites.budget}</p></div>}
      </div>
    </section>}
    {detail && showCost && <section className="detail-section project-detail-section" id={sectionId('cost')} tabIndex={-1}>
      <h3><Wallet size={17} />{t('detail.costRevenue')}</h3>
      <div className="detail-card-grid">
        {detail.costRevenue.startup && <div className="detail-mini-card"><span>{t('detail.cost.startup')}</span><p>{detail.costRevenue.startup}</p></div>}
        {detail.costRevenue.fixed && <div className="detail-mini-card"><span>{t('detail.cost.fixed')}</span><p>{detail.costRevenue.fixed}</p></div>}
        {detail.costRevenue.incomeSources.length > 0 && <div className="detail-mini-card"><span>{t('detail.cost.incomeSources')}</span>
          <ul className="detail-plain-list">{detail.costRevenue.incomeSources.map(source => <li key={source}>{source}</li>)}</ul></div>}
      </div>
      {item.revenueClaim && <p className="detail-note"><Info size={13} />{t('detail.claimNote', { claim: item.revenueClaim })}</p>}
      {item.settlement && <p className="detail-note"><Info size={13} />{t('detail.settlementPrefix')}{item.settlement}</p>}
    </section>}
    {detail && detail.timeline.length > 0 && <section className="detail-section project-detail-section" id={sectionId('timeline')} tabIndex={-1}>
      <h3><Compass size={17} />{t('detail.timeline')}</h3>
      <ol className="project-timeline">{detail.timeline.map((entry, index) => <li key={`${index}-${entry}`}><span aria-hidden="true" /><p>{entry}</p></li>)}</ol>
    </section>}
    {detail && showPitfalls && <section className="detail-section project-detail-section" id={sectionId('pitfalls')} tabIndex={-1}>
      <h3><ShieldCheck size={17} />{t('detail.pitfalls')}</h3>
      {detail.pitfalls.length > 0 && <ul className="pitfall-list">{detail.pitfalls.map((pitfall, index) =>
        <li key={`${index}-${pitfall}`}><Info size={14} /><p>{pitfall}</p></li>)}</ul>}
      {cleanText(item.riskNote) && <p className="detail-risk-note"><b>{t('detail.riskRelative', { risk: item.risk })}</b>{item.riskNote}{t('detail.riskGlobal')}</p>}
      <details className="scam-flags">
        <summary>{t('detail.scamFlags')}</summary>
        <ul>{safetyFlags(lang).map(flag => <li key={flag}>{flag}</li>)}</ul>
      </details>
    </section>}
    {detail && !showCost && item.settlement && settlementSection}
    {detail && showFirstWeek && <section className="detail-section project-detail-section" id={sectionId('first-week')} tabIndex={-1}>
      <h3><Target size={17} />{t('detail.firstWeek')}</h3>
      {detail.firstWeek.length > 0 && <>
        <p className="detail-note first-week-note"><Info size={13} />{t('detail.firstWeekNote')}</p>
        <ol className="first-week-list">{detail.firstWeek.map((entry, index) => <li key={`${index}-${entry.action}`}>
          <span className="first-week-day">{entry.day || t('detail.stepN', { n: index + 1 })}</span><p>{entry.action}</p>
        </li>)}</ol>
      </>}
      {item.steps.length > 0 && <div className="steps-block">{stepsContent}</div>}
    </section>}
    {detail && similarSection}
    {item.kind === 'platform' && <section className="detail-section metadata-panel"><h3><Globe2 size={17} />{t('detail.metadata')}</h3>{item.metadata ? <><b>{item.metadata.title}</b><p>{item.metadata.description || t('detail.metadataEmpty')}</p></> : <p>{t('detail.metadataMissing')}</p>}<p>{t('detail.metadataRead', { date: fmtDate(item.fetchedAt), status: sourceStatusName(item.sourceStatus || 'pending', lang) })}</p><p>{item.orderAccess}</p></section>}
    {!detail && <p className="detail-note"><Info size={14} />{item.kind === 'reference' ? t('detail.noteReference', { date: compiledDate }) : item.kind === 'job' ? t('detail.noteJob', { date: fmtDate(item.fetchedAt), tz: item.timezoneText ?? '' }) : t('detail.noteOther')}</p>}
    {!detail && settlementSection}
    {!detail && <section className="detail-section">{stepsContent}</section>}
    {saved
      ? <section className="detail-section tracking-section"><h3><Bookmark size={16} />{t('detail.myTracking')}</h3><TrackingControls title={item.title} entry={trackingEntry} onChange={onTrackingChange} /></section>
      : <p className="detail-note"><Bookmark size={13} />{t('detail.trackingHint')}</p>}
    <Suspense fallback={null}><Calculator /></Suspense>
    {!detail && <section className="risk-box"><h3><ShieldCheck size={17} />{t('detail.riskBox')}<span>{t('detail.riskRelativeSuffix', { risk: item.risk })}</span></h3><p>{item.riskNote}</p><p>{t('detail.riskGlobal')}</p><p><b>{t('detail.scamFlagsTitle')}</b></p><ul>{safetyFlags(lang).map(flag => <li key={flag}>{flag}</li>)}</ul></section>}
    {item.kind === 'project' && <Suspense fallback={null}><OriginalPostEmbed item={item} /></Suspense>}
    <section className="detail-section source-section"><h3><ExternalLink size={17} />{t('detail.source')}</h3>{item.source ? <a href={item.source.url} target="_blank" rel="noopener noreferrer">{item.source.name}<ArrowUpRight size={15} /></a> : <p>{t('detail.sourceMissing')}</p>}<p>{item.kind === 'job' ? t('detail.sourceNoteJob') : item.kind === 'signal' ? t('detail.sourceNoteSignal') : item.kind === 'project' ? t('detail.sourceNoteProject') : t('detail.sourceNoteOther')}</p></section>
    {item.alsoSources && item.alsoSources.length > 0 && <section className="detail-section"><h3><Globe2 size={16} />{t('detail.alsoSources')}</h3><div className="also-sources">{item.alsoSources.map(entry => <a key={entry.url} href={entry.url} target="_blank" rel="noopener noreferrer">{entry.name}<ArrowUpRight size={13} /></a>)}</div><p className="detail-note"><Info size={13} />{t('detail.alsoSourcesNote')}</p></section>}
    {!detail && similarSection}
    <div className="detail-actions">
      <button className={`secondary-button ${saved ? 'is-saved' : ''}`} onClick={onSave}><Bookmark size={17} fill={saved ? 'currentColor' : 'none'} />{saved ? t('detail.saved') : t('detail.save')}</button>
      <button className={`secondary-button ${compareChecked ? 'is-saved' : ''}`} aria-pressed={compareChecked} onClick={onCompare}><Scale size={16} />{compareChecked ? t('detail.inCompare') : t('detail.addCompare')}</button>
      {item.source && <a className="primary-button" href={item.source.url} target="_blank" rel="noopener noreferrer">{item.kind === 'job' ? t('detail.viewJob') : item.kind === 'project' ? t('detail.openPost') : item.kind === 'signal' ? t('detail.openContent') : t('detail.viewSource')}<ExternalLink size={15} /></a>}
    </div>
  </>
}

function Guide({ onExplore, onBudget, onAction }: { onExplore: () => void; onBudget: () => void; onAction: () => void }) {
  const { lang, t } = useLang()
  return <div className="editorial-page"><div className="eyebrow"><Route size={15} />{t('guide.eyebrow')}</div><h1>{t('guide.title1')}<br />{t('guide.title2')}<span>{t('guide.title3')}</span></h1><p className="editorial-intro">{t('guide.intro')}</p><div className="guide-grid">{([
    { number: '01', icon: Compass, titleKey: 'guide.card1.title', textKey: 'guide.card1.text' },
    { number: '02', icon: SlidersHorizontal, titleKey: 'guide.card2.title', textKey: 'guide.card2.text' },
    { number: '03', icon: ShieldCheck, titleKey: 'guide.card3.title', textKey: 'guide.card3.text' },
    { number: '04', icon: Check, titleKey: 'guide.card4.title', textKey: 'guide.card4.text' },
  ] as const).map(({ number, icon: Icon, titleKey, textKey }) => <section className="guide-card" key={number}><div><span>{number}</span><Icon size={24} /></div><h2>{t(titleKey)}</h2><p>{t(textKey)}</p></section>)}</div><div className="guide-actions"><button className="primary-button" onClick={onAction}>{t('guide.ctaProfile')}<ArrowRight size={16} /></button><button className="secondary-button" onClick={onExplore}>{t('guide.ctaExplore')}<ArrowRight size={15} /></button><button className="secondary-button" onClick={onBudget}>{t('guide.ctaZeroBudget')}<ArrowRight size={15} /></button></div><section className="standards-panel"><h2>{t('guide.scamTitle')}</h2>{safetyFlags(lang).map(flag => <div key={flag}><ShieldCheck size={17} /><p>{flag}</p></div>)}<p>{t('safety.note')}</p></section><div className="guide-note"><Info size={19} /><p>{t('guide.note')}</p></div></div>
}

function Sources({ catalog, mode, onCheck }: { catalog: Catalog | null; mode: CatalogMode | null; onCheck: () => void }) {
  const { lang, t, fmtDate } = useLang()
  const [group, setGroup] = useState('all')
  const visible = (catalog?.sources || []).filter(source => group === 'all' || source.kind === group || group === 'problem' && source.status !== 'ready')
  return <div className="editorial-page sources-page"><div className="eyebrow"><ShieldCheck size={15} />{t('sources.eyebrow')}</div><h1>{t('sources.title1')}<br />{t('sources.title2')}<span>{t('sources.title3')}</span></h1><p className="editorial-intro">{t('sources.intro')}</p><div className="source-stats"><div><b>{catalog?.stats.jobs ?? '—'}</b><span>{t('sources.statJobs')}</span></div><div><b>{catalog?.stats.platforms ?? '—'}</b><span>{t('sources.statPlatforms')}</span></div><div><b>{catalog?.stats.signals ?? '—'}</b><span>{t('sources.statSignals')}</span></div><div><b>{catalog?.stats.connectedFeeds ?? '—'} / {catalog?.stats.feedTotal || '—'}</b><span>{t('sources.statFeeds')}</span></div></div>{mode === 'static'
    ? <><div className="source-update-bar"><div><b>{t('sources.staticTitle')}</b><p>{t('sources.staticText', { date: catalog ? fmtDate(catalog.generatedAt) : '—' })}</p></div></div><div className="guide-note"><Info size={19} /><p>{t('sources.staticNote')}</p></div></>
    : <><div className="source-update-bar"><div><b>{t('sources.localTitle')}</b><p>{t('sources.localText')}</p></div><button className="primary-button" onClick={onCheck}>{t('sources.checkNow')}<ArrowRight size={15} /></button></div><div className="guide-note"><Info size={19} /><p>{t('sources.localNote')}</p></div></>}<div className="source-group-tabs" role="group" aria-label={t('sources.groupAria')}>{([['all', 'sources.groupAll'], ['jobs', 'sources.groupJobs'], ['signals', 'sources.groupSignals'], ['platform', 'sources.groupPlatform'], ['problem', 'sources.groupProblem']] as const).map(([value, labelKey]) => <button key={value} className={group === value ? 'active' : ''} aria-pressed={group === value} onClick={() => setGroup(value)}>{t(labelKey)}</button>)}</div><div className="source-status-list">{visible.map(source => <SourceRow source={source} key={source.id} />)}</div><section className="standards-panel"><h2>{t('sources.standards')}</h2><div><Check size={17} /><p><b>{t('sources.std1.title')}</b>{t('sources.std1.text')}</p></div><div><Check size={17} /><p><b>{t('sources.std2.title')}</b>{t('sources.std2.text')}</p></div><div><Check size={17} /><p><b>{t('sources.std3.title')}</b>{t('sources.std3.text')}</p></div><div><Check size={17} /><p><b>{t('sources.std4.title')}</b>{t('sources.std4.text')}</p></div>
<div><Check size={17} /><p><b>{t('sources.std5.title')}</b>{t('sources.std5.text')}{catalog?.stats.dedupedRemoved ? t('sources.std5.deduped', { count: catalog.stats.dedupedRemoved }) : ''}</p></div>
<div><Check size={17} /><p><b>{t('sources.std6.title')}</b>{t('sources.std6.text')}</p></div><div><Check size={17} /><p><b>{t('sources.std7.title')}</b>{t('sources.std7.text', { date: compiledDate })}</p></div></section>{catalog && <section className="run-log"><h2>{t('sources.runLog')}</h2>{catalog.runs.slice(0, 8).map((run, index) => <div key={`${run.sourceId}-${index}`}><b>{catalog.sources.find(source => source.id === run.sourceId)?.name}</b><span>{t('sources.runCount', { status: sourceStatusName(run.status, lang), count: run.count })}</span><time>{fmtDate(run.finishedAt)}</time></div>)}</section>}</div>
}

function SourceRow({ source }: { source: SourceState }) {
  const { lang, t, fmtDate } = useLang()
  return <article className={`source-status-card status-${source.status}`} data-source-id={source.id}><div className="source-row-title"><span className="source-link-icon"><Globe2 size={18} /></span><div><h2>{source.name}</h2><span>{source.kind === 'jobs' ? t('source.kindJobs') : source.kind === 'signals' ? t('source.kindSignals') : t('source.kindPlatform')}</span></div><span className={`status-pill ${source.status}`}>{source.disabled || sourceStatusName(source.status, lang)}</span></div><p className="source-scope">{source.scope}</p><div className="source-row-facts"><div><span>{t('source.health')}</span><b>{source.health ? `${source.health.score} · ${source.health.label}` : '—'}</b>{source.health && <span className="health-bar" aria-hidden="true"><span style={{ width: `${source.health.score}%` }} /></span>}</div><div><span>{source.kind === 'platform' ? t('source.entries') : t('source.records')}</span><b>{source.count}{source.kind !== 'platform' && !source.complete ? t('source.partial') : ''}{source.totalAvailable ? t('source.declaredTotal', { total: source.totalAvailable }) : ''}</b></div><div><span>{t('source.lastSuccess')}</span><time>{fmtDate(source.lastSuccess)}</time></div><div><span>{t('source.nextRun')}</span><time>{source.nextRun ? fmtDate(source.nextRun) : t('source.notEnabled')}</time></div></div>{source.error && <p className="source-error"><Info size={13} />{source.error}</p>}<div className="source-row-bottom"><span>{source.attribution}</span><a href={source.docs} target="_blank" rel="noopener noreferrer">{source.kind === 'platform' ? t('source.officialEntry') : t('source.docs')}<ArrowUpRight size={14} /></a></div></article>
}

export default App
