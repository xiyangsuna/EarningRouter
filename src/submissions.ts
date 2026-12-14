// v0.10 用户投稿：粘贴 X/其他平台链接 -> 本地待审队列 -> 导出投稿包。
// 静态站无后端：投稿只存当前浏览器，不会自动发布；导出投稿包后由站长
// 核验链接/作者/收益口径，审核通过才入精选项目卡。oEmbed 只取公开端点
// 返回的作者与标题，失败降级为只存链接，不抓取帖子正文。
import { detectSignalPlatform } from './signals.ts'
import { codedError, translate } from './i18n.ts'
import type { UiLang } from './i18n.ts'

export type Submission = {
  id: string
  url: string
  platform: string
  title: string
  note: string
  author: string
  status: 'pending'
  oembed: 'ok' | 'failed' | 'skipped'
  submittedAt: string
}

export const MAX_SUBMISSIONS = 100

function hashId(text: string): string {
  let hash = 5381
  for (let i = 0; i < text.length; i++) hash = ((hash << 5) + hash + text.charCodeAt(i)) >>> 0
  return hash.toString(36)
}

/** 校验投稿链接：必须是 http(s) 且能识别平台/域名。 */
export function createSubmission(
  input: { url: string; title?: string; note?: string; author?: string; oembed?: Submission['oembed'] },
  now = new Date(),
): Submission {
  const detected = detectSignalPlatform(input.url)
  if (!detected) throw codedError('error.linkInvalid')
  return {
    id: `submission-${hashId(detected.url)}`,
    url: detected.url,
    platform: detected.platform,
    title: (input.title || '').trim().slice(0, 160),
    note: (input.note || '').trim().slice(0, 500),
    author: (input.author || '').trim().slice(0, 80),
    status: 'pending',
    oembed: input.oembed || 'skipped',
    submittedAt: now.toISOString(),
  }
}

export function parseSubmissions(value: unknown): Submission[] {
  if (!Array.isArray(value)) return []
  const result: Submission[] = []
  const seen = new Set<string>()
  for (const entry of value) {
    if (!entry || typeof entry !== 'object') continue
    const raw = entry as Record<string, unknown>
    if (typeof raw.url !== 'string') continue
    try {
      const submission = createSubmission({
        url: raw.url,
        title: typeof raw.title === 'string' ? raw.title : '',
        note: typeof raw.note === 'string' ? raw.note : '',
        author: typeof raw.author === 'string' ? raw.author : '',
        oembed: raw.oembed === 'ok' || raw.oembed === 'failed' ? raw.oembed : 'skipped',
      }, typeof raw.submittedAt === 'string' && Number.isFinite(Date.parse(raw.submittedAt)) ? new Date(raw.submittedAt) : new Date())
      if (seen.has(submission.id)) continue
      seen.add(submission.id)
      result.push(submission)
    } catch { /* skip invalid entry */ }
    if (result.length >= MAX_SUBMISSIONS) break
  }
  return result
}

/** 公开 oEmbed 端点（无 Key）：X 与 YouTube；其他平台返回 null。 */
export function oembedEndpoint(url: string): string | null {
  const detected = detectSignalPlatform(url)
  if (!detected) return null
  if (detected.platform === 'X') return `https://publish.twitter.com/oembed?url=${encodeURIComponent(detected.url)}&omit_script=true`
  if (detected.platform === 'YouTube') return `https://www.youtube.com/oembed?url=${encodeURIComponent(detected.url)}&format=json`
  return null
}

export type OembedResult = { author: string; title: string }

/** 尝试 oEmbed 取作者/标题；任何失败返回 null（降级只存链接）。 */
export async function fetchOembed(
  url: string,
  fetchFn: (url: string, init?: RequestInit) => Promise<{ ok: boolean; json: () => Promise<unknown> }> = fetch,
): Promise<OembedResult | null> {
  const endpoint = oembedEndpoint(url)
  if (!endpoint) return null
  try {
    const response = await fetchFn(endpoint, { signal: AbortSignal.timeout(8000) })
    if (!response.ok) return null
    const data = await response.json() as Record<string, unknown>
    const author = typeof data.author_name === 'string' ? data.author_name.slice(0, 80) : ''
    let title = typeof data.title === 'string' ? data.title.slice(0, 160) : ''
    if (!title && typeof data.html === 'string') {
      // X oEmbed 的 html 是 blockquote，取纯文本前段作标题候选
      title = data.html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 160)
    }
    return author || title ? { author, title } : null
  } catch {
    return null
  }
}

/** 导出投稿包（JSON + Markdown 说明），供站长审核入卡。 */
export function serializeSubmissionPackage(submissions: Submission[], lang: UiLang = 'zh'): string {
  return JSON.stringify({
    type: 'earningrouter-submissions',
    version: 1,
    exportedAt: new Date().toISOString(),
    note: translate(lang, 'export.submissionsNote'),
    submissions,
  }, null, 2)
}

export function submissionPackageMarkdown(submissions: Submission[], lang: UiLang = 'zh'): string {
  const lines = [
    translate(lang, 'export.submissionsTitle'),
    '',
    translate(lang, 'export.submissionsIntro', { count: submissions.length }),
    '',
  ]
  for (const s of submissions) {
    lines.push(translate(lang, 'export.submissionsLine', {
      title: s.title || s.url,
      url: s.url,
      platform: s.platform,
      author: s.author ? translate(lang, 'export.submissionsAuthor', { author: s.author }) : '',
      date: s.submittedAt.slice(0, 10),
      note: s.note ? translate(lang, 'export.submissionsNoteSuffix', { note: s.note }) : '',
    }))
  }
  return lines.join('\n')
}
