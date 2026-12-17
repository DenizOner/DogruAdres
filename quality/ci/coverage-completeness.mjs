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
// and remain in scope; they need instrumentation but are not exempt from
// the completeness check.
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
  // Non-executable data/config file extensions that are never production source.
  ".txt", ".md", ".json", ".yaml", ".yml", ".toml", ".ini", ".cfg", ".conf",
  ".gitignore", ".dockerignore", ".env",
  // Image/asset/build output extensions.
  ".png", ".jpg", ".jpeg", ".gif", ".svg", ".ico", ".woff", ".woff2", ".ttf", ".eot",
  ".mp4", ".mp3", ".wav", ".zip", ".tar", ".gz",
]

// Source-root scope decisions for production/build configuration files.
// Each entry is IN SCOPE or OUT OF SCOPE with a concrete justification.
const SCOPE_DECISIONS = {
  "packages/api/medusa-config.ts": {
    decision: "IN_SCOPE",
    reason: "Medusa backend configuration; contains executable JS/TS logic that affects runtime behavior",
  },
  "apps/storefront/next.config.ts": {
    decision: "IN_SCOPE",
    reason: "Next.js build configuration; contains executable TS logic that affects build/runtime behavior",
  },
  "apps/admin/vite.config.ts": {
    decision: "OUT_OF_SCOPE",
    reason: "Vite build configuration; declarative plugin/alias config, no DogruAdres business logic executable lines",
  },
  "apps/vendor/vite.config.ts": {
    decision: "OUT_OF_SCOPE",
    reason: "Vite build configuration; declarative plugin/alias config, no DogruAdres business logic executable lines",
  },
}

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

function posixPath(p) {
  return p.split("\\").join("/")
}

function isProductionSource(relPath, sourceRoots) {
  const posix = posixPath(relPath)
  const underRoot = sourceRoots.some((r) => posix.startsWith(r))
  if (!underRoot) return false
  return !EXCLUDE_PATTERNS.some((p) => posix.includes(p))
}

function isScopeConfigFile(relPath) {
  const posix = posixPath(relPath)
  return Object.hasOwn(SCOPE_DECISIONS, posix)
}

function scopeDecision(relPath) {
  const posix = posixPath(relPath)
  return SCOPE_DECISIONS[posix] ?? null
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
  const posix = posixPath(sf)
  // Strip leading ./ or /
  let n = posix.replace(/^(\.\/|\/)+/, "")
  return n
}

// Parse `git diff --name-status` output into change records.
// Returns array of { status, oldPath, newPath }.
// Statuses: A (added), C (copied), M (modified), R (renamed), T (type changed), D (deleted).
function getChangedFilesWithStatus(baseSha, headSha) {
  const out = execFileSync("git", ["diff", baseSha, headSha, "--name-status"], {
    cwd: REPO_ROOT,
    encoding: "utf8",
    maxBuffer: 50 * 1024 * 1024,
  })
  const records = []
  for (const line of out.split("\n").filter(Boolean)) {
    const parts = line.split("\t")
    if (parts.length < 1) continue
    const status = parts[0]
    if (status === "R" || status === "C") {
      // R100 oldPath\tnewPath or C100 oldPath\tnewPath
      if (parts.length >= 3) {
        records.push({ status, oldPath: posixPath(parts[1]), newPath: posixPath(parts[2]) })
      } else {
        // Ambiguous rename/copy without clear paths → fail closed
        records.push({ status: "AMBIGUOUS", oldPath: null, newPath: null, raw: line })
      }
    } else if (status === "T") {
      // Type change: oldPath\tnewPath (same content, different mode/type)
      if (parts.length >= 3) {
        records.push({ status, oldPath: posixPath(parts[1]), newPath: posixPath(parts[2]) })
      } else {
        records.push({ status: "AMBIGUOUS", oldPath: null, newPath: null, raw: line })
      }
    } else if (status === "A" || status === "M") {
      if (parts.length >= 2) {
        records.push({ status, oldPath: null, newPath: posixPath(parts[1]) })
      }
    } else if (status === "D") {
      // Deleted: oldPath only
      if (parts.length >= 2) {
        records.push({ status, oldPath: posixPath(parts[1]), newPath: null })
      }
    } else {
      // Unknown status → fail closed
      records.push({ status: "AMBIGUOUS", oldPath: null, newPath: null, raw: line })
    }
  }
  return records
}

// Returns the Set of new-file line numbers added in the diff for a given file.
// Uses -U0 (no context) to only capture added lines.
function getChangedNewLines(baseSha, headSha, file) {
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

// TypeScript declaration/structure lines are not executable statements.
// Istanbul/LCOV intentionally emits no DA record for method signatures,
// class declarations or closing braces. Treating these as executable causes
// false uncovered-line failures even when the method body is executed.
// This does NOT exempt the method body: every executable body line remains
// covered by the normal fail-closed check below.
function isTypeScriptStructuralLine(trimmed) {
  if (/^[})\]]+[;,]?$/.test(trimmed)) return true
  if (/^(?:export\s+)?(?:abstract\s+)?class\s+[A-Za-z_$][\w$]*(?:\s+extends\s+[^{}]+)?\s*\{$/.test(trimmed)) return true
  // Control-flow headers are executable coverage points, not method signatures.
  if (/^(?:if|for|while|switch|catch|with)\b/.test(trimmed)) return false
  if (/^(?:(?:public|private|protected|static|override|readonly|abstract|declare|async)\s+)*[A-Za-z_$][\w$]*\s*\([^;{}]*\)\s*(?::\s*[^={]+)?\s*\{$/.test(trimmed)) return true
  return false
}

// Source-aware executable line detection.
// Heuristic: a line is potentially executable if it is not blank,
// not a single-line comment, and not inside a block comment region.
// This is intentionally conservative: if we cannot determine executable
// status, we treat the line as needing coverage (fail closed).
function isExecutableLine(lineText, inBlockComment) {
  const trimmed = lineText.trim()

  // Blank line → not executable
  if (trimmed.length === 0) return { executable: false, inBlockComment }

  // No LCOV DA record is expected for syntax-only TypeScript structure.
  if (isTypeScriptStructuralLine(trimmed)) {
    return { executable: false, inBlockComment }
  }

  // Track block comment state
  let inBlock = inBlockComment
  let cursor = trimmed

  // Handle /* ... */ block comments on this line
  const blockStart = cursor.indexOf("/*")
  const blockEnd = cursor.indexOf("*/")

  if (blockStart !== -1 && blockEnd !== -1 && blockEnd > blockStart) {
    // Block comment opens and closes on same line
    const before = cursor.slice(0, blockStart).trim()
    const after = cursor.slice(blockEnd + 2).trim()
    const rest = (before + " " + after).trim()
    if (rest.length === 0 || rest.startsWith("//")) return { executable: false, inBlockComment: false }
    // There's code outside the block comment → potentially executable
    return { executable: true, inBlockComment: false }
  }

  if (blockStart !== -1 && (blockEnd === -1 || blockEnd < blockStart)) {
    // Block comment opens but doesn't close on this line
    const before = cursor.slice(0, blockStart).trim()
    if (before.length === 0 || before.startsWith("//")) return { executable: false, inBlockComment: true }
    return { executable: true, inBlockComment: true }
  }

  if (inBlock) {
    // We're inside a block comment from a previous line
    if (blockEnd !== -1) {
      // Block comment closes on this line
      const after = cursor.slice(blockEnd + 2).trim()
      if (after.length === 0 || after.startsWith("//")) return { executable: false, inBlockComment: false }
      return { executable: true, inBlockComment: false }
    }
    return { executable: false, inBlockComment: true }
  }

  // Single-line comment → not executable
  if (trimmed.startsWith("//")) return { executable: false, inBlockComment: false }

  // Anything else → potentially executable (fail closed: treat as needing coverage)
  return { executable: true, inBlockComment: false }
}

// Get executable added line numbers for a file, using source-aware detection.
function getExecutableAddedLines(baseSha, headSha, file) {
  const allAdded = getChangedNewLines(baseSha, headSha, file)
  if (allAdded.size === 0) return new Set()

  // Read the head version of the file to check line content.
  let fileContent
  try {
    fileContent = readFileSync(file, "utf8").split("\n")
  } catch {
    // File doesn't exist in working tree (e.g., deleted) → can't analyze.
    // Return all added lines as potentially executable (fail closed).
    return allAdded
  }

  const executable = new Set()
  let inBlockComment = false
  for (const lineNo of allAdded) {
    // Line numbers are 1-indexed.
    const lineText = fileContent[lineNo - 1] ?? ""
    const result = isExecutableLine(lineText, inBlockComment)
    inBlockComment = result.inBlockComment
    if (result.executable) executable.add(lineNo)
  }
  return executable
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
  const records = getChangedFilesWithStatus(args.baseSha, args.headSha)

  // Check for ambiguous statuses first (fail closed).
  const ambiguous = records.filter((r) => r.status === "AMBIGUOUS")
  if (ambiguous.length > 0) {
    console.error("ERROR: ambiguous or unsupported diff status(es), failing closed:")
    for (const a of ambiguous) console.error(`  AMBIGUOUS: ${a.raw ?? a.status}`)
    process.exit(1)
  }

  // Determine production changed files (new path is what matters for coverage).
  const productionChanged = []
  const outOfScopeConfig = []
  for (const r of records) {
    if (r.status === "D") continue // Deleted files don't need new coverage
    const targetPath = r.newPath ?? r.oldPath
    if (!targetPath) continue

    // Check explicit scope decisions first.
    const decision = scopeDecision(targetPath)
    if (decision) {
      if (decision.decision === "OUT_OF_SCOPE") {
        outOfScopeConfig.push({ path: targetPath, reason: decision.reason })
        continue
      }
      // IN_SCOPE → include
      productionChanged.push(targetPath)
      continue
    }

    // Default source root / exclude logic.
    if (isProductionSource(targetPath, args.sourceRoots)) {
      productionChanged.push(targetPath)
    }
  }

  if (productionChanged.length === 0) {
    console.log("coverage-completeness: no changed DogruAdres production source files")
    if (outOfScopeConfig.length > 0) {
      console.log("coverage-completeness: out-of-scope config files (no coverage required):")
      for (const o of outOfScopeConfig) console.log(`  OUT_OF_SCOPE ${o.path} — ${o.reason}`)
    }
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
    const executableLines = getExecutableAddedLines(args.baseSha, args.headSha, file)
    if (executableLines.size === 0) continue
    for (const lineNo of executableLines) {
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

  const scopeNote = outOfScopeConfig.length > 0
    ? ` (${outOfScopeConfig.length} out-of-scope config file(s) excluded with justification)`
    : ""
  console.log(
    `coverage-completeness: PASS (${productionChanged.length} changed production file(s) fully measured across ${coverage.size} source file(s) in coverage data)${scopeNote}`,
  )
  process.exit(0)
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main()
}
