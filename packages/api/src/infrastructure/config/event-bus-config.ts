export interface EventBusModuleEntry {
  resolve: "@medusajs/medusa/event-bus-redis"
  options: {
    redisUrl: string
    jobOptions: {
      // Keep retries disabled until subscriber side effects have a proven
      // idempotency/deduplication contract.
      attempts: number
      removeOnComplete: { age: number; count: number }
      removeOnFail: { age: number; count: number }
    }
  }
}

export const parseEventsRedisUrl = (rawUrl: string): URL => {
  try {
    return new URL(rawUrl)
  } catch {
    throw new Error("EVENTS_REDIS_URL is not a valid URL.")
  }
}

/**
 * Resolves the Medusa Event Bus module configuration.
 * - Production fails closed when the dedicated authenticated Redis URL is missing.
 * - Development/test keeps Local Event Bus unless EVENTS_REDIS_URL is configured.
 * - One attempt avoids duplicate email side effects until subscribers are idempotent.
 * - Retention is bounded by both age and count; credentials never appear in errors.
 */
export function resolveEventBusModules(
  env: Record<string, string | undefined>
): EventBusModuleEntry[] {
  const isProduction = env.NODE_ENV === "production"
  const rawUrl = env.EVENTS_REDIS_URL?.trim() ?? ""

  if (!rawUrl) {
    if (isProduction) {
      throw new Error(
        "Production requires EVENTS_REDIS_URL for the Redis Event Bus; refusing silent Local Event Bus fallback."
      )
    }
    return []
  }

  const parsed = parseEventsRedisUrl(rawUrl)

  if (parsed.protocol !== "redis:" && parsed.protocol !== "rediss:") {
    throw new Error("EVENTS_REDIS_URL must use redis:// or rediss:// protocol.")
  }
  if (!parsed.hostname) {
    throw new Error("EVENTS_REDIS_URL must include a Redis hostname.")
  }
  if (isProduction && (parsed.username !== "medusa_events" || !parsed.password)) {
    throw new Error(
      "Production EVENTS_REDIS_URL must use the authenticated medusa_events ACL account."
    )
  }

  return [
    {
      resolve: "@medusajs/medusa/event-bus-redis",
      options: {
        redisUrl: rawUrl,
        jobOptions: {
          // Auth email subscribers currently have external side effects that
          // are not proven idempotent. Keep one attempt until that is fixed.
          // Medusa 2.22.3 logs/returns subscriber errors on the final attempt;
          // it does not necessarily put them in BullMQ's failed-job set.
          // Retain completed jobs for investigation as well as failed jobs.
          attempts: 1,
          removeOnComplete: { age: 24 * 60 * 60, count: 1000 },
          removeOnFail: { age: 7 * 24 * 60 * 60, count: 1000 },
        },
      },
    },
  ]
}
