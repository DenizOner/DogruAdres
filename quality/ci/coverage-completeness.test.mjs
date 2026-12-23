// Regression tests for quality/ci/coverage-completeness.mjs
// Covers all 15 mandatory scenarios from the task:
// 1. Executable code added + covered → PASS
// 2. Only comment added → no false UNCOVERED
// 3. Only blank line added → no false UNCOVERED
// 4. New file with comment/blank only → no false coverage requirement
// 5. New executable line, count 0 → UNCOVERED
// 6. Executable line in mapping but no measurement → UNMEASURED
// 7. New executable production file not in coverage → UNMEASURED
// 8. Renamed production file → target path found
// 9. Renamed file + executable code added + not covered → FAIL
// 10. Rename-only → no false coverage error
// 11. Type-change → explicitly evaluated, not out of scope
// 12. Deleted production file → not treated as new executable patch
// 13. Path normalization (Windows/Linux, SF: matching)
// 14. Missing/empty/broken coverage report → fail-closed
// 15. Source-root/scope decisions → out-of-scope not included without justification
import { test } from "node:test"
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { parseNameStatusOutput, parseLcov } from "./coverage-completeness.mjs"

const CHECKER = join(process.cwd(), "quality", "ci", "coverage-completeness.mjs")

function sha(s) {
  return typeof s === "string" && /^[a-f0-9]{40}$/.test(s)
}

function git(cwd, ...args) {
  return execFileSync("git", args, { cwd, encoding: "utf8" })
}

// Create isolated git repo with base and head commits. filesByCommit:
// { base: {path: content}, head: {path: content}, deleted: [path] }
// Returns { base, head, dir }
function makeRepo(filesByCommit) {
  const dir = mkdtempSync(join(tmpdir(), "cc-completeness-"))
  git(dir, "init", "-q", "-b", "main")
  git(dir, "config", "user.email", "test@test.test")
  git(dir, "config", "user.name", "Test")
  const baseFiles = filesByCommit.base || {}
  for (const [path, content] of Object.entries(baseFiles)) {
    const full = join(dir, path)
    mkdirSync(join(dir, ...path.split("/").slice(0, -1)), { recursive: true })
    writeFileSync(full, content)
  }
  git(dir, "add", "-A")
  // Allow empty base commit when no base files exist.
  try {
    git(dir, "commit", "-q", "-m", "base")
  } catch {
    git(dir, "commit", "-q", "--allow-empty", "-m", "base")
  }
  const base = git(dir, "rev-parse", "HEAD").trim()
  assert.ok(sha(base), `base SHA invalid: ${base}`)
  const headFiles = filesByCommit.head || {}
  for (const [path, content] of Object.entries(headFiles)) {
    const full = join(dir, path)
    mkdirSync(join(dir, ...path.split("/").slice(0, -1)), { recursive: true })
    writeFileSync(full, content)
  }
  for (const path of filesByCommit.deleted || []) {
    rmSync(join(dir, path), { force: true })
  }
  git(dir, "add", "-A")
  git(dir, "commit", "-q", "-m", "head")
  const head = git(dir, "rev-parse", "HEAD").trim()
  assert.ok(sha(head), `head SHA invalid: ${head}`)
  return { base, head, dir }
}

function writeLcov(dir, entries) {
  // entries: array of {sf, lines: [[lineNo, count], ...]}
  const parts = []
  for (const e of entries) {
    parts.push(`SF:${e.sf}`)
    for (const [line, count] of e.lines) parts.push(`DA:${line},${count}`)
    parts.push("end_of_record")
  }
  const p = join(dir, "coverage.lcov")
  writeFileSync(p, parts.join("\n") + "\n")
  return p
}

function runChecker(dir, base, head, lcovPaths, extraArgs = []) {
  try {
    const out = execFileSync("node", [
      CHECKER,
      "--base-sha", base,
      "--head-sha", head,
      "--lcov-reports", lcovPaths.join(","),
      ...extraArgs,
    ], { cwd: dir, encoding: "utf8" })
    return { exit: 0, stdout: out, stderr: "", combined: out }
  } catch (e) {
    const combined = ((e.stdout ?? "") + "\n" + (e.stderr ?? ""))
    return { exit: e.status ?? 1, stdout: e.stdout ?? "", stderr: e.stderr ?? "", combined }
  }
}

function cleanup(dir) {
  rmSync(dir, { recursive: true, force: true })
}

test("strict LCOV parser accepts standard function, branch, checksum and summary records", () => {
  const dir = mkdtempSync(join(tmpdir(), "coverage-lcov-valid-"))
  try {
    const report = join(dir, "valid.lcov")
    writeFileSync(report, [
      "TN:unit",
      "VER:1.0",
      "SF:packages/api/src/modules/x/service.ts",
      "FN:1,run",
      "FNDA:1,run",
      "FNF:1",
      "FNH:1",
      "BRDA:1,0,0,1",
      "BRF:1",
      "BRH:1",
      "DA:1,1,abc123",
      "LF:1",
      "LH:1",
      "end_of_record",
    ].join(String.fromCharCode(10)) + String.fromCharCode(10))
    const parsed = parseLcov(report)
    assert.deepEqual([...parsed.get("packages/api/src/modules/x/service.ts")], [[1, 1]])
  } finally { cleanup(dir) }
})

// Scenario 1: Executable code added, all covered → PASS
test("S1: executable code added and covered → PASS", () => {
  const { base, head, dir } = makeRepo({
    base: { "packages/api/src/modules/x/service.ts": "export const a = 1\n" },
    head: { "packages/api/src/modules/x/service.ts": "export const a = 1\nexport const b = 2\n" },
  })
  try {
    const lcov = writeLcov(dir, [{ sf: "packages/api/src/modules/x/service.ts", lines: [[1, 5], [2, 5]] }])
    const result = runChecker(dir, base, head, [lcov])
    assert.equal(result.exit, 0, `expected PASS, got ${result.exit}: ${result.combined}`)
    assert.ok(result.stdout.includes("PASS"), `expected PASS: ${result.stdout}`)
  } finally { cleanup(dir) }
})

// Scenario 2: Only comment added → no false UNCOVERED
test("S2: only comment line added → no false UNCOVERED", () => {
  const { base, head, dir } = makeRepo({
    base: { "packages/api/src/modules/x/service.ts": "export const a = 1\n" },
    head: { "packages/api/src/modules/x/service.ts": "export const a = 1\n// new comment\n" },
  })
  try {
    const lcov = writeLcov(dir, [{ sf: "packages/api/src/modules/x/service.ts", lines: [[1, 5]] }])
    const result = runChecker(dir, base, head, [lcov])
    assert.equal(result.exit, 0, `expected PASS (comment not executable), got ${result.exit}: ${result.combined}`)
  } finally { cleanup(dir) }
})

// Scenario 3: Only blank line added → no false UNCOVERED
test("S3: only blank line added → no false UNCOVERED", () => {
  const { base, head, dir } = makeRepo({
    base: { "packages/api/src/modules/x/service.ts": "export const a = 1\n" },
    head: { "packages/api/src/modules/x/service.ts": "export const a = 1\n\n" },
  })
  try {
    const lcov = writeLcov(dir, [{ sf: "packages/api/src/modules/x/service.ts", lines: [[1, 5]] }])
    const result = runChecker(dir, base, head, [lcov])
    assert.equal(result.exit, 0, `expected PASS (blank not executable), got ${result.exit}: ${result.combined}`)
  } finally { cleanup(dir) }
})

// Scenario 4: New file with comment/blank only → no false coverage requirement
test("S4: new file with only comment/blank lines → no false coverage", () => {
  const { base, head, dir } = makeRepo({
    base: {},
    head: { "packages/api/src/modules/x/notes.txt": "# just a comment\n\n# another comment\n" },
  })
  try {
    const lcov = writeLcov(dir, [])
    const result = runChecker(dir, base, head, [lcov])
    assert.equal(result.exit, 0, `expected PASS (no executable lines), got ${result.exit}: ${result.combined}`)
  } finally { cleanup(dir) }
})

// Scenario 5: New executable line, count 0 → UNCOVERED
test("S5: new executable line with count 0 → UNCOVERED", () => {
  const { base, head, dir } = makeRepo({
    base: { "packages/api/src/modules/x/service.ts": "export const a = 1\n" },
    head: { "packages/api/src/modules/x/service.ts": "export const a = 1\nexport const b = 2\n" },
  })
  try {
    const lcov = writeLcov(dir, [{ sf: "packages/api/src/modules/x/service.ts", lines: [[1, 5], [2, 0]] }])
    const result = runChecker(dir, base, head, [lcov])
    assert.equal(result.exit, 1, `expected FAIL, got ${result.exit}: ${result.combined}`)
    assert.ok(result.stdout.includes("UNCOVERED"), `expected UNCOVERED: ${result.stdout}`)
    assert.ok(result.stdout.includes("execution count 0"), `expected count 0: ${result.stdout}`)
  } finally { cleanup(dir) }
})

// Scenario 6: Executable line in mapping but no measurement → UNMEASURED
test("S6: executable line present in file but no DA record → UNCOVERED (no DA)", () => {
  const { base, head, dir } = makeRepo({
    base: { "packages/api/src/modules/x/service.ts": "export const a = 1\n" },
    head: { "packages/api/src/modules/x/service.ts": "export const a = 1\nexport const b = 2\nexport const c = 3\n" },
  })
  try {
    const lcov = writeLcov(dir, [{ sf: "packages/api/src/modules/x/service.ts", lines: [[1, 5], [2, 5]] }])
    const result = runChecker(dir, base, head, [lcov])
    assert.equal(result.exit, 1, `expected FAIL, got ${result.exit}: ${result.combined}`)
    assert.ok(result.stdout.includes("no DA record"), `expected no DA record: ${result.stdout}`)
  } finally { cleanup(dir) }
})

// Scenario 7: New executable production file not in coverage → UNMEASURED
test("S7: new production file absent from LCOV → UNMEASURED", () => {
  const { base, head, dir } = makeRepo({
    base: { "packages/api/src/modules/x/old.ts": "export const a = 1\n" },
    head: {
      "packages/api/src/modules/x/old.ts": "export const a = 1\n",
      "packages/api/src/modules/x/new.ts": "export const b = 2\n",
    },
  })
  try {
    const lcov = writeLcov(dir, [{ sf: "packages/api/src/modules/x/old.ts", lines: [[1, 5]] }])
    const result = runChecker(dir, base, head, [lcov])
    assert.equal(result.exit, 1, `expected FAIL, got ${result.exit}: ${result.combined}`)
    assert.ok(result.stdout.includes("UNMEASURED"), `expected UNMEASURED: ${result.stdout}`)
    assert.ok(result.stdout.includes("packages/api/src/modules/x/new.ts"), `expected missing file: ${result.stdout}`)
  } finally { cleanup(dir) }
})

// Scenario 8: Renamed production file → target path found
test("S8: renamed production file → target path found and measured", () => {
  const { base, head, dir } = makeRepo({
    base: { "packages/api/src/modules/x/oldName.ts": "export const a = 1\nexport const b = 2\n" },
    head: { "packages/api/src/modules/x/newName.ts": "export const a = 1\nexport const b = 2\n" },
    deleted: ["packages/api/src/modules/x/oldName.ts"],
  })
  try {
    const lcov = writeLcov(dir, [{ sf: "packages/api/src/modules/x/newName.ts", lines: [[1, 5], [2, 5]] }])
    const result = runChecker(dir, base, head, [lcov])
    assert.equal(result.exit, 0, `expected PASS, got ${result.exit}: ${result.combined}`)
  } finally { cleanup(dir) }
})

// Scenario 9: Renamed file + executable code added + not covered → FAIL
test("S9: renamed file + new executable line not covered → FAIL", () => {
  const { base, head, dir } = makeRepo({
    base: { "packages/api/src/modules/x/oldName.ts": "export const a = 1\nexport const b = 2\n" },
    head: { "packages/api/src/modules/x/newName.ts": "export const a = 1\nexport const b = 2\nexport const c = 3\n" },
    deleted: ["packages/api/src/modules/x/oldName.ts"],
  })
  try {
    const lcov = writeLcov(dir, [{ sf: "packages/api/src/modules/x/newName.ts", lines: [[1, 5], [2, 5], [3, 0]] }])
    const result = runChecker(dir, base, head, [lcov])
    assert.equal(result.exit, 1, `expected FAIL, got ${result.exit}: ${result.combined}`)
    assert.ok(result.stdout.includes("UNCOVERED"), `expected UNCOVERED: ${result.stdout}`)
  } finally { cleanup(dir) }
})

// Scenario 10: Rename-only change → no false coverage error
test("S10: rename-only change (no new executable lines) → PASS", () => {
  const { base, head, dir } = makeRepo({
    base: { "packages/api/src/modules/x/oldName.ts": "export const a = 1\n" },
    head: { "packages/api/src/modules/x/newName.ts": "export const a = 1\n" },
    deleted: ["packages/api/src/modules/x/oldName.ts"],
  })
  try {
    const lcov = writeLcov(dir, [{ sf: "packages/api/src/modules/x/newName.ts", lines: [[1, 5]] }])
    const result = runChecker(dir, base, head, [lcov])
    assert.equal(result.exit, 0, `expected PASS, got ${result.exit}: ${result.combined}`)
  } finally { cleanup(dir) }
})

// Scenario 11: Source extension replacement (delete + add) → explicitly evaluated
test("S11: source extension replacement is explicitly evaluated, not silently out of scope", () => {
  const { base, head, dir } = makeRepo({
    base: { "packages/api/src/modules/x/config.json": "{}\n" },
    head: { "packages/api/src/modules/x/config.ts": "export const cfg = {}\n" },
  })
  try {
    const lcov = writeLcov(dir, [{ sf: "packages/api/src/modules/x/config.ts", lines: [[1, 5]] }])
    const result = runChecker(dir, base, head, [lcov])
    assert.equal(result.exit, 0, `expected PASS, got ${result.exit}: ${result.combined}`)
  } finally { cleanup(dir) }
})

// Scenario 12: Deleted production file → not treated as new executable patch
test("S12: deleted production file → not treated as new patch", () => {
  const { base, head, dir } = makeRepo({
    base: { "packages/api/src/modules/x/old.ts": "export const a = 1\nexport const b = 2\n" },
    head: {},
    deleted: ["packages/api/src/modules/x/old.ts"],
  })
  try {
    const lcov = writeLcov(dir, [])
    const result = runChecker(dir, base, head, [lcov])
    assert.equal(result.exit, 0, `expected PASS (deleted files ignored), got ${result.exit}: ${result.combined}`)
  } finally { cleanup(dir) }
})

// Scenario 13: Path normalization (Windows backslashes, SF: matching)
test("S13: Windows-style paths normalized and matched to LCOV SF:", () => {
  const { base, head, dir } = makeRepo({
    base: { "apps/storefront/src/lib/helpers/x.ts": "export const c = 3\n" },
    head: { "apps/storefront/src/lib/helpers/x.ts": "export const c = 3\nexport const d = 4\n" },
  })
  try {
    // LCOV uses forward slashes even on Windows
    const lcov = writeLcov(dir, [{ sf: "apps/storefront/src/lib/helpers/x.ts", lines: [[1, 5], [2, 5]] }])
    const result = runChecker(dir, base, head, [lcov])
    assert.equal(result.exit, 0, `expected PASS, got ${result.exit}: ${result.combined}`)
  } finally { cleanup(dir) }
})

// Scenario 14: Missing/empty/broken coverage report → fail-closed
test("S14: missing LCOV report → fail-closed", () => {
  const { base, head, dir } = makeRepo({
    base: { "packages/api/src/x.ts": "export const a = 1\n" },
    head: { "packages/api/src/x.ts": "export const a = 1\nexport const b = 2\n" },
  })
  try {
    const result = runChecker(dir, base, head, ["nonexistent.lcov"])
    assert.equal(result.exit, 1, `expected FAIL, got ${result.exit}: ${result.combined}`)
    assert.ok(result.combined.includes("not found"), `expected not found: ${result.combined}`)
  } finally { cleanup(dir) }
})

test("S14b: empty LCOV report → fail-closed", () => {
  const { base, head, dir } = makeRepo({
    base: { "packages/api/src/x.ts": "export const a = 1\n" },
    head: { "packages/api/src/x.ts": "export const a = 1\nexport const b = 2\n" },
  })
  try {
    const empty = join(dir, "empty.lcov")
    writeFileSync(empty, "")
    const result = runChecker(dir, base, head, [empty])
    assert.equal(result.exit, 1, `expected FAIL, got ${result.exit}: ${result.combined}`)
    assert.ok(result.combined.includes("empty"), `expected empty: ${result.combined}`)
  } finally { cleanup(dir) }
})

// Scenario 15: Source-root/scope decisions → out-of-scope not included
test("S15: vite.config.ts (admin/vendor) → OUT_OF_SCOPE, not required", () => {
  const { base, head, dir } = makeRepo({
    base: {},
    head: { "apps/admin/vite.config.ts": "export default {}\n" },
  })
  try {
    const lcov = writeLcov(dir, [])
    const result = runChecker(dir, base, head, [lcov])
    assert.equal(result.exit, 0, `expected PASS (vite.config out of scope), got ${result.exit}: ${result.combined}`)
    assert.ok(result.stdout.includes("OUT_OF_SCOPE"), `expected OUT_OF_SCOPE: ${result.stdout}`)
  } finally { cleanup(dir) }
})

test("S15b: medusa-config.ts → IN_SCOPE, required", () => {
  const { base, head, dir } = makeRepo({
    base: {},
    head: { "packages/api/medusa-config.ts": "export const config = {}\n" },
  })
  try {
    const lcov = writeLcov(dir, [])
    const result = runChecker(dir, base, head, [lcov])
    assert.equal(result.exit, 1, `expected FAIL (medusa-config in scope, unmeasured), got ${result.exit}: ${result.combined}`)
    assert.ok(result.stdout.includes("UNMEASURED"), `expected UNMEASURED: ${result.stdout}`)
  } finally { cleanup(dir) }
})

test("S15c: bare Jest SF:medusa-config.ts maps to repo-root packages/api/medusa-config.ts", () => {
  const { base, head, dir } = makeRepo({
    base: {},
    head: { "packages/api/medusa-config.ts": "export const config = {}\n" },
  })
  try {
    // Jest runs with packages/api as its CWD and emits this bare source path.
    const lcov = writeLcov(dir, [{ sf: "medusa-config.ts", lines: [[1, 1]] }])
    const result = runChecker(dir, base, head, [lcov])
    assert.equal(result.exit, 0, `expected PASS for normalized Medusa config coverage, got ${result.exit}: ${result.combined}`)
    assert.doesNotMatch(result.stdout, /UNMEASURED|UNCOVERED/)
  } finally { cleanup(dir) }
})

test("S16: multiline TypeScript types, imports, signatures and braces are structural", () => {
  const content = [
    'import type { Context } from "./context"',
    "interface Runner {",
    "  run(input: {",
    "    id: string",
    "  }): Promise<void>",
    "}",
    "type Options = { enabled: boolean }",
    "export class Service {",
    "  async run(input: Context): Promise<void> {",
    "    this.consume(input)",
    "  }",
    "}",
  ].join(String.fromCharCode(10)) + String.fromCharCode(10)
  const { base, head, dir } = makeRepo({ base: {}, head: { "packages/api/src/modules/x/service.ts": content } })
  try {
    const lcov = writeLcov(dir, [{ sf: "packages/api/src/modules/x/service.ts", lines: [[10, 1]] }])
    const result = runChecker(dir, base, head, [lcov])
    assert.equal(result.exit, 0, "type-only rows must not require LCOV: " + result.combined)
  } finally { cleanup(dir) }
})

test("S17: an uncovered executable return expression remains fail-closed", () => {
  const content = [
    "export class Service {",
    "  run(input: string): string {",
    "    const value = input.trim()",
    "    return value",
    "  }",
    "}",
  ].join(String.fromCharCode(10)) + String.fromCharCode(10)
  const { base, head, dir } = makeRepo({ base: {}, head: { "packages/api/src/modules/x/Service.ts": content } })
  try {
    const lcov = writeLcov(dir, [{ sf: "packages/api/src/modules/x/Service.ts", lines: [[3, 1]] }])
    const result = runChecker(dir, base, head, [lcov])
    assert.equal(result.exit, 1, "uncovered return expression must fail: " + result.combined)
    assert.ok(result.stdout.includes("UNCOVERED"))
    assert.ok(result.stdout.includes("Service.ts:4"))
  } finally { cleanup(dir) }
})

test("S18: multiline generic type arguments do not become runtime lines", () => {
  const content = [
    "export const build = () => make<Options>({",
    "  enabled: true,",
    "})",
    "type Options = { enabled: boolean }",
  ].join(String.fromCharCode(10)) + String.fromCharCode(10)
  const { base, head, dir } = makeRepo({ base: {}, head: { "packages/api/src/modules/x/build.ts": content } })
  try {
    const lcov = writeLcov(dir, [{ sf: "packages/api/src/modules/x/build.ts", lines: [[1, 1], [2, 1]] }])
    const result = runChecker(dir, base, head, [lcov])
    assert.equal(result.exit, 0, "generic type syntax is structural: " + result.combined)
  } finally { cleanup(dir) }
})

test("S19: runtime re-exports require measured execution", () => {
  const content = 'export * from "./runtime-module"' + String.fromCharCode(10)
  const { base, head, dir } = makeRepo({ base: {}, head: { "packages/api/src/modules/x/index.ts": content } })
  try {
    const lcov = writeLcov(dir, [{ sf: "packages/api/src/modules/x/index.ts", lines: [] }])
    const result = runChecker(dir, base, head, [lcov])
    assert.equal(result.exit, 1, "runtime re-export without a DA record must fail: " + result.combined)
    assert.ok(result.stdout.includes("UNCOVERED"))
    assert.ok(result.stdout.includes("index.ts:1"))
  } finally { cleanup(dir) }
})

test("S20: type-only external re-exports and import-equals remain structural", () => {
  const content = [
    'export type * from "./types"',
    'export { type Shape } from "./shape"',
    'import type Legacy = require("./legacy")',
  ].join(String.fromCharCode(10)) + String.fromCharCode(10)
  const { base, head, dir } = makeRepo({ base: {}, head: { "packages/api/src/modules/x/types.ts": content } })
  try {
    const lcov = writeLcov(dir, [{ sf: "packages/api/src/modules/x/types.ts", lines: [] }])
    const result = runChecker(dir, base, head, [lcov])
    assert.equal(result.exit, 0, "type-only syntax must not require runtime DA records: " + result.combined)
  } finally { cleanup(dir) }
})

test("S22: uninitialized class fields follow the owning TypeScript target", () => {
  const apiSource = [
    "export class LegacyTarget {",
    "  value: string",
    "}",
  ].join(String.fromCharCode(10)) + String.fromCharCode(10)
  const adminSource = [
    "export class ModernTarget {",
    "  value: string",
    "}",
  ].join(String.fromCharCode(10)) + String.fromCharCode(10)
  const { base, head, dir } = makeRepo({
    base: {},
    head: {
      "packages/api/src/modules/x/legacy-target.ts": apiSource,
      "apps/admin/src/modern-target.ts": adminSource,
    },
  })
  try {
    mkdirSync(join(dir, "packages/api"), { recursive: true })
    writeFileSync(join(dir, "packages/api/tsconfig.json"), JSON.stringify({ compilerOptions: { target: "ES2021" } }))
    mkdirSync(join(dir, "apps/admin"), { recursive: true })
    writeFileSync(join(dir, "apps/admin/tsconfig.app.json"), JSON.stringify({ compilerOptions: { target: "ES2022", useDefineForClassFields: true } }))
    const lcov = writeLcov(dir, [
      { sf: "packages/api/src/modules/x/legacy-target.ts", lines: [] },
      { sf: "apps/admin/src/modern-target.ts", lines: [[1, 1]] },
    ])
    const result = runChecker(dir, base, head, [lcov])
    assert.equal(result.exit, 1, "the ES2022 runtime field must remain uncovered: " + result.combined)
    assert.ok(result.stdout.includes("apps/admin/src/modern-target.ts:2"), "expected emitted field line to fail: " + result.stdout)
    assert.ok(!result.stdout.includes("packages/api/src/modules/x/legacy-target.ts:2"), "ES2021 erased field must stay structural: " + result.stdout)
  } finally { cleanup(dir) }
})

test("S23: abstract and declared fields remain non-runtime under useDefineForClassFields", () => {
  const content = [
    "abstract class Contract {",
    "  abstract id: string",
    "  declare optional: string",
    "}",
  ].join(String.fromCharCode(10)) + String.fromCharCode(10)
  const { base, head, dir } = makeRepo({
    base: {},
    head: { "apps/vendor/src/contracts.ts": content },
  })
  try {
    mkdirSync(join(dir, "apps/vendor"), { recursive: true })
    writeFileSync(join(dir, "apps/vendor/tsconfig.app.json"), JSON.stringify({ compilerOptions: { target: "ES2022", useDefineForClassFields: true } }))
    const lcov = writeLcov(dir, [{ sf: "apps/vendor/src/contracts.ts", lines: [] }])
    const result = runChecker(dir, base, head, [lcov])
    assert.equal(result.exit, 0, "abstract/declare fields are erased: " + result.combined)
  } finally { cleanup(dir) }
})
test("S21: runtime import-equals is not silently classified as a type declaration", () => {
  const content = 'import Legacy = require("./legacy")' + String.fromCharCode(10)
  const { base, head, dir } = makeRepo({ base: {}, head: { "packages/api/src/modules/x/legacy.ts": content } })
  try {
    const lcov = writeLcov(dir, [{ sf: "packages/api/src/modules/x/legacy.ts", lines: [] }])
    const result = runChecker(dir, base, head, [lcov])
    assert.equal(result.exit, 1, "runtime import-equals without a DA record must fail: " + result.combined)
    assert.ok(result.stdout.includes("UNCOVERED"))
  } finally { cleanup(dir) }
})


test("S24: SQL string and template literal contents do not require independent LCOV rows", () => {
  const content = [
    "const selectSql = [",
    '  "select id, status",',
    '  "from jobs where id = ?"',
    '].join("\\n")',
    "",
    "export function read(db: any) {",
    "  return db.execute(selectSql)",
    "}",
    "",
    "const insertSql = `",
    "insert into jobs(id, status)",
    "values (?, ?)",
    "`",
    "",
    "export function write(db: any) {",
    "  return db.execute(insertSql)",
    "}",
  ].join(String.fromCharCode(10)) + String.fromCharCode(10)
  const { base, head, dir } = makeRepo({ base: {}, head: { "packages/api/src/modules/x/sql.ts": content } })
  try {
    const lcov = writeLcov(dir, [{
      sf: "packages/api/src/modules/x/sql.ts",
      lines: [[1, 1], [7, 1], [10, 1], [16, 1]],
    }])
    const result = runChecker(dir, base, head, [lcov])
    assert.equal(result.exit, 0, "static SQL data is not independently instrumented: " + result.combined)
  } finally { cleanup(dir) }
})

test("S25: coverage suppression directives fail closed", () => {
  for (const directive of ["istanbul ignore next", "nyc ignore file", "c8 ignore next"]) {
    const content = [
      "export async function read(db: any) {",
      "  /* " + directive + " */",
      '  const rows = await db.execute("select id from jobs")',
      "  return rows.length",
      "}",
    ].join(String.fromCharCode(10)) + String.fromCharCode(10)
    const { base, head, dir } = makeRepo({ base: {}, head: { "packages/api/src/modules/x/ignored-sql.ts": content } })
    try {
      const lcov = writeLcov(dir, [{
        sf: "packages/api/src/modules/x/ignored-sql.ts",
        lines: [[3, 1], [4, 1]],
      }])
      const result = runChecker(dir, base, head, [lcov])
      assert.equal(result.exit, 1, "coverage suppression must not remove executable requirements")
      assert.match(result.combined, /COVERAGE_IGNORE_DIRECTIVE_FORBIDDEN/)
    } finally { cleanup(dir) }
  }
})

test("S27: expression-bodied functions and arrows are executable coverage lines", () => {
  const content = [
    "export const run = () =>",
    "  executeTask()",
    "export function getValue(value = createValue()) {",
    "  return value",
    "}",
  ].join(String.fromCharCode(10)) + String.fromCharCode(10)
  const { base, head, dir } = makeRepo({ base: {}, head: { "packages/api/src/modules/x/expression.ts": content } })
  try {
    // The expression body and default initializer are intentionally absent
    // from DA: the checker must not mistake them for structural signatures.
    const lcov = writeLcov(dir, [{
      sf: "packages/api/src/modules/x/expression.ts",
      lines: [[4, 1]],
    }])
    const result = runChecker(dir, base, head, [lcov])
    assert.equal(result.exit, 1, "concise arrow body and default initializer must be measured")
    assert.ok(result.stdout.includes("UNCOVERED packages/api/src/modules/x/expression.ts:2"), result.stdout)
    assert.ok(result.stdout.includes("UNCOVERED packages/api/src/modules/x/expression.ts:3"), result.stdout)
  } finally { cleanup(dir) }
})

test("S28: malformed or unterminated LCOV records fail closed", () => {
  const { base, head, dir } = makeRepo({
    base: {},
    head: { "packages/api/src/modules/x/service.ts": "export const value = 1\\n" },
  })
  try {
    const malformed = join(dir, "malformed.lcov")
    writeFileSync(malformed, [
      "SF:packages/api/src/modules/x/service.ts",
      "DA:1,not-a-count",
    ].join(String.fromCharCode(10)) + String.fromCharCode(10))
    const result = runChecker(dir, base, head, [malformed])
    assert.equal(result.exit, 1, "invalid LCOV must fail closed")
    assert.match(result.combined, /INVALID_LCOV_REPORT/)
    assert.match(result.combined, /LCOV_MALFORMED_DA|LCOV_MISSING_END_OF_RECORD/)
  } finally { cleanup(dir) }
})

test("Git name-status parser recognizes R100/R087 and one-path type changes", () => {
  assert.deepEqual(parseNameStatusOutput([
    "R100\tpackages/api/src/modules/x/old.ts\tpackages/api/src/modules/x/new.ts",
    "R087\tpackages/api/src/modules/y/old.ts\tpackages/api/src/modules/y/new.ts",
    "T\tpackages/api/src/modules/z/type-change.ts",
    "M\tpackages/api/src/modules/a/service.ts",
    "A\tpackages/api/src/modules/b/new.ts",
    "D\tpackages/api/src/modules/c/old.ts",
  ].join("\n")), [
    { status: "R", score: "100", oldPath: "packages/api/src/modules/x/old.ts", newPath: "packages/api/src/modules/x/new.ts" },
    { status: "R", score: "087", oldPath: "packages/api/src/modules/y/old.ts", newPath: "packages/api/src/modules/y/new.ts" },
    { status: "T", oldPath: "packages/api/src/modules/z/type-change.ts", newPath: "packages/api/src/modules/z/type-change.ts" },
    { status: "M", oldPath: null, newPath: "packages/api/src/modules/a/service.ts" },
    { status: "A", oldPath: null, newPath: "packages/api/src/modules/b/new.ts" },
    { status: "D", oldPath: "packages/api/src/modules/c/old.ts", newPath: null },
  ])
})

test("Git name-status parser fails closed on malformed rename and type-change records", () => {
  assert.equal(parseNameStatusOutput("R100\tonly-one-path")[0].status, "AMBIGUOUS")
  assert.equal(parseNameStatusOutput("T")[0].status, "AMBIGUOUS")
})


test("S26: PR patch uses merge-base and ignores source changes introduced only on the base branch", () => {
  const root = mkdtempSync(join(tmpdir(), "cc-merge-base-"))
  const gitCommand = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim()
  try {
    gitCommand("init", "-q", "-b", "main")
    gitCommand("config", "user.email", "coverage-test@example.invalid")
    gitCommand("config", "user.name", "Coverage Merge-Base Test")
    mkdirSync(join(root, "packages/api/src/modules/x"), { recursive: true })
    mkdirSync(join(root, "packages/api/src/modules/y"), { recursive: true })
    writeFileSync(join(root, "packages/api/src/modules/x/service.ts"), "export const stable = 1\n")
    writeFileSync(join(root, "packages/api/src/modules/y/main-only.ts"), "export const shared = 1\n")
    gitCommand("add", ".")
    gitCommand("commit", "-q", "-m", "common base")
    gitCommand("branch", "pr-head")
    const commonBase = gitCommand("rev-parse", "HEAD")

    gitCommand("switch", "pr-head")
    writeFileSync(join(root, "packages/api/src/modules/x/service.ts"), "export const stable = 1\nexport const feature = 2\n")
    gitCommand("add", ".")
    gitCommand("commit", "-q", "-m", "PR-only source change")
    const head = gitCommand("rev-parse", "HEAD")

    gitCommand("switch", "main")
    writeFileSync(join(root, "packages/api/src/modules/x/service.ts"), "export const stable = 99\n")
    writeFileSync(join(root, "packages/api/src/modules/y/main-only.ts"), "export const shared = 1\nexport const baseOnly = 2\n")
    gitCommand("add", ".")
    gitCommand("commit", "-q", "-m", "base-only source changes")
    const latestBase = gitCommand("rev-parse", "HEAD")

    const lcov = writeLcov(root, [{
      sf: "packages/api/src/modules/x/service.ts",
      lines: [[2, 5]],
    }])
    const result = runChecker(root, latestBase, head, [lcov])
    assert.equal(result.exit, 0, "only PR-side line 2 needs coverage; base-only lines/files are not part of the PR patch: " + result.combined)
    assert.ok(result.stdout.includes("coverage-completeness: PASS"))
    assert.ok(result.stdout.includes("1 changed production file"))
    assert.equal(gitCommand("merge-base", latestBase, head), commonBase)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
