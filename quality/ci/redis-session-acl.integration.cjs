const assert = require("node:assert/strict")
const Redis = require("ioredis")
const session = require("express-session")
const createRedisStore = require("connect-redis")

async function callbackCall(store, method, ...args) {
  return new Promise((resolve, reject) => {
    store[method](...args, (error, value) => {
      if (error) reject(error)
      else resolve(value)
    })
  })
}

async function main() {
  const url = process.env.REDIS_SESSION_TEST_URL
  assert.ok(url, "REDIS_SESSION_TEST_URL is required")

  const client = new Redis(url, {
    lazyConnect: true,
    enableReadyCheck: false,
    maxRetriesPerRequest: 1,
  })
  // Suppress client error events; failures are surfaced through awaited calls
  // and the assertion messages below, without printing a credential-bearing URL.
  let lastClientError = null
  client.on("error", (error) => {
    // Keep only sanitized error metadata; never serialize options or the URL.
    lastClientError = {
      name: error?.name ?? null,
      code: error?.code ?? null,
      command: error?.command?.name ?? null,
      message: error?.message ?? "Redis client error",
    }
  })

  try {
    await client.connect()
    const RedisStore = createRedisStore(session)
    const store = new RedisStore({
      client,
      prefix: "sess:",
      ttl: 60,
      disableTouch: false,
    })
    const fixtureSession = {
      cookie: { expires: new Date(Date.now() + 60_000) },
      fixture: "least-privilege-session-store",
    }

    await callbackCall(store, "set", "ci-session", fixtureSession)
    const loaded = await callbackCall(store, "get", "ci-session")
    assert.equal(loaded.fixture, fixtureSession.fixture, "GET must read the session key")
    await callbackCall(store, "touch", "ci-session", fixtureSession)
    await callbackCall(store, "destroy", "ci-session")
    assert.equal(await callbackCall(store, "get", "ci-session"), undefined)

    await assert.rejects(
      client.ping(),
      /NOPERM/,
      "the application session identity must not have PING permission"
    )
    await assert.rejects(
      client.get("other-application:key"),
      /NOPERM/,
      "the session identity must not read keys outside sess:*"
    )
    await assert.rejects(
      client.scan("0", "MATCH", "sess:*", "COUNT", "10"),
      /NOPERM/,
      "the runtime session identity must not have session enumeration permissions"
    )

    process.stdout.write("PASS: connect-redis 5.2.0 / ioredis 5.11.1 session GET/SET EX/EXPIRE/DEL work under sess:* ACL; PING, SCAN and out-of-prefix keys are denied.\n")
  } finally {
    client.disconnect()
  }
}

main().catch((error) => {
  process.stderr.write(`FAIL: isolated Redis session ACL contract: ${error?.message ?? "unknown error"}\n`)
  process.exitCode = 1
})
