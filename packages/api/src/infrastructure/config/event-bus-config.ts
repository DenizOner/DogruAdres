export interface EventBusModuleEntry {
  resolve: "@medusajs/medusa/event-bus-redis"
  options: {
    redisUrl: string
    jobOptions: {
      attempts: number
      removeOnComplete: number
      removeOnFail: { age: number }
    }
  }
}

/**
 * Resolves the Medusa Event Bus module configuration.
 * - Production fails closed when EVENTS_REDIS_URL is missing (no silent Local Event Bus fallback).
 * - Development/test keeps Local Event Bus unless EVENTS_REDIS_URL is explicitly configured.
 * - Never logs or embeds Redis credentials in thrown errors.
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

  let parsed: URL
  try {
    parsed = new URL(rawUrl)
  } catch {
    throw new Error("EVENTS_REDIS_URL is not a valid URL.")
  }

  if (parsed.protocol !== "redis:" && parsed.protocol !== "rediss:") {
    throw new Error("EVENTS_REDIS_URL must use redis:// or rediss:// protocol.")
  }

  return [
    {
      resolve: "@medusajs/medusa/event-bus-redis",
      options: {
        redisUrl: rawUrl,
        jobOptions: {
          attempts: 3,
          removeOnComplete: 1000,
          removeOnFail: { age: 7 * 24 * 60 * 60 },
        },
      },
    },
  ]
}
