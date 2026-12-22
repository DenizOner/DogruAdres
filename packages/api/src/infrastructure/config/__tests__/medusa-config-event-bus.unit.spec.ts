import { resolveEventBusModules } from "../event-bus-config"

const originalEnv = { ...process.env }

function resetRelevantEnvironment() {
  for (const key of [
    "NODE_ENV",
    "EVENTS_REDIS_URL",
    "MERCUR_TELEMETRY_FORCE_ENABLED",
    "DOGRUADRES_IDENTITY_ENABLED",
    "DOGRUADRES_B22_PG_LOCK_TEST",
    "DOGRUADRES_B22_REDIS_LOCK_TEST",
    "DOGRUADRES_B22_REDIS_WORKFLOW_MIGRATION",
    "B22_REDIS_PROBE_MODE",
    "B22_REDIS_PROBE_KEY",
    "B22_REDIS_NATIVE_CART_ID",
    "LOCKING_REDIS_URL",
    "DATABASE_URL",
    "GITHUB_EVENT_NAME",
    "B22_UI_DISPATCH_SCOPE",
    "PG_MFA_TEST_SCOPE",
    "PG_MFA_TEST_SENTINEL",
  ]) {
    if (originalEnv[key] === undefined) {
      delete process.env[key]
    } else {
      process.env[key] = originalEnv[key]
    }
  }
}

jest.mock("@medusajs/framework/utils", () => ({
  loadEnv: jest.fn(),
}))

jest.mock("@mercurjs/core", () => ({
  withMercur: jest.fn((config) => config),
}))

jest.mock("../production-secrets", () => ({
  resolveHttpSecrets: jest.fn(() => ({
    jwtSecret: "test-jwt-secret",
    cookieSecret: "test-cookie-secret",
  })),
}))

jest.mock("../ingress-config", () => ({
  ingressConfig: jest.fn(),
}))

describe("Medusa Redis Event Bus configuration", () => {
  beforeEach(() => {
    resetRelevantEnvironment()
    jest.resetModules()
    process.env.MERCUR_TELEMETRY_FORCE_ENABLED = "false"
    process.env.DOGRUADRES_IDENTITY_ENABLED = "false"
  })

  afterAll(() => {
    resetRelevantEnvironment()
  })

  it("keeps Local Event Bus in non-production when no event Redis URL is configured", () => {
    process.env.NODE_ENV = "test"
    delete process.env.EVENTS_REDIS_URL

    const config = require("../../../../medusa-config")
    expect(
      config.modules.some(
        (module: { resolve?: string }) =>
          module.resolve === "@medusajs/medusa/event-bus-redis"
      )
    ).toBe(false)
  })

  it("fails closed while loading production Medusa configuration without EVENTS_REDIS_URL", () => {
    process.env.NODE_ENV = "production"
    delete process.env.EVENTS_REDIS_URL

    expect(() => require("../../../../medusa-config")).toThrow(
      /requires EVENTS_REDIS_URL.*refusing silent Local Event Bus fallback/
    )
  })

  it("wires the authenticated Redis Event Bus into the actual production Medusa module list", () => {
    process.env.NODE_ENV = "production"
    process.env.EVENTS_REDIS_URL =
      "redis://medusa_events:test-password@127.0.0.1:6379"

    const config = require("../../../../medusa-config")
    const eventModule = config.modules.find(
      (module: { resolve?: string }) =>
        module.resolve === "@medusajs/medusa/event-bus-redis"
    )

    expect(eventModule).toBeDefined()
    expect(eventModule.options.redisUrl).toBe(process.env.EVENTS_REDIS_URL)
    expect(eventModule.options.jobOptions.attempts).toBe(1)
    expect(eventModule.options.jobOptions.removeOnComplete).toEqual({
      age: 86400,
      count: 1000,
    })
    expect(eventModule.options.jobOptions.removeOnFail).toEqual({
      age: 604800,
      count: 1000,
    })
  })

  it("rejects malformed, unsupported and hostless Redis URLs", () => {
    expect(() =>
      resolveEventBusModules({
        NODE_ENV: "development",
        EVENTS_REDIS_URL: "redis://user:secret@[invalid",
      })
    ).toThrow("EVENTS_REDIS_URL is not a valid URL.")

    expect(() =>
      resolveEventBusModules({
        NODE_ENV: "development",
        EVENTS_REDIS_URL: "http://user:secret@example.test",
      })
    ).toThrow("EVENTS_REDIS_URL must use redis:// or rediss:// protocol.")

    expect(() =>
      resolveEventBusModules({
        NODE_ENV: "development",
        EVENTS_REDIS_URL: "redis:///path",
      })
    ).toThrow("EVENTS_REDIS_URL must include a Redis hostname.")
  })

  it("requires the dedicated authenticated ACL identity in production", () => {
    expect(() =>
      resolveEventBusModules({
        NODE_ENV: "production",
        EVENTS_REDIS_URL: "redis://127.0.0.1:6379",
      })
    ).toThrow(/authenticated medusa_events ACL account/)

    expect(() =>
      resolveEventBusModules({
        NODE_ENV: "production",
        EVENTS_REDIS_URL: "redis://other:secret@127.0.0.1:6379",
      })
    ).toThrow(/authenticated medusa_events ACL account/)

    expect(() =>
      resolveEventBusModules({
        NODE_ENV: "production",
        EVENTS_REDIS_URL: "redis://medusa_events@127.0.0.1:6379",
      })
    ).toThrow(/authenticated medusa_events ACL account/)
  })
})
