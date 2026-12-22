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

test("deployment success marker is committed only after every live HTTPS check passes", () => {
  const deployStart = workflow.indexOf("- name: Check main for changes, build, and restart services")
  const verifyStart = workflow.indexOf("- name: Verify live HTTPS endpoints")
  const finalizeStart = workflow.indexOf("- name: Finalize successful deployment marker")
  const cleanupStart = workflow.indexOf("- name: Clean up SSH credentials")
  assert.ok(deployStart >= 0 && verifyStart > deployStart && finalizeStart > verifyStart && cleanupStart > finalizeStart)

  const deployStep = workflow.slice(deployStart, verifyStart)
  const verifyAndFinalize = workflow.slice(verifyStart, cleanupStart)
  const finalizeStep = workflow.slice(finalizeStart, cleanupStart)

  assert.match(deployStep, /echo "DEPLOYED_SHA=\$REMOTE_SHA"/)
  assert.doesNotMatch(deployStep, /printf [^\n]*\$REMOTE_SHA[^\n]*MARKER_FILE/)
  assert.match(deployStep, /deployed_sha=\$DEPLOYED_SHA/)
  assert.match(deployStep, /PULLED_SHA=\$\(git rev-parse HEAD\)/)
  assert.match(deployStep, /\$PULLED_SHA" != "\$REMOTE_SHA/)

  assert.match(verifyAndFinalize, /Verify live HTTPS endpoints[\s\S]*?Finalize successful deployment marker/)
  assert.match(finalizeStep, /success\(\) && steps\.deploy_server\.outputs\.skipped != 'true'/)
  assert.match(finalizeStep, /git rev-parse HEAD/)
  assert.match(finalizeStep, /git ls-remote origin refs\/heads\/main/)
  assert.match(finalizeStep, /\.deploy-oracle-last-success-sha-v2/)
  assert.match(finalizeStep, /mv -f "\$TEMP_MARKER" "\$MARKER_FILE"/)
  assert.match(workflow, /\.deploy-oracle-last-success-sha-v2/)
})

test("changed production deployments fail closed before checkout, migration, build, PM2 restart, or success marking", () => {
  const deployStart = workflow.indexOf("- name: Check main for changes, build, and restart services")
  const verifyStart = workflow.indexOf("- name: Verify live HTTPS endpoints")
  assert.ok(deployStart >= 0 && verifyStart > deployStart)
  const deployStep = workflow.slice(deployStart, verifyStart)
  const gate = deployStep.indexOf("FAIL-CLOSED: the isolated-release design in this PR is not yet wired")
  assert.ok(gate >= 0, "deployment must have the explicit release-readiness barrier")
  assert.match(deployStep.slice(gate), /Production deployment refused: isolated-release activation is not implemented yet/)
  assert.match(deployStep.slice(gate), /No production files, database schema, PM2 process, or success marker were changed/)
  for (const operation of [
    "git pull --ff-only origin main",
    "bun install --frozen-lockfile",
    "bun x medusa db:migrate",
    "bun run build",
    "pm2 restart all",
    "echo \"DEPLOYED_SHA=$REMOTE_SHA\"",
  ]) {
    const index = deployStep.indexOf(operation)
    assert.ok(index > gate, operation + " must remain unreachable behind the fail-closed barrier")
  }
  assert.match(deployStep, /DEPLOY_SKIPPED=true/)
})
