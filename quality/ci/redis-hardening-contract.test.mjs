import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import test from "node:test"

const config = readFileSync(new URL("../../infra/redis/redis.hardened.conf.template", import.meta.url), "utf8")
const acl = readFileSync(new URL("../../infra/redis/users.acl.template", import.meta.url), "utf8")
const runbook = readFileSync(new URL("../../docs/operations/redis-host-hardening.md", import.meta.url), "utf8")
const workflow = readFileSync(new URL("../../.github/workflows/redis-acl-template-integration.yml", import.meta.url), "utf8")

test("Redis container listener and Docker host publication are distinct boundaries", () => {
  assert.match(config, /^bind 0\.0\.0\.0$/m)
  assert.match(config, /^protected-mode yes$/m)
  assert.match(runbook, /127\.0\.0\.1:6379:6379/)
  assert.match(runbook, /container-loopback/)
  assert.doesNotMatch(config, /^bind 127\.0\.0\.1/m)
})

test("ACL defaults to deny-all and grants no wildcard commands, keys, or channels", () => {
  assert.match(acl, /^user default off resetkeys resetchannels -@all$/m)
  assert.equal(
    acl.split(/\r?\n/).find((line) => line.startsWith("user medusa_session ")),
    "user medusa_session on >REPLACE_WITH_STRONG_SESSION_PASSWORD resetkeys resetchannels -@all +get +set +expire +del +client|setinfo ~sess:*"
  )
  const eventUser = acl.split(/\r?\n/).find((line) => line.startsWith("user medusa_events "))
  assert.ok(eventUser, "medusa_events ACL directive must exist")
  for (const permission of [
    "+client|setname", "+client|setinfo", "+script|load", "+evalsha", "+eval",
    "+xadd", "+xtrim", "+unlink", "+rpoplpush", "+brpoplpush", "+bzpopmin", "+lpush", "+rpush",
    "+hgetall", "+hincrby", "+zadd", "+zpopmin", "+zrevrangebyscore",
    "~RedisEventBusService:events-queue:*", "~staging:*"
  ]) assert.ok(eventUser.includes(permission), `Event Bus ACL missing tested permission ${permission}`)
  assert.doesNotMatch(eventUser, /\+@all|~\*|&\*/)
  const activeRules = acl
    .split(/\r?\n/)
    .filter((line) => /^\s*user\s/.test(line))
    .join("\n")
  assert.doesNotMatch(activeRules, /\+@all|~\*|&\*/)
  assert.ok(
    acl.split(/\r?\n/).filter(Boolean).every((line) => /^\s*user\s/.test(line)),
    "Redis ACL file must contain only user directives; Redis 7.4 rejects comment/blank lines."
  )
  assert.match(runbook, /zero command\/key\/channel permissions/)
  assert.match(runbook, /smallest allowlist/)
})


test("Medusa session user has only the exact tested connect-redis runtime permissions", () => {
  assert.ok(
    acl.includes("user medusa_session on >REPLACE_WITH_STRONG_SESSION_PASSWORD resetkeys resetchannels -@all +get +set +expire +del +client|setinfo ~sess:*")
  )
  assert.ok(workflow.includes("ioredis@5.11.1 connect-redis@5.2.0 express-session@1.19.0"))
  assert.ok(workflow.includes("redis-session-acl.integration.cjs"))
  assert.match(readFileSync(new URL("./redis-session-acl.integration.cjs", import.meta.url), "utf8"), /store, "set"/)
})

test("Redis healthcheck identity is restricted to PING", () => {
  assert.match(acl, /^user redis_health on >REPLACE_WITH_STRONG_HEALTH_PASSWORD resetkeys resetchannels -@all \+ping$/m)
  assert.match(workflow, /--health-cmd/)
  assert.match(workflow, /--health-interval 5s/)
  assert.match(workflow, /health_state/)
  assert.match(workflow, /redis-health-password:ro/)
  assert.match(workflow, /redis-cli --user redis_health --raw PING/)
  assert.match(workflow, /redis_health must not read application data/)
})

test("memory limit remains an explicit deployment blocker until measured", () => {
  assert.match(config, /^# maxmemory <measured-limit-e\.g\.-2gb>$/m)
  assert.match(runbook, /Do not activate this template until/)
  assert.match(runbook, /noeviction.*does not bound memory/)
})


test("isolated Redis integration uses a dedicated network and does not use the shared default bridge", () => {
  const workflow = readFileSync(
    new URL("../../.github/workflows/redis-acl-template-integration.yml", import.meta.url),
    "utf8"
  )
  assert.match(workflow, /docker network create --opt com\.docker\.network\.bridge\.enable_ip_masquerade=false --opt com\.docker\.network\.bridge\.enable_icc=false "\$REDIS_NETWORK"/)
  assert.match(workflow, /network\.Internal !== false/)
  assert.match(workflow, /network\.Options\?\.\["com\.docker\.network\.bridge\.enable_ip_masquerade"\] !== "false"/)
  assert.match(workflow, /network\.Options\?\.\["com\.docker\.network\.bridge\.enable_icc"\] !== "false"/)
  assert.match(workflow, /runner can reach the loopback-published Redis port/)
  assert.match(workflow, /--network "\$REDIS_NETWORK"/)
  assert.match(workflow, /REDIS_NETWORK="dogruadres-redis-/)
  assert.match(workflow, /networks\.length !== 1/)
  assert.match(workflow, /networks\[0\] !== expectedNetwork/)
  assert.doesNotMatch(workflow, /--network bridge/)
})

test("Redis integration verifies backup archive restore into a different named volume", () => {
  assert.match(workflow, /RESTORE_VOLUME="dogruadres-redis-restore-/)
  assert.match(workflow, /docker stop --time 20 redis-acl-template-test/)
  assert.match(workflow, /tar -czf/)
  assert.match(workflow, /tar -xzf/)
  assert.ok(workflow.includes('ACTIVE_VOLUME="$RESTORE_VOLUME"'))
  assert.match(workflow, /recovered the synthetic data after backup archive restore into a different named volume/)
})
