// Tests for Codecov patch coverage configuration (Gap A).
// Validates that codecov.yml enforces the approved blocking patch policy
// and locks configuration to trusted main via strict_yaml_branch.
// YAML structure was separately validated with Bun.YAML.parse and
// codecov.io/validate (returns "Valid!").
import { test } from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { getCoveragePolicy, validateCodecovPolicy } from "./coverage-policy.mjs"

const CONFIG_PATH = join(process.cwd(), "codecov.yml")
const FOUNDATION_WORKFLOW_PATH = join(process.cwd(), ".github/workflows/identity-organization-foundation.yml")

function readConfig() {
  return readFileSync(CONFIG_PATH, "utf8")
}

test("codecov.yml exists and is readable", () => {
  const text = readConfig()
  assert.ok(text.length > 0, "codecov.yml must not be empty")
})

test("active Codecov YAML enforces the trusted branch, strict patch and project policies", () => {
  const text = readConfig()
  assert.deepEqual(validateCodecovPolicy(text), [])
})

test("comments cannot spoof weakened active Codecov settings", () => {
  const text = readConfig()
  const weakened = text.replace("        target: 100%", "        target: 97%") + "\n# target: 100%\n"
  assert.ok(validateCodecovPolicy(weakened).some((entry) => entry.includes("advisory patch target")))
})

test("codecov.yml agrees with the canonical Foundation/Codecov policy", () => {
  const policy = getCoveragePolicy()
  const text = readConfig()
  assert.deepEqual(validateCodecovPolicy(text), [])
  assert.ok(text.includes("target: " + policy.patch.targetPercent + "%"))
})
test("Foundation Codecov upload uses only normalized reports and disables workspace discovery", () => {
  const workflow = readFileSync(FOUNDATION_WORKFLOW_PATH, "utf8")
  const marker = "      - name: Upload coverage reports to Codecov\\n"
  const start = workflow.indexOf(marker)
  assert.notEqual(start, -1, "Foundation must keep an explicit Codecov upload step")
  const nextStep = workflow.indexOf("\\n      - name:", start + marker.length)
  const step = workflow.slice(start, nextStep === -1 ? undefined : nextStep)
  assert.match(step, /^\\s+files: \\$\\{\\{ steps\\.coverage_normalize\\.outputs\\.files \\}\\}$/m,
    "Codecov must receive only the normalized LCOV file list")
  assert.match(step, /^\\s+disable_search: true$/m,
    "automatic discovery must not append stale/raw workspace reports")
})
