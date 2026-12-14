import { useEffect, useMemo, useRef, useState } from 'react'
import type { LucideIcon } from 'lucide-react'
import { ArrowRight, ArrowUpRight, Bookmark, BookOpen, Bot, Boxes, Briefcase, Check, ChevronDown, ChevronLeft, ChevronRight, Code2, Compass, ExternalLink, Flame, Gift, Globe2, GraduationCap, HandCoins, HeartHandshake, Info, Laptop, Link2, MapPin, Menu, Package, Palette, Route, Moon, EyeOff, Radio, Scale, Search, ShieldCheck, ShoppingBag, SlidersHorizontal, Sparkles, Store, Sun, Target, Wallet, X } from 'lucide-react'
import { budgetNames, categories, compiledDate, kindNames, modeNames, opportunities as references, projectCategories, projectPlatforms, regionNames, signalOriginNames, signalTopics } from './data'
import type { Budget, Catalog, CategoryId, Opportunity, Region, SourceState } from './data'
import { parseImport, serializeExport } from './favorites'
import { scamRedFlags, safetyNote } from './safety'
import { MATCH_DISCLAIMER, emptyProfile, isProfileFilled, parseProfile, scoreOpportunity } from './match'
import type { MatchResult, Profile } from './match'
import { FOLLOW_STATUSES, FOLLOW_STATUS_NAMES, deadlineState, entryFor, parseTracking, stepProgress } from './tracking'
import type { FollowStatus, TrackingEntry, TrackingMap } from './tracking'
import { FAILURE_ZONE_OUTCOME, decodeFilters, defaultFilters, encodeFilters, matchesOutcomeFilter, parsePresets, presetNewCount } from './filters'
import type { FilterPreset, FilterState, FilterView } from './filters'
import { FRESHNESS_LABELS, freshnessOf, isStaleOrExpired } from './freshness'
import { RISK_LEVEL_NAMES, formatDate, monthlySalaryText, salaryText, sourceStatusNames } from './format'
import { highlightParts, hotSkills, parseRecentSearches, pushRecentSearch, similarItems } from './insights'
import { catalogModeLabel, loadCatalog, loadDetails, mergeDetails } from './catalog'
import type { CatalogMode } from './catalog'
import { DIRECTORY_PLATFORMS, SIGNAL_KEYWORDS, createImportedSignal, directoryItems, importedItems, keywordSearchUrl, parseImportedSignals } from './signals'
import type { ImportedSignal } from './signals'
import { PERSONAL_KEYS, parseHidden, parsePersonalData, serializePersonalData } from './personal'
import { aggregateDiscovery, discoveryItem } from './discovery'
import DiscoveryView from './components/DiscoveryView'
import { importedProjectItems } from './projects'
import PlatformsView from './components/PlatformsView'
import ActionView from './components/ActionView'
import Calculator from './components/Calculator'
import ComparePanel from './components/ComparePanel'
import TrackingControls from './components/TrackingControls'
import { BAND_NAMES, EVIDENCE_NAMES, GROWTH_CHANNELS, OUTCOME_NAMES, projectEvidence } from './evidence'
import { createSubmission, fetchOembed, parseSubmissions, serializeSubmissionPackage, submissionPackageMarkdown } from './submissions'
import type { Submission } from './submissions'
import { AuthorView, EvidenceBadge, OriginalPostEmbed, SubmissionPanel, WeeklyView } from './components/V10Views'
import { HotStrip, HotView } from './components/HotView'
import { AiView, DealsView } from './components/DealsAiViews'
import SummaryCard from './components/SummaryCard'
import type { HotLoadStatus } from './components/HotView'
import { HOT_UPDATE_NOTE, hotClockTime, loadHot } from './hot'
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
const navigation: { id: View; label: string; icon: LucideIcon }[] = [
  { id: 'explore', label: '发现项目', icon: Compass },
  { id: 'hot', label: '热点', icon: Flame },
  { id: 'deals', label: '薅羊毛', icon: Gift },
  { id: 'ai', label: 'AI搞钱', icon: Bot },
  { id: 'discovery', label: '商机发现', icon: Sparkles },
  { id: 'weekly', label: '盈路周刊', icon: BookOpen },
  { id: 'platforms', label: '全平台', icon: Globe2 },
  { id: 'action', label: '我的行动', icon: Target },
  { id: 'saved', label: '我的收藏', icon: Bookmark },
  { id: 'guide', label: '开始指南', icon: Route },
  { id: 'sources', label: '收录与来源', icon: ShieldCheck },
]

function Logo({ small = false }: { small?: boolean }) {
  return <div className={`brand ${small ? 'small' : ''}`}><span className="brand-symbol"><Route size={25} strokeWidth={2.4} /></span><div><strong>盈路<span className="brand-dot">.</span></strong><span className="brand-english">EARNING ROUTER</span></div></div>
}

function GlobeArtwork() {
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
    <div className="floating-note note-online"><span className="note-icon"><Laptop size={17} /></span><div><b>线上无限可能</b><small>用技能连接世界</small></div></div>
    <div className="floating-note note-offline"><span className="note-icon orange"><Store size={17} /></span><div><b>身边也有好生意</b><small>看见真实生活需求</small></div></div>
    <span className="globe-dot dot-one" /><span className="globe-dot dot-two" /><span className="globe-spark"><Sparkles size={18} /></span>
  </div>
}

function App() {
  const [filters, setFilters] = useState<FilterState>(() => decodeFilters(window.location.search))
  const { view, kind, category, mode, budget, region, difficulty, source: sourceFilter, query, sort, hideStale, status: statusFilter, topic, employment, level, pcat, pform, money, evidence, band, channel, outcome, author: authorFilter, dchan, dcat, aisec } = filters
  const [page, setPage] = useState(1)
  const [mobileMenu, setMobileMenu] = useState(false)
  const [toast, setToast] = useState('')
  const [catalog, setCatalog] = useState<Catalog | null>(null)
  const [catalogMode, setCatalogMode] = useState<CatalogMode | null>(null)
  const catalogModeRef = useRef<CatalogMode | null>(null)
  const lastStaticLoadRef = useRef(0)
  const [loadError, setLoadError] = useState('')
  const [loadVersion, setLoadVersion] = useState(0)
  // v0.13 热点：hot.json 小文件异步加载，不阻塞首屏；失败时首页热点条
  // 隐藏、热点页用本地 catalog 打分兜底（见 components/HotView）。
  const [hotData, setHotData] = useState<HotPayload | null>(null)
  const [hotStatus, setHotStatus] = useState<HotLoadStatus>('loading')
  const [hotError, setHotError] = useState('')
  const [hotRefreshing, setHotRefreshing] = useState(false)
  const hotDataRef = useRef<HotPayload | null>(null)
  const refreshHotRef = useRef<() => void>(() => {})
  const [selected, setSelected] = useState<Opportunity | null>(null)
  const [compareOpen, setCompareOpen] = useState(false)
  const [presetName, setPresetName] = useState('')
  const [hidden, setHidden] = useState<string[]>(() => parseHidden(loadJSON(hiddenKey)))
  const [importedSignals, setImportedSignals] = useState<ImportedSignal[]>(() => parseImportedSignals(loadJSON(importedSignalsKey)))
  const [submissions, setSubmissions] = useState<Submission[]>(() => parseSubmissions(loadJSON(submissionsKey)))
  const opportunities = useMemo(() => [...(catalog?.items ?? []), ...references, ...directoryItems(), ...importedItems(importedSignals), ...importedProjectItems(importedSignals)], [catalog, importedSignals])
  const discoveryItems = useMemo(() => aggregateDiscovery(opportunities).map(discoveryItem), [opportunities])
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
  const [detailsLoaded, setDetailsLoaded] = useState(false)
  const detailsLoadingRef = useRef(false)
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
    for (const item of allItems) map.set(item.id, profileFilled ? scoreOpportunity(profile, item) : null)
    return map
  }, [allItems, profile, profileFilled])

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
  // Lazy-load heavy details (full descriptions/steps) only when a detail
  // opens on the static site; first screen stays on the light index.
  useEffect(() => {
    if ((!selected && view !== 'weekly') || catalogMode !== 'static' || detailsLoaded || detailsLoadingRef.current) return
    detailsLoadingRef.current = true
    loadDetails((url, init) => fetch(url, { ...init, signal: AbortSignal.timeout(20000) }))
      .then(payload => {
        setCatalog(current => current ? mergeDetails(current, payload) : current)
        setDetailsLoaded(true)
      })
      .catch(() => { /* excerpt remains visible; source link still works */ })
      .finally(() => { detailsLoadingRef.current = false })
  }, [selected, view, catalogMode, detailsLoaded])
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
          setCatalogMode(mode); setCatalog(data); setLoadError('')
        }
      } catch (error) {
        if (!controller.signal.aborted) setLoadError(error instanceof Error ? error.message : '读取数据失败，请检查网络后重试。')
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
        setHotData(payload); setHotStatus('ready'); setHotError('')
      } catch (error) {
        if (cancelled) return
        const message = error instanceof Error ? error.message : '热点数据读取失败'
        setHotError(message)
        if (!hotDataRef.current) setHotStatus('failed')
        else if (manual) setToast(`热点刷新失败，仍显示上一轮：${message}`)
      } finally {
        busy = false
        if (!cancelled) setHotRefreshing(false)
      }
    }
    refreshHotRef.current = () => void load(true)
    void load()
    const timer = window.setInterval(() => void load(), 5 * 60000)
    return () => { cancelled = true; window.clearInterval(timer) }
  }, [])
  async function checkUpdates() {
    try {
      const response = await fetch('/api/refresh', { method: 'POST', headers: { 'X-EarningRouter-Action': 'refresh' } })
      const data = await response.json() as { message?: string; error?: string }
      setToast(data.message || data.error || '已检查更新')
      setLoadVersion(current => current + 1)
    } catch { setToast('无法连接采集服务，请确认后端正在运行。') }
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
    const url = window.location.pathname + encodeFilters(filters) + (selected ? `#project/${selected.id}` : '')
    window.history.replaceState(null, '', url)
  }, [filters, selected])
  useEffect(() => {
    const syncFromUrl = () => {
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
  function navigate(next: View) { setSelected(null); patchFilters({ view: next }); setMobileMenu(false); window.scrollTo({ top: 0, behavior: 'smooth' }) }
  function toggleFavorite(id: string) {
    const saved = favorites.includes(id)
    setFavorites(current => saved ? current.filter(item => item !== id) : [...current, id])
    setToast(saved ? '已从收藏移除（跟进记录保留，重新收藏可恢复）' : '已收藏，去「我的行动」推进下一步')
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
    if (compareIds.length >= MAX_COMPARE) { setToast(`对比最多 ${MAX_COMPARE} 条，先移除一条再添加`); return }
    setCompareIds(current => [...current, id])
    setToast('已加入对比，选满 2 条即可并排比较')
  }
  function exportFavorites() {
    const blob = new Blob([serializeExport(favorites, tracking)], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url; link.download = 'earningrouter-favorites.json'; link.click()
    URL.revokeObjectURL(url)
    setToast(`已导出 ${favorites.length} 条收藏（含跟进状态与备注，请妥善保管）`)
  }
  async function importFavorites(file: File) {
    try {
      const result = parseImport(await file.text())
      setFavorites(current => [...new Set([...current, ...result.ids])])
      if (result.hasTracking) setTracking(current => ({ ...current, ...result.tracking }))
      setToast(`已导入 ${result.ids.length} 条收藏${result.hasTracking ? '及跟进记录' : ''}，请逐条核验资格与风险`)
    } catch (error) { setToast(error instanceof Error ? `导入失败：${error.message}` : '导入失败') }
  }
  function openDetail(item: Opportunity) {
    setSelected(item)
    window.history.pushState(null, '', window.location.pathname + encodeFilters(filters) + `#project/${item.id}`)
  }
  function closeDetail() { setSelected(null) }
  function exploreAll() { patchFilters({ ...defaultFilters }); window.setTimeout(() => resultsRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 0) }
  function savePreset() {
    const name = presetName.trim().slice(0, 30)
    if (!name) { setToast('先给这个筛选起个名字'); return }
    setPresets(current => [...current.filter(preset => preset.name !== name), { name, filters }].slice(-20))
    setPresetName('')
    setToast(`已保存筛选预设「${name}」`)
  }
  async function copyShareLink() {
    const url = window.location.href
    try { await navigator.clipboard.writeText(url); setToast('已复制分享链接（只含筛选条件，不含画像与备注）') }
    catch { setToast(`复制失败，请手动复制地址栏链接：${url}`) }
  }

  function hideItem(id: string) {
    setHidden(current => [...new Set([...current, id])])
    setToast('已隐藏这条（不喜欢反馈只存本地，可在结果区恢复）')
  }
  const [importUrl, setImportUrl] = useState('')
  const [importTitle, setImportTitle] = useState('')
  const [importTopic, setImportTopic] = useState<string>('副业')
  function submitImportedSignal() {
    try {
      const signal = createImportedSignal({ url: importUrl, title: importTitle, topic: importTopic })
      setImportedSignals(current => [signal, ...current.filter(entry => entry.id !== signal.id)].slice(0, 200))
      setImportUrl(''); setImportTitle('')
      setToast('已导入到全网信号（只存链接与你的标题，不抓取内容）')
    } catch (error) { setToast(error instanceof Error ? error.message : '导入失败') }
  }
  async function submitSubmission(url: string, title: string, note: string) {
    try {
      const oembed = await fetchOembed(url)
      const submission = createSubmission({
        url, title: title || oembed?.title || '', note,
        author: oembed?.author || '', oembed: oembed ? 'ok' : 'failed',
      })
      setSubmissions(current => [submission, ...current.filter(entry => entry.id !== submission.id)].slice(0, 100))
      setToast(oembed ? `已加入待审队列（oEmbed 取到作者 ${oembed.author || '—'}，审核后入卡）` : '已加入待审队列（只存链接，审核后入卡）')
    } catch (error) { setToast(error instanceof Error ? error.message : '投稿失败') }
  }
  function exportSubmissions() {
    const blob = new Blob([serializeSubmissionPackage(submissions)], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url; link.download = 'earningrouter-submissions.json'; link.click()
    URL.revokeObjectURL(url)
    const md = new Blob([submissionPackageMarkdown(submissions)], { type: 'text/markdown' })
    const mdUrl = URL.createObjectURL(md)
    const mdLink = document.createElement('a')
    mdLink.href = mdUrl; mdLink.download = 'earningrouter-submissions.md'; mdLink.click()
    URL.revokeObjectURL(mdUrl)
    setToast(`已导出 ${submissions.length} 条投稿包（JSON+审核清单）`)
  }
  function exportPersonal() {
    const blob = new Blob([serializePersonalData({ profile, presets, favorites, tracking, importedSignals, hidden, recentSearches })], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url; link.download = 'earningrouter-personal-data.json'; link.click()
    URL.revokeObjectURL(url)
    setToast('已导出全部个人数据（含画像与备注，请妥善保管）')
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
      setToast('已导入全部个人数据')
    } catch (error) { setToast(error instanceof Error ? `导入失败：${error.message}` : '导入失败') }
  }
  function clearPersonal() {
    if (!window.confirm('清除全部个人数据？画像、收藏、跟进、预设、导入信号、隐藏列表都会删除，此操作不可恢复（建议先导出）。')) return
    for (const key of PERSONAL_KEYS) { try { localStorage.removeItem(key) } catch { /* ignore */ } }
    setFavorites([]); setProfile({ ...emptyProfile, skills: [] }); setTracking({}); setPresets([])
    setCompareIds([]); setHidden([]); setImportedSignals([]); setRecentSearches([]); setSubmissions([])
    setToast('个人数据已全部清除')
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
    if (sort === 'match') result.sort((a, b) => (matches.get(b.id)?.score ?? -1) - (matches.get(a.id)?.score ?? -1))
    else if (sort === 'budget') result.sort((a, b) => budgetOrder.indexOf(a.budget) - budgetOrder.indexOf(b.budget))
    else if (sort === 'name') result.sort((a, b) => a.title.localeCompare(b.title, 'zh-CN'))
    else if (sort === 'latest') result.sort((a, b) => (Date.parse(b.publishedAt || b.changedAt || '') || 0) - (Date.parse(a.publishedAt || a.changedAt || '') || 0))
    else result.sort((a, b) => Number(b.featured) - Number(a.featured))
    // Expired / stale snapshots always sink below current items.
    return [...result.filter(item => !isStaleOrExpired(item)), ...result.filter(item => isStaleOrExpired(item))]
  }, [view, favorites, tracking, statusFilter, hideStale, category, mode, budget, region, difficulty, query, sort, matches, opportunities, allItems, kind, sourceFilter, hidden, topic, employment, level, pcat, pform, money, evidence, band, channel, outcome, authorFilter])
  const pageCount = Math.max(1, Math.ceil(filtered.length / 9))
  const currentPage = Math.min(page, pageCount)
  const pageItems = filtered.slice((currentPage - 1) * 9, currentPage * 9)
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
    {mobileMenu && <button className="sidebar-scrim" aria-label="关闭导航" onClick={() => setMobileMenu(false)} />}
    <aside className={`sidebar ${mobileMenu ? 'open' : ''}`}>
      <a href="#" className="brand-link" aria-label="盈路首页" onClick={event => { event.preventDefault(); navigate('explore') }}><Logo /></a>
      <div className="sidebar-tagline">为每一种可能，找到一条路</div>
      <div className="nav-section-label">我的探索</div>
      <nav className="main-nav" aria-label="主导航">{navigation.map(({ id, label, icon: Icon }) => <button key={id} className={view === id ? 'active' : ''} title={id === 'hot' ? `热点：${HOT_UPDATE_NOTE}${hotData && !hotData.fallback ? `，更新于 ${formatDate(hotData.generatedAt)}` : ''}` : undefined} onClick={() => navigate(id)}><Icon size={19} /><span>{label}</span>{id === 'hot' && (hotData && !hotData.fallback
        ? <span className="nav-hot-time" aria-label={`热点更新于 ${formatDate(hotData.generatedAt)}`}>{hotClockTime(hotData.generatedAt)}</span>
        : <span className="nav-counter" aria-label={HOT_UPDATE_NOTE}>10′</span>)}{id === 'saved' && favorites.length > 0 && <span className="nav-counter">{favorites.length}</span>}{id === 'explore' && <span className="nav-active-dot" />}</button>)}</nav>
      <nav className="main-nav money-nav" aria-label="搞钱帖子与专区"><button className={money && view === 'explore' ? 'active' : ''} onClick={() => { patchFilters({ ...defaultFilters, view: 'explore', kind: 'project', money: true, sort: 'latest' }); setMobileMenu(false) }}><Sparkles size={19} /><span>搞钱帖子</span><span className="nav-counter">{opportunities.filter(item => item.kind === 'project' && (item.moneyKeywords?.length ?? 0) > 0).length}</span></button><button className={outcome === FAILURE_ZONE_OUTCOME && view === 'explore' ? 'active' : ''} onClick={() => { patchFilters({ ...defaultFilters, view: 'explore', kind: 'project', outcome: FAILURE_ZONE_OUTCOME, sort: 'latest' }); setMobileMenu(false) }}><ShieldCheck size={19} /><span>失败/零收入/复盘专区</span><span className="nav-counter">{opportunities.filter(item => item.kind === 'project' && matchesOutcomeFilter(projectEvidence(item).outcome, FAILURE_ZONE_OUTCOME)).length}</span></button></nav>
      <div className="nav-section-label category-label">探索领域<span>{categories.length}</span></div>
      <nav className="category-nav" aria-label="探索领域">{categories.map(cat => { const Icon = categoryIcons[cat.id]; return <button key={cat.id} className={category === cat.id && (view === 'explore' || view === 'saved') ? 'selected' : ''} onClick={() => { patchFilters({ view: 'explore', category: cat.id }); setMobileMenu(false); window.setTimeout(() => resultsRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 0) }}><Icon size={17} /><span>{cat.name}</span><span className="category-count">{currentItems.filter(item => item.category === cat.id).length}</span></button> })}</nav>
      <div className="sidebar-bottom"><div className="sidebar-callout"><span className="callout-icon"><SproutIcon /></span><b>小步开始，认真生长</b><p>不需要一步到位。<br />从适合自己的第一步开始。</p><button onClick={() => navigate('guide')}>阅读开始指南<ArrowUpRight size={15} /></button></div><div className="sidebar-foot"><Globe2 size={14} /><span>全球视野 · 真实机会</span></div></div>
    </aside>

    <div className="main-shell">
      <header className="topbar"><div className="breadcrumb"><button className="mobile-menu icon-button" aria-label="打开导航" onClick={() => setMobileMenu(true)}><Menu size={21} /></button><Compass size={16} /><span>探索工作台</span><ChevronRight size={14} /><strong>{currentNav.label}</strong></div><div className="topbar-right"><span className="coverage-label"><span />全球机会，持续探索</span><span className="topbar-divider" /><span className="language"><Globe2 size={16} />简体中文</span><button className="icon-button theme-toggle" aria-label={`主题：${theme === 'system' ? '跟随系统' : theme === 'dark' ? '深色' : '浅色'}，点击切换`} title={`主题：${theme === 'system' ? '跟随系统' : theme === 'dark' ? '深色' : '浅色'}`} onClick={() => setTheme(current => current === 'system' ? 'dark' : current === 'dark' ? 'light' : 'system')}>{theme === 'dark' ? <Sun size={17} /> : <Moon size={17} />}</button><button className="avatar" aria-label="查看我的行动" onClick={() => navigate('action')}>E</button></div></header>
      <main>
        {loadError && <div className="data-alert" role="alert"><Info size={17} /><span>{loadError}。{catalog ? '正在显示最后读取的快照。' : '真实数据不会用参考模式替代。'}</span><button onClick={() => setLoadVersion(current => current + 1)}>重新连接</button></div>}
        {(view === 'explore' || view === 'saved') && <>
          {view === 'explore' && <HotStrip data={hotData} items={opportunities} onOpen={openDetail} onViewAll={() => navigate('hot')} />}
          {view === 'explore' ? <section className="hero"><div className="hero-copy"><div className="eyebrow"><span /><span>打开你的全球机会地图</span><ArrowUpRight size={13} /></div><h1>世界很大，<br />你的收入路径<span>不止一条。</span></h1><p>从线上技能到实体生意，发现适合你的赚钱机会。<br className="desktop-break" />少一点信息噪音，多一点值得开始的可能。</p><div className="hero-actions"><button className="primary-button" onClick={exploreAll}>探索全部项目<ArrowRight size={16} /></button><button className="hero-guide" onClick={() => navigate('action')}>先填画像看匹配<ArrowUpRight size={15} /></button></div></div><GlobeArtwork /></section> : <section className="saved-hero"><div className="eyebrow"><Bookmark size={15} />留住值得继续探索的机会</div><h1>我的收藏<span>.</span></h1><p>按跟进状态推进：感兴趣 → 准备中 → 已申请 → 沟通中。状态、备注与打卡只存本地。</p><span className="saved-total">{favorites.length}<small>个已收藏项目</small></span><div className="guide-actions"><button className="secondary-button" onClick={exportFavorites} disabled={!favorites.length}>导出收藏（含备注）</button><label className="secondary-button">导入收藏<input type="file" accept="application/json,.json" hidden onChange={event => { const file = event.target.files?.[0]; if (file) void importFavorites(file); event.target.value = '' }} /></label><button className="secondary-button" onClick={() => navigate('action')}>去我的行动<Target size={15} /></button><button className="secondary-button" onClick={exportPersonal}>导出全部个人数据</button><label className="secondary-button">导入个人数据<input type="file" accept="application/json,.json" hidden onChange={event => { const file = event.target.files?.[0]; if (file) void importPersonal(file); event.target.value = '' }} /></label><button className="secondary-button danger" onClick={clearPersonal}>清除全部个人数据</button></div></section>}
          <div className="stat-strip"><div><span className="stat-icon"><Compass size={19} /></span><div><strong>{opportunities.filter(item => item.kind === 'project').length}</strong><span>真实项目卡 · 带原文链接</span></div></div><div><span className="stat-icon purple"><Boxes size={19} /></span><div><strong>{catalog?.stats.jobs ?? '—'}</strong><span>来源招募信息 · 非保证录用</span></div></div><div><span className="stat-icon blue"><Globe2 size={19} /></span><div><strong>{catalog?.stats.connectedFeeds ?? '—'}<span className="stat-word"> / {catalog?.stats.feedTotal || '—'}</span></strong><span>公开招募 API 已连接</span></div></div><div><span className="stat-icon orange"><Radio size={19} /></span><div><strong>{opportunities.filter(item => item.kind === 'signal').length}</strong><span>全网信号 · 自动收集+精选目录</span></div></div></div>
          <div className="sync-banner"><span><span className={`sync-dot ${catalog?.scheduler.activeSources.length ? 'working' : ''}`} />{!catalog ? '正在读取机会数据…' : catalogMode === 'static' ? `公网版数据更新于 ${formatDate(catalog.generatedAt)}` : catalog.scheduler.activeSources.length ? `正在检查 ${catalog.scheduler.activeSources.length} 个来源` : '本地自动采集已运行'}<small>{catalogMode === 'static' ? '职位数据每小时自动更新 · 平台入口每 24 小时检查 · 个人数据只存浏览器' : '招募 6 小时 / 入口 24 小时 · 服务关闭即停止'}</small></span><button onClick={() => navigate('sources')}>查看接入状态<ArrowUpRight size={14} /></button></div>
          {view === 'explore' && (profileFilled
            ? <div className="profile-banner filled"><Target size={16} /><span>已按你的画像计算匹配分（启发式排序，非录用概率）。选择排序「最适合我」优先看高匹配机会。</span><button onClick={() => patchFilters({ sort: 'match' })}>按最适合我排序</button><button onClick={() => navigate('action')}>修改画像</button></div>
            : <div className="profile-banner"><Target size={16} /><span>填个人画像（技能/地区/预算/时间），每条机会会给出匹配分和人话解释；不填不显示假分数。</span><button onClick={() => navigate('action')}>去填写画像</button></div>)}
          <section className="directory" ref={resultsRef}>
            <div className="section-heading"><div><h2>{view === 'saved' ? '已收藏的项目' : '发现你的下一条路'}<span className="heading-dot" /></h2><p>{view === 'saved' ? '按跟进状态分组推进，点开详情可打卡起步步骤、写备注。' : '先找到感兴趣的方向，再看看它是否适合你。'}</p></div><span className="curation-label"><ShieldCheck size={14} />来源可追溯 · 非收益承诺</span></div>
            {view === 'explore' && <div className="kind-tabs" role="group" aria-label="数据类型">{(['project', 'job', 'signal', 'platform', 'reference'] as const).map(value => <button key={value} className={kind === value ? 'active' : ''} aria-pressed={kind === value} onClick={() => patchFilters({ ...defaultFilters, view, kind: value, query, sort })}>{kindNames[value]}<span>{opportunities.filter(item => item.kind === value).length}</span></button>)}</div>}
            {view === 'saved' && <div className="kind-tabs status-tabs" role="group" aria-label="跟进状态筛选">
              <button className={statusFilter === 'all' ? 'active' : ''} aria-pressed={statusFilter === 'all'} onClick={() => patchFilters({ status: 'all' })}>全部<span>{savedItems.length}</span></button>
              {statusCounts.map(({ status, count }) => <button key={status} className={statusFilter === status ? 'active' : ''} aria-pressed={statusFilter === status} onClick={() => patchFilters({ status })}>{FOLLOW_STATUS_NAMES[status]}<span>{count}</span></button>)}
            </div>}
            <div className="kind-explanation">{view === 'saved' ? '收藏横跨三类数据；过期和暂不可用项目不会自动删除收藏，导出文件含你的备注请妥善保管。' : kind === 'job' ? '由公开 API 提供的招聘 / 合同信息。保留原文、地点和报酬条件，是否仍开放以原始职位为准。' : kind === 'platform' ? '真实平台的官方入驻与变现入口，不是现成订单；来源元数据与人工说明分开标注。' : kind === 'project' ? '真实项目库：每张卡都是具体项目，带作者、平台、发布时间与原始帖子/视频链接；怎么做提炼自原文并标注出处，收益为作者自述未核验。X / Telegram / YouTube / 小红书 / 抖音 / B站 / 知乎均有真实项目卡，可按分类与平台筛选。' : kind === 'signal' ? '全网信号：YouTube / Telegram 精选频道自动收集；X / 小红书 / 抖音 / B站 / 知乎无公开接口，只做精选账号目录与关键词直达搜索，不抓取内容；也可粘贴链接导入自己的收藏。每条标注来源方式，卖课/保证收益类重点提示。' : '原有人工参考商业模式，不计入真实 API 采集数量，成本为筹备估算。'}</div>
            <div className="search-row"><label className="search-box"><Search size={20} /><input type="search" aria-label="搜索赚钱项目" placeholder="搜索项目、平台或技能，比如：设计、Etsy、编程..." value={query} onChange={event => patchFilters({ query: event.target.value })} onKeyDown={event => { if (event.key === 'Enter') setRecentSearches(current => pushRecentSearch(current, query)) }} onBlur={() => setRecentSearches(current => pushRecentSearch(current, query))} /><kbd>搜索</kbd></label><div className="filter-indicator"><SlidersHorizontal size={17} />多维筛选{filterCount > 0 && <span>{filterCount}</span>}</div></div>
            {(recentSearches.length > 0 || hotSkillChips.length > 0) && <div className="search-chips" aria-label="快捷搜索">
              {recentSearches.length > 0 && <><span>最近搜索</span>{recentSearches.map(term => <button key={term} className="search-chip" onClick={() => patchFilters({ query: term })}>{term}</button>)}<button className="text-button" onClick={() => setRecentSearches([])}>清除</button></>}
              {hotSkillChips.length > 0 && <><span>热门技能</span>{hotSkillChips.map(({ skill, count }) => <button key={skill} className="search-chip skill" onClick={() => { patchFilters({ query: skill }); setRecentSearches(current => pushRecentSearch(current, skill)) }}>{skill}<small>{count}</small></button>)}</>}
            </div>}
            <div className="filter-row">{kind !== 'project' && kind !== 'platform' && <FilterSelect icon={MapPin} label="适用地区" value={region} onChange={value => patchFilters({ region: value })} options={[['all', '全部地区'], ...Object.entries(regionNames)]} />}{kind === 'job'
              ? <><FilterSelect icon={Wallet} label="工作类型" value={employment} onChange={value => patchFilters({ employment: value })} options={[['all', '全部类型'], ...['全职', '兼职', '合同制', '自由职业', '实习', '远程', '未披露'].map(value => [value, value])]} /><FilterSelect icon={GraduationCap} label="职级" value={level} onChange={value => patchFilters({ level: value })} options={[['all', '全部职级'], ...['入门', '中级', '高级', '专家/负责人', '未披露'].map(value => [value, value])]} /></>
              : kind === 'reference' ? <><FilterSelect icon={Wallet} label="启动成本" value={budget} onChange={value => patchFilters({ budget: value })} options={[['all', '全部预算'], ...Object.entries(budgetNames)]} /><FilterSelect icon={GraduationCap} label="上手门槛" value={difficulty} onChange={value => patchFilters({ difficulty: value })} options={['all', '入门', '进阶', '专业', '未知'].map(value => [value, value === 'all' ? '全部门槛' : value])} /></> : null}{kind === 'signal'
              ? <FilterSelect icon={Radio} label="信号方向" value={topic} onChange={value => patchFilters({ topic: value })} options={[['all', '全部方向'], ...signalTopics.map(value => [value, value])]} />
              : <FilterSelect icon={Boxes} label="项目领域" value={category} onChange={value => patchFilters({ category: value })} options={[['all', '全部领域'], ...categories.map(cat => [cat.id, cat.name])]} />}</div>
            {view === 'explore' && kind === 'project' && <div className="filter-row project-filter-row" aria-label="项目库筛选">
              <FilterSelect icon={Boxes} label="项目分类" value={pcat} onChange={value => patchFilters({ pcat: value })} options={[['all', `全部分类（${currentItems.length}）`], ...projectCategories.map(value => [value, `${value}（${currentItems.filter(item => item.projectCategory === value).length}）`])]} />
              <label className="hide-stale-toggle money-toggle"><input type="checkbox" checked={money} onChange={event => patchFilters({ money: event.target.checked })} />只看搞钱帖子</label>
              <FilterSelect icon={Radio} label="来源平台" value={pform} onChange={value => patchFilters({ pform: value })} options={[['all', '全部平台'], ...projectPlatforms.map(value => [value, `${value}（${currentItems.filter(item => item.projectPlatform === value).length}）`])]} />
            </div>}
            {view === 'explore' && kind === 'project' && <div className="filter-row project-filter-row" aria-label="证据与收入筛选">
              <FilterSelect icon={ShieldCheck} label="收入证据" value={evidence} onChange={value => patchFilters({ evidence: value })} options={[['all', '全部证据档'], ...Object.entries(EVIDENCE_NAMES).map(([value, name]) => [value, `${name}（${currentItems.filter(item => projectEvidence(item).tier === value).length}）`])]} />
              <FilterSelect icon={Wallet} label="收入区间" value={band} onChange={value => patchFilters({ band: value })} options={[['all', '全部区间'], ...Object.entries(BAND_NAMES).map(([value, name]) => [value, `${name}（${currentItems.filter(item => projectEvidence(item).band === value).length}）`])]} />
              <FilterSelect icon={Sparkles} label="增长渠道" value={channel} onChange={value => patchFilters({ channel: value })} options={[['all', '全部渠道'], ...GROWTH_CHANNELS.map(value => [value, `${value}（${currentItems.filter(item => projectEvidence(item).channels.includes(value)).length}）`])]} />
              <FilterSelect icon={BookOpen} label="结果类型" value={outcome} onChange={value => patchFilters({ outcome: value })} options={[['all', '全部结果'], [FAILURE_ZONE_OUTCOME, `失败/零收入/复盘专区（${currentItems.filter(item => matchesOutcomeFilter(projectEvidence(item).outcome, FAILURE_ZONE_OUTCOME)).length}）`], ...Object.entries(OUTCOME_NAMES).map(([value, name]) => [value, `${name}（${currentItems.filter(item => projectEvidence(item).outcome === value).length}）`])]} />
            </div>}
            {view === 'explore' && kind === 'project' && authorFilter && <AuthorView
              items={opportunities} author={authorFilter}
              onOpen={openDetail}
              onClose={() => patchFilters({ author: '' })}
            />}
            {view === 'explore' && kind === 'project' && <SubmissionPanel
              submissions={submissions}
              onSubmit={submitSubmission}
              onRemove={id => setSubmissions(current => current.filter(entry => entry.id !== id))}
              onExport={exportSubmissions}
            />}
            {view === 'explore' && kind === 'signal' && <section className="signal-panel" aria-label="全网信号入口">
              <div className="signal-keywords"><b>关键词直达搜索</b><span>跳官方搜索页看最新帖子/视频，本站不抓取这些平台内容</span>
                {DIRECTORY_PLATFORMS.map(platform => <div className="signal-keyword-row" key={platform}><span>{platform}</span>{SIGNAL_KEYWORDS.map(keyword => <a key={keyword} href={keywordSearchUrl(platform, keyword)} target="_blank" rel="noopener noreferrer">{keyword}</a>)}</div>)}
              </div>
              <form className="signal-import" onSubmit={event => { event.preventDefault(); submitImportedSignal() }}>
                <b>导入我的链接</b><span>在任何平台看到好帖子/视频，粘贴链接沉淀到这里（只存链接与你的标题，不抓取内容）</span>
                <input type="url" aria-label="信号链接" placeholder="粘贴 X / YouTube / 小红书 / 抖音 / B站 / 知乎 / Telegram 链接" value={importUrl} onChange={event => setImportUrl(event.target.value)} required />
                <input type="text" aria-label="信号标题" placeholder="给它起个标题（可选）" value={importTitle} maxLength={160} onChange={event => setImportTitle(event.target.value)} />
                <label>方向<select aria-label="信号方向" value={importTopic} onChange={event => setImportTopic(event.target.value)}>{signalTopics.map(value => <option key={value} value={value}>{value}</option>)}</select></label>
                <button className="primary-button" type="submit">导入信号</button>
              </form>
            </section>}
            <div className="filter-tools">
              {new Set(currentItems.map(item => item.sourceId).filter(Boolean)).size > 1 && <FilterSelect icon={Globe2} label="数据来源" value={sourceFilter} onChange={value => patchFilters({ source: value })} options={[["all", "全部来源"], ...Array.from(new Map(currentItems.filter(item => item.sourceId).map(item => [item.sourceId!, item.platform])).entries())]} />}
              <label className="hide-stale-toggle"><input type="checkbox" checked={hideStale} onChange={event => patchFilters({ hideStale: event.target.checked })} />隐藏过期 / 旧快照</label>
              <button className="text-button" onClick={() => void copyShareLink()}><Link2 size={14} />复制筛选链接</button>
            </div>
            <div className="preset-bar" aria-label="筛选预设">
              <span>常用筛选</span>
              {presets.map(preset => <span className="preset-chip" key={preset.name}>
                <button onClick={() => { setFilters(preset.filters); setPage(1); setToast(`已应用预设「${preset.name}」`) }}>{preset.name}{presetNewCount(opportunities, preset.filters, lastVisit) > 0 && <span className="preset-new-badge">新 {presetNewCount(opportunities, preset.filters, lastVisit)}</span>}</button>
                <button aria-label={`删除预设${preset.name}`} onClick={() => setPresets(current => current.filter(entry => entry.name !== preset.name))}><X size={12} /></button>
              </span>)}
              <input type="text" value={presetName} maxLength={30} aria-label="预设名称" placeholder="给当前筛选起名，如：零成本线上"
                onChange={event => setPresetName(event.target.value)}
                onKeyDown={event => { if (event.key === 'Enter') savePreset() }} />
              <button className="secondary-button preset-save" onClick={savePreset}>保存预设</button>
            </div>
            <div className="results-toolbar"><div className="mode-tabs" role="group" aria-label="项目形式">{([['all', '全部项目'], ['online', '线上项目'], ['offline', '实体项目'], ['hybrid', '线上 + 线下']] as const).map(([value, label]) => <button key={value} aria-pressed={mode === value} className={mode === value ? 'active' : ''} onClick={() => patchFilters({ mode: value })}>{label}{value === 'all' && <span>{currentItems.length}</span>}</button>)}</div><label className="sort-select">排序<select aria-label="项目排序" value={sort} onChange={event => {
              if (event.target.value === 'match' && !profileFilled) { setToast('先填写个人画像，才能按「最适合我」排序'); navigate('action'); return }
              patchFilters({ sort: event.target.value })
            }}><option value="featured">默认排序</option><option value="match">最适合我</option><option value="latest">最近发布 / 变更</option><option value="budget">启动成本从低到高</option><option value="name">名称排序</option></select><ChevronDown size={13} /></label></div>
            <div className="result-count"><span>找到 <b>{filtered.length}</b> 个{view === 'saved' ? '收藏' : ''}项目{category !== 'all' && <span className="category-context"> · {categories.find(cat => cat.id === category)?.name}</span>}</span>{hidden.length > 0 && view === 'explore' && <button onClick={() => { setHidden([]); setToast('已恢复全部隐藏条目') }}><EyeOff size={13} />已隐藏 {hidden.length} 条 · 恢复</button>}{filterCount > 0 ? <button onClick={resetFilters}><X size={13} />清除筛选</button> : <span className="cost-note"><Info size={12} />{kind === 'reference' ? '成本为美元筹备估算，不含已有设备与工时' : '未知信息不估算；平台入口不代表当前订单'}</span>}</div>
            {view === 'saved' && unavailableFavorites.length > 0 && <div className="unavailable-favorites">{unavailableFavorites.map(id => <div key={id}><Info size={14} /><span>暂不可用的收藏：{id} · 数据可能未加载或来源已移除</span><button onClick={() => toggleFavorite(id)}>移除收藏</button></div>)}</div>}
            {!catalog && kind !== 'reference' && view !== 'saved' && !loadError ? <div className="skeleton-grid" role="status" aria-label="正在加载真实数据">{[0, 1, 2, 3, 4, 5].map(index => <div className="skeleton-card" key={index}><span className="skeleton-line short" /><span className="skeleton-line title" /><span className="skeleton-line" /><span className="skeleton-line" /><span className="skeleton-line short" /></div>)}<p className="skeleton-note">正在加载真实数据，不会用虚构项目填充…</p></div>
              : pageItems.length ? (view === 'saved' && statusFilter === 'all'
                ? FOLLOW_STATUSES.map(status => {
                    const group = pageItems.filter(item => entryFor(tracking, item.id).status === status)
                    if (!group.length) return null
                    return <section className="saved-group" key={status} aria-label={`${FOLLOW_STATUS_NAMES[status]}分组`}>
                      <h3 className="saved-group-title"><span className={`status-pill follow-${status}`}>{FOLLOW_STATUS_NAMES[status]}</span><span>{group.length} 条</span></h3>
                      <div className="project-grid">{group.map(item => <div className="saved-card-wrap" key={item.id}>{renderCard(item)}<TrackingControls title={item.title} entry={entryFor(tracking, item.id)} onChange={patch => updateTracking(item.id, patch)} /></div>)}</div>
                    </section>
                  })
                : <div className="project-grid">{pageItems.map(item => view === 'saved'
                    ? <div className="saved-card-wrap" key={item.id}>{renderCard(item)}<TrackingControls title={item.title} entry={entryFor(tracking, item.id)} onChange={patch => updateTracking(item.id, patch)} /></div>
                    : renderCard(item))}</div>)
              : <div className="empty-state"><span>{view === 'saved' && !favorites.length ? <Bookmark size={30} /> : <Search size={30} />}</span><h3>{view === 'saved' && !favorites.length ? '你的下一条路，等你来收藏' : '暂时没有匹配的项目'}</h3><p>{view === 'saved' && !favorites.length ? '点击项目卡片上的书签，将感兴趣的机会留在这里，再到「我的行动」推进。' : '试试更短的关键词，或放宽地区、预算与门槛条件。'}</p><button className="primary-button" onClick={view === 'saved' && !favorites.length ? () => navigate('explore') : resetFilters}>{view === 'saved' && !favorites.length ? '去发现项目' : '清除筛选'}<ArrowRight size={16} /></button></div>}
            {filtered.length > 9 && <div className="pagination"><span>显示 {(currentPage - 1) * 9 + 1}–{Math.min(currentPage * 9, filtered.length)} 条，共 {filtered.length} 条</span><div><button aria-label="上一页" disabled={currentPage === 1} onClick={() => setPage(currentPage - 1)}><ChevronLeft size={16} /></button>{pageNumbers(currentPage, pageCount).map((number, index, numbers) => <span className="page-number" key={number}>{index > 0 && number - numbers[index - 1] > 1 && <span className="page-ellipsis">…</span>}<button aria-label={`第 ${number} 页`} aria-current={currentPage === number ? 'page' : undefined} className={currentPage === number ? 'active' : ''} onClick={() => setPage(number)}>{number}</button></span>)}<button aria-label="下一页" disabled={currentPage === pageCount} onClick={() => setPage(currentPage + 1)}><ChevronRight size={16} /></button></div></div>}
          </section>
          <section className="bottom-banner"><span className="banner-icon"><BookOpen size={23} /></span><div><b>好机会不是“保证赚钱”，而是值得认真了解。</b><p>看清成本、资格与风险，再开始你的第一步。</p></div><button onClick={() => navigate('sources')}>了解收录标准<ArrowUpRight size={15} /></button></section>
        </>}
        {view === 'hot' && <HotView
          data={hotData}
          status={hotStatus}
          error={hotError}
          refreshing={hotRefreshing}
          items={opportunities}
          catalogGeneratedAt={catalog?.generatedAt}
          onOpen={openDetail}
          onRefresh={() => refreshHotRef.current()}
        />}
        {view === 'deals' && <DealsView
          loading={!catalog}
          items={opportunities}
          hotDeals={hotData?.deals ?? []}
          hotGeneratedAt={hotData && !hotData.fallback ? hotData.generatedAt : null}
          channel={dchan}
          category={dcat}
          onFilter={patch => patchFilters(patch)}
          onOpen={openDetail}
          onRefreshHot={() => refreshHotRef.current()}
        />}
        {view === 'ai' && <AiView
          items={opportunities}
          section={aisec}
          onSection={section => patchFilters({ aisec: section })}
          onOpen={openDetail}
        />}
        {view === 'weekly' && <WeeklyView
          items={opportunities}
          onOpen={openDetail}
          onAuthor={author => patchFilters({ view: 'explore', kind: 'project', author })}
        />}
        {view === 'discovery' && <DiscoveryView
          items={opportunities}
          favorites={favorites}
          matches={matches}
          profileFilled={profileFilled}
          onOpen={openDetail}
          onSave={toggleFavorite}
          onFillProfile={() => navigate('action')}
        />}
        {view === 'platforms' && <PlatformsView
          items={opportunities}
          onBrowsePlatform={platform => { patchFilters({ view: 'explore', kind: 'project', pform: platform, pcat: 'all' }); window.scrollTo({ top: 0, behavior: 'smooth' }) }}
        />}
        {view === 'action' && <ActionView
          profile={profile}
          onProfileChange={setProfile}
          onClearProfile={() => { setProfile({ ...emptyProfile, skills: [] }); setToast('画像已清除，匹配分不再显示') }}
          savedItems={savedItems}
          tracking={tracking}
          onOpen={openDetail}
          onExplore={() => navigate('explore')}
          onSaved={() => navigate('saved')}
        />}
        {view === 'guide' && <Guide onExplore={exploreAll} onAction={() => navigate('action')} onBudget={() => patchFilters({ view: 'explore', kind: 'reference', budget: 'zero', category: 'all', mode: 'all', region: 'all', difficulty: 'all', source: 'all', query: '' })} />}
        {view === 'sources' && <Sources catalog={catalog} mode={catalogMode} onCheck={checkUpdates} />}
        <footer className="footer"><div><Route size={15} /><b>盈路</b><span>为你的可能，找到一条路。</span></div><span>{catalog ? `${catalogModeLabel(catalogMode)} · 数据 ${formatDate(catalog.generatedAt)}` : '数据连接中'}<span className="footer-dot">·</span>非收益承诺</span></footer>
      </main>
    </div>

    {compareIds.length > 0 && !compareOpen && <div className="compare-bar" role="region" aria-label="对比栏">
      <span><Scale size={15} />已选 {compareIds.length}/{MAX_COMPARE} 条对比{compareItems.length ? `：${compareItems.map(item => item.title).join('、')}` : ''}</span>
      <button className="primary-button" disabled={compareItems.length < 2} onClick={() => setCompareOpen(true)}>并排对比</button>
      <button className="text-button" onClick={() => setCompareIds([])}>清除</button>
    </div>}
    {compareOpen && compareItems.length >= 2 && <ComparePanel
      items={compareItems}
      matches={matches}
      onClose={() => setCompareOpen(false)}
      onClear={() => { setCompareIds([]); setCompareOpen(false) }}
      onRemove={id => { toggleCompare(id); if (compareItems.length <= 2) setCompareOpen(false) }}
      onOpen={item => { setCompareOpen(false); openDetail(item) }}
    />}
    {selected && <div className="modal-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) closeDetail() }}><div className="detail-modal" ref={modalRef} role="dialog" aria-modal="true" aria-labelledby="detail-title" tabIndex={-1}><div className="detail-top"><span className="detail-eyebrow">项目档案 / {categories.find(cat => cat.id === selected.category)?.name}</span><button className="icon-button" aria-label="关闭项目详情" onClick={closeDetail}><X size={21} /></button></div><DetailBody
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
      detailsPending={catalogMode === 'static' && !detailsLoaded}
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
  return <article className={`project-card kind-${item.kind}`} data-project-id={item.id}><div className="card-top"><PlatformIcon item={item} /><div className="card-platform"><b>{item.platform}</b><span>{categories.find(cat => cat.id === item.category)?.short}</span></div>
    <button className={`compare-button ${compareChecked ? 'checked' : ''}`} aria-label={`${compareChecked ? '移出对比' : '加入对比'}${item.title}`} aria-pressed={compareChecked} title="加入对比（最多 3 条）" onClick={onCompare}><Scale size={16} /></button>
    <button className="compare-button" aria-label={`不喜欢，隐藏${item.title}`} title="不喜欢，隐藏这条" onClick={onHide}><EyeOff size={16} /></button>
    <button className={`save-button ${saved ? 'saved' : ''}`} aria-label={`${saved ? '取消收藏' : '收藏'}${item.title}`} aria-pressed={saved} onClick={onSave}><Bookmark size={18} fill={saved ? 'currentColor' : 'none'} /></button></div>
    <button className="card-title-button" onClick={onOpen}><h3><Highlight text={item.title} query={query} /></h3><p><Highlight text={item.subtitle} query={query} /></p></button>
    <div className="card-tags"><span className={`mode-tag ${item.mode}`}><span />{modeNames[item.mode]}</span><span>{kindNames[item.kind]}</span>
      {freshness && <span className={`fresh-tag fresh-${freshness}`}>{FRESHNESS_LABELS[freshness]}</span>}
      {match && <span className="match-tag" title={[...match.reasons, ...match.warnings].join('；')}>匹配 {match.score} 分</span>}
      {status && <span className={`status-pill follow-${status}`}>{FOLLOW_STATUS_NAMES[status]}</span>}
      {item.kind === 'signal' && item.origin && <span className={`origin-tag origin-${item.origin}`}>{signalOriginNames[item.origin]}</span>}
      {item.kind === 'signal' && item.signalTopic && <span>{item.signalTopic}</span>}
      {item.kind === 'project' && <span>{item.projectCategory}</span>}
      {item.kind === 'project' && <EvidenceBadge item={item} />}
      {item.kind === 'project' && projectEvidence(item).outcome && <span className="outcome-tag">{OUTCOME_NAMES[projectEvidence(item).outcome!]}</span>}
      {item.kind === 'project' && projectEvidence(item).channels.slice(0, 2).map(ch => <span key={ch} className="channel-tag">{ch}</span>)}
      {deadline && deadlineInfo && <span className={`deadline-tag deadline-${deadlineInfo}`}>{deadlineInfo === 'overdue' ? `已逾期 ${deadline}` : deadlineInfo === 'due-soon' ? `截止 ${deadline}` : `截止 ${deadline}`}</span>}
      {item.riskAssessment?.level === 'high' && <span className="risk-tag risk-high">防骗高风险提示</span>}
      {item.riskAssessment?.level === 'medium' && <span className="risk-tag risk-medium">需核验信号</span>}
      {item.alsoSources && item.alsoSources.length > 0 && <span className="also-source-tag">{item.alsoSources.length + 1} 个来源同岗</span>}
      {item.availability === 'expired' && <span className="expired-tag">已过期 / 下架</span>}{item.availability === 'stale' && <span className="expired-tag">旧快照</span>}</div>
    {(item.kind === 'project' || item.kind === 'signal') && <SummaryCard item={item} compact />}
    {item.skills.length > 0 && <div className="card-skills">{item.skills.slice(0, 4).map(skill => <span key={skill}>{skill}</span>)}</div>}
    {match && (match.reasons[0] || match.warnings[0]) && <p className="card-match-note">{match.reasons[0] ?? match.warnings[0]}</p>}
    <div className="card-metadata"><div><Wallet size={13} /><span>{item.kind === 'job' ? '来源声明薪资' : item.kind === 'project' ? '收益宣称' : item.kind === 'signal' ? '信号方向' : '启动成本'}</span><b>{item.kind === 'job' ? (monthlySalaryText(item) || salaryText(item)) : item.kind === 'project' ? item.revenue : item.kind === 'signal' ? item.signalTopic : budgetNames[item.budget]}</b></div><div><MapPin size={13} /><span>{item.kind === 'job' ? '工作地点' : item.kind === 'project' || item.kind === 'signal' ? '发布时间' : '核验状态'}</span><b>{item.kind === 'job' ? item.locationText : item.kind === 'project' || item.kind === 'signal' ? (item.publishedAt ? formatDate(item.publishedAt) : '精选收录') : item.kind === 'platform' ? sourceStatusNames[item.sourceStatus || 'pending'] : '人工参考模式'}</b></div>
      {progress && progress.total > 0 && <div><ListProgressIcon /><span>起步进度</span><b>{progress.done}/{progress.total} 步</b></div>}</div>
    <div className="card-bottom"><span className="source-indicator">{item.kind === 'job' || item.kind === 'signal' ? <ShieldCheck size={12} /> : <Info size={12} />}{item.kind === 'project' && item.author ? <>{item.projectPlatform} · <button className="text-button author-link" aria-label={`查看作者${item.author}的全部项目`} onClick={() => onAuthor(item.author!)}>{item.author}</button> · 原文可点开</> : item.kind === 'project' ? `${item.projectPlatform} · 原文可点开` : item.kind === 'job' ? `来源：${item.platform}` : item.kind === 'signal' ? `${item.platform} · ${item.origin && item.origin !== 'curated' ? signalOriginNames[item.origin] : '信号'}` : item.kind === 'platform' ? '官方入口 · 非订单' : '参考商业模式'}</span><button onClick={onOpen} aria-label={`查看${item.title}详情`}>了解项目<ArrowUpRight size={14} /></button></div></article>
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
  const ev = item.kind === 'project' ? projectEvidence(item) : null
  const platformName = item.projectPlatform || item.platform
  const originLabel = item.origin === 'curated' ? '精选核验收录' : item.origin === 'imported' ? '我的导入' : '自动收集加工'
  const description = cleanText(item.description)
  const showWhat = Boolean(detail && (detail.oneLiner || detail.businessModel || description))
  const prerequisiteGroups = detail ? [
    { label: '技能', values: detail.prerequisites.skills },
    { label: '工具', values: detail.prerequisites.tools },
    { label: '账号 / 资格', values: detail.prerequisites.accounts },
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
    { key: 'credibility', label: '编辑点评', show: Boolean(detail.credibilityNote) },
    { key: 'what', label: '项目是什么', show: showWhat },
    { key: 'how', label: '作者怎么做到的', show: detail.howAuthorDid.length > 0 },
    { key: 'prerequisites', label: '启动条件', show: showPrerequisites },
    { key: 'cost', label: '成本与收益', show: showCost },
    { key: 'timeline', label: '时间线', show: detail.timeline.length > 0 },
    { key: 'pitfalls', label: '坑与风险', show: showPitfalls },
    { key: 'first-week', label: '第一周行动', show: showFirstWeek },
    { key: 'related', label: '相关项目', show: relatedItems.length > 0 },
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
      ? <h4 className="detail-subheading">第一周打卡清单{progress.total ? `（已完成 ${progress.done}/${progress.total}）` : ''}</h4>
      : <h3><Route size={17} />{item.kind === 'project' ? '怎么做（提炼自原文，可打卡' : '开始的四小步（可打卡'}{progress.total ? `，已完成 ${progress.done}/${progress.total}` : ''}）</h3>}
    {item.stepSource && <p className="detail-note"><Info size={13} />{item.stepSource}</p>}
    <ol className="steps-list checkable">{item.steps.map((step, index) => <li key={`${index}-${step}`}>
      <label className={trackingEntry.stepsDone[index] ? 'done' : ''}>
        <input type="checkbox" checked={Boolean(trackingEntry.stepsDone[index])} aria-label={`打卡第 ${index + 1} 步：${step}`} onChange={() => onToggleStep(index)} />
        <span className="step-number">{index + 1}</span><p>{step}</p>
      </label></li>)}</ol>
    <p className="detail-note"><Info size={13} />勾选打卡会自动收藏这条机会，进度只保存在当前浏览器。</p>
  </>
  const settlementSection = <section className="detail-section"><h3><Wallet size={17} />收入与结算边界</h3><p>{item.settlement}</p></section>
  const similarSection = relatedItems.length > 0
    ? <section className="detail-section similar-section project-detail-section" id={detail ? sectionId('related') : undefined} tabIndex={detail ? -1 : undefined}>
        <h3><Sparkles size={16} />{item.kind === 'project' ? '相关真实项目' : '相似机会'}</h3>
        <div className="similar-list">{relatedItems.map(entry => <button key={entry.id} onClick={() => onOpenSimilar(entry)}><b>{entry.title}</b><span>{entry.kind === 'project'
          ? `${entry.projectPlatform || entry.platform} · ${entry.projectCategory || kindNames[entry.kind]}${entry.author ? ` · ${entry.author}` : ''}`
          : `${entry.platform} · ${entry.skills.slice(0, 3).join('、') || kindNames[entry.kind]}`}</span></button>)}</div>
      </section>
    : null
  return <>
    <div className="detail-heading"><PlatformIcon item={item} /><div><h2 id="detail-title">{item.title}</h2><p>{item.subtitle}</p></div></div>
    {(item.kind === 'project' || item.kind === 'signal') && <SummaryCard item={item} />}
    <div className="detail-tags"><span>{item.platform}</span><span>{modeNames[item.mode]}</span><span>{kindNames[item.kind]}</span>
      {freshness && <span className={`fresh-tag fresh-${freshness}`}>{FRESHNESS_LABELS[freshness]}</span>}
      {match && <span className="match-tag">匹配 {match.score} 分（启发式）</span>}
      {item.availability === 'expired' && <span>已过期 / 下架</span>}{item.availability === 'stale' && <span>旧快照 · 需重新核验</span>}</div>
    {profileFilled && match ? <section className="match-panel" aria-label="匹配解释">
      <h3><Target size={16} />为什么这个分数</h3>
      {match.reasons.length > 0 && <ul className="match-reasons">{match.reasons.map(reason => <li key={reason}><Check size={13} />{reason}</li>)}</ul>}
      {match.warnings.length > 0 && <ul className="match-warnings">{match.warnings.map(warning => <li key={warning}><Info size={13} />{warning}</li>)}</ul>}
      <p className="match-disclaimer">{MATCH_DISCLAIMER}</p>
    </section> : <p className="match-panel empty"><Target size={15} />还没填个人画像，所以不显示匹配分。<button className="text-button" onClick={onFillProfile}>去填写画像</button></p>}
    {item.kind === 'job' && <div className="detail-facts"><div><span>公司 · 来源声明</span><b>{item.company}</b></div><div><span>工作类型 / 门槛</span><b>{item.employmentType} / {item.level}</b></div><div><span>薪资 · 来源声明，非收益保证</span><b>{salaryText(item)}</b></div><div><span>原始地区限制</span><b>{item.locationText}</b></div><div><span>来源发布日期</span><b>{formatDate(item.publishedAt)}</b></div><div><span>来源截止日期</span><b>{item.expiresAt ? formatDate(item.expiresAt) : '未披露，可能提前关闭'}</b></div></div>}
    {detail && <>
      {item.source && <p className="project-source-cta prominent"><a className="primary-button project-original-button" href={item.source.url} target="_blank" rel="noopener noreferrer">在 {platformName} 查看原文<ExternalLink size={16} /></a><span>作者原帖 / 原视频是唯一一手来源；下方拆解标注出处，细节以原文为准</span></p>}
      <div className="detail-facts project-key-facts">
        {cleanText(item.author) && <div><span>作者 / 账号</span><b>{item.author}</b><button className="text-button author-link" onClick={() => item.author && onAuthor(item.author)}>看该作者全部项目与时间线</button></div>}
        <div><span>平台</span><b>{platformName}</b></div>
        {cleanText(item.projectCategory) && <div><span>分类</span><b>{item.projectCategory}</b></div>}
        <div><span>发布时间</span><b>{item.publishedAt ? formatDate(item.publishedAt) : '原文未标注日期'}</b></div>
        <div><span>核验日期 · 来源方式</span><b>{item.verifiedAt ? `${item.verifiedAt} · ${originLabel}` : originLabel}</b></div>
        {cleanText(item.revenue) && <div><span>收益宣称</span><b>{item.revenue}</b>{item.revenueClaim && <small>作者自述，未经核验</small>}</div>}
        <div><span>启动成本</span><b>{budgetNames[item.budget]}</b></div>
        <div><span>难度</span><b>{item.difficulty}</b></div>
        {ev && <div><span>收入证据 / 区间</span><b><EvidenceBadge item={item} /></b><small>{ev.tierNote}；{ev.bandNote}</small></div>}
        {ev && ev.channels.length > 0 && <div><span>增长渠道</span><b>{ev.channels.join('、')}</b></div>}
        {ev?.outcome && <div><span>结果类型</span><b>{OUTCOME_NAMES[ev.outcome]}</b></div>}
      </div>
      {detail.credibilityNote && <section className="credibility-panel project-detail-section" id={sectionId('credibility')} tabIndex={-1} aria-label="编辑点评">
        <h3><ShieldCheck size={16} />编辑点评（带质疑）</h3>
        <p className="credibility-trust">{detail.credibilityNote.trust}</p>
        <p className="credibility-doubt">{detail.credibilityNote.doubt}</p>
      </section>}
      {detail.limited && <p className="project-limited-note" role="note"><Info size={14} />原文信息有限，以下为结构化提炼，细节以原文为准。</p>}
    </>}
    {item.kind === 'project' && !detail && <div className="detail-facts"><div><span>作者 / 账号</span><b>{item.author}</b></div><div><span>平台 · 分类</span><b>{item.projectPlatform} · {item.projectCategory}</b></div><div><span>发布时间</span><b>{item.publishedAt ? formatDate(item.publishedAt) : '原文未标注日期'}</b></div><div><span>核验日期 · 来源方式</span><b>{item.verifiedAt || '—'} · {originLabel}</b></div><div><span>收益宣称</span><b>{item.revenue}</b></div><div><span>启动成本 / 难度</span><b>{budgetNames[item.budget]} / {item.difficulty}</b></div></div>}
    {item.kind === 'project' && !detail && item.source && <p className="project-source-cta"><a className="primary-button" href={item.source.url} target="_blank" rel="noopener noreferrer">打开原始帖子 / 视频<ExternalLink size={15} /></a><span>怎么做以原文为准，下方步骤标注出处</span></p>}
    {item.kind === 'signal' && <div className="detail-facts"><div><span>信号平台</span><b>{item.signalPlatform || item.platform}</b></div><div><span>来源方式</span><b>{item.origin ? signalOriginNames[item.origin] : '自动收集'}</b></div><div><span>信号方向</span><b>{item.signalTopic}</b></div><div><span>发布时间</span><b>{item.publishedAt ? formatDate(item.publishedAt) : '精选目录（无发布时间）'}</b></div></div>}
    {item.kind !== 'job' && item.kind !== 'signal' && item.kind !== 'project' && <div className="detail-facts"><div><span>启动成本{item.kind === 'reference' ? ' · 编辑估算' : ''}</span><b>{budgetNames[item.budget]}</b></div><div><span>上手门槛</span><b>{item.difficulty}</b></div><div><span>收入方式</span><b>{item.revenue}</b></div><div><span>地区 / 准入核验</span><b>{item.locationText}</b></div></div>}
    {item.kind === 'job' && monthlySalaryText(item) && <p className="salary-norm-note"><Wallet size={14} />薪资标准化：{salaryText(item)} → <b>{monthlySalaryText(item)}</b>。按固定参考汇率折算（非实时汇率、非到手收入），仅供横向比较。</p>}
    {item.skills.length > 0 && <div className="detail-skills" aria-label="技能标签">{item.skills.map(skill => <span key={skill}>{skill}</span>)}</div>}
    {item.riskAssessment && item.riskAssessment.level !== 'low' && <section className={`risk-assessment risk-${item.riskAssessment.level}`} aria-label="防骗风险评估">
      <h3><ShieldCheck size={16} />防骗风险提示：{RISK_LEVEL_NAMES[item.riskAssessment.level]}（启发式信号，非雇主定性）</h3>
      <ul>{item.riskAssessment.reasons.map(reason => <li key={reason}>{reason}</li>)}</ul>
      <p>启发式风险提示，非雇主定性；出现红旗先停下核验主体、合同与结算方式。</p>
    </section>}
    {detail && tocItems.length > 1 && <nav className="detail-toc" aria-label="项目详情目录">{tocItems.map(entry =>
      <button key={entry.key} type="button" onClick={() => scrollToSection(entry.key)}>{entry.label}</button>)}</nav>}
    {detail
      ? showWhat && <section className="detail-section project-detail-section" id={sectionId('what')} tabIndex={-1}>
          <h3><BookOpen size={17} />项目是什么</h3>
          {detail.oneLiner && <p className="project-one-liner">{detail.oneLiner}</p>}
          {detail.businessModel && detail.businessModel !== detail.oneLiner && <div className="detail-subblock">
            <h4 className="detail-subheading">商业模式 / 变现方式</h4><p>{detail.businessModel}</p></div>}
          {description && description !== detail.oneLiner && description !== detail.businessModel && <div className="detail-subblock">
            <h4 className="detail-subheading">原文摘要</h4>
            <p className="original-description">{description}{detailsPending && item.hasDetail ? '（完整描述正在加载…）' : ''}</p></div>}
        </section>
      : <section className="detail-section"><h3><BookOpen size={17} />{item.kind === 'job' ? '来源职位原文' : item.kind === 'project' ? '项目说明（原文摘要）' : item.kind === 'signal' ? '信号内容摘要' : '人工整理的项目说明'}</h3><p className="original-description">{item.description || '来源未提供说明，请查看原始入口。'}{detailsPending && item.hasDetail ? '（完整描述正在加载…）' : ''}</p></section>}
    {detail && detail.howAuthorDid.length > 0 && <section className="detail-section project-detail-section" id={sectionId('how')} tabIndex={-1}>
      <h3><Route size={17} />作者怎么做到的</h3>
      <ol className="how-author-list">{detail.howAuthorDid.map((entry, index) => <li key={`${index}-${entry.step}`}>
        <span className="step-number">{index + 1}</span>
        <div><p>{entry.step}</p>{entry.source && <small>出处：{entry.source}</small>}</div>
      </li>)}</ol>
    </section>}
    {detail && showPrerequisites && <section className="detail-section project-detail-section" id={sectionId('prerequisites')} tabIndex={-1}>
      <h3><GraduationCap size={17} />启动条件</h3>
      <div className="detail-card-grid">
        {prerequisiteGroups.map(group => <div className="detail-mini-card" key={group.label}>
          <span>{group.label}</span>
          <div className="detail-chip-list">{group.values.map(value => <span key={value}>{value}</span>)}</div>
        </div>)}
        {detail.prerequisites.budget && <div className="detail-mini-card"><span>预算</span><p>{detail.prerequisites.budget}</p></div>}
      </div>
    </section>}
    {detail && showCost && <section className="detail-section project-detail-section" id={sectionId('cost')} tabIndex={-1}>
      <h3><Wallet size={17} />成本与收益</h3>
      <div className="detail-card-grid">
        {detail.costRevenue.startup && <div className="detail-mini-card"><span>启动成本</span><p>{detail.costRevenue.startup}</p></div>}
        {detail.costRevenue.fixed && <div className="detail-mini-card"><span>固定成本</span><p>{detail.costRevenue.fixed}</p></div>}
        {detail.costRevenue.incomeSources.length > 0 && <div className="detail-mini-card"><span>收入来源</span>
          <ul className="detail-plain-list">{detail.costRevenue.incomeSources.map(source => <li key={source}>{source}</li>)}</ul></div>}
      </div>
      {item.revenueClaim && <p className="detail-note"><Info size={13} />收益数字为作者自述（{item.revenueClaim}），未经核验，不代表可复刻的收入。</p>}
      {item.settlement && <p className="detail-note"><Info size={13} />收入与结算边界：{item.settlement}</p>}
    </section>}
    {detail && detail.timeline.length > 0 && <section className="detail-section project-detail-section" id={sectionId('timeline')} tabIndex={-1}>
      <h3><Compass size={17} />时间线</h3>
      <ol className="project-timeline">{detail.timeline.map((entry, index) => <li key={`${index}-${entry}`}><span aria-hidden="true" /><p>{entry}</p></li>)}</ol>
    </section>}
    {detail && showPitfalls && <section className="detail-section project-detail-section" id={sectionId('pitfalls')} tabIndex={-1}>
      <h3><ShieldCheck size={17} />坑与风险</h3>
      {detail.pitfalls.length > 0 && <ul className="pitfall-list">{detail.pitfalls.map((pitfall, index) =>
        <li key={`${index}-${pitfall}`}><Info size={14} /><p>{pitfall}</p></li>)}</ul>}
      {cleanText(item.riskNote) && <p className="detail-risk-note"><b>{item.risk}相对风险：</b>{item.riskNote}全球目录不代表每个国家都开放，所在地资格与原始规则必须单独核验。</p>}
      <details className="scam-flags">
        <summary>防骗红旗清单（出现任意一条，先停下核验）</summary>
        <ul>{scamRedFlags.map(flag => <li key={flag}>{flag}</li>)}</ul>
      </details>
    </section>}
    {detail && !showCost && item.settlement && settlementSection}
    {detail && showFirstWeek && <section className="detail-section project-detail-section" id={sectionId('first-week')} tabIndex={-1}>
      <h3><Target size={17} />第一周行动</h3>
      {detail.firstWeek.length > 0 && <>
        <p className="detail-note first-week-note"><Info size={13} />按天计划如下；打卡在下方清单，与按天计划逐条对应。</p>
        <ol className="first-week-list">{detail.firstWeek.map((entry, index) => <li key={`${index}-${entry.action}`}>
          <span className="first-week-day">{entry.day || `第 ${index + 1} 步`}</span><p>{entry.action}</p>
        </li>)}</ol>
      </>}
      {item.steps.length > 0 && <div className="steps-block">{stepsContent}</div>}
    </section>}
    {detail && similarSection}
    {item.kind === 'platform' && <section className="detail-section metadata-panel"><h3><Globe2 size={17} />最近读取的官方元数据</h3>{item.metadata ? <><b>{item.metadata.title}</b><p>{item.metadata.description || '网页未提供摘要。'}</p></> : <p>尚未成功读取公开页面，仅保留官方入口，不代表资格或当前状态已核实。</p>}<p>最近成功读取：{formatDate(item.fetchedAt)} · {sourceStatusNames[item.sourceStatus || 'pending']}</p><p>{item.orderAccess}</p></section>}
    {!detail && <p className="detail-note"><Info size={14} />{item.kind === 'reference' ? `人工参考模式，整理于 ${compiledDate}，并非实时订单。` : item.kind === 'job' ? `采集于 ${formatDate(item.fetchedAt)}；${item.timezoneText}。` : '入口可访问不代表当前开放注册、有订单或资格已核实。'}</p>}
    {!detail && settlementSection}
    {!detail && <section className="detail-section">{stepsContent}</section>}
    {saved
      ? <section className="detail-section tracking-section"><h3><Bookmark size={16} />我的跟进</h3><TrackingControls title={item.title} entry={trackingEntry} onChange={onTrackingChange} /></section>
      : <p className="detail-note"><Bookmark size={13} />收藏后可设置跟进状态（感兴趣/准备中/已申请/沟通中）和个人备注。</p>}
    <Calculator />
    {!detail && <section className="risk-box"><h3><ShieldCheck size={17} />风险提示<span>{item.risk}相对风险</span></h3><p>{item.riskNote}</p><p>全球目录不代表每个国家都开放，所在地资格与原始规则必须单独核验。</p><p><b>防骗红旗（出现任意一条先停下核验）：</b></p><ul>{scamRedFlags.map(flag => <li key={flag}>{flag}</li>)}</ul></section>}
    {item.kind === 'project' && <OriginalPostEmbed item={item} />}
    <section className="detail-section source-section"><h3><ExternalLink size={17} />原始来源</h3>{item.source ? <a href={item.source.url} target="_blank" rel="noopener noreferrer">{item.source.name}<ArrowUpRight size={15} /></a> : <p>此参考模式尚未绑定已核验的平台入口，不代表已有订单或招聘。</p>}<p>{item.kind === 'job' ? '保留来源平台的申请链接和署名。薪资、工作地点及职位状态为来源声明，本站未核实雇主。' : item.kind === 'signal' ? '信号为作者观点聚合，保留原始链接与署名；卖课/引流内容先核验主体与退款规则。' : item.kind === 'project' ? '保留作者原帖 / 原视频链接与署名；拆解为结构化提炼，收益为作者自述未核验，细节以原文为准。' : '本站人工说明与网页元数据分开标注，不引用宣传收入作为实际收益。'}</p></section>
    {item.alsoSources && item.alsoSources.length > 0 && <section className="detail-section"><h3><Globe2 size={16} />同一职位也在这些来源发布</h3><div className="also-sources">{item.alsoSources.map(entry => <a key={entry.url} href={entry.url} target="_blank" rel="noopener noreferrer">{entry.name}<ArrowUpRight size={13} /></a>)}</div><p className="detail-note"><Info size={13} />跨来源同公司同标题已合并展示，申请前对比各来源的地区与薪资声明是否一致。</p></section>}
    {!detail && similarSection}
    <div className="detail-actions">
      <button className={`secondary-button ${saved ? 'is-saved' : ''}`} onClick={onSave}><Bookmark size={17} fill={saved ? 'currentColor' : 'none'} />{saved ? '已收藏' : '收藏项目'}</button>
      <button className={`secondary-button ${compareChecked ? 'is-saved' : ''}`} aria-pressed={compareChecked} onClick={onCompare}><Scale size={16} />{compareChecked ? '已在对比中' : '加入对比'}</button>
      {item.source && <a className="primary-button" href={item.source.url} target="_blank" rel="noopener noreferrer">{item.kind === 'job' ? '查看原始职位 / 申请' : item.kind === 'project' ? '打开原始帖子 / 视频' : item.kind === 'signal' ? '打开原始内容' : '查看官方来源'}<ExternalLink size={15} /></a>}
    </div>
  </>
}

function Guide({ onExplore, onBudget, onAction }: { onExplore: () => void; onBudget: () => void; onAction: () => void }) {
  return <div className="editorial-page"><div className="eyebrow"><Route size={15} />开始指南</div><h1>不用找到完美的路，<br />先走出<span>适合你的第一步。</span></h1><p className="editorial-intro">赚钱项目不是标准答案。用你的技能、可用时间和能承担的成本，缩小选择范围。</p><div className="guide-grid">{[
    { number: '01', icon: Compass, title: '先认识自己的起点', text: '在「我的行动」填个人画像：技能、地区、预算、每周时间与风险偏好。匹配分会解释每条机会为什么适合或不适合你，它是启发式排序，不是录用概率。' },
    { number: '02', icon: SlidersHorizontal, title: '筛出 2–3 条值得研究的路', text: '优先选择技能能迁移、能小规模试运行的项目。把候选加入对比并排看成本、风险与结算，用回本测算填自己的假设算一遍，不因为“热门”就扩大投入。' },
    { number: '03', icon: ShieldCheck, title: '核验，再投入', text: '核验官方入口、地区资格、平台费用、税务、许可证和保险。拒绝保证收益、付费解锁工作、代收转账和无法说明的押金。' },
    { number: '04', icon: Check, title: '完成一次真实的小交付', text: '在详情页按起步步骤打卡，收藏推进到准备、申请与沟通。试做一份样品、服务一位客户或销售一件产品，记录获客、工时、成本与回款。没有验证前，不辞职、不借款、不大量备货。' },
  ].map(({ number, icon: Icon, title, text }) => <section className="guide-card" key={number}><div><span>{number}</span><Icon size={24} /></div><h2>{title}</h2><p>{text}</p></section>)}</div><div className="guide-actions"><button className="primary-button" onClick={onAction}>填画像，看我的行动<ArrowRight size={16} /></button><button className="secondary-button" onClick={onExplore}>开始探索项目<ArrowRight size={15} /></button><button className="secondary-button" onClick={onBudget}>先看无需新增资金的项目<ArrowRight size={15} /></button></div><section className="standards-panel"><h2>防骗清单：出现任意一条，先停下核验</h2>{scamRedFlags.map(flag => <div key={flag}><ShieldCheck size={17} /><p>{flag}</p></div>)}<p>{safetyNote}</p></section><div className="guide-note"><Info size={19} /><p>“较低风险”不等于无风险，“全球”不等于所有国家开放。请始终以所在地法规与平台最新规则为准。</p></div></div>
}

function Sources({ catalog, mode, onCheck }: { catalog: Catalog | null; mode: CatalogMode | null; onCheck: () => void }) {
  const [group, setGroup] = useState('all')
  const visible = (catalog?.sources || []).filter(source => group === 'all' || source.kind === group || group === 'problem' && source.status !== 'ready')
  return <div className="editorial-page sources-page"><div className="eyebrow"><ShieldCheck size={15} />真实来源，清楚的更新状态</div><h1>每一条机会，<br />都能找到<span>它的出处。</span></h1><p className="editorial-intro">公开 API 招募、全网信号（YouTube/Telegram 自动收集，X/小红书/抖音/B站/知乎精选目录）、官方平台入口与人工参考模式分开展示。不承诺全平台覆盖，不绕过登录、验证码和访问限制。</p><div className="source-stats"><div><b>{catalog?.stats.jobs ?? '—'}</b><span>公开 API 招募记录</span></div><div><b>{catalog?.stats.platforms ?? '—'}</b><span>官方平台入口</span></div><div><b>{catalog?.stats.signals ?? '—'}</b><span>全网信号自动收集</span></div><div><b>{catalog?.stats.connectedFeeds ?? '—'} / {catalog?.stats.feedTotal || '—'}</b><span>公开招募源已连接</span></div></div>{mode === 'static'
    ? <><div className="source-update-bar"><div><b>公网版每小时自动更新</b><p>职位数据每小时由 GitHub Actions 采集刷新 · 平台入口每 24 小时检查 · 数据生成于 {catalog ? formatDate(catalog.generatedAt) : '—'}</p></div></div><div className="guide-note"><Info size={19} /><p>这是公网静态版：没有后端服务器，页面读取每小时更新的数据快照，所以没有「立即刷新」按钮。画像、收藏、跟进与备注只保存在当前浏览器，不会上传。想实时采集或手动刷新，可在自己电脑运行本地版。</p></div></>
    : <><div className="source-update-bar"><div><b>本机自动更新</b><p>招募每 6 小时 · 平台入口每 24 小时 · 后端每分钟检查到期计划</p></div><button className="primary-button" onClick={onCheck}>检查到期更新<ArrowRight size={15} /></button></div><div className="guide-note"><Info size={19} /><p>浏览器每分钟读取本地快照，关闭浏览器不会停止后台采集；关闭电脑或后端会停止。手动检查不绕过来源冷却或更新间隔，重启会恢复数据库和计划。</p></div></>}<div className="source-group-tabs" role="group" aria-label="来源类型">{[['all', '全部来源'], ['jobs', '招募 API'], ['signals', '全网信号'], ['platform', '平台入口'], ['problem', '受限 / 待检查']].map(([value, label]) => <button key={value} className={group === value ? 'active' : ''} aria-pressed={group === value} onClick={() => setGroup(value)}>{label}</button>)}</div><div className="source-status-list">{visible.map(source => <SourceRow source={source} key={source.id} />)}</div><section className="standards-panel"><h2>数据与展示边界</h2><div><Check size={17} /><p><b>真实招募不等于录用保证。</b>职位来自公开 API，保留原始标题、地点、合同类型、薪资币种与周期。未知字段不补为零成本或全球开放，雇主和条件须单独核验。</p></div><div><Check size={17} /><p><b>平台入口不是实时订单。</b>人工说明与网页元数据分开展示，只检查公开页面。页面检查成功不代表注册、准入、收益或订单量已经核实。</p></div><div><Check size={17} /><p><b>采集失败不冒充更新。</b>保留最后成功快照并标注旧数据，429 遵守冷却，403 / robots 禁止时不绕过。部分分页未返回的职位不直接当作下架。</p></div><div><Check size={17} /><p><b>范围有界，来源署名。</b>Himalayas / Jobicy 每轮最多 500 条，Remotive / Arbeitnow 最多 300 条，We Work Remotely RSS 最新 100 条，V2EX 酷工作最新 10 条，Remote OK 读取最近公开 feed。保留来源申请链接，不向第三方转分发数据，不提供 JobPosting 索引。The Muse 公开接口返回 403 验证页，未启用、不绕过。</p></div>
<div><Check size={17} /><p><b>跨源去重与归档。</b>同公司同标题在多个来源重复发布时合并为一条并保留全部来源链接{catalog?.stats.dedupedRemoved ? `（当前合并 ${catalog.stats.dedupedRemoved} 条重复）` : ''}。过期/下架职位立即移出主列表，仅保留最近 300 条归档回看。</p></div>
<div><Check size={17} /><p><b>薪资标准化与防骗提示。</b>薪资按固定参考汇率折算月薪人民币仅供比较（非实时汇率、非到手收入）；防骗风险为文本信号启发式提示，非雇主定性。</p></div><div><Check size={17} /><p><b>参考模式不混入真实计数。</b>参考模式单独保留，整理于 {compiledDate}。画像、收藏、跟进与备注仅在当前浏览器保存，不上传服务器，也不收集用户简历或登录状态。</p></div></section>{catalog && <section className="run-log"><h2>最近同步记录</h2>{catalog.runs.slice(0, 8).map((run, index) => <div key={`${run.sourceId}-${index}`}><b>{catalog.sources.find(source => source.id === run.sourceId)?.name}</b><span>{sourceStatusNames[run.status] || run.status} · {run.count} 条</span><time>{formatDate(run.finishedAt)}</time></div>)}</section>}</div>
}

function SourceRow({ source }: { source: SourceState }) {
  return <article className={`source-status-card status-${source.status}`} data-source-id={source.id}><div className="source-row-title"><span className="source-link-icon"><Globe2 size={18} /></span><div><h2>{source.name}</h2><span>{source.kind === 'jobs' ? '官方公开 API' : source.kind === 'signals' ? '公开 RSS / 预览页自动收集' : '官方公开入口 · 非订单'}</span></div><span className={`status-pill ${source.status}`}>{source.disabled || sourceStatusNames[source.status] || source.status}</span></div><p className="source-scope">{source.scope}</p><div className="source-row-facts"><div><span>健康度</span><b>{source.health ? `${source.health.score} · ${source.health.label}` : '—'}</b>{source.health && <span className="health-bar" aria-hidden="true"><span style={{ width: `${source.health.score}%` }} /></span>}</div><div><span>{source.kind === 'platform' ? '成功读取入口' : '当前有效记录'}</span><b>{source.count}{source.kind !== 'platform' && !source.complete ? ' · 部分覆盖' : ''}{source.totalAvailable ? ` / 源声明 ${source.totalAvailable}` : ''}</b></div><div><span>上次成功</span><time>{formatDate(source.lastSuccess)}</time></div><div><span>下次计划</span><time>{source.nextRun ? formatDate(source.nextRun) : '未启用'}</time></div></div>{source.error && <p className="source-error"><Info size={13} />{source.error}</p>}<div className="source-row-bottom"><span>{source.attribution}</span><a href={source.docs} target="_blank" rel="noopener noreferrer">{source.kind === 'platform' ? '官方入口' : '来源文档'}<ArrowUpRight size={14} /></a></div></article>
}

export default App
