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
  const needsWorkflow = (classification.requiredWorkflowText ?? []).length > 0 || migrationPath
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
  }

  if (migrationPath) {
    failures.push(...validateMigrationExecution(relativePath, classification, repositoryRoot, workflow))
  }
  return failures
}

export function getCoverageSourceMatrix() { return MATRIX }
