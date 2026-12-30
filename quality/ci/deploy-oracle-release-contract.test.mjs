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

test("release install retains locked build-time workspace dependencies", () => {
  assert.ok(script.includes('(cd "$release" && env -u NODE_ENV "$BUN_BIN" install --frozen-lockfile)'))
  assert.doesNotMatch(script, /NODE_ENV=production "\$BUN_BIN" install --frozen-lockfile/)
  assert.ok(script.includes('(cd "$release/packages/api" && NODE_ENV=production "$BUN_BIN" run build)'))
  assert.ok(script.includes('(cd "$release/apps/storefront" && NODE_ENV=production "$BUN_BIN" run build)'))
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


test("standalone server resolution supports root and workspace-nested Next output", () => {
  assert.ok(script.includes("resolve_standalone_dir()"))
  assert.ok(script.includes('if [[ -f "$root/server.js" ]]'))
  assert.ok(script.includes('if [[ -f "$root/apps/storefront/server.js" ]]'))
  assert.ok(script.includes('find "$root" -type d -name node_modules -prune -o -type f -name server.js -print'))
  assert.ok(script.includes('standaloneDir.startsWith(path.join(release, "apps/storefront/.next/standalone")'))
  assert.ok(script.includes('wire_standalone_env "$standalone_dir"'))
  assert.ok(script.includes('start_store_standalone "$STORE_NAME" "$standalone_dir" 8000'))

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

test("changed deployment provisions and verifies PM2 systemd reboot recovery", () => {
  const activation = script.slice(script.indexOf("activate()"), script.indexOf("finalize()"))
  assert.ok(activation.includes("ensure_pm2_boot_persistence"))
  assert.ok(activation.indexOf("ensure_pm2_boot_persistence") < activation.indexOf("DEPLOY_SKIPPED=true"),
    "boot recovery must be verified even when the application SHA is unchanged")
  assert.ok(script.includes("validate_pm2_processes"))
  assert.ok(script.includes("pm2_unit_matches_expected_user"))
  assert.ok(script.includes('PM2_UNIT="pm2-${DEPLOY_USER}.service"'))
  assert.ok(script.includes('PM2_HOME="$PM2_HOME_DIR" "$PM2_BIN" save'))
  assert.ok(script.includes('"$PM2_BIN" startup systemd -u "$DEPLOY_USER" --hp "$HOME"'))
  assert.ok(script.includes('systemctl is-enabled --quiet "$PM2_UNIT"'))
  assert.ok(script.includes('systemctl is-active --quiet "$PM2_UNIT"'))
  assert.ok(script.includes("PM2_HOME=$PM2_HOME_DIR"))
  assert.ok(script.includes("resurrect"))
  assert.doesNotMatch(script, /unit_user.*ubuntu/)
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



test("finalize installs its lock cleanup trap before any fallible remote SHA or symlink check", () => {
  const finalize = script.slice(script.indexOf("finalize()"), script.indexOf("\ncase \"$ACTION\""))
  const acquire = finalize.indexOf("acquire_lock")
  const trap = finalize.indexOf("trap ")
  const remote = finalize.indexOf('git -C "$ROOT" ls-remote origin refs/heads/main')
  const current = finalize.indexOf('readlink -f "$ROOT/current"')
  assert.ok(acquire >= 0 && trap > acquire && remote > trap && current > remote)
  assert.ok(finalize.includes("release_lock || true"))
  assert.ok(finalize.includes("  release_lock\n  trap - EXIT"))
  assert.doesNotMatch(finalize, /rmdir "\\$LOCK_DIR"/)
})

test("a failed automatic rollback leaves a run-owned lock that only the same run can resume", async () => {
  const acquire = script.match(/acquire_lock\(\) \{[\s\S]*?\n\}/)?.[0]
  const release = script.match(/release_lock\(\) \{[\s\S]*?\n\}/)?.[0]
  const cleanup = script.match(/activation_exit_cleanup\(\) \{[\s\S]*?\n\}/)?.[0]
  const rollbackCleanup = script.match(/rollback_exit_cleanup\(\) \{[\s\S]*?\n\}/)?.[0]
  assert.ok(acquire && release && cleanup && rollbackCleanup, "run-owned lock and cleanup functions must exist")
  assert.match(script, /acquire_lock\n    ROLLBACK_COMPLETED=false\n    trap rollback_exit_cleanup EXIT/)
  assert.match(script, /Another deployment run owns the activation lock/)
  assert.match(script, /The same run may reacquire its lock after an automatic rollback failure/)

  const { mkdtempSync, mkdirSync, writeFileSync, existsSync, readFileSync, rmSync } = await import("node:fs")
  const { join } = await import("node:path")
  const { tmpdir } = await import("node:os")
  const root = mkdtempSync(join(tmpdir(), "da-owned-lock-recovery-"))
  try {
    const lock = join(root, ".lock")
    const state = join(root, "state.json")
    writeFileSync(state, "{}")
    const phaseOne = [
      "set -e",
      "RUN_ID=run-123",
      "LOCK_DIR=" + JSON.stringify(lock),
      "STATE_FILE=" + JSON.stringify(state),
      'API_PROBE=""',
      'STORE_PROBE=""',
      'ROLLBACK_REQUIRED=true',
      'PRESERVE_STATE=false',
      'delete_pm2() { :; }',
      'rollback_state() { return 1; }',
      acquire,
      release,
      cleanup,
      'acquire_lock',
      'trap activation_exit_cleanup EXIT',
      'exit 7',
    ].join("\n")
    const failed = spawnSync("bash", ["-c", phaseOne], { encoding: "utf8" })
    assert.equal(failed.status, 7, failed.stderr || failed.stdout)
    assert.equal(existsSync(state), true, "failed automatic rollback must preserve state")
    assert.equal(existsSync(lock), true, "failed automatic rollback must retain the lock")
    assert.equal(readFileSync(join(lock, "run-id"), "utf8").trim(), "run-123")

    const otherRun = [
      "set -e",
      "RUN_ID=run-456",
      'die() { echo "ERROR: $1" >&2; exit 1; }',
      "LOCK_DIR=" + JSON.stringify(lock),
      acquire,
      'acquire_lock',
    ].join("\n")
    const denied = spawnSync("bash", ["-c", otherRun], { encoding: "utf8" })
    assert.notEqual(denied.status, 0, "a different run must not take over the failed rollback lock")
    assert.equal(readFileSync(join(lock, "run-id"), "utf8").trim(), "run-123")

    const retry = [
      "set -e",
      "RUN_ID=run-123",
      "LOCK_DIR=" + JSON.stringify(lock),
      "STATE_FILE=" + JSON.stringify(state),
      "ROLLBACK_COMPLETED=false",
      acquire,
      release,
      rollbackCleanup,
      'trap rollback_exit_cleanup EXIT',
      'acquire_lock',
      'rm -f "$STATE_FILE"',
      "ROLLBACK_COMPLETED=true",
    ].join("\n")
    const recovered = spawnSync("bash", ["-c", retry], { encoding: "utf8" })
    assert.equal(recovered.status, 0, recovered.stderr || recovered.stdout)
    assert.equal(existsSync(state), false, "successful explicit recovery clears rollback state")
    assert.equal(existsSync(lock), false, "successful explicit recovery releases the owned lock")
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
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

test("successful activate() EXIT trap retains state after function-local scope ends", async () => {
  const match = script.match(/activation_exit_cleanup\(\) \{[\s\S]*?\n\}/)
  const release = script.match(/release_lock\(\) \{[\s\S]*?\n\}/)
  assert.ok(match && release, "global EXIT cleanup and run-owned lock release functions must exist")
  assert.match(script, /API_PROBE=""[\s\S]*STORE_PROBE=""[\s\S]*ROLLBACK_REQUIRED=false[\s\S]*PRESERVE_STATE=false/)
  assert.match(script, /trap activation_exit_cleanup EXIT/)
  assert.doesNotMatch(script.slice(script.indexOf("activate()"), script.indexOf("finalize()")),
    /local (?:api_probe|store_probe|rollback_required|preserve_state)\b/)

  const { mkdtempSync, mkdirSync, writeFileSync, existsSync, rmSync } = await import("node:fs")
  const { join } = await import("node:path")
  const { tmpdir } = await import("node:os")
  const root = mkdtempSync(join(tmpdir(), "da-activate-exit-"))
  try {
    const state = join(root, "state.json")
    const lock = join(root, ".lock")
    writeFileSync(state, "{}")
    mkdirSync(lock)
    writeFileSync(join(lock, "run-id"), "run-123\n", { mode: 0o600 })
    const harness = [
      "set -e",
      "RUN_ID=run-123",
      "STATE_FILE=" + JSON.stringify(state),
      "LOCK_DIR=" + JSON.stringify(lock),
      'API_PROBE=""',
      'STORE_PROBE=""',
      'ROLLBACK_REQUIRED=false',
      'PRESERVE_STATE=true',
      'delete_pm2() { :; }',
      'rollback_state() { rm -f "$1"; }',
      release[0],
      match[0],
      'trap activation_exit_cleanup EXIT',
      'activate_scope() { local preserve_state=true rollback_required=false; }',
      'activate_scope',
      'exit 0',
    ].join("\n")
    const result = spawnSync("bash", ["-c", harness], { encoding: "utf8" })
    assert.equal(result.status, 0, result.stderr || result.stdout)
    assert.equal(existsSync(state), true, "successful activation must retain state for HTTPS finalize/rollback")
    assert.equal(existsSync(lock), false, "successful activation must release its lock")
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test("EXIT cleanup retains state and activation lock when rollback fails", async () => {
  const match = script.match(/activation_exit_cleanup\(\) \{[\s\S]*?\n\}/)
  const release = script.match(/release_lock\(\) \{[\s\S]*?\n\}/)
  assert.ok(match && release, "global EXIT cleanup and run-owned lock release functions must exist")
  const { mkdtempSync, mkdirSync, writeFileSync, existsSync, rmSync } = await import("node:fs")
  const { join } = await import("node:path")
  const { tmpdir } = await import("node:os")
  const root = mkdtempSync(join(tmpdir(), "da-activate-rollback-fail-"))
  try {
    const state = join(root, "state.json")
    const lock = join(root, ".lock")
    writeFileSync(state, "{}")
    mkdirSync(lock)
    writeFileSync(join(lock, "run-id"), "run-123\n", { mode: 0o600 })
    const harness = [
      "set -e",
      "RUN_ID=run-123",
      "STATE_FILE=" + JSON.stringify(state),
      "LOCK_DIR=" + JSON.stringify(lock),
      'API_PROBE=""',
      'STORE_PROBE=""',
      'ROLLBACK_REQUIRED=true',
      'PRESERVE_STATE=false',
      'delete_pm2() { :; }',
      'rollback_state() { return 1; }',
      release[0],
      match[0],
      'trap activation_exit_cleanup EXIT',
      'activate_scope() { local preserve_state=false rollback_required=true; }',
      'activate_scope',
      'exit 7',
    ].join("\n")
    const result = spawnSync("bash", ["-c", harness], { encoding: "utf8" })
    assert.equal(result.status, 7, result.stderr || result.stdout)
    assert.equal(existsSync(state), true, "failed rollback must retain state for operator reconciliation")
    assert.equal(existsSync(lock), true, "failed rollback must retain lock to prevent another activation")
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
