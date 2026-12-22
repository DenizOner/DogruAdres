import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import test from "node:test"

const workflow = readFileSync(new URL("../../.github/workflows/deploy-oracle.yml", import.meta.url), "utf8")
const script = readFileSync(new URL("../../scripts/operations/deploy-oracle-release.sh", import.meta.url), "utf8")
const on = workflow.match(/^on:\s*\n([\s\S]*?)^permissions:/m)?.[1] ?? ""

test("production deployment is owner-only manual dispatch from main", () => {
  assert.match(on, /^\s{2}workflow_dispatch:/m)
  assert.doesNotMatch(on, /^\s{2}schedule:/m)
  assert.match(workflow, /environment:\s*production\s*$/m)
  assert.match(workflow, /github\.event_name == 'workflow_dispatch'/)
  assert.match(workflow, /github\.ref == 'refs\/heads\/main'/)
  assert.match(workflow, /github\.actor == github\.repository_owner/)
  assert.match(workflow, /github\.triggering_actor == github\.repository_owner/)
  assert.match(workflow, /force_deploy:[\s\S]*?default:\s*false/)
})

test("a no-change dispatch still runs public HTTPS checks but never rewrites the marker", () => {
  assert.ok(script.includes('if [[ "$previous_marker" == "$SHA" && "$FORCE" != "true" ]]'))
  assert.ok(script.includes("DEPLOY_SKIPPED=true"))
  const healthStart = workflow.indexOf("- name: Verify live HTTPS endpoints")
  const healthEnd = workflow.indexOf("\n      - name:", healthStart + 1)
  assert.ok(healthStart >= 0)
  const healthStep = workflow.slice(healthStart, healthEnd < 0 ? undefined : healthEnd)
  assert.ok(!healthStep.includes("\n        if:"))
  const endpointTokens = healthStep.match(/https:\/\/[^\s"')]+/g) ?? []
  const endpointPaths = endpointTokens.map((token) => {
    const parsed = new URL(token)
    assert.equal(parsed.protocol, "https:")
    assert.equal(parsed.hostname, "www.dogruadres.net")
    assert.equal(parsed.port, "")
    assert.equal(parsed.username, "")
    assert.equal(parsed.password, "")
    assert.equal(parsed.search, "")
    assert.equal(parsed.hash, "")
    return parsed.pathname
  })
  assert.deepEqual(endpointPaths, ["/tr", "/tr/login", "/personal"])
})

test("success marker finalization is ordered after every external HTTPS check", () => {
  const deployStart = workflow.indexOf("- name: Build and activate immutable release")
  const verifyStart = workflow.indexOf("- name: Verify live HTTPS endpoints")
  const finalizeStart = workflow.indexOf("- name: Finalize successful deployment marker")
  const rollbackStart = workflow.indexOf("- name: Roll back release if deployment or HTTPS verification failed")
  const cleanupStart = workflow.indexOf("- name: Clean up SSH credentials")
  assert.ok(deployStart >= 0 && verifyStart > deployStart && finalizeStart > verifyStart)
  assert.ok(rollbackStart > finalizeStart && cleanupStart > rollbackStart)

  const finalizeStep = workflow.slice(finalizeStart, rollbackStart)
  assert.ok(finalizeStep.includes("bash -s -- finalize"))
  assert.ok(finalizeStep.includes("if: ${{ success() && steps.deploy_release.outputs.skipped != 'true' }}"))
  assert.ok(finalizeStep.includes("StrictHostKeyChecking=yes"))
  const finalizer = script.slice(script.indexOf("finalize()"))
  assert.ok(finalizer.includes('git -C "$ROOT" ls-remote origin refs/heads/main'))
  assert.ok(finalizer.includes('readlink -f "$ROOT/current"'))
  assert.ok(finalizer.includes('"$PM2_BIN" jlist'))
  assert.ok(finalizer.includes('mv -f "$tmp" "$MARKER"'))
})

test("deployment and HTTPS/finalization failures have an explicit rollback path", () => {
  const rollbackStart = workflow.indexOf("- name: Roll back release if deployment or HTTPS verification failed")
  const cleanupStart = workflow.indexOf("- name: Clean up SSH credentials")
  assert.ok(rollbackStart >= 0 && cleanupStart > rollbackStart)
  const rollbackStep = workflow.slice(rollbackStart, cleanupStart)
  assert.ok(rollbackStep.includes("if: ${{ failure() && steps.configure_ssh.outcome == 'success' && steps.deploy_release.outputs.skipped != 'true' }}"))
  assert.ok(rollbackStep.includes("bash -s -- rollback"))
  assert.ok(rollbackStep.includes("github.run_id"))
  assert.ok(rollbackStep.includes("github.run_attempt"))
  assert.ok(rollbackStep.includes("StrictHostKeyChecking=yes"))
})

test("workflow delegates release mutation to the pinned remote script and contains no inline live-tree operations", () => {
  const deployStart = workflow.indexOf("- name: Build and activate immutable release")
  const verifyStart = workflow.indexOf("- name: Verify live HTTPS endpoints")
  assert.ok(deployStart >= 0 && verifyStart > deployStart)
  const deployStep = workflow.slice(deployStart, verifyStart)
  assert.ok(deployStep.includes("scripts/operations/deploy-oracle-release.sh"))
  assert.ok(deployStep.includes("bash -s -- activate"))
  assert.ok(deployStep.includes('echo "state_id=$STATE_ID"'))
  assert.ok(deployStep.includes('echo "deployed_sha=$DEPLOYED_SHA"'))
  for (const operation of [
    "git pull --ff-only",
    "bun install --frozen-lockfile",
    "bun x medusa db:migrate",
    "bun run build",
    "pm2 restart all",
  ]) {
    assert.equal(workflow.includes(operation), false, operation + " must not be embedded in the GitHub workflow")
  }
  assert.ok(workflow.includes("persist-credentials: false"))
  assert.ok(workflow.includes("if: always()"))
})
