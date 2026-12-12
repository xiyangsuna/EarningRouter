// Health payload builder (pure, unit-testable). Never includes item contents
// or personal data — only service/source status counts.
export function healthPayload(snapshot, scheduler = {}, now = new Date()) {
  const sources = snapshot?.sources ?? []
  return {
    status: 'ok',
    service: 'earningrouter',
    time: now.toISOString(),
    stats: snapshot?.stats ?? { jobs: 0, platforms: 0, connectedFeeds: 0, checkedPlatforms: 0 },
    sources: {
      total: sources.length,
      ready: sources.filter(s => s.status === 'ready').length,
      limitedOrError: sources.filter(s => ['limited', 'error', 'restricted', 'blocked'].includes(s.status)).length,
      disabled: sources.filter(s => s.disabled || s.status === 'disabled').length,
    },
    scheduler: { running: Boolean(scheduler.running), lastTick: scheduler.lastTick ?? null },
    note: '机会信息为公开来源聚合，非收益承诺；投入前请核验资格与风险。',
  }
}
