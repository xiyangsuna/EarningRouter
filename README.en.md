# EarningRouter · Find your next income path

[中文 README](README.md) · [Data quality report](docs/data-quality.md) · [Borrowing log](docs/borrowing.md) · [Changelog](CHANGELOG.md)

**Live site: https://xiyangsuna.github.io/EarningRouter/** — a complete app in the browser (filtering/search/profile matching/comparison/action lists/follow-up tracking/payback calculator; works on mobile). Hot topics refresh every 10 minutes, job data hourly. Personal data stays in your browser only.

EarningRouter is a public website and local dashboard for exploring ways to make money, online and offline, worldwide. It gathers monetization entry points, real public job postings, and manually curated reference patterns scattered across dozens of platforms into one catalog you can filter by region, skills, startup cost, and difficulty. Every entry is labeled with its business model, payout method, and risk notes, so you can see the full picture before spending time or money.

> ⚠️ Not to be confused with [LearningRouter](https://github.com/xiyangsuna/LearningRouter), a separate learning-aggregation project by the same author. LearningRouter aggregates learning resources; EarningRouter (盈路) explores income opportunities.

## What problem it solves

- Income opportunities are scattered across dozens of platforms, each with different eligibility, region, and payout rules; checking them one by one is expensive.
- Income figures in platform marketing are often misleading, so "official entry points", "real job postings", and "reference patterns" must be labeled strictly separately.
- Many opportunities have region, licensing, tax, and insurance thresholds; what you need before starting is a risk checklist, not hype.

## Core features

- **Price comparison — best landed price (new in v0.17)**: enter a product name and compare offers for the same item across 9 channels (Taobao, Tmall, JD, Pinduoduo, Douyin, Suning, Vipshop, Dewu, Amazon). Offers are normalized by brand + model + variant + spec (different specs are never mixed; accessories are listed separately). Landed price = listed price − verified coupons + shipping; discounts parsed from free text are marked "unverified" and excluded from the best-price pick, with a separate "could be as low as after verification" figure. Multi-dimension scoring (price / sales / reviews & rating / shop score / shipping speed / returns policy; price-only mode and custom weights supported) recommends the best channel with evidence. Target-price / price-drop / restock monitoring runs on a 10-minute cycle with in-app alerts (push via webhook config). Channel coverage is labeled honestly: Suning public search is live; the Taobao/JD/Pinduoduo affiliate APIs have signed adapters ready but need your own keys (`needs_key` — configure them and the channel upgrades to official data automatically); the remaining channels sit behind login/captcha walls for public search, so they are covered indirectly via aggregators such as SMZDM and labeled as such — no scraping behind walls. Measured on 2026-12-14 with three real products: Xiaomi Smart Band 9 Pro ¥237.15 on JD, Redmi K80 (12+256GB) ¥2,124.15 on JD, Tanboer down jacket ¥201.00 on JD; a target-price alert fired for real. Prices are as of fetch time — always confirm on the platform before ordering. See [docs/source-decisions-price.md](docs/source-decisions-price.md) and the measured snapshot `docs/price.json`.
- **Global Chinese/English UI switch (new in v0.17)**: the whole interface switches between 中文 and English (URL parameter > saved preference > browser language). The message catalog has 1,126 keys in both languages, enforced at compile time; the coverage scan reports 0 violations (see [docs/i18n-coverage.md](docs/i18n-coverage.md)), verified with 28 bilingual screenshots (desktop + mobile, `docs/screenshots/i18n-*.png`). Curated content (reference patterns, account blurbs, etc.) carries English fields or an English summary fallback — it is not presented as full translation.
- **Data quality & freshness (v0.17)**: job deduplication uses deterministic "normalized exact key + location compatibility" merging; actionable duplicates dropped 6.25% → 0.00% (4,285 merged, data-quality line measurement). After stale-job archiving, active jobs older than 60 days dropped 23.5% → 0.02%. Residual same-topic project groups went 7 → 0. Income-evidence grading stays conservative (author-claimed spot-check: 0 misjudgments). Each hot cycle emits a discovery funnel (collected → money-hit → deduped-new → ranked) and a per-source freshness SLA ledger (targets: hot topics 10 min, jobs 1 h; per-source last success / latency percentiles / timeouts / backoff), written to `funnel`/`freshness` in `docs/hot.json` and `stats.quality` in `docs/data.json` on the next integrated rerun. Definitions, current snapshot values, and pending backfills: [docs/data-quality.md](docs/data-quality.md).
- **First-screen performance & ranking calibration (v0.17)**: the first screen loads only a lightweight index; shards and details load on demand and are cached. First-screen requests 17.95MB → 0.180MiB, detail loading 26MB → 3.14MiB, `data.json` 20.20MiB → 0.76MiB (gzip ≈ 0.13MiB), first-screen JS 154KB gzip (frontend-line local build measurements). Default ranking adds freshness weighting and platform-diversity calibration (Hacker News first-screen share 56% → 22% — a first-screen display metric, distinct from HN's share of the project library). Profile matching adds hard-constraint caps (soft scores cannot override region/budget hard failures); Top-5 overlap on 20 labeled profiles is 0.890.
- **10-minute auto-discovery + bilingual summaries (v0.16)**: the hot cycle doubles as a money-post discovery cycle — every 10 minutes it collects new posts in parallel (domestic fast sources: Xianbao, SMZDM, domestic blog/news RSS, V2EX, Juejin, Bilibili charts, RSSHub domestic routes; target ≥1,000 domestic items per round, locally measured 1,412 in ~40s). Newly discovered money posts land in `hot.json`'s `discovered`. Each post/video gets a short Chinese+English summary, how-to steps, track, and an assessment (credible / doubtful / who it fits / risks); cards and details switch between 中文 / English / bilingual. Without an LLM key, rule-based templates generate these and are labeled as such; set `EARNINGROUTER_LLM_API_KEY/BASE_URL/MODEL` (OpenAI-compatible) to upgrade to LLM summaries with rule fallback on failure. Videos without subtitles are labeled "title-only summary" — never presented as watched.
- **Deals & AI-money sections (v0.14)**: a deals view (`?view=deals`) aggregating compliant public sources (Xianbao open API, SMZDM official RSS, DealNews/Slickdeals, shareware giveaways, Epic free games via RSSHub) with channel/category/price filters in the URL, expiry labels, and automatic hiding of expired deals, refreshed in the 10-minute hot cycle. An AI-money view (`?view=ai`) with four columns: new AI products (Product Hunt AI), replicable apps (Hugging Face trending, license labeled), open-source monetization projects (GitHub search), and daily intel (The Rundown / Ben's Bites / TLDR AI / QbitAI). Directories without official APIs (tool directories, freelance platforms, PromptBase) are manual entry cards only — not scraped.
- **Hot topics every 10 minutes (v0.13)**: a home-page hot strip plus a hot view (`?view=hot`) with a Top ranking and live stream. Heat score = recency (48h half-life, 40 pts) + source weight (0–15) + money relevance (0–30) + income-evidence tier (0–15), with per-platform caps. The lightweight collector `python -m earningrouter hot` pulls fast sources only within a strict time budget and keeps the previous hot list on failure; output is `docs/hot.json` (456,015 bytes in the 2026-12-14 snapshot). GitHub Actions workflow `.github/workflows/hot-update.yml` runs it every 10 minutes (`*/10 * * * *`); Actions cron is best-effort and may lag or skip — the page shows the actual `generatedAt` time.
- **Real project library (v0.7, home view)**: every card is a concrete project — author/account, platform, publish time, original post/video link, how-to steps extracted from the source (unknowns labeled unknown), revenue claims (author-stated, unverified), scam warnings, verification date. Thirteen platforms have real project cards (X / Telegram / YouTube / Xiaohongshu / Douyin / Bilibili / Zhihu / Weibo / Reddit / Jike / Hacker News / Product Hunt / GitHub), filterable by fine-grained category and platform. Opening a card shows a structured breakdown (what it is / business model, how the author did it step by step with sources, startup requirements, cost & revenue structure, timeline, pitfalls, first-week action checklist, related projects); insufficient source material is labeled as such, never invented.
- **Evidence tiers & income bands (v0.10)**: revenue evidence is graded verified / author-claimed / unverified (a Stripe mention or a screenshot does not count as verified); income-band filtering (zero / <$1k / $1k–10k / $10k+ / unknown) only parses unambiguous monthly figures — cumulative, burst-period, hourly, projected, or second-hand numbers go to "unknown". Growth-channel tags, author timelines, editor's notes with skepticism (one credible point + one doubtful point per card), a weekly Top 10, a failure/zero-revenue/retrospective zone, a user submission queue (reviewed before publishing; the static site never auto-publishes), and optional official X embeds (no third-party scripts by default).
- **Five data types, strictly separated**: real project library, platform entry points (official onboarding/monetization entrances, as guidance), real job postings (public APIs/RSS + ATS company feeds), web-wide signals, and reference patterns (clearly labeled, never passed off as real orders).
- **Personal profile matching (v0.2)**: fill in skills, region, budget, weekly hours, online/offline, and risk preference (stored locally only). Each opportunity gets a match score with a plain-language explanation, sortable by "best for me". No fake scores without a profile; the score is a heuristic ranking, not a hiring probability.
- **Comparison, action loop, payback calculator (v0.2)**: compare 2–3 opportunities side by side; check off starter steps; track favorites through interested → preparing → applied → in talks → dropped, with notes; estimate payback under conservative/neutral/optimistic scenarios from your own assumptions (not an income promise).
- **Scam checklist**: red flags (pay-to-start, deposits, pass-through transfers, guaranteed returns, verification-code requests) are shown in the starter guide and on every detail page.
- **Source status page**: every source's check status, coverage, failure reason, and next scheduled run are visible. Restricted sources (e.g., APIs returning 403) are labeled disabled — never bypassed.

## Who it's for

Individuals who want a systematic view of side hustles, freelancing, e-commerce, and content monetization, and who will verify eligibility and costs before acting. **Not for** anyone expecting a "guaranteed income" verdict: this project aggregates public information and labels risks; it does not guarantee hiring, orders, or any income, and platform marketing figures do not represent expected earnings.

## Quick start

**Just use the public site**: open https://xiyangsuna.github.io/EarningRouter/ — no install needed. Data refreshes hourly (the page and source view show the data generation time); there is no manual refresh button; personal data lives only in your browser.

**Local version** (live collection, manual refresh): since v0.6 the backend and collectors are Python (≥3.10, zero third-party dependencies); the frontend is React+TypeScript (Node.js ≥ 22.5 to build).

```bash
python -m earningrouter doctor     # self-check: tells you exactly what's missing
python -m earningrouter demo       # zero-config demo from the public snapshot, no collection
npm install && npm run build       # build the frontend into dist/ (first time)
python -m earningrouter serve      # local service http://127.0.0.1:5186/ (API + frontend + scheduled collection)
python -m earningrouter collect    # collect due sources once and print stats
python -m earningrouter build-data # generate public data docs/data.json etc. (failed sources keep old snapshot)
python -m unittest discover -s tests_py  # Python backend tests (fixed fixtures, no network)
```

The Node backend remains in `server/` and `scripts/` as a fallback (data formats and SQLite schema are compatible with the Python version):

```bash
npm install        # install dependencies
npm run check      # zero-dependency self-check
npm run demo       # self-check, then start dev mode
npm run dev        # dev mode: data service + Vite at http://127.0.0.1:5186/
npm run build      # type-check and build the frontend into dist/
npm start          # production local service (http://127.0.0.1:5186/, build first)
npm run sync       # run one due-source sync and print stats
npm run preview    # preview the build locally (127.0.0.1:4186)
npm run build:data # generate public data docs/data.json
npm run build:site # build the static app into docs/
npm run build:web  # both steps (what GitHub Actions runs hourly)
```

Public vs local: the public site refreshes hourly with excerpted job descriptions (full text at the original source); the local version supports manual refresh and full descriptions. The local service binds only to `127.0.0.1` (port overridable via `PORT`); do not expose it to a LAN or the internet without adding authentication. Health check: `GET /api/health`; source stats: `GET /api/sources`. On first start it collects public sources; with no network, real postings being empty is normal — platform entries and reference patterns remain browsable, and no fabricated data is ever substituted.

### Optional keys (needs_key)

Everything runs without keys; these unlock official data paths when configured via environment variables:

| Feature | Env vars | Without key |
|---|---|---|
| Price comparison — Taobao/Tmall affiliate API | `TAOBAO_APP_KEY` / `TAOBAO_APP_SECRET` / `TAOBAO_ADZONE_ID` | `needs_key`; covered indirectly via aggregators |
| Price comparison — JD Union API | `JD_UNION_APP_KEY` / `JD_UNION_APP_SECRET` / `JD_UNION_SITE_ID` | `needs_key`; known SKUs may refresh via the public p.3.cn price endpoint (best-effort) |
| Price comparison — Pinduoduo DDK API | `PDD_CLIENT_ID` / `PDD_CLIENT_SECRET` / `PDD_PID` | `needs_key`; covered indirectly via aggregators |
| Bilingual LLM summaries | `EARNINGROUTER_LLM_API_KEY` / `BASE_URL` / `MODEL` | Rule-based templates, labeled `method=rule` |
| Reddit / YouTube Data / X official APIs | `REDDIT_CLIENT_ID`+`SECRET`, `YOUTUBE_API_KEY`, `X_BEARER_TOKEN` | Skipped silently, old snapshot kept |
| RSSHub self-hosted routes | `RSSHUB_BASE_URL` | Skipped silently |
| GitHub Search rate limit | `GITHUB_TOKEN` | Lower unauthenticated quota |

Credentials are read from environment variables only; the repository contains no secrets.

## Tests

```bash
npm test               # frontend/data tests (111, measured 2026-12-14, all passing)
python -m unittest discover -s tests_py  # Python backend tests (236; 3 skip when optional deps are absent)
npm run test:e2e       # Playwright e2e against the static docs/ sub-path (CI-runnable; needs npx playwright install chromium)
npm run test:browser   # Playwright browser tests (needs a running service + one real collection; uses local Edge channel)
```

CI (`.github/workflows/ci.yml`) also enforces snapshot gates: size-limit volume budgets (gzip; config `scripts/.size-limit.json`), ajv JSON Schema validation (`scripts/snapshot.schema.json`, `scripts/hot.schema.json`), snapshot integrity checks, actionlint workflow linting, and Playwright static-site e2e using the official CI browser-cache integration. Borrowing decisions: [docs/borrowing.md](docs/borrowing.md).

## Repository layout (abridged)

```text
index.html            Vite entry page
src/                  React+TypeScript frontend (App, components, data/match/filters/…)
  i18n.ts             Chinese/English message catalog + language context (v0.17)
  priceCompare.ts     price-comparison client logic (v0.17)
earningrouter/        Python backend & collectors (zero third-party deps)
  cli.py              collect / build-data / serve / doctor / demo / hot
  price_compare.py    price normalization, landed price, scoring, monitoring (v0.17)
  price_sources.py    channel adapters: affiliate APIs, public search, aggregators (v0.17)
  hot.py              10-minute hot/discovery cycle, funnel & freshness ledger
  build_data.py       public snapshot generation incl. stats.quality
tests_py/             Python unit tests (unittest)
tests/                Node data/browser/e2e tests
.github/workflows/    GitHub Actions (single source of truth): ci.yml, update-site.yml, hot-update.yml
server/               Node backend (fallback)
scripts/              checks, snapshot schemas & gates, site build
docs/                 GitHub Pages output + reports
  data.json           hourly public first-screen index (795,550 bytes in the 2026-12-14 snapshot)
  hot.json            10-minute hot snapshot (456,015 bytes)
  price.json          price-comparison measured snapshot (9 channels, 3 products)
  data-quality.md     data quality report (definitions, measured values, pending backfills)
  borrowing.md        borrowing log (mature-open-source-first evaluations)
  source-decisions-price.md  price-comparison borrowing decisions & channel coverage
  i18n-coverage.md    i18n coverage report
README.en.md          this file
```

## Security & compliance design

- Outbound requests: https only, domain allowlist, private/reserved IPs rejected (including DNS resolution checks), redirect and response-size limits, timeouts.
- Collection honors robots.txt; on 401/403/429/login walls the source is marked restricted and cooled down — verification and rate limits are never bypassed.
- External HTML is reduced to plain text; the frontend never uses `dangerouslySetInnerHTML`; external links carry `rel="noopener noreferrer"`.
- The local service validates Host and refresh-request Origin/custom headers, and blocks private paths (`data/`, `server/`, `tests/`, `.env`, …).
- All SQL is parameterized; `.env*` and `data/` are git-ignored. Never commit secrets or personal data.
- No logged-in scraping: tools such as MediaCrawler/twscrape/JobSpy are deliberately not used; Chinese platforms are covered via curated posts, user imports, and keyword deep links.

## Known limitations

- Real job coverage is partial (public APIs/RSS with per-round caps; see the source status page) — this is not a complete job board.
- Platform entries read public metadata only; they do not imply you can currently apply or that orders exist.
- Region/eligibility labels are heuristic; always confirm against the platform's current official rules (tax, licensing, payout).
- For X / Xiaohongshu / Douyin / Bilibili / Zhihu there are no public content APIs, so coverage is curated directories + search deep links; YouTube/Telegram collect curated channels only. Opportunity trends are heuristics over this site's own data, not market research.
- Public-site data refreshes hourly with job descriptions excerpted to ~1,500 chars; salary conversion uses fixed reference rates and scam scoring is heuristic — neither is a definitive verdict.
- Price comparison: the three affiliate channels are `needs_key` until you configure your own affiliate keys; without them, coverage comes from public aggregators and some dimensions (sales, reviews, shop score) may have no data (shown per-dimension and down-weighted). Text-parsed discounts are "unverified" and excluded from the best-price pick. Prices are as of fetch time.
- The data quality report's funnel/freshness/`stats.quality` fields are implemented in code but not yet present in the current public snapshot (generated 2026-12-14 01:28–01:30 UTC); they backfill on the next integrated rerun and are marked as pending in the report.
- English UI covers the interface and bilingual summaries; curated Chinese content is shown with English fields/summaries where available, not full translations.

## Roadmap

- [ ] Evaluate more compliant public sources (verify terms & robots before integrating)
- [x] CI for data tests (GitHub Actions: `npm ci` + `npm test` + build)
- [x] Favorites import/export
- [x] v0.2: profile matching, comparison, action checklists & follow-up, shareable filter URLs/presets, payback calculator, freshness badges
- [x] v0.3: free public website (GitHub Pages full app + hourly data updates)
- [x] v0.17: price comparison with best landed price, global Chinese/English switch, data-quality & freshness reporting, first-screen performance & ranking calibration, CI snapshot gates (size-limit/ajv/actionlint/e2e)
- [x] Removed the unrelated `main.py` template file (2026-12-14, after grep confirmed no code references; the Python entry point is `python -m earningrouter`)

## Disclaimer

This project aggregates public information and risk notes; it is not investment, employment, or business advice. Before committing to any opportunity, verify the hiring/platform entity, contract, licensing, tax, and insurance yourself, and reject pay-to-start, deposit, and pass-through-transfer schemes.
