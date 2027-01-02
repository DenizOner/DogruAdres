// Coverage inventory guard: every DogruAdres unit suite on disk must be
// referenced by a configured workflow run command or the verified full API
// Jest unit glob (or carry a documented allowlist reason). These are static
// configuration checks, not proof that a GitHub Actions run actually passed.
import { readdirSync, readFileSync, existsSync } from "node:fs"
import { join, dirname } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"

const INVENTORY_ROOTS = [
  { root: "packages/api/src", patterns: [/\.unit\.spec\.[jt]sx?$/, /\.unit\.test\.ts$/] },
  {
    root: "packages/api/integration-tests",
    patterns: [/\.unit\.spec\.[jt]sx?$/, /\.unit\.test\.[a-z]+$/, /__tests__\/[^/]+\.test\.ts$/],
  },
  { root: "apps/admin/src", patterns: [/\.unit\.spec\.[jt]sx?$/] },
  { root: "apps/vendor/src", patterns: [/\.unit\.spec\.[jt]sx?$/] },
  {
    root: "apps/storefront/src",
    patterns: [/\.unit\.spec\.[jt]sx?$/, /\.test\.[jt]sx?$/, /\.unit\.test\.mjs$/],
  },
  { root: "apps/storefront", patterns: [/^[^/]+\.test\.ts$/], filesOnly: true },
  { root: "packages/api/scripts", patterns: [/\.unit\.test\.mjs$/] },
  { root: "quality", patterns: [/\.test\.mjs$/, /\.test\.tsx$/] },
]

export function toPosix(p) {
  return p.split("\\").join("/")
}

function walk(dir, out) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name.startsWith(".")) continue
    const full = join(dir, entry.name)
    if (entry.isDirectory()) walk(full, out)
    else out.push(full)
  }
  return out
}

export function collectInventory(repoRoot) {
  const found = new Set()
  for (const { root, patterns, filesOnly } of INVENTORY_ROOTS) {
    const absRoot = join(repoRoot, root)
    if (!existsSync(absRoot)) continue
    const files = filesOnly
      ? readdirSync(absRoot).filter((n) => !n.startsWith(".")).map((n) => join(absRoot, n))
      : walk(absRoot, [])
    for (const full of files) {
      const rel = toPosix(full.slice(repoRoot.length + 1))
      const local = rel.slice(root.length + 1)
      if (patterns.some((re) => re.test(local))) found.add(rel)
    }
  }
  return [...found].sort()
}

// Mirrors packages/api/jest.config.js TEST_TYPE=unit testMatch:
// <rootDir>/src/**/__tests__/**/*.unit.spec.[jt]s  (note: no x suffix in
// the config's [jt]s class — a future .unit.spec.tsx must not be credited)
export function jestGlobExecuted(rel) {
  if (!rel.startsWith("packages/api/src/")) return false
  if (!rel.includes("/__tests__/")) return false
  return /\.unit\.spec\.[jt]s$/.test(rel)
}

const TOKEN_RE = /[^\s"'`]+?\.(?:ts|tsx|mjs)\b/g

function cleanToken(raw) {
  return raw.replace(/^['"`]+/, "").replace(/['"`]+$/, "").replace(/^\.\//, "")
}

// Resolve one workflow path token under a step working-directory prefix
// ("" = repo root, "packages/api", "apps/storefront", ...).
export function resolveToken(token, cwdPrefix) {
  const clean = cleanToken(token)
  if (!clean || clean.startsWith("/") || clean.includes("://")) return []
  if (clean.startsWith("../")) {
    const segments = clean.split("/")
    let ups = 0
    while (segments[0] === "..") {
      segments.shift()
      ups += 1
    }
    const rest = segments.filter((s) => s && s !== ".").join("/")
    const base = cwdPrefix.split("/").filter(Boolean)
    if (ups > base.length) return []
    return [[...base.slice(0, base.length - ups), rest].filter(Boolean).join("/")]
  }
  if (/^(packages|apps|quality)\//.test(clean)) return [clean]
  return [cwdPrefix ? `${cwdPrefix}/${clean}` : clean]
}

// All plausible repo-relative forms of a token (used for workflows without
// step working-directory context, e.g. mutation-and-load-testing.yml).
export function tokenCandidates(token) {
  const clean = cleanToken(token)
  if (!clean || clean.startsWith("/") || clean.includes("://")) return []
  const out = new Set()
  if (/^(packages|apps|quality)\//.test(clean)) out.add(clean)
  for (const prefix of ["packages/api", "apps/admin", "apps/vendor", "apps/storefront", ""]) {
    out.add(prefix ? `${prefix}/${clean}` : clean)
  }
  if (clean.startsWith("../../")) out.add(clean.slice(6))
  return [...out]
}

function stepChunks(text) {
  return text.split(/\n(?=      - name:)/)
}

// Only tokens inside `run:` values count as execution evidence; a path
// mentioned in a comment, env value or name elsewhere in a step must not
// mask an orphan suite.
export function runTextOf(text) {
  text = text.replace(/\r\n/g, "\n")
  const out = []
  const appendCommandLine = (value) => {
    const trimmed = String(value).trim()
    if (!trimmed || trimmed.startsWith("#")) return
    if (/^(?:echo|printf|cat)\s/.test(trimmed)) return
    out.push(value)
  }
  const lines = text.split("\n")
  let blockIndent = null
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    if (blockIndent !== null) {
      const indent = line.match(/^\s*/)[0].length
      if (line.trim() === "" || indent > blockIndent) {
        appendCommandLine(line)
        continue
      }
      blockIndent = null
      // fall through: re-scan the terminating line as a possible run: start
    }
    const m = line.match(/^(\s*)(- )?run:\s*(.*)$/)
    if (!m) continue
    const rest = m[3]
    // Key column: dash-first steps put following step keys at indent+2.
    const runIndent = m[1].length + (m[2] ? 2 : 0)
    if (/^[|>][0-9+-]*\s*$/.test(rest)) {
      blockIndent = runIndent
      continue
    }
    if (!rest) continue
    appendCommandLine(rest)
    // Plain-scalar multiline run values continue on deeper-indented lines.
    while (i + 1 < lines.length) {
      const next = lines[i + 1]
      if (next.trim() === "" || next.match(/^\s*/)[0].length <= runIndent) break
      appendCommandLine(next)
      i++
    }
  }
  return out.join("\n")
}

function shellScriptReferences(workflowText, { stepAware }) {
  const references = new Set()
  const chunks = stepAware ? stepChunks(workflowText) : [workflowText]
  for (const chunk of chunks) {
    const wd = chunk.match(/working-directory:\s*(\S+)/)?.[1]?.replace(/['"]/g, "") ?? ""
    const cwdPrefix = wd === "." ? "" : wd
    const command = runTextOf(chunk)
    for (const match of command.matchAll(/(?:^|\s)(?:bash|sh)\s+((?:\.\/)?[A-Za-z0-9_./-]+\.sh)\b/gm)) {
      for (const path of resolveToken(match[1], cwdPrefix)) references.add(path)
    }
  }
  return references
}

// Only explicit run_suite invocations count. Comments and echoed examples are
// ignored. Relative paths are resolved against the latest preceding $ROOT cd.
export function executedPathsFromShellScript(scriptText) {
  const executed = new Set()
  const lines = scriptText.replace(/\r\n/g, "\n").split("\n")
  const script = lines.join("\n")
  const cdPattern = /^\s*cd\s+["']?\$ROOT(?:\/([^"'\s]+))?["']?\s*$/gm

  for (let i = 0; i < lines.length; i++) {
    if (!/^\s*run_suite\s+/.test(lines[i])) continue
    const start = i
    const commandLines = [lines[i]]
    while (commandLines[commandLines.length - 1].trimEnd().endsWith("\\") && i + 1 < lines.length) {
      i += 1
      commandLines.push(lines[i])
    }
    const offset = lines.slice(0, start).reduce((total, line) => total + line.length + 1, 0)
    let cwdPrefix = ""
    for (const match of script.matchAll(cdPattern)) {
      if (match.index >= offset) break
      cwdPrefix = match[1] ?? ""
    }
    for (const token of commandLines.join("\n").match(TOKEN_RE) ?? []) {
      for (const path of resolveToken(token, cwdPrefix)) executed.add(path)
    }
  }
  return executed
}

function hasFullApiUnitCoverageInShellScript(scriptText) {
  const branch = scriptText.match(/^\s*api-unit-1\|api-unit-2\|api-unit-3\|api-unit-4\)([\s\S]*?)^\s*;;/m)?.[1]
  if (!branch || !/^\s*export\s+TEST_TYPE=unit\s*$/m.test(branch)) return false
  if (!/^\s*partition="\$\{FOUNDATION_SUITE##\*-\}"\s*$/m.test(branch)) return false

  const lines = branch.split("\n")
  const commands = []
  for (let i = 0; i < lines.length; i++) {
    if (!/^\s*run_suite\s+/.test(lines[i])) continue
    const commandLines = [lines[i]]
    while (commandLines[commandLines.length - 1].trimEnd().endsWith("\\") && i + 1 < lines.length) {
      i += 1
      commandLines.push(lines[i])
    }
    commands.push(commandLines.join("\n"))
  }
  const jest = commands.filter(command => /\bbun run jest\b/.test(command))
  if (jest.length !== 1) return false
  const command = jest[0]
  const dynamicPartition = '--shard="' + "$" + "{partition}/4" + '"'
  return command.includes(dynamicPartition) &&
    command.includes('--coverageDirectory="coverage/unit-partition-${partition}"') &&
    command.includes("--coverage") &&
    command.includes("--collectCoverageFrom='src/**/*.{ts,tsx}'") &&
    command.includes("--collectCoverageFrom='!src/**/__tests__/**'") &&
    command.includes("--collectCoverageFrom='medusa-config.ts'")
}

export function executedPathsFromWorkflow(text, { stepAware }) {
  text = text.replace(/\r\n/g, "\n")
  const executed = new Set()
  const add = (paths) => paths.forEach((p) => executed.add(p))
  if (!stepAware) {
    for (const token of runTextOf(text).match(TOKEN_RE) ?? []) add(tokenCandidates(token))
    return executed
  }
  for (const chunk of stepChunks(text)) {
    const wd = chunk.match(/working-directory:\s*(\S+)/)?.[1]?.replace(/['"]/g, "") ?? ""
    const cwdPrefix = wd === "." ? "" : wd
    for (const token of runTextOf(chunk).match(TOKEN_RE) ?? []) add(resolveToken(token, cwdPrefix))
  }
  return executed
}


/**
 * Match a workflow command's shell-style path glob against one inventoried
 * suite path. "*" stays within one directory; "**" may cross directories.
 */
export function workflowPathPatternMatches(pattern, relativePath) {
  const glob = toPosix(pattern)
  const path = toPosix(relativePath)
  let expression = "^"
  for (let i = 0; i < glob.length; i++) {
    const char = glob[i]
    if (char === "*" && glob[i + 1] === "*") {
      if (glob[i + 2] === "/") {
        expression += "(?:.*/)?"
        i += 2
      } else {
        expression += ".*"
        i++
      }
    } else if (char === "*") {
      expression += "[^/]*"
    } else if (char === "?") {
      expression += "[^/]"
    } else {
      expression += "\\^$+?.()|{}[]".includes(char) ? "\\" + char : char
    }
  }
  expression += "$"
  return new RegExp(expression).test(path)
}

export function collectExecutedPaths(repoRoot) {
  // This is a static inventory of paths referenced by workflow run commands,
  // not proof that a step ran. Exact runtime outcomes are only established
  // from the corresponding GitHub Actions run/step evidence.
  const commandReferences = new Set()
  const inventory = collectInventory(repoRoot)
  const workflowsDir = join(repoRoot, ".github", "workflows")
  if (!existsSync(workflowsDir)) return commandReferences
  for (const name of readdirSync(workflowsDir).sort()) {
    if (!/\.(ya?ml)$/.test(name)) continue
    const text = readFileSync(join(workflowsDir, name), "utf8")
    const stepAware = name === "identity-organization-foundation.yml"
    for (const pattern of executedPathsFromWorkflow(text, { stepAware })) {
      if (!/[*?]/.test(pattern)) {
        commandReferences.add(pattern)
        continue
      }
      // A configured glob is execution evidence only for files currently in
      // the inventory that actually match it; comments and unrelated paths do
      // not receive coverage credit.
      for (const suite of inventory) {
        if (workflowPathPatternMatches(pattern, suite)) commandReferences.add(suite)
      }
    }

    // Include test paths delegated to a checked-in shell dispatcher. Only
    // scripts invoked from an actual workflow run command are inspected.
    for (const scriptPath of shellScriptReferences(text, { stepAware })) {
      const absoluteScriptPath = join(repoRoot, scriptPath)
      if (!existsSync(absoluteScriptPath)) continue
      const scriptText = readFileSync(absoluteScriptPath, "utf8")
      for (const path of executedPathsFromShellScript(scriptText)) commandReferences.add(path)
    }
  }
  return commandReferences
}

export function hasFullApiUnitCoverageStep(repoRoot) {
  const workflow = join(repoRoot, ".github", "workflows", "identity-organization-foundation.yml")
  const jestConfig = join(repoRoot, "packages", "api", "jest.config.js")
  if (!existsSync(workflow) || !existsSync(jestConfig)) return false

  const jestSource = readFileSync(jestConfig, "utf8")
  const expectedUnitBranch = /else if\s*\(process\.env\.TEST_TYPE\s*===\s*["']unit["']\)\s*\{\s*module\.exports\.testMatch\s*=\s*\[\s*["']\*\*\/src\/\*\*\/__tests__\/\*\*\/\*\.unit\.spec\.\[jt\]s["']\s*\]\s*;?\s*\}/s
  if (!expectedUnitBranch.test(jestSource)) return false

  const text = readFileSync(workflow, "utf8")
  const directWorkflowStep = stepChunks(text).some((chunk) => {
    const command = runTextOf(chunk)
    if (!/working-directory:\s*packages\/api\s*$/m.test(chunk) ||
        !/^\s*TEST_TYPE:\s*unit\s*$/m.test(chunk) ||
        command.includes("--runTestsByPath")) return false

    // Consider only actual Jest command lines, not comments or echoed examples.
    const jestCommands = command.split(/\r?\n/)
      .map(line => line.trim())
      .filter(line => !/^(?:#|echo\b|printf\b)/.test(line) &&
        /\bbun run jest\b/.test(line))
    if (!jestCommands.length || jestCommands.some(line => !line.includes("--coverage"))) return false

    // Backward compatibility for the former single full-glob invocation.
    if (jestCommands.length === 1 && !/--shard(?:=|\s+)\d+\/\d+\b/.test(jestCommands[0])) return true

    // A partitioned full-glob is valid only when every partition appears exactly
    // once and all commands agree on the same denominator.
    const partitionMatches = jestCommands.map(line =>
      line.match(/--shard(?:=|\s+)(\d+)\/(\d+)\b/))
    if (partitionMatches.some(match => !match)) return false
    const indices = partitionMatches.map(match => Number(match[1]))
    const totals = partitionMatches.map(match => Number(match[2]))
    const total = totals[0]
    if (!Number.isSafeInteger(total) || total < 2 || total !== partitionMatches.length ||
        totals.some(value => value !== total)) return false
    return new Set(indices).size === total &&
      indices.every(index => Number.isSafeInteger(index) && index >= 1 && index <= total)
  })
  if (directWorkflowStep) return true

  // The isolated-runner workflow moves the full TEST_TYPE=unit Jest
  // denominator into a repository-owned shell dispatcher. Verify the suite
  // selector, LCOV output directory, collector and include/exclude set.
  const partitionCollector = /for partition in 1 2 3 4; do[\s\S]*?add_report "packages\/api\/coverage\/unit-partition-\$\{partition\}\/lcov\.info" required/m
  if (!partitionCollector.test(text)) return false
  const testSuiteMatrix = text.match(/^  static-test-suites:\r?\n([\s\S]*?)^  static-coverage:/m)?.[1] ?? ""
  const matrixPartitions = [...testSuiteMatrix.matchAll(/^\s+- suite:\s*api-unit-(\d+)\s*$/gm)]
    .map(match => Number(match[1])).sort((left, right) => left - right)
  if (matrixPartitions.length !== 4 || matrixPartitions.join(",") !== "1,2,3,4") return false
  for (const scriptPath of shellScriptReferences(text, { stepAware: true })) {
    const absoluteScriptPath = join(repoRoot, scriptPath)
    if (!existsSync(absoluteScriptPath)) continue
    if (hasFullApiUnitCoverageInShellScript(readFileSync(absoluteScriptPath, "utf8"))) return true
  }
  return false
}

export function loadAllowlist(repoRoot) {
  const file = join(repoRoot, "quality", "ci", "coverage-inventory-allowlist.json")
  if (!existsSync(file)) return []
  const parsed = JSON.parse(readFileSync(file, "utf8"))
  return Array.isArray(parsed.entries) ? parsed.entries : []
}

export function findOrphans(repoRoot) {
  const inventory = collectInventory(repoRoot)
  const executed = collectExecutedPaths(repoRoot)
  const fullApiUnitGlob = hasFullApiUnitCoverageStep(repoRoot)
  const coveredByApiGlob = (rel) => fullApiUnitGlob && jestGlobExecuted(rel)
  const allowlist = loadAllowlist(repoRoot)
  const allowlistedPaths = new Set()
  const invalidAllowlist = []
  for (const entry of allowlist) {
    if (!entry?.path || typeof entry.reason !== "string" || entry.reason.trim() === "") {
      invalidAllowlist.push(entry?.path ?? "(missing path)")
      continue
    }
    allowlistedPaths.add(entry.path)
  }
  const staleAllowlist = [...allowlistedPaths].filter(
    (p) => !inventory.includes(p) || executed.has(p) || coveredByApiGlob(p),
  )
  const orphans = inventory.filter(
    (rel) => !executed.has(rel) && !coveredByApiGlob(rel) && !allowlistedPaths.has(rel),
  )
  return { inventory, orphans, staleAllowlist, invalidAllowlist, fullApiUnitGlob }
}

// This classifies the test-suite path inventory, not all production source
// files. Production-source coverage is governed by coverage-source-matrix.json
// and coverage-completeness.mjs; do not present this grouping as full source
// coverage or as proof that any workflow run actually completed.
export function classifySourceType(relPath){
  if(/\.unit\.(spec|test)\.[jt]sx?$|__tests__\/|^[^/]+\.test\.[jt]sx?$/.test(relPath))return "test"
  if(/Migration\d{14}\.ts$/.test(relPath))return "migration"
  if(/medusa-config\.ts$|vite\.config\.ts$|\.config\.ts$/.test(relPath))return "config"
  if(relPath.startsWith(".github/workflows/"))return "workflow"
  if(/\/scripts\//.test(relPath))return "script"
  if(/\/jobs\//.test(relPath))return "job"
  if(/\.(ts|tsx|mjs|cjs|js)$/.test(relPath)&&/\/src\//.test(relPath))return "production"
  return "other"
}

export function coverageMatrix(repoRoot){
  const inventory=collectInventory(repoRoot)
  const byType=new Map()
  for(const rel of inventory){
    const type=classifySourceType(rel)
    const list=byType.get(type)??[]
    list.push(rel)
    byType.set(type,list)
  }
  return byType
}

const isMain =
  process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href
if (isMain) {
  const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..", "..")
  const {inventory,orphans,staleAllowlist,invalidAllowlist}=findOrphans(repoRoot)
  console.log(`inventory: ${inventory.length} DogruAdres unit suites`)
  const matrix=coverageMatrix(repoRoot)
  console.log("unit-test suite inventory by path type (not production coverage):")
  for(const [type,files]of matrix.entries())console.log(`  ${type}: ${files.length}`)
  if(invalidAllowlist.length){
    console.log(`INVALID allowlist entries (path+reason required): ${invalidAllowlist.join(", ")}`)
  }
  if (staleAllowlist.length) {
    console.log(`STALE allowlist entries (missing file or now executed): ${staleAllowlist.join(", ")}`)
  }
  if (!fullApiUnitGlob) {
    console.log("MISSING full API TEST_TYPE=unit Jest glob with LCOV coverage; API unit suites cannot be credited to Jest glob")
  }
  if (orphans.length) {
    console.log("ORPHAN suites with no configured workflow run-command reference or full API Jest glob:")
    for (const rel of orphans) console.log(`  ${rel}`)
  }
  if (!fullApiUnitGlob || orphans.length || staleAllowlist.length || invalidAllowlist.length) process.exit(1)
  console.log("inventory guard: PASS (all inventoried suites have configured run-command references or the full API Jest glob; runtime outcomes are checked separately)")
}
