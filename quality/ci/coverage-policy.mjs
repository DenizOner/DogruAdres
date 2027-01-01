import { readFileSync } from "node:fs"

const POLICY = JSON.parse(readFileSync(new URL("./coverage-policy.json", import.meta.url), "utf8"))
const CHECK_CATALOG = JSON.parse(readFileSync(new URL("./check-catalog.json", import.meta.url), "utf8"))
if (CHECK_CATALOG.schema !== "DA-CI-CHECK-CATALOG-v1" ||
    !Array.isArray(CHECK_CATALOG.plannerChecks) ||
    !CHECK_CATALOG.plannerChecks.every(check =>
      typeof check?.key === "string" &&
      typeof check?.context === "string" &&
      typeof check?.controllable === "boolean"
    ) ||
    !Array.isArray(CHECK_CATALOG.coverageRequiredChecks) ||
    !Array.isArray(CHECK_CATALOG.advisoryProviderChecks) ||
    !CHECK_CATALOG.coverageEvidenceCheck ||
    typeof CHECK_CATALOG.coverageEvidenceCheck.context !== "string" ||
    !Number.isSafeInteger(CHECK_CATALOG.coverageEvidenceCheck.integrationId) ||
    CHECK_CATALOG.coverageEvidenceCheck.integrationId < 1) {
  throw new Error("INVALID_CI_CHECK_CATALOG: canonical planner and coverage requirements are unavailable")
}

if (POLICY.patch?.targetPercent !== 100 || POLICY.patch?.thresholdPercent !== 0 ||
    POLICY.patch?.informational !== true || POLICY.patch?.ifNotFound !== "success") {
  throw new Error("INVALID_COVERAGE_POLICY: retain the 100% advisory patch target and tolerate missing optional reports")
}
if (POLICY.project?.informational !== true || POLICY.trustedYamlBranch !== "main") {
  throw new Error("INVALID_COVERAGE_POLICY: project status must remain informational and YAML must be locked to main")
}
if (!Array.isArray(POLICY.patch.paths) || POLICY.patch.paths.length === 0) {
  throw new Error("INVALID_COVERAGE_POLICY: patch paths must explicitly define LCOV and alternative-evidence scope")
}

export function getCoveragePolicy() { return POLICY }

function parseYamlScalar(value) {
  const trimmed = value.trim()
  if (trimmed.startsWith('"') && trimmed.endsWith('"')) return JSON.parse(trimmed)
  if (trimmed.startsWith("'") && trimmed.endsWith("'")) return trimmed.slice(1, -1).replace(/''/g, "'")
  if (trimmed === "true") return true
  if (trimmed === "false") return false
  if (/^-?\d+$/.test(trimmed)) return Number(trimmed)
  return trimmed
}

function stripYamlComment(line) {
  let quote = null
  let escaped = false
  for (let i = 0; i < line.length; i++) {
    const char = line[i]
    if (escaped) { escaped = false; continue }
    if (quote === '"' && char === "\\") { escaped = true; continue }
    if (quote) {
      if (char === quote) {
        if (quote === "'" && line[i + 1] === "'") { i++; continue }
        quote = null
      }
      continue
    }
    if (char === '"' || char === "'") { quote = char; continue }
    if (char === "#" && (i === 0 || /\s/.test(line[i - 1]))) return line.slice(0, i)
  }
  return line
}

// Deliberately small strict YAML reader for the repository's Codecov policy
// subset (nested mappings and scalar lists). It is not a general YAML parser.
// Duplicate keys, unsupported syntax and malformed indentation fail closed.
export function parseCodecovYaml(text) {
  const values = new Map()
  const lists = new Map()
  const stack = []
  const mappings = new Set()
  const errors = []
  const lines = String(text).replace(/\r\n/g, "\n").split("\n")

  for (let index = 0; index < lines.length; index++) {
    const uncommented = stripYamlComment(lines[index])
    if (!uncommented.trim() || uncommented.trim() === "---") continue
    const indent = uncommented.match(/^\s*/)[0].length
    const content = uncommented.trim()

    while (stack.length && stack[stack.length - 1].indent >= indent) stack.pop()

    if (content.startsWith("- ")) {
      if (!stack.length) {
        errors.push("CODECOV_YAML_LIST_WITHOUT_PARENT:" + (index + 1))
        continue
      }
      const parent = stack.map((item) => item.key).join(".")
      const value = parseYamlScalar(content.slice(2))
      if (!lists.has(parent)) lists.set(parent, [])
      lists.get(parent).push(value)
      continue
    }

    const match = content.match(/^([A-Za-z0-9_-]+):(?:\s*(.*))?$/)
    if (!match) {
      errors.push("CODECOV_YAML_UNSUPPORTED_SYNTAX:" + (index + 1))
      continue
    }
    const key = match[1]
    const rawValue = match[2] ?? ""
    const path = [...stack.map((item) => item.key), key].join(".")

    if (rawValue.trim() === "") {
      if (mappings.has(path) || values.has(path) || lists.has(path)) {
        errors.push("CODECOV_YAML_DUPLICATE_KEY:" + path)
      } else mappings.add(path)
      stack.push({ key, indent })
      continue
    }

    if (mappings.has(path) || values.has(path) || lists.has(path)) {
      errors.push("CODECOV_YAML_DUPLICATE_KEY:" + path)
      continue
    }
    try { values.set(path, parseYamlScalar(rawValue)) }
    catch { errors.push("CODECOV_YAML_INVALID_SCALAR:" + path + ":" + (index + 1)) }
  }

  const object = Object.create(null)
  for (const [path, value] of values) object[path] = value
  for (const [path, value] of lists) object[path] = value
  return { values, lists, object, errors }
}

export function validateCodecovPolicy(text) {
  const errors = []
  const parsed = parseCodecovYaml(text)
  errors.push(...parsed.errors)
  const values = parsed.values
  const lists = parsed.lists
  const expectedValues = [
    ["codecov.strict_yaml_branch", POLICY.trustedYamlBranch, "trusted YAML branch"],
    ["coverage.status.patch.default.target", POLICY.patch.targetPercent + "%", "advisory patch target"],
    ["coverage.status.patch.default.threshold", POLICY.patch.thresholdPercent + "%", "patch threshold"],
    ["coverage.status.patch.default.if_not_found", POLICY.patch.ifNotFound, "missing optional HEAD report behavior"],
    ["coverage.status.patch.default.informational", POLICY.patch.informational, "advisory patch status"],
    ["coverage.status.project.default.informational", POLICY.project.informational, "informational project status"],
  ]
  for (const [path, expected, label] of expectedValues) {
    if (values.get(path) !== expected) {
      errors.push("CODECOV_CONFIG_MISMATCH:" + label + " expected " + expected + " at " + path)
    }
  }
  const actualPaths = lists.get("coverage.status.patch.default.paths") ?? []
  const expectedPaths = POLICY.patch.paths
  // Codecov path filters are set-like: their order has no policy meaning.
  // Sorting still detects additions, removals and duplicate entries.
  if (JSON.stringify([...actualPaths].sort()) !== JSON.stringify([...expectedPaths].sort())) {
    errors.push("CODECOV_CONFIG_MISMATCH:patch path filters must exactly match canonical policy")
  }
  for (const path of [...values.keys(), ...lists.keys()]) {
    if (/(?:^|\.)(?:ignore|exclusion|exclusions)$/i.test(path)) {
      errors.push("CODECOV_EXCLUSIONS_ARE_FORBIDDEN:" + path)
    }
  }
  return [...new Set(errors)]
}

// Coverage source-matrix evidence must reference a real, controllable
// workflow check. This is broader than coverageRequiredChecks, which is the
// smaller subset required by the repository ruleset.
export function getCoverageEvidenceCheckContexts() {
  return CHECK_CATALOG.plannerChecks
    .filter(check => check.controllable)
    .map(check => check.context)
}

export function getRequiredCoverageChecks() {
  return CHECK_CATALOG.coverageRequiredChecks.map(check => check.context)
}

export function getAdvisoryProviderChecks() {
  return CHECK_CATALOG.advisoryProviderChecks.map(check => check.context)
}
