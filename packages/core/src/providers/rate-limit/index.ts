/**
 * Rate limiters for transports that enforce the routes' limits themselves
 * (Hono). Better Auth hosts use Better Auth's own limiter instead.
 *
 * @experimental
 */

import type { RateLimitPort } from '../../ports'

export type { RateLimitHit, RateLimitPort } from '../../ports'

const MAX_KEYS = 10_000

/**
 * A fixed-window counter in memory, for development and tests. Each Worker
 * isolate or server process has its own, so it does not limit a fleet.
 * It holds at most 10,000 keys; past that the oldest window is dropped, so a
 * client that rotates addresses can reset another client's live counter.
 *
 * @experimental
 */
export function memoryRateLimit(options: { now?: () => number } = {}): RateLimitPort {
  const now = options.now ?? Date.now
  const windows = new Map<string, { count: number; resetAt: number }>()
  return {
    id: 'memory',
    async check({ key, window, max }) {
      const at = now()
      let entry = windows.get(key)
      if (!entry || entry.resetAt <= at) {
        // Re-inserting keeps the map in age order, so the first key is the oldest window.
        windows.delete(key)
        if (windows.size >= MAX_KEYS) windows.delete(windows.keys().next().value!)
        entry = { count: 0, resetAt: at + window * 1000 }
        windows.set(key, entry)
      }
      entry.count += 1
      return {
        allowed: entry.count <= max,
        remaining: Math.max(0, max - entry.count),
        resetAt: entry.resetAt,
      }
    },
  }
}

function routeKeyOf(key: string) {
  const cut = key.indexOf(':')
  return cut < 0 ? key : key.slice(0, cut)
}

/** The Cloudflare Workers Rate Limiting binding, as declared in wrangler config. @experimental */
export type CloudflareRateLimitBinding = {
  limit(input: { key: string }): Promise<{ success: boolean }>
}

/**
 * A Cloudflare Workers Rate Limiting binding. The binding fixes its own limit
 * and period in wrangler config, so a route's `max` and `window` do not reach
 * it: pass a function that returns a binding per route key (`waitlist-join`,
 * `waitlist-status`, ...), or one binding for all. `Retry-After` uses `period`,
 * the binding's period in seconds (10 or 60). Without it, it falls back to the
 * route's `window`, which overstates the wait when the window is longer than
 * the binding's period: pass `period`.
 *
 * @experimental
 */
export function cloudflareRateLimit(
  binding: CloudflareRateLimitBinding | ((routeKey: string) => CloudflareRateLimitBinding),
  options: { period?: number } = {},
): RateLimitPort {
  return {
    id: 'cloudflare',
    async check({ key, window }) {
      const target =
        // The key is `<route key>:<client address>`; route keys have no colon, IPv6 addresses do.
        typeof binding === 'function' ? binding(routeKeyOf(key)) : binding
      const { success } = await target.limit({ key })
      // The binding reports no counts; the reset is at most one period away.
      const period = options.period ?? window
      return { allowed: success, remaining: success ? 1 : 0, resetAt: Date.now() + period * 1000 }
    },
  }
}
