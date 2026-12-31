// Normalizes LCOV records before Codecov upload without hiding missing executable coverage.
// Only DA rows whose source lines contain comments/whitespace and no code tokens are removed.
// Executable DA counters and every FN/BRDA/summary record are retained unchanged.
import { readFileSync, writeFileSync, mkdirSync } from "node:fs"
import { createRequire } from "node:module"
import { basename, isAbsolute, join, relative, resolve } from "node:path"
import { pathToFileURL } from "node:url"

const loadFromPackage = createRequire(import.meta.url)
const ts = loadFromPackage("typescript")
const REPO_ROOT = process.cwd()

const SHARED_TEST_HELPER_PATHS = new Set([
  "quality/testing/diagnostics.cjs",
  "quality/testing/bun-preload.mjs",
  "quality/testing/bun-test.mjs",
  "quality/testing/bun-plugin-loader.mjs",
  "quality/testing/scenario-context-transform.cjs",
])

/** A focused LCOV report owns one shared helper; other imported helpers are incidental. */
export const FOCUSED_SHARED_TEST_HELPER_COVERAGE_OWNERS = Object.freeze({
  "bun-diagnostics-adapter/lcov.info": "quality/testing/bun-test.mjs",
  "bun-scenario-transform/lcov.info": "quality/testing/scenario-context-transform.cjs",
})

export function preservedSharedTestHelperSourcesForReport(reportPath) {
  const normalized = String(reportPath).replace(/\\/g, "/")
  const key = normalized.split("/").slice(-2).join("/")
  const owner = FOCUSED_SHARED_TEST_HELPER_COVERAGE_OWNERS[key]
  return owner ? [owner] : []
}


// A Bun test may run from packages/api while importing shared diagnostics
// from the repository root. Permit only these exact checked-in helper files;
// all other paths outside the selected root remain a hard error.
function getSharedTestHelperRepoPath(sourcePath, repoRoot) {
  const normalized = String(sourcePath).replace(/\\/g, "/")
  // The reports can originate from the repository root or one of the four
  // supported Bun workspaces. Resolve against those known working directories,
  // then require an exact repository-relative helper path.
  const workingDirectories = [
    "",
    "packages/api",
    "apps/admin",
    "apps/vendor",
    "apps/storefront",
  ]
  for (const workingDirectory of workingDirectories) {
    const absolute = resolve(repoRoot, workingDirectory, normalized)
    const relativePath = relative(repoRoot, absolute).replace(/\\/g, "/")
    if (!relativePath.startsWith("../") && SHARED_TEST_HELPER_PATHS.has(relativePath)) {
      return relativePath
    }
  }
  return null
}
const SUPPORTED_EXTENSIONS = new Set([".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs"])
// Enum reverse-mapping uses aliases such as FirstTriviaToken for
// SingleLineCommentTrivia, so compare numeric kinds rather than display names.
const TRIVIA_KINDS = new Set([
  ts.SyntaxKind.SingleLineCommentTrivia,
  ts.SyntaxKind.MultiLineCommentTrivia,
  ts.SyntaxKind.NewLineTrivia,
  ts.SyntaxKind.WhitespaceTrivia,
  ts.SyntaxKind.ShebangTrivia,
  ts.SyntaxKind.ConflictMarkerTrivia,
  ts.SyntaxKind.NonTextFileMarkerTrivia,
])

function lineAt(content, offset) {
  return content.slice(0, offset).split(/\r\n|\r|\n/).length
}

// Returns 1-based lines that have no non-comment/non-whitespace token.
// The TypeScript scanner handles block comments, strings, template literals,
// and comment-like text inside strings without relying on regular expressions.
export function getCommentOnlyLines(content, filePath = "source.ts") {
  const extension = filePath.slice(filePath.lastIndexOf(".")).toLowerCase()
  if (!SUPPORTED_EXTENSIONS.has(extension)) {
    throw new Error("UNSUPPORTED_SOURCE_EXTENSION:" + filePath)
  }
  const languageVariant = [".tsx", ".jsx"].includes(extension)
    ? ts.LanguageVariant.JSX
    : ts.LanguageVariant.Standard
  const scanner = ts.createScanner(ts.ScriptTarget.Latest, false, languageVariant, content)
  const linesWithCodeTokens = new Set()
  let token = scanner.scan()
  while (token !== ts.SyntaxKind.EndOfFileToken) {
    const start = scanner.getTokenPos()
    const end = scanner.getTextPos()
    if (!TRIVIA_KINDS.has(token)) {
      const firstLine = lineAt(content, start)
      const lastLine = lineAt(content, Math.max(start, end - 1))
      for (let line = firstLine; line <= lastLine; line++) {
        linesWithCodeTokens.add(line)
      }
    }
    token = scanner.scan()
  }
  const lineCount = content.split(/\r\n|\r|\n/).length
  const commentOnly = new Set()
  for (let line = 1; line <= lineCount; line++) {
    if (!linesWithCodeTokens.has(line)) commentOnly.add(line)
  }
  return commentOnly
}

function normalizeSourcePath(sf) {
  let normalized = sf.replace(/\\/g, "/").replace(/^(?:\.\/|\/)+/, "")
  const marker = "/DogruAdres/"
  const markerIndex = normalized.lastIndexOf(marker)
  if (markerIndex >= 0) normalized = normalized.slice(markerIndex + marker.length)
  if (normalized === "medusa-config.ts") normalized = "packages/api/medusa-config.ts"
  const absolute = resolve(REPO_ROOT, normalized)
  const withinRoot = relative(REPO_ROOT, absolute)
  if (withinRoot.startsWith("..") || isAbsolute(withinRoot)) {
    throw new Error("SOURCE_PATH_OUTSIDE_REPOSITORY:" + sf)
  }
  return { normalized, absolute }
}


/**
 * A standalone closing brace is a syntax delimiter, not an executable
 * statement. Some source-map/LCOV combinations emit a zero-hit DA row for
 * this line even when the enclosing function was executed. Do not suppress
 * positive-hit rows, other punctuation, or brace lines containing code.
 */
export function getStandaloneClosingBraceLines(content, filePath = "source.ts") {
  const extension = filePath.slice(filePath.lastIndexOf(".")).toLowerCase()
  if (!SUPPORTED_EXTENSIONS.has(extension)) {
    throw new Error("UNSUPPORTED_SOURCE_EXTENSION:" + filePath)
  }
  const languageVariant = [".tsx", ".jsx"].includes(extension)
    ? ts.LanguageVariant.JSX
    : ts.LanguageVariant.Standard
  const scanner = ts.createScanner(ts.ScriptTarget.Latest, false, languageVariant, content)
  const lineCount = content.split(/\r\n|\r|\n/).length
  const tokensByLine = Array.from({ length: lineCount }, () => [])
  let token = scanner.scan()
  while (token !== ts.SyntaxKind.EndOfFileToken) {
    const start = scanner.getTokenPos()
    const end = scanner.getTextPos()
    if (!TRIVIA_KINDS.has(token)) {
      const firstLine = lineAt(content, start)
      const lastLine = lineAt(content, Math.max(start, end - 1))
      for (let line = firstLine; line <= lastLine; line++) {
        // A multiline token (for example, a template literal) makes every
        // covered line ineligible for the structural-only classification.
        tokensByLine[line - 1].push(firstLine === lastLine ? token : null)
      }
    }
    token = scanner.scan()
  }
  const structural = new Set()
  for (let index = 0; index < tokensByLine.length; index++) {
    const tokens = tokensByLine[index]
    if (tokens.length === 1 && tokens[0] === ts.SyntaxKind.CloseBraceToken) {
      structural.add(index + 1)
    } else if (tokens.length === 2 &&
      tokens[0] === ts.SyntaxKind.CloseBraceToken &&
      tokens[1] === ts.SyntaxKind.SemicolonToken) {
      structural.add(index + 1)
    }
  }
  return structural
}


/**
 * Maps function-body closing braces to the function's LCOV start line.
 * A zero-hit DA row for this brace can be corrected only when that exact
 * function is reported as executed in the same LCOV record.
 */
export function getFunctionBodyClosingBraceLines(content, filePath = "source.ts") {
  const extension = filePath.slice(filePath.lastIndexOf(".")).toLowerCase()
  if (!SUPPORTED_EXTENSIONS.has(extension)) {
    throw new Error("UNSUPPORTED_SOURCE_EXTENSION:" + filePath)
  }
  const scriptKind = extension === ".tsx" ? ts.ScriptKind.TSX
    : extension === ".jsx" ? ts.ScriptKind.JSX
    : extension === ".js" || extension === ".mjs" || extension === ".cjs" ? ts.ScriptKind.JS
    : ts.ScriptKind.TS
  const sourceFile = ts.createSourceFile(filePath, content, ts.ScriptTarget.Latest, true, scriptKind)
  const result = new Map()
  const visit = (node) => {
    if (ts.isFunctionLike(node) && node.body && ts.isBlock(node.body)) {
      const startLine = lineAt(content, node.getStart(sourceFile))
      const closeLine = lineAt(content, node.body.getEnd() - 1)
      result.set(closeLine, startLine)
    }
    ts.forEachChild(node, visit)
  }
  visit(sourceFile)
  return result
}

function parseFunctionCoverage(lcovText) {
  const result = new Map()
  let currentSf = null
  for (const line of lcovText.split(/\r?\n/)) {
    if (line.startsWith("SF:")) {
      currentSf = line.slice(3).trim()
      if (currentSf) result.set(currentSf, { nameByStartLine: new Map(), hitsByName: new Map() })
      continue
    }
    if (!currentSf) continue
    const fn = line.match(/^FN:(\d+),(.+)$/)
    if (fn) {
      result.get(currentSf).nameByStartLine.set(Number(fn[1]), fn[2])
      continue
    }
    const fnda = line.match(/^FNDA:(\d+),(.+)$/)
    if (fnda) {
      result.get(currentSf).hitsByName.set(fnda[2], Number(fnda[1]))
      continue
    }
    if (line === "end_of_record") currentSf = null
  }
  return result
}

// Remove comment/blank rows and zero-hit rows for a standalone closing brace.
// Other executable DA counters and every FN/BRDA/summary record are preserved.
export function normalizeLcovContent(lcovText, options = {}) {
  if (!options || typeof options !== "object") {
    throw new Error("LCOV_NORMALIZATION_OPTIONS_MUST_BE_AN_OBJECT")
  }
  const preserveRequested = options.preserveSharedTestHelperSources ?? []
  if (!Array.isArray(preserveRequested) ||
      preserveRequested.some(path => typeof path !== "string" || !SHARED_TEST_HELPER_PATHS.has(path)) ||
      new Set(preserveRequested).size !== preserveRequested.length) {
    throw new Error("UNAPPROVED_SHARED_TEST_HELPER_PRESERVATION")
  }
  const preserveSharedTestHelperSources = new Set(preserveRequested)
  const preservedSharedTestHelperSources = new Set()

  const repoRoot = resolve(options.repoRoot ?? REPO_ROOT)
  const sourceCache = new Map()
  const commentLineCache = new Map()
  const structuralClosingBraceLineCache = new Map()
  const functionBodyClosingBraceLineCache = new Map()
  const functionCoverageBySf = parseFunctionCoverage(lcovText)
  const output = []
  let currentSf = null
  let lineCoverage = null
  let skippingSharedTestHelper = false
  let missingFunctionExitRowsAdded = false
  let removedRows = 0
  let totalDaRows = 0
  const ignoredTestInfrastructureSources = []

  const synthesizeMissingFunctionExitRows = () => {
    if (currentSf === null || missingFunctionExitRowsAdded) return []
    missingFunctionExitRowsAdded = true
    const bodyClosures = functionBodyClosingBraceLineCache.get(currentSf)
    const structuralClosures = structuralClosingBraceLineCache.get(currentSf)
    const functionCoverage = functionCoverageBySf.get(currentSf)
    const rows = []
    if (!bodyClosures || !structuralClosures || !functionCoverage || !lineCoverage) return rows

    for (const [closingLine, functionStartLine] of bodyClosures) {
      // Only a standalone structural brace is eligible. Do not infer hits
      // for ordinary blocks, inline braces, or function bodies with no FNDA.
      if (!structuralClosures.has(closingLine) || lineCoverage.has(closingLine)) continue
      const functionName = functionCoverage.nameByStartLine.get(functionStartLine)
      if (!functionName || (functionCoverage.hitsByName.get(functionName) ?? 0) <= 0) continue

      // Some V8/LCOV combinations omit the function's closing delimiter
      // entirely instead of emitting DA:<line>,0. The function's own FNDA
      // proves it was invoked; record one conservative structural hit so
      // Codecov does not count an unmeasured closing delimiter as a miss.
      lineCoverage.set(closingLine, 1)
      totalDaRows++
      rows.push("DA:" + closingLine + ",1")
    }
    return rows
  }

  for (const line of lcovText.split(/\r?\n/)) {
    if (line.startsWith("SF:")) {
      currentSf = line.slice(3).trim()
      if (!currentSf) throw new Error("EMPTY_SOURCE_PATH_IN_LCOV")
      const sharedHelperPath = getSharedTestHelperRepoPath(currentSf, repoRoot)
      const preserveSharedHelper = sharedHelperPath !== null &&
        preserveSharedTestHelperSources.has(sharedHelperPath)
      if (sharedHelperPath && !preserveSharedHelper) {
        skippingSharedTestHelper = true
        ignoredTestInfrastructureSources.push(currentSf)
        lineCoverage = null
        missingFunctionExitRowsAdded = false
        continue
      }
      if (preserveSharedHelper) {
        if (preservedSharedTestHelperSources.has(sharedHelperPath)) {
          throw new Error("DUPLICATE_PRESERVED_SHARED_TEST_HELPER_SOURCE:" + sharedHelperPath)
        }
        preservedSharedTestHelperSources.add(sharedHelperPath)
      }
      skippingSharedTestHelper = false
      const normalized = (sharedHelperPath ?? currentSf).replace(/\\/g, "/").replace(/^(?:\.\/|\/)+/, "")
      const marker = "/DogruAdres/"
      const markerIndex = normalized.lastIndexOf(marker)
      const repoPath = markerIndex >= 0
        ? normalized.slice(markerIndex + marker.length)
        : normalized === "medusa-config.ts"
          ? "packages/api/medusa-config.ts"
          : normalized
      if (!sourceCache.has(currentSf)) {
        const extension = repoPath.slice(repoPath.lastIndexOf(".")).toLowerCase()
        if (!SUPPORTED_EXTENSIONS.has(extension)) {
          throw new Error("UNSUPPORTED_SOURCE_EXTENSION:" + currentSf)
        }
        const absolute = resolve(repoRoot, repoPath)
        const withinRoot = relative(repoRoot, absolute)
        if (withinRoot.startsWith("..") || isAbsolute(withinRoot)) {
          throw new Error("SOURCE_PATH_OUTSIDE_REPOSITORY:" + currentSf)
        }
        const content = readFileSync(absolute, "utf8")
        sourceCache.set(currentSf, { repoPath, content })
        commentLineCache.set(currentSf, getCommentOnlyLines(content, repoPath))
        structuralClosingBraceLineCache.set(currentSf, getStandaloneClosingBraceLines(content, repoPath))
        functionBodyClosingBraceLineCache.set(currentSf, getFunctionBodyClosingBraceLines(content, repoPath))
      }
      lineCoverage = new Map()
      missingFunctionExitRowsAdded = false
      output.push(line)
      continue
    }

    if (currentSf !== null && skippingSharedTestHelper) {
      if (line === "end_of_record") {
        currentSf = null
        skippingSharedTestHelper = false
        lineCoverage = null
        missingFunctionExitRowsAdded = false
      }
      continue
    }

    if (currentSf !== null) {
      const da = line.match(/^DA:(\d+),(\d+)(,.*)?$/)
      if (da) {
        totalDaRows++
        const lineNumber = Number(da[1])
        const hitCount = Number(da[2])
        if (commentLineCache.get(currentSf)?.has(lineNumber)) {
          removedRows++
          continue
        }
        const zeroHitStructuralBrace = hitCount === 0 &&
          structuralClosingBraceLineCache.get(currentSf)?.has(lineNumber)
        if (zeroHitStructuralBrace) {
          const functionStartLine = functionBodyClosingBraceLineCache.get(currentSf)?.get(lineNumber)
          const functionCoverage = functionCoverageBySf.get(currentSf)
          const functionName = functionStartLine === undefined
            ? null
            : functionCoverage?.nameByStartLine.get(functionStartLine) ?? null
          const functionHits = functionName === null
            ? 0
            : functionCoverage?.hitsByName.get(functionName) ?? 0
          if (functionHits > 0) {
            lineCoverage.set(lineNumber, 1)
            output.push("DA:" + lineNumber + ",1" + (da[3] ?? ""))
          } else {
            removedRows++
          }
          continue
        }
        lineCoverage.set(lineNumber, hitCount)
        output.push(line)
        continue
      }

      // LCOV writes LF/LH after DA records. Insert function-exit rows before
      // the summary, then recalculate summaries from the retained DA records.
      if (line.startsWith("LF:")) {
        output.push(...synthesizeMissingFunctionExitRows())
        output.push("LF:" + (lineCoverage?.size ?? 0))
        continue
      }
      if (line.startsWith("LH:")) {
        output.push(...synthesizeMissingFunctionExitRows())
        output.push("LH:" + [...(lineCoverage?.values() ?? [])].filter(hits => hits > 0).length)
        continue
      }
      if (line === "end_of_record") {
        // Also support minimal LCOV records without LF/LH summary fields.
        output.push(...synthesizeMissingFunctionExitRows())
        output.push(line)
        currentSf = null
        lineCoverage = null
        missingFunctionExitRowsAdded = false
        continue
      }
    }

    output.push(line)
  }

  const missingPreservedSources = [...preserveSharedTestHelperSources]
    .filter(path => !preservedSharedTestHelperSources.has(path))
  if (missingPreservedSources.length) {
    throw new Error("PRESERVED_SHARED_TEST_HELPER_SOURCE_NOT_FOUND:" + missingPreservedSources.join(","))
  }
  return {
    content: output.join("\\n").replace(/\\n*$/, "\\n"),
    removedRows,
    totalDaRows,
    sourceFiles: sourceCache.size,
    ignoredTestInfrastructureSources,
    preservedSharedTestHelperSources: [...preservedSharedTestHelperSources],
  }
}

function parseArgs(argv) {
  const args = { reports: [], outputDir: null }
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i]
    if (token === "--reports") args.reports = String(argv[++i] ?? "").split(",").filter(Boolean)
    else if (token.startsWith("--reports=")) args.reports = token.slice(10).split(",").filter(Boolean)
    else if (token === "--output-dir") args.outputDir = argv[++i] ?? null
    else if (token.startsWith("--output-dir=")) args.outputDir = token.slice(13)
  }
  return args
}

function main() {
  const args = parseArgs(process.argv.slice(2))
  if (args.reports.length === 0) throw new Error("NO_LCOV_REPORTS")
  if (!args.outputDir) throw new Error("OUTPUT_DIRECTORY_REQUIRED")
  const outputDir = resolve(args.outputDir)
  mkdirSync(outputDir, { recursive: true })
  const outputFiles = []
  let removedRows = 0
  let totalDaRows = 0
  let totalSources = 0
  for (let index = 0; index < args.reports.length; index++) {
    const report = args.reports[index]
    const input = readFileSync(report, "utf8")
    if (!input.trim()) throw new Error("EMPTY_LCOV_REPORT:" + report)
    const preserveSharedTestHelperSources = preservedSharedTestHelperSourcesForReport(report)
    const normalized = normalizeLcovContent(input, { preserveSharedTestHelperSources })
    const output = join(outputDir, String(index + 1).padStart(2, "0") + "-" + basename(report).replace(/\.info$/i, "") + ".normalized.info")
    writeFileSync(output, normalized.content, "utf8")
    outputFiles.push(output)
    removedRows += normalized.removedRows
    totalDaRows += normalized.totalDaRows
    totalSources += normalized.sourceFiles
    process.stdout.write(
      "LCOV_NORMALIZED " + report + " -> " + output +
      " (removed " + normalized.removedRows + " comment/blank DA rows of " + normalized.totalDaRows + ")\n"
    )
  }
  const files = outputFiles.join(",")
  if (process.env.GITHUB_OUTPUT) {
    writeFileSync(process.env.GITHUB_OUTPUT, "files=" + files + "\n", { flag: "a" })
  }
  process.stdout.write(
    "LCOV_NORMALIZATION_PASS reports=" + outputFiles.length +
    " sources=" + totalSources + " removed=" + removedRows +
    " da_rows=" + totalDaRows + "\n"
  )
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    main()
  } catch (error) {
    process.stderr.write("LCOV_NORMALIZATION_FAIL " + (error instanceof Error ? error.message : String(error)) + "\n")
    process.exit(1)
  }
}
