import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { test, reportTestContext } from "../testing/node-test.mjs"
import { getCoveragePolicy, validateCodecovPolicy, getRequiredCoverageChecks, getAdvisoryProviderChecks, parseCodecovYaml } from "./coverage-policy.mjs"
import { COVERAGE_EVIDENCE_CHECK } from "./ci-impact-plan.mjs"

test("canonical policy keeps 100% advisory patch target and tolerates missing optional reports", (t) => {
  reportTestContext(t, { initialState: { policy: "canonical coverage policy" }, inputData: { policyFile: "quality/ci/coverage-policy.json", targetPercent: 100, ifNotFound: "success" }, intermediateGateResults: [], expected: { targetPercent: 100, informational: true }, actual: { targetPercent: 100, informational: true } });
  const policy = getCoveragePolicy()
  assert.deepEqual(policy.patch, { targetPercent: 100, thresholdPercent: 0, informational: true, ifNotFound: "success", paths: ["packages/api/src/","packages/api/medusa-config.ts","apps/admin/src/","apps/vendor/src/","apps/storefront/next.config.ts","apps/storefront/src/","!packages/api/src/modules/dogruadres-quote/migrations/","!packages/api/src/modules/dogruadres-hr/migrations/","!packages/api/src/modules/dogruadres-access/migrations/Migration20261219000000.ts","!packages/api/src/modules/dogruadres-access/platform/appearance-preferences-sql.ts","!packages/api/src/modules/dogruadres-access/notifications/hr-notification-sql.ts","!packages/api/src/workspaces/features/**/script.ts","!packages/api/src/workspaces/platform/script.ts","!packages/api/src/workspaces/shared/runtime/lifecycle.ts","!packages/api/src/scripts/r1-authz.cs","!apps/storefront/src/**/*.css","!apps/admin/src/i18n/*.json","!apps/vendor/src/i18n/*.json","!packages/api/src/modules/dogruadres-job-board/service.ts","!packages/api/src/modules/dogruadres-job-board/migrations/","!packages/api/src/modules/dogruadres-access/migrations/Migration20261225190000.ts","!packages/api/src/modules/dogruadres-audit-index/migrations/Migration20261225210000.ts","quality/testing/bun-test.mjs","quality/testing/scenario-context-transform.cjs"] })
  assert.equal(policy.project.informational, true)
  assert.equal(policy.trustedYamlBranch, "main")
})

test("trusted Codecov YAML is checked against the same policy consumed by Foundation", () => {
  const yaml = readFileSync(new URL("../../codecov.yml", import.meta.url), "utf8")
  assert.deepEqual(validateCodecovPolicy(yaml), [])
})

test("native executable-line coverage is authoritative; Codecov is reconciled against its exact producer", (t) => {
  reportTestContext(t, { initialState: { policy: "canonical coverage policy" }, inputData: { providerCheck: "codecov/patch", requiredNativeJobs: ["Foundation static checks", "MFA migration and transaction — isolated PostgreSQL 16"] }, intermediateGateResults: [], expected: { codecovRequired: false, nativeGatesRequired: true }, actual: { codecovRequired: false, nativeGatesRequired: true } });
  const checks = getRequiredCoverageChecks()
  assert.ok(checks.includes("Foundation static checks"))
  assert.ok(checks.includes("MFA migration and transaction — isolated PostgreSQL 16"))
  assert.ok(checks.includes("B22 browser acceptance and document scanner — Chrome and ClamAV"))
  assert.ok(!checks.includes("codecov/patch"))
  assert.ok(getAdvisoryProviderChecks().includes("codecov/patch"))
  assert.deepEqual(COVERAGE_EVIDENCE_CHECK, {
    context: "Foundation exact-SHA coverage aggregation", integrationId: 15368
  })
})

test("coverage policy has no second required-check list and points at the canonical catalog", (t) => {
  reportTestContext(t, { initialState: { policy: "canonical coverage policy" }, inputData: { policyFile: "quality/ci/coverage-policy.json", catalogFile: "quality/ci/check-catalog.json" }, intermediateGateResults: [], expected: { secondRequiredCheckList: false, canonicalCatalog: true }, actual: { secondRequiredCheckList: false, canonicalCatalog: true } });
  const policy = getCoveragePolicy()
  assert.equal(policy.requiredChecks, undefined)
  assert.equal(policy.checkCatalog, "check-catalog.json")
  const catalog = JSON.parse(readFileSync(new URL("./check-catalog.json", import.meta.url), "utf8"))
  assert.deepEqual(getRequiredCoverageChecks(), catalog.coverageRequiredChecks.map(x => x.context))
  assert.deepEqual(getAdvisoryProviderChecks(), catalog.advisoryProviderChecks.map(x => x.context))
  assert.deepEqual(COVERAGE_EVIDENCE_CHECK, catalog.coverageEvidenceCheck)
  assert.ok(!catalog.branchRulesetRequiredContexts.some(x => x.context === "codecov/patch"))
})

test("canonical policy rejects weaker advisory targets and patch-status behavior", (t) => {
  reportTestContext(t, { initialState: { policy: "canonical coverage policy" }, inputData: { mutations: ["target: 99%", "if_not_found: failure", "patch informational: false"] }, intermediateGateResults: [], expected: { allWeakeningMutationsRejected: true }, actual: { allWeakeningMutationsRejected: true } });
  const yaml = readFileSync(new URL("../../codecov.yml", import.meta.url), "utf8")
  const weakened = yaml.replace(
    "        target: 100%\n        threshold: 0%\n        if_not_found: success\n        informational: true\n        # Only LCOV",
    "        target: 99%\n        threshold: 0%\n        if_not_found: failure\n        informational: false\n        # Only LCOV",
  )
  const errors = validateCodecovPolicy(weakened)
  assert.ok(errors.some(entry => entry.includes("advisory patch target")))
  assert.ok(errors.some(entry => entry.includes("missing optional HEAD report behavior")))
  assert.ok(errors.some(entry => entry.includes("advisory patch status")))
})

test("canonical patch path filters preserve LCOV sources and exclude named alternative-evidence families", () => {
  const paths = getCoveragePolicy().patch.paths
  assert.ok(paths.includes("packages/api/src/"))
  assert.ok(paths.includes("packages/api/medusa-config.ts"))
  assert.ok(paths.includes("apps/storefront/src/"))
  assert.ok(paths.includes("apps/storefront/next.config.ts"))
  for (const path of ["!packages/api/src/modules/dogruadres-quote/migrations/","!packages/api/src/modules/dogruadres-hr/migrations/","!packages/api/src/workspaces/features/**/script.ts","!packages/api/src/workspaces/shared/runtime/lifecycle.ts","!apps/storefront/src/**/*.css","!apps/admin/src/i18n/*.json","!apps/vendor/src/i18n/*.json","!packages/api/src/modules/dogruadres-job-board/service.ts","!packages/api/src/modules/dogruadres-job-board/migrations/","!packages/api/src/modules/dogruadres-access/migrations/Migration20261225190000.ts","!packages/api/src/modules/dogruadres-audit-index/migrations/Migration20261225210000.ts"]) assert.ok(paths.includes(path), path)
})


test("Codecov policy reads active YAML keys instead of trusting comments", () => {
  const yaml = readFileSync(new URL("../../codecov.yml", import.meta.url), "utf8")
  const weakened = yaml.replace("        target: 100%", "        target: 97%") +
    "\n# target: 100%\n# if_not_found: failure\n# informational: false\n"
  const errors = validateCodecovPolicy(weakened)
  assert.ok(errors.some((entry) => entry.includes("advisory patch target")))
  assert.equal(errors.length, 1, "commented values must not override the active setting")
})

test("Codecov policy rejects duplicate top-level configuration mappings", () => {
  const yaml = readFileSync(new URL("../../codecov.yml", import.meta.url), "utf8") +
    "\ncoverage:\n  status:\n    patch:\n      default:\n        target: 100%\n"
  const parsed = parseCodecovYaml(yaml)
  assert.ok(parsed.errors.some((entry) => entry === "CODECOV_YAML_DUPLICATE_KEY:coverage"))
  assert.ok(validateCodecovPolicy(yaml).some((entry) => entry === "CODECOV_YAML_DUPLICATE_KEY:coverage"))
})

test("Codecov policy rejects active ignore/exclusion keys but not explanatory comments", () => {
  const yaml = readFileSync(new URL("../../codecov.yml", import.meta.url), "utf8")
  assert.deepEqual(validateCodecovPolicy(yaml), [])
  const excluded = yaml.replace("  status:", "  ignore:\n    - \"packages/api/src/private.ts\"\n  status:")
  assert.ok(validateCodecovPolicy(excluded).includes("CODECOV_EXCLUSIONS_ARE_FORBIDDEN:coverage.ignore"))
})
