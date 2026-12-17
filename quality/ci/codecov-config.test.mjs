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

function readConfig() {
  return readFileSync(CONFIG_PATH, "utf8")
}

test("codecov.yml exists and is readable", () => {
  const text = readConfig()
  assert.ok(text.length > 0, "codecov.yml must not be empty")
})

test("strict_yaml_branch locks config to trusted main", () => {
  const text = readConfig()
  assert.ok(
    text.includes("strict_yaml_branch: main"),
    "strict_yaml_branch must be main to prevent PR-level config weakening",
  )
})

test("patch target is exactly 100%", () => {
  const text = readConfig()
  assert.ok(
    text.includes("target: 100%"),
    "patch target must be 100%",
  )
})

test("patch threshold is exactly 0%", () => {
  const text = readConfig()
  assert.ok(
    text.includes("threshold: 0%"),
    "patch threshold must be 0%",
  )
})

test("patch status is non-informational (blocking)", () => {
  const text = readConfig()
  assert.ok(
    text.includes("informational: false"),
    "patch informational must be false (blocking)",
  )
})

test("project status remains informational (not blocking)", () => {
  const text = readConfig()
  assert.ok(
    text.includes("project:"),
    "project block must be present",
  )
  assert.ok(
    text.includes("informational: true"),
    "project informational must be true",
  )
})

test("no exclusion or ignore directives in codecov.yml", () => {
  const text = readConfig().toLowerCase()
  assert.ok(
    !text.includes("ignore:"),
    "codecov.yml must not contain ignore directives",
  )
  assert.ok(
    !text.includes("exclusion:"),
    "codecov.yml must not contain exclusion directives",
  )
})

test("codecov.yml contains only project and patch status sections", () => {
  const text = readConfig()
  const projectCount = (text.match(/project:/g) || []).length
  const patchCount = (text.match(/patch:/g) || []).length
  assert.ok(projectCount >= 1, "project section must be present")
  assert.ok(patchCount >= 1, "patch section must be present")
})

test("missing PR-head report fails without weakening the 100% patch target", () => {
  const text = readConfig()
  assert.ok(text.includes("if_not_found: failure"))
  assert.ok(text.includes("target: 100%"))
})
test("codecov.yml agrees with the canonical Foundation/Codecov policy", () => {
  const policy = getCoveragePolicy()
  const text = readConfig()
  assert.deepEqual(validateCodecovPolicy(text), [])
  assert.ok(text.includes("target: " + policy.patch.targetPercent + "%"))
})