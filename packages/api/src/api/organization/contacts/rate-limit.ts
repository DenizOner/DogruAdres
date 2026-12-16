/**
 * F4 (#770): bounded fixed-window rate limiting for Rehber read/import
 * routes. Keyed per organization + person, in-process (single API
 * instance deployment); complements the didactic cost bounds already in
 * listContactsPage (limit clamp 100, bounded search resolution) and the
 * import byte/row caps. Exceeding the window fails closed with 429
 * before any organization data is read or written.
 */
const buckets = new Map<string, { minute: number; count: number }>()

export function contactsRateAllow(key: string, limitPerMinute: number, now: number = Date.now()): boolean {
  const minute = Math.floor(now / 60000)
  if (buckets.size > 10000) {
    for (const [k, v] of buckets) {
      if (v.minute !== minute) buckets.delete(k)
    }
  }
  const current = buckets.get(key)
  if (!current || current.minute !== minute) {
    buckets.set(key, { minute, count: 1 })
    return true
  }
  current.count += 1
  return current.count <= limitPerMinute
}

export function resetContactsRateLimitForTests(): void {
  buckets.clear()
}
