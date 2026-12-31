import { existsSync, readFileSync, readdirSync } from "node:fs"
import { basename, resolve } from "node:path"
import { getCoveragePolicy, getCoverageEvidenceCheckContexts } from "./coverage-policy.mjs"

const MATRIX = JSON.parse(readFileSync(new URL("./coverage-source-matrix.json", import.meta.url), "utf8"))
const POLICY = getCoveragePolicy()
const REQUIRED_CHECKS = new Set(getCoverageEvidenceCheckContexts())

function normalizePath(value) {
  return String(value).replace(/\\/g, "/").replace(/^\.\//, "")
}

function globMatches(pattern, relativePath) {
  const value = normalizePath(pattern)
  const path = normalizePath(relativePath)
  if (!value.includes("*") && !value.includes("?")) {
    return value.endsWith("/") ? path.startsWith(value) : path === value
  }
  let expression = "^"
  for (let i = 0; i < value.length; i++) {
    const ch = value[i]
    if (ch === "*" && value[i + 1] === "*") {
      expression += ".*"
      i++
    } else if (ch === "*") expression += "[^/]*"
    else if (ch === "?") expression += "[^/]"
    else if ("|{}()[]^$+?.".includes(ch) || ch === "\\") expression += "\\" + ch
    else expression += ch
  }
  expression += "$"
  return new RegExp(expression).test(path)
}

export function isCodecovPatchPathIncluded(relativePath) {
  const paths = POLICY.patch.paths ?? []
  const negative = paths.filter((item) => item.startsWith("!")).map((item) => item.slice(1))
  if (negative.some((pattern) => globMatches(pattern, relativePath))) return false
  const positive = paths.filter((item) => !item.startsWith("!"))
  return positive.length === 0 || positive.some((pattern) => globMatches(pattern, relativePath))
}

function listPg16Tests(repositoryRoot) {
  const directory = resolve(repositoryRoot, "packages/api/integration-tests/postgres")
  if (!existsSync(directory)) return []
  return readdirSync(directory, { withFileTypes: true })
    .filter((entry) => entry.isFile() && /\.pg16\.test\.(?:ts|js|mjs)$/.test(entry.name))
    .map((entry) => "packages/api/integration-tests/postgres/" + entry.name)
}

function hasMigrationImportAndExecution(source, className) {
  const imported = new RegExp("import\\s*\\{[^}]*\\b" + className + "\\b[^}]*\\}\\s*from").test(source)
  if (!imported) return false

  const directExecution = new RegExp(
    "(?:applyMigration|migrate)\\s*\\(\\s*(?:new\\s+" + className + "\\s*\\(|[^,]{1,180},\\s*" + className + "\\b)"
  ).test(source)
  if (directExecution) return true

  // The migrator-ledger suite imports classes into an explicit array and
  // passes that exact array to migrate(all).
  const declarations = [...source.matchAll(/\bconst\s+([A-Za-z_$][\w$]*)\s*=\s*\[([\s\S]*?)\]/g)]
  return declarations.some((match) =>
    new RegExp("\\b" + className + "\\b").test(match[2]) &&
    new RegExp("\\bmigrate\\s*\\(\\s*" + match[1] + "\\s*\\)").test(source)
  )
}

function extractWorkflowRunText(workflow) {
  const lines = String(workflow).replace(/\r\n/g, "\n").split("\n")
  const output = []
  const addCommand = (line) => {
    const value = String(line).trim()
    if (!value || value.startsWith("#")) return
    if (/^(?:echo|printf|cat)\s/.test(value)) return
    output.push(line)
  }
  for (let i = 0; i < lines.length; i++) {
    const match = lines[i].match(/^(\s*)(?:- )?run:\s*(.*)$/)
    if (!match) continue
    const keyIndent = match[1].length + (lines[i].slice(match[1].length).startsWith("- ") ? 2 : 0)
    const rest = match[2]
    if (/^[|>][0-9+-]*\s*$/.test(rest)) {
      while (i + 1 < lines.length) {
        const next = lines[i + 1]
        if (next.trim() && next.match(/^\s*/)[0].length <= keyIndent) break
        addCommand(next)
        i++
      }
    } else {
      addCommand(rest)
      // Plain-scalar multiline run values continue on deeper-indented lines.
      while (i + 1 < lines.length) {
        const next = lines[i + 1]
        if (next.trim() && next.match(/^\s*/)[0].length <= keyIndent) break
        addCommand(next)
        i++
      }
    }
  }
  return output.join("\n")
}

function workflowNames(workflow) {
  return String(workflow).replace(/\r\n/g, "\n").split("\n").flatMap((line) => {
    const match = line.match(/^(\s*)(?:- )?name:\s*(.*?)\s*$/)
    if (!match || match[1].length > 8) return []
    return [match[2].replace(/^["']|["']$/g, "")]
  })
}

function hasWorkflowEvidence(workflow, requiredText) {
  const expected = String(requiredText).trim()
  if (expected.startsWith("name: ")) {
    return workflowNames(workflow).includes(expected.slice(6).trim())
  }
  if (expected.startsWith("- name: ")) {
    return workflowNames(workflow).includes(expected.slice(8).trim())
  }
  // Evidence must appear in an actual run: value, never in comments,
  // job/step names, env variables or arbitrary YAML metadata.
  return extractWorkflowRunText(workflow).includes(expected)
}

function extractWorkflowJob(workflow, jobId) {
  const lines = String(workflow).replace(/\r\n/g, "\n").split("\n")
  const start = lines.findIndex(line => line === "  " + jobId + ":")
  if (start < 0) return ""
  const end = lines.findIndex((line, index) =>
    index > start && /^  [A-Za-z0-9_-]+:\s*$/.test(line)
  )
  return lines.slice(start, end < 0 ? lines.length : end).join("\n")
}

export function validateFoundationSuiteEvidence(workflow, suiteRunnerScript, suite, requiredFiles) {
  const failures = []
  const suiteId = suite?.id
  const suiteName = suite?.name
  if (typeof suiteId !== "string" || !/^[a-z][a-z0-9-]*$/.test(suiteId) ||
      typeof suiteName !== "string" || !suiteName.trim() ||
      !Array.isArray(requiredFiles) || requiredFiles.length === 0) {
    return ["INVALID_FOUNDATION_SUITE_EVIDENCE_DESCRIPTOR"]
  }

  const job = extractWorkflowJob(workflow, "static-test-suites")
  if (!job) failures.push("MISSING_FOUNDATION_STATIC_TEST_SUITE_JOB")
  if (!job.includes("needs: static-plan") ||
      !job.includes("outputs.application_tests == 'true'")) {
    failures.push("FOUNDATION_STATIC_TEST_SUITE_NOT_GATED_BY_TRUSTED_IMPACT_PLAN")
  }
  if (!job.includes("FOUNDATION_SUITE: ${{ matrix.suite }}") ||
      !job.includes("run: bash quality/ci/run-foundation-static-suites.sh")) {
    failures.push("FOUNDATION_SUITE_MATRIX_NOT_CONNECTED_TO_SUITE_RUNNER")
  }

  const matrixLines = job.split(/\r?\n/)
  const suiteIndex = matrixLines.findIndex(line => line.trim() === "- suite: " + suiteId)
  if (suiteIndex < 0 || matrixLines[suiteIndex + 1]?.trim() !== 'suite_name: "' + suiteName + '"') {
    failures.push("MISSING_FOUNDATION_SUITE_MATRIX_ENTRY:" + suiteId + ":" + suiteName)
  }

  const scriptLines = String(suiteRunnerScript).replace(/\r\n/g, "\n").split("\n")
  const branchStart = scriptLines.findIndex(line => line.trim() === suiteId + ")")
  const branchEnd = scriptLines.findIndex((line, index) =>
    index > branchStart && /^  [A-Za-z0-9_-]+\)$/.test(line)
  )
  const branch = branchStart < 0 ? "" :
    scriptLines.slice(branchStart, branchEnd < 0 ? scriptLines.length : branchEnd).join("\n")
  if (!branch) {
    failures.push("MISSING_FOUNDATION_SUITE_CASE:" + suiteId)
    return failures
  }

  for (const requiredFile of requiredFiles) {
    const prefix = "apps/" + suiteId + "/"
    const testPath = requiredFile.startsWith(prefix) ? requiredFile.slice(prefix.length) : requiredFile
    const pathIndex = branch.indexOf(testPath)
    if (pathIndex < 0) {
      failures.push("MISSING_FOUNDATION_SUITE_TEST_INVOCATION:" + suiteId + ":" + requiredFile)
      continue
    }
    const commandStart = branch.lastIndexOf("run_suite ", pathIndex)
    const command = commandStart < 0 ? "" : branch.slice(commandStart, pathIndex)
    if (!command.includes("bun test")) {
      failures.push("FOUNDATION_SUITE_TEST_NOT_RUN_BY_BUN:" + suiteId + ":" + requiredFile)
    }
  }
  return failures
}

function validateMigrationExecution(relativePath, classification, repositoryRoot, workflow) {
  const className = basename(relativePath).replace(/\.ts$/, "")
  if (!/^Migration[A-Za-z0-9_]+$/.test(className)) return []
  const configured = classification.requiredFiles ?? []
  const candidates = configured.length ? configured : listPg16Tests(repositoryRoot)
  const executedBy = []
  for (const candidate of candidates) {
    const fullPath = resolve(repositoryRoot, candidate)
    if (!existsSync(fullPath)) continue
    const source = readFileSync(fullPath, "utf8")
    if (!hasMigrationImportAndExecution(source, className)) continue
    const command = "bun integration-tests/postgres/" + basename(candidate)
    if (hasWorkflowEvidence(workflow, command)) executedBy.push(candidate)
  }
  return executedBy.length
    ? []
    : ["MISSING_EXACT_PG16_MIGRATION_EXECUTION:" + className + " (required check " + classification.requiredCheck + ")"]
}

export function classifyCoverageSource(relativePath) {
  const normalized = normalizePath(relativePath)
  for (const rule of MATRIX.rules) {
    if (new RegExp(rule.match).test(normalized)) return { ...rule, normalizedPath: normalized }
  }
  return null
}

export function validateCoverageEvidence(relativePath, repositoryRoot = process.cwd()) {
  const classification = classifyCoverageSource(relativePath)
  if (!classification) return ["UNCLASSIFIED:" + relativePath]
  const failures = []

  if (!REQUIRED_CHECKS.has(classification.requiredCheck)) {
    failures.push("MISSING_REQUIRED_STATUS_CONTEXT:" + classification.requiredCheck + " (source " + relativePath + ")")
  }

  const patchIncluded = isCodecovPatchPathIncluded(relativePath)
  if (classification.mode === "alternative" && patchIncluded) {
    failures.push("ALTERNATIVE_SOURCE_STILL_IN_CODECOV_PATCH:" + relativePath)
  }
  if (classification.mode === "lcov-ast" && !patchIncluded) {
    failures.push("LCOV_SOURCE_EXCLUDED_FROM_CODECOV_PATCH:" + relativePath)
  }

  for (const requiredFile of classification.requiredFiles ?? []) {
    if (!existsSync(resolve(repositoryRoot, requiredFile))) {
      failures.push("MISSING_REQUIRED_TEST_FILE:" + requiredFile + " (source " + relativePath + ")")
    }
  }

  for (const assertion of classification.requiredFileAssertions ?? []) {
    const fullPath = resolve(repositoryRoot, assertion.path)
    if (!existsSync(fullPath)) {
      failures.push("MISSING_REQUIRED_TEST_FILE:" + assertion.path + " (source " + relativePath + ")")
      continue
    }
    const source = readFileSync(fullPath, "utf8")
    for (const requiredText of assertion.mustContain ?? []) {
      if (!source.includes(requiredText)) {
        failures.push("MISSING_REQUIRED_TEST_BEHAVIOR:" + assertion.path + " must contain " + requiredText)
      }
    }
  }

  const migrationPath = /\/migrations\/Migration[^/]+\.ts$/.test("/" + normalizePath(relativePath))
  const needsWorkflow = (classification.requiredWorkflowText ?? []).length > 0 ||
    migrationPath || Boolean(classification.requiredFoundationSuite)
  let workflow = ""
  if (needsWorkflow) {
    const workflowPath = resolve(repositoryRoot, MATRIX.workflow)
    if (!existsSync(workflowPath)) {
      failures.push("MISSING_REQUIRED_WORKFLOW:" + MATRIX.workflow + " (source " + relativePath + ")")
    } else {
      workflow = readFileSync(workflowPath, "utf8")
    }
    for (const requiredText of classification.requiredWorkflowText ?? []) {
      if (!hasWorkflowEvidence(workflow, requiredText)) {
        failures.push("MISSING_REQUIRED_WORKFLOW_EVIDENCE:" + requiredText + " (source " + relativePath + ")")
      }
    }
    if (classification.requiredFoundationSuite) {
      const suiteRunnerPath = resolve(repositoryRoot, "quality/ci/run-foundation-static-suites.sh")
      if (!existsSync(suiteRunnerPath)) {
        failures.push("MISSING_FOUNDATION_SUITE_RUNNER:quality/ci/run-foundation-static-suites.sh")
      } else {
        failures.push(...validateFoundationSuiteEvidence(
          workflow,
          readFileSync(suiteRunnerPath, "utf8"),
          classification.requiredFoundationSuite,
          classification.requiredFiles ?? []
        ))
      }
    }
  }

  if (migrationPath) {
    failures.push(...validateMigrationExecution(relativePath, classification, repositoryRoot, workflow))
  }
  return failures
}

export function getCoverageSourceMatrix() { return MATRIX }
