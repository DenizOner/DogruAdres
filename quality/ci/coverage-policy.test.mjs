import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import test from "node:test"
import { getCoveragePolicy, validateCodecovPolicy, getRequiredCoverageChecks } from "./coverage-policy.mjs"

test("canonical policy keeps 100% blocking patch coverage and fails on missing HEAD report", () => {
  const policy = getCoveragePolicy()
  assert.deepEqual(policy.patch, { targetPercent: 100, thresholdPercent: 0, informational: false, ifNotFound: "failure" })
  assert.equal(policy.project.informational, true)
  assert.equal(policy.trustedYamlBranch, "main")
})

test("trusted Codecov YAML is checked against the same policy consumed by Foundation", () => {
  const yaml = readFileSync(new URL("../../codecov.yml", import.meta.url), "utf8")
  assert.deepEqual(validateCodecovPolicy(yaml), [])
})

test("coverage merge checks remain explicitly required and are not renamed or removed", () => {
  const checks = getRequiredCoverageChecks()
  assert.ok(checks.includes("Foundation static checks"))
  assert.ok(checks.includes("codecov/patch"))
  assert.ok(checks.includes("MFA migration and transaction — isolated PostgreSQL 16"))
  assert.ok(checks.includes("B22 browser acceptance and document scanner — Chrome and ClamAV"))
})

test("canonical policy rejects weakened, informational or missing-report-success Codecov YAML", () => {
  const yaml = readFileSync(new URL("../../codecov.yml", import.meta.url), "utf8")
  const weakened = yaml.replace("target: 100%", "target: 99%").replace("if_not_found: failure", "if_not_found: success")
  assert.ok(validateCodecovPolicy(weakened).length >= 2)
})
