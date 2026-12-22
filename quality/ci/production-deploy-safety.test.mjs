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

test("success marker remains guarded behind a successful deployment and all live HTTPS checks", () => {
  const deployStart = workflow.indexOf("- name: Check main and refuse deployment until isolated release activation is implemented")
  const verifyStart = workflow.indexOf("- name: Verify live HTTPS endpoints")
  const finalizeStart = workflow.indexOf("- name: Finalize successful deployment marker")
  const cleanupStart = workflow.indexOf("- name: Clean up SSH credentials")
  assert.ok(deployStart >= 0 && verifyStart > deployStart && finalizeStart > verifyStart && cleanupStart > finalizeStart)

  const deployStep = workflow.slice(deployStart, verifyStart)
  const verifyAndFinalize = workflow.slice(verifyStart, cleanupStart)
  const finalizeStep = workflow.slice(finalizeStart, cleanupStart)

  // Current changed deployments are refused, so no deployed SHA may be emitted
  // and no success marker may be written by the remote deploy step.
  assert.match(deployStep, /DEPLOY_SKIPPED=true/)
  assert.match(deployStep, /Production deployment refused: isolated-release activation is not implemented yet/)
  assert.doesNotMatch(deployStep, /^\s*echo\s+"DEPLOYED_SHA=/m)
  assert.doesNotMatch(deployStep, /deploy-oracle-last-success-sha-v2[^\\n]*printf/)

  // The future activation path may finalize only after all HTTPS checks pass,
  // only for a non-skipped successful deploy, with exact-SHA fences and atomic rename.
  assert.ok(verifyAndFinalize.includes("- name: Verify live HTTPS endpoints"))
  assert.ok(verifyAndFinalize.includes("- name: Finalize successful deployment marker"))
  assert.ok(finalizeStep.includes("if: ${{ success() && steps.deploy_server.outputs.skipped != 'true' }}"))
  assert.ok(finalizeStep.includes("Missing or invalid deployed SHA"))
  assert.ok(finalizeStep.includes("git rev-parse HEAD"))
  assert.ok(finalizeStep.includes("git ls-remote origin refs/heads/main"))
  assert.ok(finalizeStep.includes(".deploy-oracle-last-success-sha-v2"))
  assert.ok(finalizeStep.includes('mv -f "$TEMP_MARKER" "$MARKER_FILE"'))

})

test("changed production deployments fail closed and legacy live-tree mutation commands are absent", () => {
  const deployStart = workflow.indexOf("- name: Check main and refuse deployment until isolated release activation is implemented")
  const verifyStart = workflow.indexOf("- name: Verify live HTTPS endpoints")
  assert.ok(deployStart >= 0 && verifyStart > deployStart)
  const deployStep = workflow.slice(deployStart, verifyStart)
  assert.match(deployStep, /FAIL-CLOSED: release-aware PM2 launch definitions, activation, and/)
  assert.match(deployStep, /Production deployment refused: isolated-release activation is not implemented yet/)
  assert.match(deployStep, /No production files, database schema, PM2 process, or success marker were changed/)
  for (const operation of [
    "git pull --ff-only origin main",
    "bun install --frozen-lockfile",
    "bun x medusa db:migrate",
    "bun run build",
    "pm2 restart all",
    "echo \"DEPLOYED_SHA=$REMOTE_SHA\"",
    "mkdir -p \"$HOME/backups\"",
  ]) {
    assert.equal(deployStep.includes(operation), false, operation + " must not exist in the guarded workflow")
  }
  assert.match(deployStep, /DEPLOY_SKIPPED=true/)
})
