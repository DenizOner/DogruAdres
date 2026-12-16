// Coverage completeness guard: verifies every changed DogruAdres-owned
// production source file is represented in the LCOV reports that will be
// uploaded to Codecov. Runs before Codecov upload in the Foundation static
// job. Fails closed on any gap: missing file, missing line record, or
// uncovered changed executable line.
//
// Usage:
//   node quality/ci/coverage-completeness.mjs \
//     --base-sha <base SHA> --head-sha <head SHA> \
//     --lcov-reports <comma-separated lcov paths> \
//     --source-roots <comma-separated source roots>
//
// Exit codes: 0 = all changed production files measured; 1 = gap found or
// ambiguous input (fail closed).
import { execFileSync } from "node:child_process"
import { readFileSync, statSync } from "node:fs"
import { pathToFileURL } from "node:url"

const REPO_ROOT = process.cwd()

// DogruAdres-owned production source roots. Migrations are production code
// (Gap E.C) and remain in scope; they need instrumentation but are not
// exempt from the completeness check.
const DEFAULT_SOURCE_ROOTS = [
  "packages/api/src/",
  "packages/api/scripts/",
  "apps/storefront/src/",
  "apps/admin/src/",
  "apps/vendor/src/",
]

// Paths that are never "production source" even under a source root.
const EXCLUDE_PATTERNS = [
  "/__tests__/",
  ".test.",
  ".spec.",
  ".d.ts",
  "package.json",
  "tsconfig.json",
  "bun.lock",
  "yarn.lock",
  "pnpm-lock.yaml",
  "/node_modules/",
  "/dist/",
  "/.medusa/",
  ".snapshot-",
  ".snap",
]

function parseArgs(argv) {
  const args = { baseSha: null, headSha: null, lcovReports: [], sourceRoots: [...DEFAULT_SOURCE_ROOTS] }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === "--base-sha") args.baseSha = argv[++i]
    else if (a === "--head-sha") args.headSha = argv[++i]
    else if (a === "--lcov-reports") args.lcovReports = argv[++i].split(",").filter(Boolean)
    else if (a === "--source-roots") args.sourceRoots = argv[++i].split(",").filter(Boolean)
    else if (a.startsWith("--base-sha=")) args.baseSha = a.slice("--base-sha=".length)
    else if (a.startsWith("--head-sha=")) args.headSha = a.slice("--head-sha=".length)
    else if (a.startsWith("--lcov-reports=")) args.lcovReports = a.slice("--lcov-reports=".length).split(",").filter(Boolean)
    else if (a.startsWith("--source-roots=")) args.sourceRoots = a.slice("--source-roots=".length).split(",").filter(Boolean)
  }
  return args
}

function sha(s) {
  return typeof s === "string" && /^[a-f0-9]{40}$/.test(s)
}

function isProductionSource(relPath, sourceRoots) {
  const posix = relPath.split("\\").join("/")
  const underRoot = sourceRoots.some((r) => posix.startsWith(r))
  if (!underRoot) return false
  return !EXCLUDE_PATTERNS.some((p) => posix.includes(p))
}

// Parse LCOV into: Map<sfPath, Map<lineNo, count>>
function parseLcov(reportPath) {
  const text = readFileSync(reportPath, "utf8")
  const lines = text.split("\n")
  const byFile = new Map()
  let currentSf = null
  for (const line of lines) {
    if (line.startsWith("SF:")) {
      currentSf = line.slice(3)
      if (!byFile.has(currentSf)) byFile.set(currentSf, new Map())
    } else if (line.startsWith("DA:") && currentSf) {
      const m = line.slice(3).match(/^(\d+),(\d+)$/)
      if (m) {
        const lineMap = byFile.get(currentSf)
        lineMap.set(Number(m[1]), Number(m[2]))
      }
    } else if (line === "end_of_record") {
      currentSf = null
    }
  }
  return byFile
}

function loadAllCoverage(reportPaths) {
  const combined = new Map()
  for (const p of reportPaths) {
    try {
      const byFile = parseLcov(p)
      for (const [sf, lineMap] of byFile) {
        if (!combined.has(sf)) combined.set(sf, new Map())
        const existing = combined.get(sf)
        for (const [line, count] of lineMap) {
          // Max-wins: a line covered in any report is covered.
          const prev = existing.get(line) ?? 0
          existing.set(line, Math.max(prev, count))
        }
      }
    } catch {
      // Missing/unreadable report is reported by the caller; skip here.
    }
  }
  return combined
}

// Normalize an LCOV SF: path to repo-root-relative form used by the
// workflow's sed normalization (packages/api/src/..., apps/*/src/...).
function normalizeSf(sf) {
  const posix = sf.split("\\").join("/")
  // Strip leading ./ or /
  let n = posix.replace(/^(\.\/|\/)+/, "")
  return n
}

function getChangedFiles(baseSha, headSha) {
  const out = execFileSync("git", ["diff", baseSha, headSha, "--name-only", "--diff-filter=ACM"], {
    cwd: REPO_ROOT,
    encoding: "utf8",
    maxBuffer: 50 * 1024 * 1024,
  })
  return out.split("\n").filter(Boolean).map((p) => p.split("\\").join("/"))
}

function getChangedNewLines(baseSha, headSha, file) {
  // Returns a Set of new-file line numbers added in the diff.
  const out = execFileSync("git", ["diff", baseSha, headSha, "-U0", "--", file], {
    cwd: REPO_ROOT,
    encoding: "utf8",
    maxBuffer: 50 * 1024 * 1024,
  })
  const added = new Set()
  let currentNewStart = null
  let currentNewCount = null
  for (const line of out.split("\n")) {
    const hunk = line.match(/^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/)
    if (hunk) {
      currentNewStart = Number(hunk[1])
      currentNewCount = Number(hunk[2] ?? 1)
      continue
    }
    if (currentNewStart !== null && line.startsWith("+") && !line.startsWith("+++")) {
      added.add(currentNewStart)
      currentNewStart++
      currentNewCount--
      if (currentNewCount <= 0) {
        currentNewStart = null
        currentNewCount = null
      }
    } else if (currentNewStart !== null && !line.startsWith("-") && !line.startsWith("+++") && !line.startsWith("---")) {
      // Context line advances the new-file counter.
      currentNewStart++
      currentNewCount--
      if (currentNewCount <= 0) {
        currentNewStart = null
        currentNewCount = null
      }
    }
    if (line.startsWith("diff --git")) {
      currentNewStart = null
      currentNewCount = null
    }
  }
  return added
}

function main() {
  const args = parseArgs(process.argv.slice(2))
  const failures = []

  if (!sha(args.baseSha)) {
    failures.push("INVALID_BASE_SHA")
    console.error("ERROR: --base-sha must be a full 40-hex SHA")
  }
  if (!sha(args.headSha)) {
    failures.push("INVALID_HEAD_SHA")
    console.error("ERROR: --head-sha must be a full 40-hex SHA")
  }
  if (args.lcovReports.length === 0) {
    failures.push("NO_LCOV_REPORTS")
    console.error("ERROR: --lcov-reports must list at least one LCOV report path")
  }
  if (failures.length) process.exit(1)

  // Fail closed: every report must exist and be non-empty.
  for (const r of args.lcovReports) {
    try {
      const st = statSync(r)
      if (!st || st.size === 0) {
        failures.push(`EMPTY_REPORT:${r}`)
        console.error(`ERROR: LCOV report is empty or missing: ${r}`)
      }
    } catch {
      failures.push(`MISSING_REPORT:${r}`)
      console.error(`ERROR: LCOV report not found: ${r}`)
    }
  }
  if (failures.length) process.exit(1)

  const coverage = loadAllCoverage(args.lcovReports)
  const changedFiles = getChangedFiles(args.baseSha, args.headSha)
  const productionChanged = changedFiles.filter((f) => isProductionSource(f, args.sourceRoots))

  if (productionChanged.length === 0) {
    console.log("coverage-completeness: no changed DogruAdres production source files")
    process.exit(0)
  }

  // Build lookup: normalized SF path → line map.
  const sfIndex = new Map()
  for (const [sf, lineMap] of coverage) sfIndex.set(normalizeSf(sf), lineMap)

  const unmeasured = []
  const uncoveredLines = []
  for (const file of productionChanged) {
    const lineMap = sfIndex.get(file)
    if (!lineMap) {
      unmeasured.push(file)
      continue
    }
    const addedLines = getChangedNewLines(args.baseSha, args.headSha, file)
    if (addedLines.size === 0) continue
    for (const lineNo of addedLines) {
      const count = lineMap.get(lineNo)
      if (count === undefined) {
        // No DA record → not measured.
        uncoveredLines.push(`${file}:${lineNo} (no DA record)`)
      } else if (count === 0) {
        uncoveredLines.push(`${file}:${lineNo} (execution count 0)`)
      }
    }
  }

  if (unmeasured.length) {
    console.log("coverage-completeness: UNMEASURED changed production files:")
    for (const f of unmeasured) console.log(`  UNMEASURED ${f}`)
  }
  if (uncoveredLines.length) {
    console.log("coverage-completeness: uncovered changed executable lines:")
    for (const u of uncoveredLines) console.log(`  UNCOVERED ${u}`)
  }

  if (unmeasured.length || uncoveredLines.length) {
    console.log(
      `coverage-completeness: FAIL (${unmeasured.length} unmeasured files, ${uncoveredLines.length} uncovered lines)`,
    )
    process.exit(1)
  }

  console.log(
    `coverage-completeness: PASS (${productionChanged.length} changed production file(s) fully measured across ${coverage.size} source file(s) in coverage data)`,
  )
  process.exit(0)
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main()
}
