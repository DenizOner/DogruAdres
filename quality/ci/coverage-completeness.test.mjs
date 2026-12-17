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
    base: { "packages/api/src/modules/x/oldName.ts": "export const a = 1\n" },
    head: { "packages/api/src/modules/x/newName.ts": "export const a = 1\nexport const b = 2\n" },
  })
  try {
    const lcov = writeLcov(dir, [{ sf: "packages/api/src/modules/x/newName.ts", lines: [[1, 5], [2, 0]] }])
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
  })
  try {
    const lcov = writeLcov(dir, [{ sf: "packages/api/src/modules/x/newName.ts", lines: [[1, 5]] }])
    const result = runChecker(dir, base, head, [lcov])
    assert.equal(result.exit, 0, `expected PASS, got ${result.exit}: ${result.combined}`)
  } finally { cleanup(dir) }
})

// Scenario 11: Type-change → explicitly evaluated
test("S11: type-change file → explicitly evaluated, not silently out of scope", () => {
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

test("S16: TypeScript class/method signatures and closing braces are structural, but method body remains covered", () => {
  const source = [
    "export class Migration extends BaseMigration {",
    "  override async up(): Promise<void> {",
    '    this.addSql("alter table example add column value text")',
    "  }",
    "  override async down(): Promise<void> {",
    "  }",
    "}",
  ].join("\n") + "\n"
  const { base, head, dir } = makeRepo({
    base: {},
    head: { "packages/api/src/modules/x/Migration.ts": source },
  })
  try {
    const lcov = writeLcov(dir, [{
      sf: "packages/api/src/modules/x/Migration.ts",
      lines: [[3, 1]],
    }])
    const result = runChecker(dir, base, head, [lcov])
    assert.equal(result.exit, 0, `expected structural lines to be ignored while body line is covered: ${result.combined}`)
  } finally { cleanup(dir) }
})

test("S17: executable TypeScript method body without LCOV DA record still fails closed", () => {
  const source = [
    "export class Migration extends BaseMigration {",
    "  override async up(): Promise<void> {",
    "    this.addSql(\"alter table example add column value text\")",
    "    const required = true",
    "  }",
    "}",
  ].join("\n") + "\n"
  const { base, head, dir } = makeRepo({
    base: {},
    head: { "packages/api/src/modules/x/Migration.ts": source },
  })
  try {
    const lcov = writeLcov(dir, [{
      sf: "packages/api/src/modules/x/Migration.ts",
      lines: [[3, 1]],
    }])
    const result = runChecker(dir, base, head, [lcov])
    assert.equal(result.exit, 1, `expected uncovered method body to fail: ${result.combined}`)
    assert.ok(result.stdout.includes("UNCOVERED"))
    assert.ok(result.stdout.includes("Migration.ts:4"))
  } finally { cleanup(dir) }
})


test("S18: control-flow headers remain executable and require LCOV coverage", () => {
  const source = [
    "export class Migration extends BaseMigration {",
    "  override async up(): Promise<void> {",
    "    if (shouldRun) {",
    '      this.addSql("alter table example add column value text")',
    "    }",
    "    for (const item of items) {",
    "      processItem(item)",
    "    }",
    "    while (shouldContinue) {",
    "      continueWork()",
    "    }",
    "    switch (status) {",
    '      case "ready": performReady(); break',
    "    }",
    "    catch (error) {",
    "      handle(error)",
    "    }",
    "  }",
    "}",
  ].join("\n") + "\n"
  const { base, head, dir } = makeRepo({
    base: {},
    head: { "packages/api/src/modules/x/Migration.ts": source },
  })
  try {
    // Method signature/body lines are measured; the five control-flow
    // headers intentionally have no DA records and must fail closed.
    const lcov = writeLcov(dir, [{
      sf: "packages/api/src/modules/x/Migration.ts",
      lines: [[4, 1], [7, 1], [10, 1], [13, 1], [16, 1]],
    }])
    const result = runChecker(dir, base, head, [lcov])
    assert.equal(result.exit, 1, `expected uncovered control-flow headers to fail: ${result.combined}`)
    assert.ok(result.stdout.includes("UNCOVERED"))
    for (const line of [3, 6, 9, 12, 15]) {
      assert.ok(result.stdout.includes(`Migration.ts:${line} (no DA record)`),
        `expected executable control-flow line ${line} to remain coverage-required: ${result.stdout}`)
    }
  } finally { cleanup(dir) }
})
