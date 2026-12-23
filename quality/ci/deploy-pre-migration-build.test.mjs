import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import test from "node:test"

const workflow = readFileSync(new URL("../../.github/workflows/deploy-oracle.yml", import.meta.url), "utf8").replace(/\r\n/g, "\n")
const script = readFileSync(new URL("../../scripts/operations/deploy-oracle-release.sh", import.meta.url), "utf8").replace(/\r\n/g, "\n")

const on = workflow.match(/^on:\s*\n([\s\S]*?)^permissions:/m)?.[1] ?? ""
const buildStart = script.indexOf("build_release() {")
const activateStart = script.indexOf("\nactivate() {")
const finalizeStart = script.indexOf("\nfinalize() {")
assert.ok(buildStart >= 0 && activateStart > buildStart && finalizeStart > activateStart, "release script functions must be present")
const buildRelease = script.slice(buildStart, activateStart)
const activate = script.slice(activateStart, finalizeStart)
const finalize = script.slice(finalizeStart)

test("production deployment remains owner-only manual dispatch from main", () => {
  assert.match(on, /^\s{2}workflow_dispatch:/m)
  assert.doesNotMatch(on, /^\s{2}(?:schedule|push|pull_request):/m)
  assert.match(workflow, /environment:\s*production\s*$/m)
  assert.match(workflow, /github\.event_name == 'workflow_dispatch'/)
  assert.match(workflow, /github\.ref == 'refs\/heads\/main'/)
  assert.match(workflow, /github\.actor == github\.repository_owner/)
  assert.match(workflow, /github\.triggering_actor == github\.repository_owner/)
  assert.match(workflow, /force_deploy:[\s\S]*?default:\s*false/)
  assert.match(workflow, /ref:\s*\$\{\{\s*github\.sha\s*\}\}/)
  assert.match(workflow, /DEPLOY_SHA:\s*\$\{\{\s*github\.sha\s*\}\}/)
  assert.match(workflow, /persist-credentials:\s*false/)
})

test("API and Storefront builds complete inside the immutable release before live process cutover", () => {
  const apiBuild = buildRelease.indexOf('(cd "$release/packages/api" && NODE_ENV=production "$BUN_BIN" run build)')
  const storefrontBuild = buildRelease.indexOf('(cd "$release/apps/storefront" && NODE_ENV=production "$BUN_BIN" run build)')
  assert.ok(apiBuild >= 0, "API production build must be present")
  assert.ok(storefrontBuild > apiBuild, "Storefront build must follow API route generation")

  const buildCall = activate.indexOf('release="$(build_release "$SHA" "$id")"')
  const stopOldApi = activate.indexOf('delete_pm2 "$API_NAME"')
  const cutover = activate.indexOf('atomic_link "releases/$id" "$ROOT/current"')
  const probe = activate.indexOf('health 19090 18080')
  const newProcessHealth = activate.indexOf('health 9000 8000')
  assert.ok(buildCall >= 0 && probe > buildCall, "release must build and pass isolated probes before touching live processes")
  assert.ok(stopOldApi > probe, "existing PM2 services may be stopped only after isolated probes pass")
  assert.ok(newProcessHealth > stopOldApi && cutover > newProcessHealth, "live processes must pass local health before atomic release cutover")
})

test("database migrations fail closed and are never executed by immutable release activation", () => {
  assert.ok(script.includes("migration_files="))
  assert.ok(script.includes("Database migration delta detected; refusing deployment."))
  assert.doesNotMatch(script, /medusa db:migrate/)
  assert.doesNotMatch(script, /pg_dump/)
})

test("last-success marker and exact main SHA guard remain authoritative", () => {
  assert.ok(script.includes('MARKER="$HOME/.deploy-oracle-last-success-sha-v2"'))
  assert.ok(activate.includes('git -C "$ROOT" fetch --no-tags origin main'))
  assert.ok(activate.includes('[[ "$(git -C "$ROOT" rev-parse origin/main)" == "$SHA" ]]'))
  assert.ok(activate.includes('previous_marker="$(cat "$MARKER" 2>/dev/null || true)"'))
  assert.ok(activate.includes('if [[ "$previous_marker" == "$SHA" && "$FORCE" != "true" ]]'))
  assert.ok(finalize.includes('git -C "$ROOT" ls-remote origin refs/heads/main'))
  assert.ok(finalize.includes('[[ "$remote_sha" == "$SHA" ]]'))
  assert.ok(finalize.includes('readlink -f "$ROOT/current"'))
  assert.ok(finalize.includes('"$PM2_BIN" jlist'))
  assert.ok(finalize.includes('mv -f "$tmp" "$MARKER"'))
})

test("external HTTPS checks precede success finalization and failure has rollback plus credential cleanup", () => {
  const verify = workflow.indexOf("- name: Verify live HTTPS endpoints")
  const marker = workflow.indexOf("- name: Finalize successful deployment marker")
  const rollback = workflow.indexOf("- name: Roll back release if deployment or HTTPS verification failed")
  const cleanup = workflow.indexOf("- name: Clean up SSH credentials")
  assert.ok(verify >= 0 && marker > verify && rollback > marker && cleanup > rollback)
  assert.match(workflow, /if:\s*\$\{\{\s*success\(\)[\s\S]*?steps\.deploy_release\.outputs\.skipped/)
  assert.match(workflow, /if:\s*\$\{\{\s*failure\(\)[\s\S]*?bash -s -- rollback/)
  assert.match(workflow, /- name: Clean up SSH credentials[\s\S]*?if:\s*always\(\)/)
})
