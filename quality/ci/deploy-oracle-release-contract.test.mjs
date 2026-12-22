import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { spawnSync } from "node:child_process"
import test from "node:test"

const scriptUrl = new URL("../../scripts/operations/deploy-oracle-release.sh", import.meta.url)
const scriptPath = fileURLToPath(scriptUrl)
const script = readFileSync(scriptPath, "utf8")

test("release deployment shell script passes bash syntax validation without execution", () => {
  const result = spawnSync("bash", ["-n", scriptPath], { encoding: "utf8" })
  assert.equal(result.status, 0, result.stderr || result.stdout || "bash -n failed")
})

test("release build uses an immutable pinned archive and never checks out into the live tree", () => {
  assert.ok(script.includes('git -C "$ROOT" fetch --no-tags origin main'))
  assert.ok(script.includes('git -C "$ROOT" rev-parse origin/main'))
  assert.ok(script.includes('git -C "$ROOT" archive --format=tar "$sha"'))
  assert.ok(script.includes('"$BUN_BIN" install --frozen-lockfile'))
  assert.ok(script.includes('"$BUN_BIN" run build'))
  assert.doesNotMatch(script, /git -C "\$ROOT" checkout/)
  assert.doesNotMatch(script, /git -C "\$ROOT" pull/)
})

test("PM2 launch commands match the inspected production contract and Next standalone output", () => {
  assert.match(script, /exec .*BUN_BIN.* start/)
  assert.match(script, /exec .*BUN_BIN.* run start -p 8000/)
  assert.ok(script.includes('apps/storefront/.next/standalone'))
  assert.ok(script.includes('-- server.js'))
  assert.ok(script.includes('HOSTNAME=127.0.0.1'))
  assert.ok(script.includes('dogruadres-api'))
  assert.ok(script.includes('dogruadres-storefront'))
  assert.ok(script.includes('19090'))
  assert.ok(script.includes('18080'))
  assert.ok(script.includes('127\\.0\\.0\\.1:9000'))
  assert.ok(script.includes('127\\.0\\.0\\.1:8000'))
  for (const matcher of ['/personal*','/organization*','/platform*','/auth*','/admin*','/dashboard*','/seller*','/store*']) {
    assert.ok(script.includes(`'${matcher}'`), matcher)
  }
  for (const host of ['dogruadres.net','www.dogruadres.net','130-61-233-72.sslip.io']) {
    assert.ok(script.includes(host), host)
  }
})

test("release keeps shared env and local file uploads outside immutable release directories", () => {
  for (const required of [
    "$SHARED/env/api",
    "$SHARED/env/store",
    "$SHARED/uploads",
    "packages/api/static",
    "chmod 700",
    "install -m 600",
    "wire_standalone_env",
  ]) assert.ok(script.includes(required), required)
})

test("changed deployment requires PM2 systemd reboot recovery", () => {
  const activation = script.slice(script.indexOf("activate()"), script.indexOf("finalize()"))
  assert.ok(activation.includes("check_pm2_boot_persistence"))
  assert.ok(script.includes("systemctl list-unit-files"))
  assert.ok(script.includes('unit_user" == "ubuntu"'))
  assert.ok(script.includes("resurrect"))
  assert.ok(script.includes("PM2_HOME=$HOME/.pm2"))
})

test("activation is serialized, probes before cutover and retains rollback state", () => {
  for (const required of [
    "deploy-activation.lock",
    'mkdir "$LOCK_DIR"',
    "dogruadres-api-probe-",
    "dogruadres-storefront-probe-",
    'atomic_link "releases/$id" "$ROOT/current"',
    'mv -Tf "$tmp" "$dest"',
    '"$PM2_BIN" save',
    'rollback_state "$STATE_FILE"',
    "previousMarker",
    "STATE_ID=",
  ]) assert.ok(script.includes(required), required)
})

test("database migration deltas fail closed and are never run by this script", () => {
  assert.ok(script.includes("migration_files="))
  assert.ok(script.includes("Database migration delta detected; refusing deployment"))
  assert.doesNotMatch(script, /medusa db:migrate/)
  assert.doesNotMatch(script, /pg_dump/)
})

test("success SHA is written only after exact main SHA, symlink and PM2 checks", () => {
  const finalize = script.slice(script.indexOf("finalize()"))
  assert.ok(finalize.includes('git -C "$ROOT" ls-remote origin refs/heads/main'))
  assert.ok(finalize.includes('readlink -f "$ROOT/current"'))
  assert.ok(finalize.includes('"$PM2_BIN" jlist'))
  assert.ok(finalize.includes('mv -f "$tmp" "$MARKER"'))
  assert.doesNotMatch(script.slice(script.indexOf("activate()"), script.indexOf("finalize()")), /mv -f "\$tmp" "\$MARKER"/)
})
