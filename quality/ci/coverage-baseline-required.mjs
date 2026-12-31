import { execFileSync } from "node:child_process"
import { isCoverageEligibleSource, parseNameStatusOutput } from "./coverage-completeness.mjs"
import { pathToFileURL } from "node:url"
import { isCodecovPatchPathIncluded } from "./coverage-source-matrix.mjs"

const WORKFLOW_PATH = ".github/workflows/coverage-main-baseline.yml"

export function getChangedCodecovSources(baseSha, headSha, cwd = process.cwd()) {
  const output = execFileSync("git", [
    "diff", "--find-renames", baseSha + "..." + headSha, "--name-status"
  ], { cwd, encoding: "utf8", maxBuffer: 50 * 1024 * 1024 })
  const records = parseNameStatusOutput(output)
  const ambiguous = records.filter((record) => record.status === "AMBIGUOUS")
  if (ambiguous.length) {
    throw new Error("AMBIGUOUS_CHANGED_FILE_STATUS:" + ambiguous.map((record) => record.raw).join(";"))
  }
  const eligible = []
  for (const record of records) {
    if (record.status === "D") continue
    const path = record.newPath ?? record.oldPath
    if (!path) continue
    if (!isCoverageEligibleSource(path)) continue
    if (!isCodecovPatchPathIncluded(path)) continue
    eligible.push(path)
  }
  return [...new Set(eligible)].sort()
}

export function isTrustedBaselineRun(run, baseSha) {
  return Boolean(
    run &&
    run.head_sha === baseSha &&
    run.head_branch === "main" &&
    run.path === WORKFLOW_PATH &&
    ["push", "workflow_dispatch"].includes(run.event) &&
    run.status === "completed" &&
    run.conclusion === "success"
  )
}

export function hasTrustedBaselineArtifact(artifacts, baseSha) {
  const expectedName = "dogruadres-main-baseline-" + baseSha
  return (artifacts ?? []).some((artifact) =>
    artifact.name === expectedName &&
    artifact.expired !== true &&
    Number(artifact.size_in_bytes) > 0
  )
}

export function isPendingTrustedBaselineRun(run, baseSha) {
  return Boolean(
    run &&
    run.head_sha === baseSha &&
    run.head_branch === "main" &&
    run.path === WORKFLOW_PATH &&
    ["push", "workflow_dispatch"].includes(run.event) &&
    ["queued", "requested", "waiting", "in_progress", "pending"].includes(run.status)
  )
}

function sleepSync(milliseconds) {
  if (milliseconds <= 0) return
  const waiter = new Int32Array(new SharedArrayBuffer(Int32Array.BYTES_PER_ELEMENT))
  Atomics.wait(waiter, 0, 0, milliseconds)
}

function ghJson(endpoint) {
  const raw = execFileSync("gh", ["api", endpoint], {
    encoding: "utf8",
    maxBuffer: 20 * 1024 * 1024,
  })
  return JSON.parse(raw)
}

function main() {
  const baseSha = process.env.PR_BASE_SHA ?? ""
  const headSha = process.env.PR_HEAD_SHA ?? ""
  const repository = process.env.GITHUB_REPOSITORY ?? ""
  if (!/^[a-f0-9]{40}$/.test(baseSha) || !/^[a-f0-9]{40}$/.test(headSha)) {
    throw new Error("PR_BASE_SHA_AND_PR_HEAD_SHA_MUST_BE_FULL_40_HEX")
  }
  if (!/^[^/]+\/[^/]+$/.test(repository)) {
    throw new Error("GITHUB_REPOSITORY_MUST_BE_OWNER_SLASH_NAME")
  }

  const changed = getChangedCodecovSources(baseSha, headSha)
  if (changed.length === 0) {
    console.log("coverage-baseline: NOT_REQUIRED (no changed production source included by Codecov patch paths)")
    return
  }

  const endpoint = "repos/" + repository +
    "/actions/workflows/coverage-main-baseline.yml/runs?head_sha=" + baseSha + "&per_page=100"
  const startedAt = Date.now()
  const deadline = startedAt + 20 * 60 * 1000
  const discoveryGraceMs = 30 * 1000
  const pollIntervalMs = 10 * 1000

  // A main push starts this baseline workflow and the PR workflow nearly at
  // the same time. Do not turn that normal scheduling race into a false
  // Foundation failure: wait for the exact-base native LCOV artifact.
  // Codecov upload is optional; absent or failed native baseline production
  // still fails closed.
  for (;;) {
    const response = ghJson(endpoint)
    const runs = response.workflow_runs ?? []
    const successfulRuns = runs
      .filter((run) => isTrustedBaselineRun(run, baseSha))
      .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))

    for (const run of successfulRuns) {
      const artifactResponse = ghJson("repos/" + repository + "/actions/runs/" + run.id + "/artifacts?per_page=100")
      if (hasTrustedBaselineArtifact(artifactResponse.artifacts, baseSha)) {
        console.log("coverage-baseline: PASS exact main SHA=" + baseSha + " run=" + run.id +
          " artifact=dogruadres-main-baseline-" + baseSha + " changed_sources=" + changed.length)
        return
      }
    }

    const pendingRuns = runs.filter((run) => isPendingTrustedBaselineRun(run, baseSha))
    const exactBaseRuns = runs.filter((run) =>
      run?.head_sha === baseSha &&
      run?.head_branch === "main" &&
      run?.path === WORKFLOW_PATH &&
      ["push", "workflow_dispatch"].includes(run?.event)
    )
    const firstRunDiscoveryPending = exactBaseRuns.length === 0 &&
      Date.now() - startedAt < discoveryGraceMs
    const remainingMs = deadline - Date.now()

    if (remainingMs <= 0 || (pendingRuns.length === 0 && !firstRunDiscoveryPending)) break

    const reason = pendingRuns.length
      ? pendingRuns.map((run) => run.status).join(",")
      : "waiting-for-run-registration"
    console.log("coverage-baseline: WAIT exact main SHA=" + baseSha + " status=" + reason)
    sleepSync(Math.min(pollIntervalMs, remainingMs))
  }

  console.error("coverage-baseline: FAIL no successful trusted-main LCOV artifact for exact PR base SHA")
  console.error("  required workflow: " + WORKFLOW_PATH)
  console.error("  required base SHA: " + baseSha)
  console.error("  required artifact: dogruadres-main-baseline-" + baseSha)
  console.error("  changed Codecov sources:")
  for (const path of changed) console.error("    " + path)
  process.exit(1)
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { main() }
  catch (error) {
    console.error("coverage-baseline: FAIL", error instanceof Error ? error.message : String(error))
    process.exit(1)
  }
}
