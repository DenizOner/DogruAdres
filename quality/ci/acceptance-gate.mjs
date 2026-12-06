/**
 * Fail-closed final acceptance gate evaluator for Identity Organization Foundation.
 * Never infers PASS from missing, cancelled, skipped-when-required, or mismatched-SHA evidence.
 */

export const REQUIRED_DRAFT_JOBS = ["static", "build"]
export const REQUIRED_READY_JOBS = [
  "static",
  "build",
  "codeql-javascript-typescript",
  "r1-windows-authz",
  "mfa-postgres16",
  "b22-browser-acceptance",
  "b22-browser-admin-vehicle-verify",
]

export function evaluateAcceptanceGate(input) {
  const {
    eventName,
    isDraft,
    docsOnly,
    expectedHeadSha,
    actualHeadSha,
    jobs = {},
    requiredArtifacts = [],
    presentArtifacts = [],
  } = input ?? {}

  const errors = []

  if (!expectedHeadSha || !actualHeadSha || expectedHeadSha !== actualHeadSha) {
    errors.push(`SHA mismatch or missing provenance: expected=${expectedHeadSha ?? "none"} actual=${actualHeadSha ?? "none"}`)
  }

  if (eventName === "workflow_dispatch") {
    return {
      passed: errors.length === 0,
      mode: "workflow_dispatch",
      errors,
    }
  }

  // Static & build must always succeed on PRs (including draft / docs-only)
  for (const job of REQUIRED_DRAFT_JOBS) {
    const res = jobs[job]
    if (res !== "success") {
      errors.push(`Required base job '${job}' did not succeed (result=${res ?? "missing"})`)
    }
  }

  const legitimateReadySkip = Boolean(isDraft) || (Boolean(docsOnly) && jobs.static === "success")

  if (legitimateReadySkip) {
    return {
      passed: errors.length === 0,
      mode: isDraft ? "draft" : "docs_only",
      errors,
    }
  }

  // Ready non-docs-only PR: every single ready job must be 'success'
  for (const job of REQUIRED_READY_JOBS) {
    const res = jobs[job]
    if (res !== "success") {
      errors.push(`Mandatory ready job '${job}' failed gate (result=${res ?? "missing"})`)
    }
  }

  for (const artifact of requiredArtifacts) {
    if (!presentArtifacts.includes(artifact)) {
      errors.push(`Mandatory acceptance artifact missing: ${artifact}`)
    }
  }

  return {
    passed: errors.length === 0,
    mode: "ready_full",
    errors,
  }
}

function main() {
  const raw = process.env.ACCEPTANCE_GATE_INPUT
  if (!raw) {
    console.error("FAIL acceptance-gate: ACCEPTANCE_GATE_INPUT is missing")
    process.exit(1)
  }
  const input = JSON.parse(raw)
  const result = evaluateAcceptanceGate(input)
  if (!result.passed) {
    console.error(`FAIL acceptance-gate [${result.mode}]: ${result.errors.join("; ")}`)
    process.exit(1)
  }
  console.log(`PASS acceptance-gate [${result.mode}]: all required jobs and provenance verified for ${input.actualHeadSha}`)
}

if (import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith("acceptance-gate.mjs")) {
  main()
}
