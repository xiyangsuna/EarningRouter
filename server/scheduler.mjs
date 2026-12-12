import { collectJobs, collectPlatform } from './connectors.mjs'
import { collectSignals } from './signals.mjs'

export class Scheduler {
  constructor(store, platforms, { collectFeed = (source) => source.kind === 'signals' ? collectSignals(source) : collectJobs(source), collectEntry = collectPlatform, clock = () => Date.now() } = {}) {
    this.store = store; this.platforms = new Map(platforms.map(item => [item.id, item]))
    this.collectFeed = collectFeed; this.collectEntry = collectEntry; this.clock = clock
    this.running = new Map(); this.stopped = false; this.lastTick = null
  }
  async run(id) {
    if (this.stopped || this.running.has(id)) return false
    const source = this.store.source(id)
    if (!source || source.disabled || (source.nextRun && Date.parse(source.nextRun) > this.clock())) return false
    const now = new Date(this.clock()).toISOString()
    this.store.start(id, now)
    const task = (async () => {
      try {
        const result = source.kind === 'platform' ? await this.collectEntry(this.platforms.get(id), source.cache) : await this.collectFeed(source)
        this.store.succeed({ ...source, lastAttempt: now }, result, new Date(this.clock()).toISOString())
      } catch (error) { this.store.fail({ ...source, lastAttempt: now }, error, new Date(this.clock()).toISOString()) }
    })()
    this.running.set(id, task)
    await task
    this.running.delete(id)
    return true
  }
  async tick() {
    if (this.stopped || this.ticking) return
    this.ticking = true; this.lastTick = new Date(this.clock()).toISOString()
    try {
      const sources = this.store.sources().filter(source => !source.disabled && !this.running.has(source.id) && (!source.nextRun || Date.parse(source.nextRun) <= this.clock()))
      const queue = sources.filter(source => source.kind !== 'platform').concat(sources.filter(source => source.kind === 'platform'))
      for (const source of queue) { if (this.stopped) break; await this.run(source.id) }
    } finally { this.ticking = false }
  }
  start() { this.store.recover(); void this.tick(); this.timer = setInterval(() => void this.tick(), 60000) }
  async stop() { this.stopped = true; clearInterval(this.timer); await Promise.all(this.running.values()) }
}
