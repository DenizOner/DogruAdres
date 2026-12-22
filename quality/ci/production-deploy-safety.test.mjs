import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import test from "node:test"

const workflow = readFileSync(new URL("../../.github/workflows/deploy-oracle.yml", import.meta.url), "utf8")
const on = workflow.match(/^on:\s*\n([\s\S]*?)^permissions:/m)?.[1] ?? ""

test("production deployment is owner-only manual dispatch from main", () => {
  assert.match(on, /^\s{2}workflow_dispatch:/m)
  assert.doesNotMatch(on, /^\s{2}schedule:/m)
  assert.match(workflow, /environment:\s*production\s*$/m)
  assert.doesNotMatch(workflow, /production-auto/)
  assert.match(workflow, /github\.event_name == 'workflow_dispatch'/)
  assert.match(workflow, /github\.ref == 'refs\/heads\/main'/)
  assert.match(workflow, /github\.actor == github\.repository_owner/)
  assert.match(workflow, /github\.triggering_actor == github\.repository_owner/)
})

test("force deployment is opt-in and production HTTPS checks cannot be bypassed", () => {
  assert.match(workflow, /force_deploy:[\s\S]*?default:\s*false/)
  assert.doesNotMatch(on, /skip_healthcheck/)
  assert.doesNotMatch(workflow, /inputs\.skip_healthcheck/)
  assert.match(workflow, /- name: Verify live HTTPS endpoints/)
  const healthStep = workflow.split("- name: Verify live HTTPS endpoints")[1]?.split("\n      - name:")[0] ?? ""
  assert.ok(healthStep.length > 0)
  assert.doesNotMatch(healthStep, /^\s*if:/m, "healthcheck must run after both a deployment and a no-op success")
  assert.match(workflow, /- name: Clean up SSH credentials/)
  assert.match(workflow, /if:\s*always\(\)/)
})

test("no-change skip remains a successful deployment path with post-deploy health verification", () => {
  assert.match(workflow, /DEPLOY_SKIPPED=true/)
  assert.match(workflow, /Last deployed SHA:/)
  assert.match(workflow, /origin\/main/)
  assert.match(workflow, /if \[ "\$DEPLOYED_SHA" = "\$REMOTE_SHA" \] && \[ "\$FORCE_DEPLOY" != "true" \]; then/)
})

test("success marker is finalized only after deployment and all HTTPS checks", () => {
  const deployStart = workflow.indexOf("- name: Build and activate immutable release")
  const verifyStart = workflow.indexOf("- name: Verify live HTTPS endpoints")
  const finalizeStart = workflow.indexOf("- name: Finalize successful deployment marker")
  const rollbackStart = workflow.indexOf("- name: Roll back release if deployment or HTTPS verification failed")
  const cleanupStart = workflow.indexOf("- name: Clean up SSH credentials")
  assert.ok(deployStart >= 0 && verifyStart > deployStart && finalizeStart > verifyStart)
  assert.ok(rollbackStart > finalizeStart && cleanupStart > rollbackStart)

  const deployStep = workflow.slice(deployStart, verifyStart)
  const finalizeStep = workflow.slice(finalizeStart, rollbackStart)
  assert.ok(deployStep.includes("scripts/operations/deploy-oracle-release.sh"))
  assert.ok(deployStep.includes("bash -s -- activate"))
  assert.ok(finalizeStep.includes("bash -s -- finalize"))
  assert.match(finalizeStep, /if:\\s*\\$\\{\\{ success\\(\\) && steps\\.deploy_release\\.outputs\\.skipped != 'true' \\}\\}/)
  assert.ok(deployStep.includes("StrictHostKeyChecking=yes"))
  assert.ok(finalizeStep.includes("StrictHostKeyChecking=yes"))
})

test("deployment failure after activation has a compensating rollback path", () => {
  const deployStart = workflow.indexOf("- name: Build and activate immutable release")
  const rollbackStart = workflow.indexOf("- name: Roll back release if deployment or HTTPS verification failed")
  const cleanupStart = workflow.indexOf("- name: Clean up SSH credentials")
  assert.ok(deployStart >= 0 && rollbackStart > deployStart && cleanupStart > rollbackStart)
  const rollbackStep = workflow.slice(rollbackStart, cleanupStart)
  assert.match(rollbackStep, /if:\\s*\\$\\{\\{ failure\\(\\) && steps\\.deploy_release\\.outputs\\.skipped != 'true' \\}\\}/)
  assert.ok(rollbackStep.includes("bash -s -- rollback"))
  assert.ok(rollbackStep.includes("github.run_id"))
  assert.ok(rollbackStep.includes("github.run_attempt"))
})

test("workflow never embeds live-tree build, migration or PM2 restart commands", () => {
  for (const operation of [
    "git pull --ff-only",
    "bun install --frozen-lockfile",
    "bun x medusa db:migrate",
    "bun run build",
    "pm2 restart all",
  ]) {
    assert.equal(workflow.includes(operation), false, operation + " belongs only in the reviewed remote release script or must remain blocked")
  }
  assert.match(workflow, /workflow_dispatch:/)
  assert.doesNotMatch(on, /^\\s{2}schedule:/m)
})
