import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import test from "node:test"

// Node 24 strips this helper's erasable TypeScript syntax and imports the real
// implementation. These are behavior tests, not regex checks of source text.
const { resolveEventBusModules } = await import(
  "../../packages/api/src/infrastructure/config/event-bus-config.ts"
)
const envTemplate = readFileSync(
  new URL("../../packages/api/.env.template", import.meta.url),
  "utf8"
)
const medusaConfig = readFileSync(
  new URL("../../packages/api/medusa-config.ts", import.meta.url),
  "utf8"
)

function captureThrow(fn, expectedMessage) {
  let caught
  try {
    fn()
  } catch (error) {
    caught = error
  }
  assert.ok(caught instanceof Error, "expected function to throw an Error")
  assert.match(caught.message, expectedMessage)
  return caught.message
}

test("development and test retain Local Event Bus when no URL is configured", () => {
  assert.deepEqual(resolveEventBusModules({ NODE_ENV: "development" }), [])
  assert.deepEqual(resolveEventBusModules({ NODE_ENV: "test" }), [])
})

test("production fails closed when EVENTS_REDIS_URL is absent", () => {
  assert.throws(
    () => resolveEventBusModules({ NODE_ENV: "production" }),
    /requires EVENTS_REDIS_URL.*refusing silent Local Event Bus fallback/
  )
})

test("production requires the dedicated authenticated medusa_events ACL account", () => {
  assert.throws(
    () => resolveEventBusModules({
      NODE_ENV: "production",
      EVENTS_REDIS_URL: "redis://127.0.0.1:6379",
    }),
    /authenticated medusa_events ACL account/
  )
  assert.throws(
    () => resolveEventBusModules({
      NODE_ENV: "production",
      EVENTS_REDIS_URL: "redis://other_user:secret@127.0.0.1:6379",
    }),
    /authenticated medusa_events ACL account/
  )
})

test("valid production configuration selects Redis Event Bus with bounded retention", () => {
  const url = "redis://medusa_events:secret-value@127.0.0.1:6379"
  assert.deepEqual(resolveEventBusModules({
    NODE_ENV: "production",
    EVENTS_REDIS_URL: "  " + url + "  ",
  }), [{
    resolve: "@medusajs/medusa/event-bus-redis",
    options: {
      redisUrl: url,
      jobOptions: {
        attempts: 1,
        removeOnComplete: { age: 86400, count: 1000 },
        removeOnFail: { age: 604800, count: 1000 },
      },
    },
  }])
})

test("development may use explicit redis:// or rediss:// URLs", () => {
  for (const protocol of ["redis", "rediss"]) {
    const url = protocol + "://localhost:6379"
    assert.equal(
      resolveEventBusModules({
        NODE_ENV: "development",
        EVENTS_REDIS_URL: url,
      })[0].options.redisUrl,
      url
    )
  }
})

test("malformed, unsupported, and hostless URLs fail without exposing credentials", () => {
  const malformed = captureThrow(
    () => resolveEventBusModules({
      NODE_ENV: "development",
      EVENTS_REDIS_URL: "redis://user:top-secret@[invalid",
    }),
    /not a valid URL/
  )
  assert.doesNotMatch(malformed, /top-secret/)

  const unsupported = captureThrow(
    () => resolveEventBusModules({
      NODE_ENV: "development",
      EVENTS_REDIS_URL: "http://user:top-secret@example.test",
    }),
    /must use redis:\/\/ or rediss:\/\//
  )
  assert.doesNotMatch(unsupported, /top-secret/)

  assert.throws(
    () => resolveEventBusModules({
      NODE_ENV: "development",
      EVENTS_REDIS_URL: "redis:///path",
    }),
    /must include a Redis hostname/
  )
})

test("Medusa loads environment values before wiring the Redis Event Bus module", () => {
  const loadEnvAt = medusaConfig.indexOf("loadEnv(")
  const resolverAt = medusaConfig.indexOf("...resolveEventBusModules(process.env)")
  assert.ok(loadEnvAt >= 0 && resolverAt > loadEnvAt)
  assert.match(
    envTemplate,
    /^# EVENTS_REDIS_URL=redis:\/\/medusa_events:REPLACE_WITH_PASSWORD@127\.0\.0\.1:6379$/m
  )
})
