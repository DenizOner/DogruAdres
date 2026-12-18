// Coverage inventory guard: every DogruAdres unit suite on disk must be
// executed by some CI step (or carry a documented allowlist reason).
// Orphan suites drift silently stale — this guard was added after the
// coverage expansion found suites that no CI job had ever run.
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
  const lines = text.split("\n")
  let blockIndent = null
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    if (blockIndent !== null) {
      const indent = line.match(/^\s*/)[0].length
      if (line.trim() === "" || indent > blockIndent) {
        out.push(line)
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
    out.push(rest)
    // Plain-scalar multiline run values continue on deeper-indented lines.
    while (i + 1 < lines.length) {
      const next = lines[i + 1]
      if (next.trim() === "" || next.match(/^\s*/)[0].length <= runIndent) break
      out.push(next)
      i++
    }
  }
  return out.join("\n")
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

export function collectExecutedPaths(repoRoot) {
  const executed = new Set()
  const workflowsDir = join(repoRoot, ".github", "workflows")
  if (!existsSync(workflowsDir)) return executed
  for (const name of readdirSync(workflowsDir).sort()) {
    if (!/\.(ya?ml)$/.test(name)) continue
    const text = readFileSync(join(workflowsDir, name), "utf8")
    const stepAware = name === "identity-organization-foundation.yml"
    for (const p of executedPathsFromWorkflow(text, { stepAware })) executed.add(p)
  }
  return executed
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
    (p) => !inventory.includes(p) || executed.has(p) || jestGlobExecuted(p),
  )
  const orphans = inventory.filter(
    (rel) => !executed.has(rel) && !jestGlobExecuted(rel) && !allowlistedPaths.has(rel),
  )
  return { inventory, orphans, staleAllowlist, invalidAllowlist }
}

// #887: Source-type coverage matrix. Classifies every DogruAdres source file
// by source type so CI can apply the appropriate coverage requirement per type:
// production TS/JS → LCOV + unit/integration tests; SQL migrations → PG16
// migration ledger + schema/data assertions; browser/workspace → real browser
// acceptance; .mjs/.cjs helpers → V8/Node coverage; comments/imports/type-only
// → excluded from coverage.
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
  console.log("source-type coverage matrix:")
  for(const [type,files]of matrix.entries())console.log(`  ${type}: ${files.length}`)
  if(invalidAllowlist.length){
    console.log(`INVALID allowlist entries (path+reason required): ${invalidAllowlist.join(", ")}`)
  }
  if (staleAllowlist.length) {
    console.log(`STALE allowlist entries (missing file or now executed): ${staleAllowlist.join(", ")}`)
  }
  if (orphans.length) {
    console.log("ORPHAN suites executed by no CI step:")
    for (const rel of orphans) console.log(`  ${rel}`)
  }
  if (orphans.length || staleAllowlist.length || invalidAllowlist.length) process.exit(1)
  console.log("inventory guard: PASS (no orphan DogruAdres unit suites)")
}
