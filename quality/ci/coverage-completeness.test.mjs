// Tests for quality/ci/coverage-completeness.mjs
// Each test creates an isolated temp git repo, produces base/head commits,
// writes LCOV fixtures, runs the checker, and asserts exit codes/output.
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

// Create an isolated git repo with a base commit and a head commit that
// modifies/adds the given production files. Returns {base, head, dir}.
function makeRepo(filesByCommit) {
  const dir = mkdtempSync(join(tmpdir(), "cc-completeness-"))
  git(dir, "init", "-q", "-b", "main")
  git(dir, "config", "user.email", "test@test.test")
  git(dir, "config", "user.name", "Test")
  // base commit
  const baseFiles = filesByCommit.base || {}
  for (const [path, content] of Object.entries(baseFiles)) {
    const full = join(dir, path)
    mkdirSync(join(dir, ...path.split("/").slice(0, -1)), { recursive: true })
    writeFileSync(full, content)
  }
  git(dir, "add", "-A")
  git(dir, "commit", "-q", "-m", "base")
  const base = git(dir, "rev-parse", "HEAD").trim()
  assert.ok(sha(base), `base SHA invalid: ${base}`)
  // head commit
  const headFiles = filesByCommit.head || {}
  for (const [path, content] of Object.entries(headFiles)) {
    const full = join(dir, path)
    mkdirSync(join(dir, ...path.split("/").slice(0, -1)), { recursive: true })
    writeFileSync(full, content)
  }
  // deletions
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
  // entries: Map<sfPath, Map<lineNo, count>> or array of {sf, lines}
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

test("all changed production files measured -> PASS", () => {
  const { base, head, dir } = makeRepo({
    base: {
      "packages/api/src/modules/dogruadres-access/service.ts": "export const a = 1\nexport const b = 2\n",
      "apps/storefront/src/lib/helpers/x.ts": "export const c = 3\n",
    },
    head: {
      "packages/api/src/modules/dogruadres-access/service.ts": "export const a = 1\nexport const b = 2\nexport const d = 4\n",
      "apps/storefront/src/lib/helpers/x.ts": "export const c = 3\nexport const e = 5\n",
    },
  })
  try {
    const lcov = writeLcov(dir, [
      { sf: "packages/api/src/modules/dogruadres-access/service.ts", lines: [[1, 5], [2, 5], [3, 5]] },
      { sf: "apps/storefront/src/lib/helpers/x.ts", lines: [[1, 5], [2, 5]] },
    ])
    const result = runChecker(dir, base, head, [lcov])
    assert.equal(result.exit, 0, `expected PASS, got exit ${result.exit}: ${result.stdout} ${result.stderr}`)
    assert.ok(result.stdout.includes("PASS"), `expected PASS in output: ${result.stdout}`)
  } finally { cleanup(dir) }
})

test("changed file missing from LCOV -> FAIL UNMEASURED", () => {
  const { base, head, dir } = makeRepo({
    base: {
      "packages/api/src/modules/dogruadres-access/service.ts": "export const a = 1\n",
    },
    head: {
      "packages/api/src/modules/dogruadres-access/service.ts": "export const a = 1\nexport const b = 2\n",
      "packages/api/src/api/organization/quotes/route.ts": "export const q = 1\n",
    },
  })
  try {
    const lcov = writeLcov(dir, [
      { sf: "packages/api/src/modules/dogruadres-access/service.ts", lines: [[1, 5], [2, 5]] },
    ])
    const result = runChecker(dir, base, head, [lcov])
    assert.equal(result.exit, 1, `expected FAIL, got exit ${result.exit}`)
    assert.ok(result.stdout.includes("UNMEASURED"), `expected UNMEASURED: ${result.stdout}`)
    assert.ok(result.stdout.includes("packages/api/src/api/organization/quotes/route.ts"), `expected missing file: ${result.stdout}`)
  } finally { cleanup(dir) }
})

test("changed executable line with count 0 -> FAIL UNCOVERED", () => {
  const { base, head, dir } = makeRepo({
    base: {
      "packages/api/src/modules/dogruadres-access/service.ts": "export const a = 1\n",
    },
    head: {
      "packages/api/src/modules/dogruadres-access/service.ts": "export const a = 1\nexport const b = 2\n",
    },
  })
  try {
    const lcov = writeLcov(dir, [
      { sf: "packages/api/src/modules/dogruadres-access/service.ts", lines: [[1, 5], [2, 0]] },
    ])
    const result = runChecker(dir, base, head, [lcov])
    assert.equal(result.exit, 1, `expected FAIL, got exit ${result.exit}`)
    assert.ok(result.stdout.includes("UNCOVERED"), `expected UNCOVERED: ${result.stdout}`)
    assert.ok(result.stdout.includes("execution count 0"), `expected count 0: ${result.stdout}`)
  } finally { cleanup(dir) }
})

test("changed line with no DA record -> FAIL UNCOVERED", () => {
  const { base, head, dir } = makeRepo({
    base: {
      "packages/api/src/modules/dogruadres-access/service.ts": "export const a = 1\n",
    },
    head: {
      "packages/api/src/modules/dogruadres-access/service.ts": "export const a = 1\nexport const b = 2\nexport const c = 3\n",
    },
  })
  try {
    const lcov = writeLcov(dir, [
      { sf: "packages/api/src/modules/dogruadres-access/service.ts", lines: [[1, 5], [2, 5]] },
    ])
    const result = runChecker(dir, base, head, [lcov])
    assert.equal(result.exit, 1, `expected FAIL, got exit ${result.exit}`)
    assert.ok(result.stdout.includes("no DA record"), `expected no DA record: ${result.stdout}`)
  } finally { cleanup(dir) }
})

test("missing LCOV report -> FAIL", () => {
  const { base, head, dir } = makeRepo({
    base: { "packages/api/src/x.ts": "export const a = 1\n" },
    head: { "packages/api/src/x.ts": "export const a = 1\nexport const b = 2\n" },
  })
  try {
    const result = runChecker(dir, base, head, ["nonexistent.lcov"])
    assert.equal(result.exit, 1, `expected FAIL, got exit ${result.exit}`)
    assert.ok(result.combined.includes("not found"), `expected not found: ${result.combined}`)
  } finally { cleanup(dir) }
})

test("empty LCOV report -> FAIL", () => {
  const { base, head, dir } = makeRepo({
    base: { "packages/api/src/x.ts": "export const a = 1\n" },
    head: { "packages/api/src/x.ts": "export const a = 1\nexport const b = 2\n" },
  })
  try {
    const empty = join(dir, "empty.lcov")
    writeFileSync(empty, "")
    const result = runChecker(dir, base, head, [empty])
    assert.equal(result.exit, 1, `expected FAIL, got exit ${result.exit}`)
    assert.ok(result.combined.includes("empty"), `expected empty: ${result.combined}`)
  } finally { cleanup(dir) }
})

test("no changed production files -> PASS", () => {
  const { base, head, dir } = makeRepo({
    base: { "packages/api/src/__tests__/x.test.ts": "test('a', () => {})\n" },
    head: { "packages/api/src/__tests__/x.test.ts": "test('a', () => {})\ntest('b', () => {})\n" },
  })
  try {
    const lcov = writeLcov(dir, [])
    const result = runChecker(dir, base, head, [lcov])
    assert.equal(result.exit, 0, `expected PASS, got exit ${result.exit}`)
  } finally { cleanup(dir) }
})

test("invalid base SHA -> FAIL", () => {
  const { base, head, dir } = makeRepo({
    base: { "packages/api/src/x.ts": "export const a = 1\n" },
    head: { "packages/api/src/x.ts": "export const a = 1\nexport const b = 2\n" },
  })
  try {
    const lcov = writeLcov(dir, [])
    const result = runChecker(dir, "not-a-sha", head, [lcov])
    assert.equal(result.exit, 1, `expected FAIL, got exit ${result.exit}`)
  } finally { cleanup(dir) }
})

test("deleted files are not counted as changed", () => {
  const { base, head, dir } = makeRepo({
    base: {
      "packages/api/src/modules/dogruadres-access/service.ts": "export const a = 1\nexport const b = 2\n",
    },
    head: {},
    deleted: ["packages/api/src/modules/dogruadres-access/service.ts"],
  })
  try {
    const lcov = writeLcov(dir, [])
    const result = runChecker(dir, base, head, [lcov])
    assert.equal(result.exit, 0, `expected PASS (deleted files ignored), got exit ${result.exit}`)
  } finally { cleanup(dir) }
})

test("test files excluded from production scope", () => {
  const { base, head, dir } = makeRepo({
    base: { "packages/api/src/modules/x/__tests__/x.unit.spec.ts": "test('a', () => {})\n" },
    head: { "packages/api/src/modules/x/__tests__/x.unit.spec.ts": "test('a', () => {})\ntest('b', () => {})\n" },
  })
  try {
    const lcov = writeLcov(dir, [])
    const result = runChecker(dir, base, head, [lcov])
    assert.equal(result.exit, 0, `expected PASS (test files excluded), got exit ${result.exit}`)
  } finally { cleanup(dir) }
})

test("multiple LCOV reports combined, max-wins counts", () => {
  const { base, head, dir } = makeRepo({
    base: { "packages/api/src/x.ts": "export const a = 1\n" },
    head: { "packages/api/src/x.ts": "export const a = 1\nexport const b = 2\n" },
  })
  try {
    const lcov1 = writeLcov(dir, [{ sf: "packages/api/src/x.ts", lines: [[1, 5], [2, 0]] }])
    const lcov2 = writeLcov(dir, [{ sf: "packages/api/src/x.ts", lines: [[2, 5]] }])
    const result = runChecker(dir, base, head, [lcov1, lcov2])
    assert.equal(result.exit, 0, `expected PASS (max-wins covers line 2), got exit ${result.exit}: ${result.stdout} ${result.stderr}`)
  } finally { cleanup(dir) }
})

test("migrations are production source (in scope)", () => {
  const { base, head, dir } = makeRepo({
    base: { "packages/api/src/modules/dogruadres-quote/migrations/Migration20261215000001.ts": "export const up = 1\n" },
    head: { "packages/api/src/modules/dogruadres-quote/migrations/Migration20261215000001.ts": "export const up = 1\nexport const down = 2\n" },
  })
  try {
    const lcov = writeLcov(dir, [
      { sf: "packages/api/src/modules/dogruadres-quote/migrations/Migration20261215000001.ts", lines: [[1, 5], [2, 0]] },
    ])
    const result = runChecker(dir, base, head, [lcov])
    assert.equal(result.exit, 1, `expected FAIL (migration line uncovered), got exit ${result.exit}`)
    assert.ok(result.stdout.includes("UNCOVERED"), `expected UNCOVERED: ${result.stdout}`)
  } finally { cleanup(dir) }
})

test("source-map-like path normalization matches repo-root-relative SF", () => {
  const { base, head, dir } = makeRepo({
    base: { "apps/storefront/src/components/cells/OrderCancel/index.tsx": "export const C = 1\n" },
    head: { "apps/storefront/src/components/cells/OrderCancel/index.tsx": "export const C = 1\nexport const D = 2\n" },
  })
  try {
    const lcov = writeLcov(dir, [
      { sf: "apps/storefront/src/components/cells/OrderCancel/index.tsx", lines: [[1, 5], [2, 5]] },
    ])
    const result = runChecker(dir, base, head, [lcov])
    assert.equal(result.exit, 0, `expected PASS, got exit ${result.exit}: ${result.stdout} ${result.stderr}`)
  } finally { cleanup(dir) }
})