import { readFileSync } from "node:fs"

const POLICY = JSON.parse(readFileSync(new URL("./coverage-policy.json", import.meta.url), "utf8"))

if (POLICY.patch?.targetPercent !== 100 || POLICY.patch?.thresholdPercent !== 0 || POLICY.patch?.informational !== false || POLICY.patch?.ifNotFound !== "failure") {
  throw new Error("INVALID_COVERAGE_POLICY: patch must remain blocking at 100%, threshold 0%, if_not_found failure")
}
if (POLICY.project?.informational !== true || POLICY.trustedYamlBranch !== "main") {
  throw new Error("INVALID_COVERAGE_POLICY: project status must remain informational and YAML must be locked to main")
}
if (!Array.isArray(POLICY.patch.paths) || POLICY.patch.paths.length === 0) {
  throw new Error("INVALID_COVERAGE_POLICY: patch paths must explicitly define LCOV and alternative-evidence scope")
}

export function getCoveragePolicy() { return POLICY }

export function validateCodecovPolicy(text) {
  const errors = []
  const expected = [
    ["strict_yaml_branch: " + POLICY.trustedYamlBranch, "trusted YAML branch"],
    ["target: " + POLICY.patch.targetPercent + "%", "blocking patch target"],
    ["threshold: " + POLICY.patch.thresholdPercent + "%", "patch threshold"],
    ["if_not_found: " + POLICY.patch.ifNotFound, "missing HEAD report behavior"],
    ["informational: " + String(POLICY.patch.informational), "blocking patch status"],
    ["informational: " + String(POLICY.project.informational), "informational project status"],
    ...POLICY.patch.paths.map((path) => ['- "' + path + '"', "patch path filter " + path]),
  ]
  for (const [value, label] of expected) {
    if (!text.includes(value)) errors.push("CODECOV_CONFIG_MISMATCH:" + label + " expected " + value)
  }
  if (/^\s*(?:ignore|exclusion):/im.test(text)) errors.push("CODECOV_EXCLUSIONS_ARE_FORBIDDEN")
  return errors
}

export function getRequiredCoverageChecks() { return [...POLICY.requiredChecks] }
