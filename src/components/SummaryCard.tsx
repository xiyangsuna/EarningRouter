// v0.16 双语总结卡：展示条目的中/英/双语总结（总结、怎么做、赛道、
// 见解、适合谁、风险），并标注生成方式（规则/LLM）与内容依据
// （仅标题/标题+摘要/全文）。条目无后端总结字段时由 summary.ts 规则
// 兜底生成简版并明确标注，不冒充后端总结。
//
// 样式：全部 className 带 summary- 前缀，颜色/边框用 styles.css 既有
// 变量（--green / --green-dark / --muted / --border）；具体规则由父
// agent 整合进 styles.css，本组件不内联样式、不改 styles.css。
import { useMemo, useState } from 'react'
import type { ComponentType } from 'react'
import { Compass, Languages, Lightbulb, ListChecks, ShieldAlert, Users } from 'lucide-react'
import {
  SUMMARY_LANGS, SUMMARY_SECTION_LABELS, contentBasisLabel, methodLabel,
  pickSummaryLines, pickSummarySteps, resolveSummary,
} from '../summary'
import type {
  BilingualText, SummarizableItem, SummaryLang, SummarySectionId,
} from '../summary'
import { translate, useLang } from '../i18n'

export type SummaryCardProps = {
  item: SummarizableItem
  /** 受控语言模式；不传则组件内部维护（defaultLang 为初始值）。 */
  lang?: SummaryLang
  defaultLang?: SummaryLang
  onLangChange?: (lang: SummaryLang) => void
  /** 紧凑模式：只展示总结 + 标注，隐藏怎么做/赛道/见解/适合谁/风险。 */
  compact?: boolean
  className?: string
}

const SECTION_ICONS: Partial<Record<SummarySectionId, ComponentType<{ size?: number }>>> = {
  howTo: ListChecks,
  track: Compass,
  insight: Lightbulb,
  audience: Users,
  risk: ShieldAlert,
}

function sectionTitle(id: SummarySectionId, lang: SummaryLang): string {
  const label = SUMMARY_SECTION_LABELS[id]
  return lang === 'en' ? label.en : lang === 'both' ? `${label.zh} · ${label.en}` : label.zh
}

/** 单个文本小节（总结/赛道/见解/适合谁/风险）；无内容不渲染。 */
function TextSection({ id, text, lang }: { id: SummarySectionId; text: BilingualText; lang: SummaryLang }) {
  const lines = pickSummaryLines(text, lang)
  if (lines.length === 0) return null
  const Icon = SECTION_ICONS[id]
  return <section className={`summary-section summary-section-${id}`}>
    <h4 className="summary-section-title">
      {Icon && <Icon size={14} />}
      {sectionTitle(id, lang)}
    </h4>
    {lines.map(line => <p
      key={line.lang}
      className={`summary-text summary-text-${line.lang}`}
      lang={line.lang === 'en' ? 'en' : 'zh-CN'}
    >{line.text}</p>)}
  </section>
}

export function SummaryCard({
  item, lang: controlledLang, defaultLang, onLangChange, compact = false, className = '',
}: SummaryCardProps) {
  const { contentLang } = useLang()
  const [innerLang, setInnerLang] = useState<SummaryLang>(defaultLang ?? contentLang)
  const lang = controlledLang ?? innerLang
  const resolved = useMemo(() => resolveSummary(item), [item])
  const labelLang = lang === 'en' ? 'en' : 'zh'

  const changeLang = (next: SummaryLang) => {
    if (controlledLang === undefined) setInnerLang(next)
    onLangChange?.(next)
  }

  const stepGroups = pickSummarySteps(resolved.howTo, lang)
  const HowToIcon = SECTION_ICONS.howTo

  return <article className={`summary-card${compact ? ' summary-card-compact' : ''}${className ? ` ${className}` : ''}`}>
    <header className="summary-header">
      <h3 className="summary-title">
        <Languages size={16} />
        {lang === 'both' ? translate('zh', 'summary.titleBoth') : translate(lang === 'en' ? 'en' : 'zh', 'summary.title')}
      </h3>
      <div className="summary-lang-switch" role="group" aria-label={translate('zh', 'summary.langAria')}>
        {SUMMARY_LANGS.map(option => <button
          key={option.id}
          type="button"
          className={`summary-lang-btn${lang === option.id ? ' summary-lang-btn-active' : ''}`}
          aria-pressed={lang === option.id}
          onClick={() => changeLang(option.id)}
        >{option.label}</button>)}
      </div>
    </header>

    <p className="summary-badges">
      <span className={`summary-badge summary-badge-method summary-badge-method-${resolved.method}`}>
        {methodLabel(resolved.method, labelLang)}
      </span>
      <span className="summary-badge summary-badge-basis">
        {contentBasisLabel(resolved.contentBasis, labelLang)}
      </span>
      {resolved.generated && <span className="summary-badge summary-badge-fallback">
        {translate(labelLang, 'summary.fallbackBadge')}
      </span>}
      {!resolved.generated && !resolved.hasBilingual && <span className="summary-badge summary-badge-partial">
        {translate(labelLang, 'summary.singleLangBadge')}
      </span>}
    </p>

    <TextSection id="summary" text={resolved.summary} lang={lang} />

    {!compact && <>
      {stepGroups.length > 0 && <section className="summary-section summary-section-howTo">
        <h4 className="summary-section-title">
          {HowToIcon && <HowToIcon size={14} />}
          {sectionTitle('howTo', lang)}
        </h4>
        {stepGroups.map(group => <ol
          key={group.lang}
          className={`summary-steps summary-steps-${group.lang}`}
          lang={group.lang === 'en' ? 'en' : 'zh-CN'}
        >
          {group.steps.map((step, index) => <li key={index} className="summary-step">{step}</li>)}
        </ol>)}
      </section>}
      <TextSection id="track" text={resolved.track} lang={lang} />
      <TextSection id="insight" text={resolved.insight} lang={lang} />
      <TextSection id="audience" text={resolved.audience} lang={lang} />
      <TextSection id="risk" text={resolved.risk} lang={lang} />
    </>}
  </article>
}

export default SummaryCard
