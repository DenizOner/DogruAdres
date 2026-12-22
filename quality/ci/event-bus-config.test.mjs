import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import test from "node:test"

const source = readFileSync(
  new URL("../../packages/api/src/infrastructure/config/event-bus-config.ts", import.meta.url),
  "utf8"
)
const envTemplate = readFileSync(
  new URL("../../packages/api/.env.template", import.meta.url),
  "utf8"
)
const medusaConfig = readFileSync(
  new URL("../../packages/api/medusa-config.ts", import.meta.url),
  "utf8"
)

test("event-bus-config selects @medusajs/medusa/event-bus-redis with retry and retention", () => {
  assert.match(source, /@medusajs\/medusa\/event-bus-redis/)
  assert.match(source, /attempts:\s*3/)
  assert.match(source, /removeOnComplete:\s*1000/)
  assert.match(source, /removeOnFail:\s*\{\s*age:\s*7\s*\*\s*24\s*\*\s*60\s*\*\s*60\s*\}/)
})

test("event-bus-config fails closed in production when EVENTS_REDIS_URL is missing", () => {
  assert.match(source, /env\.NODE_ENV === "production"/)
  assert.match(source, /refusing silent Local Event Bus fallback/)
})

test("medusa-config wires resolveEventBusModules and .env.template documents placeholder", () => {
  assert.match(medusaConfig, /resolveEventBusModules/)
  assert.match(envTemplate, /EVENTS_REDIS_URL=/)
})
