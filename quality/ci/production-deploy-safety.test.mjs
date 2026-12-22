import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import test from "node:test"

const workflow = readFileSync(new URL("../../.github/workflows/deploy-oracle.yml", import.meta.url), "utf8")
const on = workflow.match(/^on:\s*\n([\s\S]*?)^permissions:/m)?.[1] ?? ""
const dispatch = on.match(/^\s{2}workflow_dispatch:\s*\n([\s\S]*?)(?=^\s{2}[A-Za-z_]+:|$)/m)?.[1] ?? ""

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
  assert.match(dispatch, /force_deploy:[\s\S]*?default:\s*false/)
  assert.doesNotMatch(dispatch, /skip_healthcheck/)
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
