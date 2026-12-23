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
import { createRequire } from "node:module"
import { dirname, resolve } from "node:path"
import { classifyCoverageSource, validateCoverageEvidence } from "./coverage-source-matrix.mjs"
import { getCoveragePolicy, validateCodecovPolicy } from "./coverage-policy.mjs"

const require = createRequire(import.meta.url)
const ts = require("typescript")

const REPO_ROOT = process.cwd()
const COVERAGE_POLICY = getCoveragePolicy()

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
  ".txt", ".md", ".yaml", ".yml", ".toml", ".ini", ".cfg", ".conf",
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

// Shared source-scope predicate used by the exact-base Codecov baseline gate.
// Keep this in one place so both checks apply identical production/test rules.
export function isCoverageEligibleSource(relPath, sourceRoots = DEFAULT_SOURCE_ROOTS) {
  const decision = scopeDecision(relPath)
  if (decision) return decision.decision === "IN_SCOPE"
  return isProductionSource(relPath, sourceRoots)
}

// Parse LCOV strictly. A non-empty file is not enough: every report must
// contain complete source records, valid DA rows, and explicit record ends.
// Unknown/malformed directives fail closed instead of silently shrinking the
// coverage numerator.
export function parseLcov(reportPath) {
  const text = readFileSync(reportPath, "utf8")
  if (!text.trim()) throw new Error("EMPTY_LCOV_REPORT")
  const byFile = new Map()
  let currentSf = null
  let recordCount = 0
  let lineNumber = 0

  for (const rawLine of text.split(/\r?\n/)) {
    lineNumber++
    const line = rawLine.trim()
    if (!line) continue

    if (line.startsWith("TN:")) {
      if (currentSf !== null) throw new Error("LCOV_TEST_NAME_INSIDE_RECORD:" + lineNumber)
      continue
    }
    if (line.startsWith("VER:")) {
      if (currentSf !== null) throw new Error("LCOV_VERSION_INSIDE_RECORD:" + lineNumber)
      continue
    }
    if (line.startsWith("SF:")) {
      if (currentSf !== null) throw new Error("LCOV_NESTED_SOURCE_RECORD:" + lineNumber)
      const sf = line.slice(3).trim()
      if (!sf) throw new Error("LCOV_EMPTY_SOURCE_PATH:" + lineNumber)
      currentSf = sf
      if (!byFile.has(sf)) byFile.set(sf, new Map())
      continue
    }
    if (line === "end_of_record") {
      if (currentSf === null) throw new Error("LCOV_END_WITHOUT_SOURCE:" + lineNumber)
      currentSf = null
      recordCount++
      continue
    }
    if (currentSf === null) throw new Error("LCOV_DATA_OUTSIDE_SOURCE_RECORD:" + lineNumber)

    if (line.startsWith("DA:")) {
      const match = line.slice(3).match(/^(\d+),(\d+)(?:,([^,]+))?$/)
      if (!match) throw new Error("LCOV_MALFORMED_DA:" + lineNumber)
      const sourceLine = Number(match[1])
      const hits = Number(match[2])
      if (!Number.isSafeInteger(sourceLine) || sourceLine < 1 ||
          !Number.isSafeInteger(hits) || hits < 0) {
        throw new Error("LCOV_INVALID_DA_VALUE:" + lineNumber)
      }
      const lineMap = byFile.get(currentSf)
      if (lineMap.has(sourceLine)) throw new Error("LCOV_DUPLICATE_DA:" + currentSf + ":" + sourceLine)
      lineMap.set(sourceLine, hits)
      continue
    }

    // Accept the standard LCOV function, branch and summary records. These
    // rows are validated structurally but do not count as executable DA lines.
    if (
      /^FN:\d+,.+$/.test(line) ||
      /^FNDA:\d+,.+$/.test(line) ||
      /^(?:FNF|FNH|BRF|BRH|LF|LH):\d+$/.test(line) ||
      /^BRDA:\d+,\d+,\d+,(?:\d+|-)$/.test(line)
    ) continue

    throw new Error("LCOV_UNSUPPORTED_OR_MALFORMED_RECORD:" + lineNumber + ":" + line.slice(0, 80))
  }

  if (currentSf !== null) throw new Error("LCOV_MISSING_END_OF_RECORD:" + currentSf)
  if (recordCount === 0 || byFile.size === 0) throw new Error("LCOV_NO_COMPLETE_SOURCE_RECORDS")
  return byFile
}

function loadAllCoverage(reportPaths) {
  const combined = new Map()
  const errors = []
  for (const reportPath of reportPaths) {
    try {
      const byFile = parseLcov(reportPath)
      for (const [sf, lineMap] of byFile) {
        if (!combined.has(sf)) combined.set(sf, new Map())
        const existing = combined.get(sf)
        for (const [line, count] of lineMap) {
          // Max-wins across independent reports: a line covered in any
          // successful report remains covered.
          const previous = existing.get(line) ?? 0
          existing.set(line, Math.max(previous, count))
        }
      }
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error)
      errors.push("INVALID_LCOV_REPORT:" + reportPath + ":" + reason)
    }
  }
  return { coverage: combined, errors }
}

// Normalize an LCOV SF: path to repo-root-relative form used by the
// workflow's sed normalization (packages/api/src/..., apps/*/src/...).
function normalizeSf(sf) {
  const posix = posixPath(sf)
  // Strip leading ./ or /
  let n = posix.replace(/^(\.\/|\/)+/, "")
  // Jest runs from packages/api, so its root Medusa config appears as a
  // bare SF:medusa-config.ts path. Map this one known entry back to repo root.
  if (n === "medusa-config.ts") return "packages/api/medusa-config.ts"
  return n
}

// Parse `git diff --name-status` output into change records.
// Returns array of { status, oldPath, newPath }.
// Statuses: A (added), C (copied), M (modified), R (renamed), T (type changed), D (deleted).
export function parseNameStatusOutput(output) {
  const records = []
  for (const line of String(output).split("\n").filter(Boolean)) {
    const parts = line.split("\t")
    if (parts.length < 2) {
      records.push({ status: "AMBIGUOUS", oldPath: null, newPath: null, raw: line })
      continue
    }
    const statusToken = parts[0]
    const status = statusToken[0]
    if (status === "R" || status === "C") {
      // Git emits similarity-suffixed statuses such as R100 and C087.
      if (parts.length >= 3) {
        records.push({ status, score: statusToken.slice(1), oldPath: posixPath(parts[1]), newPath: posixPath(parts[2]) })
      } else {
        records.push({ status: "AMBIGUOUS", oldPath: null, newPath: null, raw: line })
      }
    } else if (status === "T") {
      // Actual Git type-change records contain one path: T<TAB>path.
      if (parts.length === 2) {
        records.push({ status, oldPath: posixPath(parts[1]), newPath: posixPath(parts[1]) })
      } else if (parts.length >= 3) {
        records.push({ status, oldPath: posixPath(parts[1]), newPath: posixPath(parts[2]) })
      } else {
        records.push({ status: "AMBIGUOUS", oldPath: null, newPath: null, raw: line })
      }
    } else if (status === "A" || status === "M") {
      records.push({ status, oldPath: null, newPath: posixPath(parts[1]) })
    } else if (status === "D") {
      records.push({ status, oldPath: posixPath(parts[1]), newPath: null })
    } else {
      records.push({ status: "AMBIGUOUS", oldPath: null, newPath: null, raw: line })
    }
  }
  return records
}

function getChangedFilesWithStatus(baseSha, headSha) {
  const out = execFileSync("git", ["diff", "--find-renames", baseSha + "..." + headSha, "--name-status"], {
    cwd: REPO_ROOT,
    encoding: "utf8",
    maxBuffer: 50 * 1024 * 1024,
  })
  return parseNameStatusOutput(out)
}

// Returns the Set of new-file line numbers added in the diff for a given file.
// Uses -U0 (no context) to only capture added lines.
function getChangedNewLines(baseSha, headSha, file, oldFile = null) {
  const pathArgs = oldFile && oldFile !== file ? [oldFile, file] : [file]
  const out = execFileSync("git", ["diff", "--find-renames", baseSha + "..." + headSha, "-U0", "--", ...pathArgs], {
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

// AST-derived executable line detection. TypeScript syntax nodes distinguish
// runtime statements/expressions from erased type-only syntax. Function
// signatures and class braces are structural; function bodies are traversed.
// Unsupported syntax fails closed instead of silently becoming a pass.
const JS_TS_EXTENSIONS = new Set([".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs"])

// Production roots use distinct compiler configurations. Class fields without
// initializers are runtime declarations only when useDefineForClassFields is
// enabled; resolve the actual project config instead of guessing from syntax.
const CLASS_FIELD_TSCONFIGS = [
  { prefix: "packages/api/", path: "packages/api/tsconfig.json" },
  { prefix: "apps/storefront/", path: "apps/storefront/tsconfig.json" },
  { prefix: "apps/admin/src/", path: "apps/admin/tsconfig.app.json" },
  { prefix: "apps/vendor/src/", path: "apps/vendor/tsconfig.app.json" },
]
const CLASS_FIELD_OPTIONS_CACHE = new Map()

function getClassFieldOptions(file) {
  const config = CLASS_FIELD_TSCONFIGS.find((entry) => file.startsWith(entry.prefix))
  if (!config) throw new Error("MISSING_CLASS_FIELD_TSCONFIG:" + file)
  if (CLASS_FIELD_OPTIONS_CACHE.has(config.path)) return CLASS_FIELD_OPTIONS_CACHE.get(config.path)
  const configPath = resolve(REPO_ROOT, config.path)
  const read = ts.readConfigFile(configPath, ts.sys.readFile)
  if (read.error) throw new Error("TSCONFIG_READ_ERROR:" + config.path + ":" + ts.flattenDiagnosticMessageText(read.error.messageText, " "))
  const parsed = ts.parseJsonConfigFileContent(read.config, ts.sys, dirname(configPath), undefined, configPath)
  if (parsed.errors.length) throw new Error("TSCONFIG_PARSE_ERROR:" + config.path + ":" + ts.flattenDiagnosticMessageText(parsed.errors[0].messageText, " "))
  const options = {
    useDefineForClassFields: parsed.options.useDefineForClassFields ??
      ((parsed.options.target ?? ts.ScriptTarget.ES3) >= ts.ScriptTarget.ES2022),
  }
  CLASS_FIELD_OPTIONS_CACHE.set(config.path, options)
  return options
}

function hasModifier(node, kind) {
  return Boolean(node.modifiers?.some((modifier) => modifier.kind === kind))
}

function findCoverageSuppression(content, file) {
  const extension = file.slice(file.lastIndexOf(".")).toLowerCase()
  const languageVariant = [".tsx", ".jsx"].includes(extension)
    ? ts.LanguageVariant.JSX
    : ts.LanguageVariant.Standard
  const scanner = ts.createScanner(ts.ScriptTarget.Latest, false, languageVariant, content)
  let token = scanner.scan()
  while (token !== ts.SyntaxKind.EndOfFileToken) {
    if (token === ts.SyntaxKind.SingleLineCommentTrivia || token === ts.SyntaxKind.MultiLineCommentTrivia) {
      const comment = scanner.getTokenText()
      if (/\b(?:istanbul|nyc|c8)\s+ignore\b/i.test(comment)) {
        const line = content.slice(0, scanner.getTokenPos()).split("\n").length
        return "COVERAGE_IGNORE_DIRECTIVE_FORBIDDEN:" + file + ":" + line
      }
    }
    token = scanner.scan()
  }
  return null
}

function getAstExecutableLines(file, content) {
  const dot = file.lastIndexOf(".")
  const extension = dot >= 0 ? file.slice(dot).toLowerCase() : ""
  if (!JS_TS_EXTENSIONS.has(extension)) throw new Error("UNSUPPORTED_AST_SOURCE_EXTENSION:" + extension)
  const suppression = findCoverageSuppression(content, file)
  if (suppression) throw new Error(suppression)

  const scriptKind = extension === ".tsx" ? ts.ScriptKind.TSX : extension === ".jsx" ? ts.ScriptKind.JSX : [".js", ".jsx", ".mjs", ".cjs"].includes(extension) ? ts.ScriptKind.JS : ts.ScriptKind.TS
  const source = ts.createSourceFile(file, content, ts.ScriptTarget.Latest, true, scriptKind)
  if (source.parseDiagnostics.length) {
    const first = source.parseDiagnostics[0]
    const line = source.getLineAndCharacterOfPosition(first.start ?? 0).line + 1
    throw new Error("AST_PARSE_ERROR:" + file + ":" + line + ":" + ts.flattenDiagnosticMessageText(first.messageText, " "))
  }
  const executable = new Set()
  const markStart = (node) => executable.add(source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1)
  const markUnlessIgnored = (node) => markStart(node)
  const visit = (node) => {
    if (ts.isTypeNode(node) || (node.flags & ts.NodeFlags.Ambient)) return
    if (ts.isImportDeclaration(node) || ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node)) return
    // Static literal contents (SQL strings, object/array data, constants) do
    // not receive independent Istanbul DA counters. Their containing runtime
    // statement is measured; the literal's text lines are not executable rows.
    if (
      ts.isStringLiteral(node) ||
      ts.isNumericLiteral(node) ||
      ts.isRegularExpressionLiteral(node) ||
      ts.isNoSubstitutionTemplateLiteral(node) ||
      node.kind === ts.SyntaxKind.BigIntLiteral ||
      node.kind === ts.SyntaxKind.TrueKeyword ||
      node.kind === ts.SyntaxKind.FalseKeyword ||
      node.kind === ts.SyntaxKind.NullKeyword
    ) return
    // import type = require(...) is erased; runtime import-equals emits require.
    if (ts.isImportEqualsDeclaration(node)) {
      if (!node.isTypeOnly) markUnlessIgnored(node)
      return
    }
    // Local exports do not execute a new module. External re-exports do.
    // Count export-star, namespace exports and value-bearing named exports.
    if (ts.isExportDeclaration(node)) {
      const clause = node.exportClause
      const hasRuntimeExport = !node.isTypeOnly && Boolean(node.moduleSpecifier) && (
        !clause ||
        ts.isNamespaceExport(clause) ||
        (ts.isNamedExports(clause) && clause.elements.some((element) => !element.isTypeOnly))
      )
      if (hasRuntimeExport) markUnlessIgnored(node)
      return
    }
    // Function signatures are structural. Defaults and concise expression
    // bodies are runtime code even when TypeScript does not model them as
    // Statement nodes; mark their source lines explicitly before descending.
    if (ts.isFunctionLike(node)) {
      if (node.decorators) for (const decorator of node.decorators) markUnlessIgnored(decorator)
      for (const parameter of node.parameters ?? []) {
        if (parameter.decorators) for (const decorator of parameter.decorators) markUnlessIgnored(decorator)
        if (parameter.initializer) {
          markUnlessIgnored(parameter.initializer)
          visit(parameter.initializer)
        }
      }
      if (node.body) {
        if (ts.isBlock(node.body)) visit(node.body)
        else {
          markUnlessIgnored(node.body)
          visit(node.body)
        }
      }
      return
    }
    // Class declarations/expressions are containers, not executable rows.
    if (ts.isClassDeclaration(node) || ts.isClassExpression(node)) {
      if (node.decorators) for (const decorator of node.decorators) markUnlessIgnored(decorator)
      for (const clause of node.heritageClauses ?? []) visit(clause)
      for (const member of node.members) visit(member)
      return
    }
    if (ts.isPropertyDeclaration(node)) {
      if (node.decorators) for (const decorator of node.decorators) markUnlessIgnored(decorator)
      if (node.initializer) {
        markUnlessIgnored(node)
        visit(node.initializer)
      } else if (!hasModifier(node, ts.SyntaxKind.AbstractKeyword) && !hasModifier(node, ts.SyntaxKind.DeclareKeyword)) {
        const sourceExtension = file.slice(file.lastIndexOf(".")).toLowerCase()
        const emitted = [".js", ".jsx", ".mjs", ".cjs"].includes(sourceExtension) ||
          getClassFieldOptions(file).useDefineForClassFields
        if (emitted) markUnlessIgnored(node)
      }
      return
    }
    if (ts.isVariableStatement(node)) {
      if (node.declarationList.declarations.length > 0) markUnlessIgnored(node)
      ts.forEachChild(node, visit)
      return
    }
    if (ts.isEnumDeclaration(node)) { markUnlessIgnored(node); ts.forEachChild(node, visit); return }
    // Coverage is line-based: Istanbul records statements, not every nested
    // expression node. Walking expressions is still necessary to reach
    // function bodies, but counting each child (e.g. a SQL string or .join())
    // would require DA rows that the reporter never emits.
    if (ts.isStatement(node) && !ts.isBlock(node)) markUnlessIgnored(node)
    ts.forEachChild(node, visit)
  }
  visit(source)
  return executable
}

function getExecutableAddedLines(baseSha, headSha, file, oldFile = null) {
  const added = getChangedNewLines(baseSha, headSha, file, oldFile)
  let content
  try { content = readFileSync(file, "utf8") }
  catch { return { lines: added, astError: "HEAD_SOURCE_FILE_UNREADABLE:" + file } }
  const suppression = findCoverageSuppression(content, file)
  if (suppression) return { lines: added, astError: suppression }
  if (added.size === 0) return { lines: new Set(), astError: null }
  try {
    const executable = getAstExecutableLines(file, content)
    return { lines: new Set([...added].filter((line) => executable.has(line))), astError: null }
  } catch (error) {
    return { lines: added, astError: error instanceof Error ? error.message : String(error) }
  }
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

  const { coverage, errors: reportErrors } = loadAllCoverage(args.lcovReports)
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
  const renameOldPathByNew = new Map()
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
      if (r.status === "R" && r.oldPath) renameOldPathByNew.set(targetPath, r.oldPath)
      continue
    }

    // Default source root / exclude logic.
    if (isProductionSource(targetPath, args.sourceRoots)) {
      productionChanged.push(targetPath)
      if (r.status === "R" && r.oldPath) renameOldPathByNew.set(targetPath, r.oldPath)
    }
  }

  if (productionChanged.length === 0) {
    console.log("coverage-completeness: NOT_AFFECTED (verified diff has no changed DogruAdres production source files)")
    if (outOfScopeConfig.length > 0) {
      console.log("coverage-completeness: out-of-scope config files (no coverage required):")
      for (const o of outOfScopeConfig) console.log(`  OUT_OF_SCOPE ${o.path} — ${o.reason}`)
    }
    process.exit(0)
  }

  // A report that exists but is malformed is still missing evidence. Keep
  // diagnostics actionable while ignoring unrelated uploads for a non-patch.
  if (reportErrors.length) {
    console.error("coverage-completeness: invalid LCOV report(s):")
    for (const error of reportErrors) console.error("  " + error)
  }

  // Build lookup: normalized SF path → line map.
  const sfIndex = new Map()
  for (const [sf, lineMap] of coverage) sfIndex.set(normalizeSf(sf), lineMap)

  const policyErrors = validateCodecovPolicy(readFileSync(new URL("../../codecov.yml", import.meta.url), "utf8"))
  if (policyErrors.length) {
    console.error("coverage-completeness: shared Codecov/Foundation policy mismatch:")
    for (const error of policyErrors) console.error("  POLICY_ERROR " + error)
  }
  console.log("coverage-completeness: canonical patch policy target=" + COVERAGE_POLICY.patch.targetPercent + "%; missing HEAD report=" + COVERAGE_POLICY.patch.ifNotFound)
  const unmeasured = [], uncoveredLines = [], unsupportedSources = [], astErrors = [], evidenceFailures = [], alternativeEvidence = []
  for (const file of productionChanged) {
    const classification = classifyCoverageSource(file)
    if (!classification) { unsupportedSources.push(file); continue }
    for (const failure of validateCoverageEvidence(file, REPO_ROOT)) evidenceFailures.push(failure)
    console.log("SOURCE_CLASS " + file + " -> " + classification.id + " [" + classification.mode + "]")
    if (classification.mode === "alternative") { alternativeEvidence.push({ file, proof: classification.proof, requiredCheck: classification.requiredCheck }); continue }
    const lineMap = sfIndex.get(file)
    if (!lineMap) { unmeasured.push(file); continue }
    const astResult = getExecutableAddedLines(args.baseSha, args.headSha, file, renameOldPathByNew.get(file) ?? null)
    if (astResult.astError) astErrors.push(astResult.astError)
    for (const lineNo of astResult.lines) {
      const count = lineMap.get(lineNo)
      if (count === undefined) uncoveredLines.push(file + ":" + lineNo + " (no DA record)")
      else if (count === 0) uncoveredLines.push(file + ":" + lineNo + " (execution count 0)")
    }
  }
  if (alternativeEvidence.length) console.log("coverage-completeness: required alternative evidence (not excluded):")
  for (const item of alternativeEvidence) console.log("  ALTERNATIVE_EVIDENCE " + item.file + " — " + item.proof + "; required check: " + item.requiredCheck)
  if (unsupportedSources.length) console.error("coverage-completeness: unsupported production source types; add an explicit evidence rule:")
  for (const file of unsupportedSources) console.error("  UNSUPPORTED_SOURCE_TYPE " + file)
  if (evidenceFailures.length) console.error("coverage-completeness: alternative evidence contract missing:")
  for (const failure of evidenceFailures) console.error("  EVIDENCE_CONTRACT_FAIL " + failure)
  if (astErrors.length) console.error("coverage-completeness: AST analysis failed closed:")
  for (const error of astErrors) console.error("  AST_ERROR " + error)
  if (unmeasured.length) {
    console.log("coverage-completeness: UNMEASURED changed production files:")
    for (const f of unmeasured) console.log(`  UNMEASURED ${f}`)
  }
  if (uncoveredLines.length) {
    console.log("coverage-completeness: uncovered changed executable lines:")
    for (const u of uncoveredLines) console.log(`  UNCOVERED ${u}`)
  }

  if (policyErrors.length || reportErrors.length || unmeasured.length || uncoveredLines.length || unsupportedSources.length || astErrors.length || evidenceFailures.length) {
    console.log(
      `coverage-completeness: FAIL (${unmeasured.length} unmeasured files, ${uncoveredLines.length} uncovered lines, ${unsupportedSources.length} unsupported source types, ${astErrors.length} AST errors, ${evidenceFailures.length} evidence contract errors, ${policyErrors.length} shared policy errors, ${reportErrors.length} invalid LCOV reports)`,
    )
    process.exit(1)
  }

  const scopeNote = outOfScopeConfig.length > 0
    ? ` (${outOfScopeConfig.length} out-of-scope config file(s) excluded with justification)`
    : ""
  console.log(
    `coverage-completeness: PASS (${productionChanged.length} changed production file(s) have required LCOV/alternative evidence across ${coverage.size} LCOV source file(s))${scopeNote}`,
  )
  process.exit(0)
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main()
}
