import { DatabaseSync } from 'node:sqlite'
import { contentHash, platformItem } from './connectors.mjs'
import { dedupeJobs, enrichItem, sourceHealth } from './enrich.mjs'

export const ARCHIVED_LIMIT = 300

export class Store {
  constructor(filename, definitions, platforms = []) {
    this.db = new DatabaseSync(filename)
    this.db.exec(`PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;
      CREATE TABLE IF NOT EXISTS sources (id TEXT PRIMARY KEY, definition TEXT NOT NULL, state TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS items (id TEXT PRIMARY KEY, source_id TEXT NOT NULL, document TEXT NOT NULL, hash TEXT NOT NULL, first_seen TEXT NOT NULL, fetched_at TEXT, changed_at TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1);
      CREATE INDEX IF NOT EXISTS items_source ON items(source_id);
      CREATE TABLE IF NOT EXISTS runs (id INTEGER PRIMARY KEY AUTOINCREMENT, source_id TEXT NOT NULL, started_at TEXT NOT NULL, finished_at TEXT NOT NULL, status TEXT NOT NULL, count INTEGER NOT NULL, message TEXT);`)
    const insertSource = this.db.prepare('INSERT INTO sources VALUES (?, ?, ?) ON CONFLICT(id) DO UPDATE SET definition=excluded.definition')
    for (const source of definitions) insertSource.run(source.id, JSON.stringify(source), JSON.stringify({ status: source.disabled ? 'disabled' : 'pending', error: source.reason || null, lastAttempt: null, lastSuccess: null, nextRun: source.disabled ? null : new Date(0).toISOString(), count: 0, complete: false, cache: {} }))
    const now = new Date().toISOString()
    const seed = this.db.prepare('INSERT INTO items VALUES (?, ?, ?, ?, ?, ?, ?, 1) ON CONFLICT(id) DO NOTHING')
    for (const platform of platforms) {
      const item = platformItem(platform)
      seed.run(item.id, item.sourceId, JSON.stringify(item), contentHash(item), now, null, now)
    }
  }
  source(id) {
    const row = this.db.prepare('SELECT * FROM sources WHERE id=?').get(id)
    return row ? { ...JSON.parse(row.definition), ...JSON.parse(row.state) } : null
  }
  sources() { return this.db.prepare('SELECT * FROM sources').all().map(row => ({ ...JSON.parse(row.definition), ...JSON.parse(row.state) })) }
  setState(id, change) {
    const row = this.db.prepare('SELECT state FROM sources WHERE id=?').get(id)
    this.db.prepare('UPDATE sources SET state=? WHERE id=?').run(JSON.stringify({ ...JSON.parse(row.state), ...change }), id)
  }
  start(id, now) { this.setState(id, { status: 'running', lastAttempt: now, error: null }) }
  succeed(source, result, now) {
    this.db.exec('BEGIN IMMEDIATE')
    try {
      if (result.metadata) {
        const row = this.db.prepare('SELECT document FROM items WHERE id=?').get(source.id)
        const item = JSON.parse(row.document)
        result.items = [{ ...item, metadata: result.metadata }]
      }
      if (!result.notModified) {
        const upsert = this.db.prepare(`INSERT INTO items VALUES (?, ?, ?, ?, ?, ?, ?, 1)
          ON CONFLICT(id) DO UPDATE SET document=excluded.document, fetched_at=excluded.fetched_at,
          changed_at=CASE WHEN items.hash<>excluded.hash THEN excluded.changed_at ELSE items.changed_at END,
          hash=excluded.hash, active=1`)
        if (result.complete && source.kind !== 'platform') this.db.prepare('UPDATE items SET active=0 WHERE source_id=?').run(source.id)
        for (const item of result.items || []) upsert.run(item.id, source.id, JSON.stringify(item), contentHash(item), now, now, now)
      } else this.db.prepare('UPDATE items SET fetched_at=? WHERE source_id=?').run(now, source.id)
      const count = this.db.prepare('SELECT COUNT(*) AS count FROM items WHERE source_id=? AND active=1').get(source.id).count
      this.setState(source.id, { status: 'ready', lastSuccess: now, error: null, nextRun: new Date(Date.parse(now) + source.intervalMs).toISOString(), count, complete: Boolean(result.complete || result.notModified), totalAvailable: result.totalAvailable ?? null, cache: result.cache || source.cache || {} })
      this.log(source.id, source.lastAttempt || now, now, 'ready', count, null)
      this.db.exec('COMMIT')
    } catch (error) { this.db.exec('ROLLBACK'); throw error }
  }
  fail(source, error, now) {
    const next = Math.max(Date.parse(now) + source.intervalMs, error.retryAfter || 0)
    this.setState(source.id, { status: error.status || 'error', error: String(error.message).slice(0, 400), nextRun: new Date(next).toISOString() })
    this.log(source.id, source.lastAttempt || now, now, error.status || 'error', source.count || 0, String(error.message).slice(0, 400))
  }
  log(id, start, finish, status, count, message) {
    this.db.prepare('INSERT INTO runs(source_id,started_at,finished_at,status,count,message) VALUES (?,?,?,?,?,?)').run(id, start, finish, status, count, message)
    this.db.exec('DELETE FROM runs WHERE id NOT IN (SELECT id FROM runs ORDER BY id DESC LIMIT 500)')
  }
  recover() {
    for (const source of this.sources()) if (source.status === 'running') this.setState(source.id, { status: 'pending', error: '上次采集中断，等待重新检查。' })
  }
  snapshot(now = Date.now()) {
    const states = new Map(this.sources().map(source => [source.id, source]))
    const items = this.db.prepare('SELECT * FROM items').all().map(row => {
      const item = JSON.parse(row.document)
      const source = states.get(row.source_id)
      const expired = item.expiresAt && Date.parse(item.expiresAt) <= now
      const stale = Boolean(source.lastSuccess && (source.status !== 'ready' && source.status !== 'running' || Date.parse(source.lastSuccess) + source.intervalMs * 2 < now))
      return { ...item, firstSeen: row.first_seen, fetchedAt: row.fetched_at, changedAt: row.changed_at,
        availability: expired || !row.active ? 'expired' : stale ? 'stale' : item.kind === 'platform' ? 'entry' : 'listed', sourceStatus: source.status,
      }
    })
    // Enrich on snapshot so items collected before v0.4 (or seeded from an
    // older public snapshot) gain skills/salaryNorm/riskAssessment too.
    const enriched = items.map(item => enrichItem(item))
    const sources = [...states.values()].map(source => {
      const withCount = { ...source, count: enriched.filter(item => item.sourceId === source.id && item.availability !== 'expired' && (item.kind !== 'platform' || item.fetchedAt)).length }
      return { ...withCount, health: sourceHealth(withCount, now) }
    })
    const byUrl = new Map()
    const archiveAll = []
    for (const item of enriched) {
      if (item.availability === 'expired') { archiveAll.push(item); continue }
      const key = item.kind === 'job' ? item.source.url : item.id
      const prior = byUrl.get(key)
      if (!prior || String(item.fetchedAt || '') > String(prior.fetchedAt || '')) byUrl.set(key, item)
    }
    // Cross-source dedupe: same company + title on several boards merges
    // into one card that keeps every source link (alsoSources).
    const { items: dedupedItems, removed: dedupedRemoved } = dedupeJobs([...byUrl.values()])
    // Archive policy: expired/down jobs leave the main list immediately and
    // only the most recent ARCHIVED_LIMIT are kept for look-back.
    const archive = archiveAll
      .sort((a, b) => String(b.changedAt || '').localeCompare(String(a.changedAt || '')))
      .slice(0, ARCHIVED_LIMIT)
    const feedSources = sources.filter(source => source.kind === 'jobs')
    return {
      items: dedupedItems, archived: archive, sources,
      runs: this.db.prepare('SELECT source_id AS sourceId, finished_at AS finishedAt, status, count, message FROM runs ORDER BY id DESC LIMIT 25').all(),
      generatedAt: new Date(now).toISOString(),
      stats: {
        jobs: dedupedItems.filter(item => item.kind === 'job').length,
        signals: dedupedItems.filter(item => item.kind === 'signal').length,
        platforms: enriched.filter(item => item.kind === 'platform').length,
        connectedFeeds: feedSources.filter(source => source.lastSuccess).length,
        feedTotal: feedSources.filter(source => !source.disabled).length,
        checkedPlatforms: sources.filter(source => source.kind === 'platform' && source.lastSuccess).length,
        dedupedRemoved,
        archivedTotal: archiveAll.length,
      },
    }
  }
  close() { this.db.close() }
}
