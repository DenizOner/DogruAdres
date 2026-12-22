import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { spawnSync } from "node:child_process"
import test from "node:test"

const scriptPath = new URL("../../scripts/operations/deploy-oracle-release.sh", import.meta.url)
const script = readFileSync(scriptPath, "utf8")



test("release deployment shell script passes bash syntax validation without execution", () => {
  const result = spawnSync("bash", ["-n", scriptPath.pathname], { encoding: "utf8" })
  assert.equal(result.status, 0, result.stderr || result.stdout || "bash -n failed")
})

test("release build uses an immutable pinned archive and does not build in the live tree", () => {
  assert.match(script, /git -C "\$ROOT" fetch --no-tags origin main/)
  assert.match(script, /git -C "\$ROOT" rev-parse origin\/main/)
  assert.match(script, /git -C "\$ROOT" archive --format=tar "\$sha"/)
  assert.match(script, /bun.*install --frozen-lockfile/)
  assert.match(script, /packages\/api.*bun.*run build|bun.*run build/)
  assert.match(script, /apps\/storefront.*bun.*run build|bun.*run build/)
  assert.doesNotMatch(script, /git -C "\$ROOT" checkout/)
  assert.doesNotMatch(script, /git -C "\$ROOT" pull/)
})

test("PM2 launch commands match the inspected production contract and Next standalone output", () => {
  assert.match(script, /bun.*start/)
  assert.match(script, /bun.*run start -p 8000/)
  assert.match(script, /\.next\/standalone/)
  assert.match(script, /server\.js/)
  assert.match(script, /PORT="\$port" HOSTNAME=127\.0\.0\.1/)
  assert.match(script, /dogruadres-api/)
  assert.match(script, /dogruadres-storefront/)
  assert.match(script, /19090/)
  assert.match(script, /18080/)
  assert.match(script, /127\.0\.0\.1:9000/)
  assert.match(script, /127\.0\.0\.1:8000/)
})

test("release keeps shared env and local file uploads outside immutable release directories", () => {
  assert.match(script, /shared\/env\/api/)
  assert.match(script, /shared\/env\/store/)
  assert.match(script, /shared\/uploads/)
  assert.match(script, /packages\/api\/static/)
  assert.match(script, /chmod 700/)
  assert.match(script, /install -m 600/)
  assert.match(script, /wire_standalone_env/)
})

test("activation is serialized, probes before cutover, atomically switches and retains rollback state", () => {
  assert.match(script, /deploy-activation\.lock/)
  assert.match(script, /mkdir "\$LOCK_DIR"/)
  assert.match(script, /dogruadres-api-probe-/)
  assert.match(script, /dogruadres-storefront-probe-/)
  assert.match(script, /atomic_link "releases\/\$id" "\$ROOT\/current"/)
  assert.match(script, /mv -Tf "\$tmp" "\$dest"/)
  assert.match(script, /\\$PM2_BIN" save/)
  assert.match(script, /rollback_state "\$STATE_FILE"/)
  assert.match(script, /previousMarker/)
  assert.match(script, /STATE_ID=/)
})

test("database migrations fail closed and the release script never runs a production migration", () => {
  assert.match(script, /migration_files=/)
  assert.match(script, /Database migration delta detected; refusing deployment/)
  assert.doesNotMatch(script, /medusa db:migrate/)
  assert.doesNotMatch(script, /pg_dump/)
})

test("success SHA is written only in the finalize action after exact origin/main verification", () => {
  const finalize = script.slice(script.indexOf("finalize()"))
  assert.match(finalize, /git -C "\$ROOT" ls-remote origin refs\/heads\/main/)
  assert.match(finalize, /remote_sha.*\$SHA/)
  assert.match(finalize, /\.deploy-oracle-last-success-sha-v2/)
  assert.match(finalize, /mv -f "\$tmp" "\$MARKER"/)
  assert.doesNotMatch(script.slice(script.indexOf("activate()"), script.indexOf("finalize()")), /MARKER.*mv -f/)
})
