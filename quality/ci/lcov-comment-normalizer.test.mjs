import { test, reportTestContext } from "../testing/node-test.mjs"
import assert from "node:assert/strict"
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, readFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { getCommentOnlyLines, normalizeLcovContent, preservedSharedTestHelperSourcesForReport } from "./lcov-comment-normalizer.mjs"

test("comment-only line detection understands line/block comments and ignores comment-like strings", () => {
  const source = [
    "// leading comment",
    "/* block comment",
    " * still comment",
    " */",
    "const url = '// this is a string'",
    "const value = 1 // trailing comment",
    "// comment between statements",
    "if (value) {",
    "  run()",
    "}",
  ].join("\n")
  const commentOnly = getCommentOnlyLines(source, "example.ts")
  assert.deepEqual([...commentOnly].sort((a, b) => a - b), [1, 2, 3, 4, 7])
})

test("normalizer removes DA records only for comment/blank lines and preserves executable/branch records", () => {
  const dir = mkdtempSync(join(tmpdir(), "lcov-comment-normalizer-"))
  try {
    const sourcePath = "packages/api/src/example.ts"
    const source = [
      "// comment",
      "/* block",
      " * still comment",
      " */",
      "const url = '// string data'",
      "const value = 1 // inline comment",
      "",
      "if (value) {",
      "  run()",
      "}",
    ].join("\n")
    mkdirSync(join(dir, "packages", "api", "src"), { recursive: true })
    writeFileSync(join(dir, sourcePath), source)
    const lcov = [
      "TN:unit",
      "SF:" + sourcePath,
      "DA:1,0",
      "DA:2,1",
      "DA:4,0",
      "DA:5,0",
      "DA:6,2",
      "DA:7,0",
      "DA:8,0",
      "DA:9,1",
      "DA:10,1",
      "BRDA:8,0,0,0",
      "LF:10",
      "LH:3",
      "end_of_record",
      "",
    ].join("\n")

    const result = normalizeLcovContent(lcov, { repoRoot: dir })
    assert.equal(result.removedRows, 4)
    assert.match(result.content, /DA:5,0/)
    assert.match(result.content, /DA:6,2/)
    assert.match(result.content, /DA:8,0/)
    assert.match(result.content, /DA:10,1/)
    assert.match(result.content, /BRDA:8,0,0,0/)
    assert.doesNotMatch(result.content, /DA:1,0|DA:2,1|DA:3,0|DA:4,0|DA:7,0/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})


test("normalizer uses executed function evidence for function braces and drops other structural braces", () => {
  const dir = mkdtempSync(join(tmpdir(), "lcov-structural-brace-"))
  try {
    const sourcePath = "packages/api/src/example.ts"
    const source = [
      "function first() {",
      "  run()",
      "}",
      "if (first()) {",
      "  run()",
      "}",
      "function never() {",
      "  run()",
      "}",
    ].join("\n")
    mkdirSync(join(dir, "packages", "api", "src"), { recursive: true })
    writeFileSync(join(dir, sourcePath), source)
    const lcov = [
      "TN:unit",
      "SF:" + sourcePath,
      "FN:1,first",
      "FN:7,never",
      "FNDA:1,first",
      "FNDA:0,never",
      "FNF:2",
      "FNH:1",
      "DA:1,1",
      "DA:2,1",
      "DA:4,1",
      "DA:5,1",
      "DA:6,0",
      "DA:7,0",
      "DA:8,0",
      "DA:9,0",
      "BRDA:4,0,0,1",
      "LF:8",
      "LH:4",
      "end_of_record",
      "",
    ].join("\n")

    const result = normalizeLcovContent(lcov, { repoRoot: dir })
    assert.equal(result.removedRows, 2)
    assert.match(result.content, /DA:3,1/)
    // LF/LH are recomputed after adding the previously missing function exit.
    assert.match(result.content, /LF:7/)
    assert.match(result.content, /LH:5/)
    assert.doesNotMatch(result.content, /DA:6,0/)
    assert.doesNotMatch(result.content, /DA:9,0/)
    assert.match(result.content, /DA:4,1/)
    assert.match(result.content, /BRDA:4,0,0,1/)
    assert.match(result.content, /FNDA:1,first/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("normalizer upgrades an existing zero-hit function exit row only when FNDA proves execution", () => {
  const dir = mkdtempSync(join(tmpdir(), "lcov-zero-hit-function-exit-"))
  try {
    const sourcePath = "packages/api/src/constructor.ts"
    const source = [
      "function first() {",
      "  run()",
      "}",
    ].join("\n")
    mkdirSync(join(dir, "packages", "api", "src"), { recursive: true })
    writeFileSync(join(dir, sourcePath), source)
    const lcov = [
      "TN:unit",
      "SF:" + sourcePath,
      "FN:1,first",
      "FNDA:1,first",
      "FNF:1",
      "FNH:1",
      "DA:1,1",
      "DA:2,1",
      "DA:3,0",
      "LF:3",
      "LH:2",
      "end_of_record",
      "",
    ].join("\n")
    const result = normalizeLcovContent(lcov, { repoRoot: dir })
    assert.equal(result.removedRows, 0)
    assert.match(result.content, /DA:3,1/)
    assert.match(result.content, /LF:3/)
    assert.match(result.content, /LH:3/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("normalizer fails closed when the source file is missing or unsupported", () => {
  const dir = mkdtempSync(join(tmpdir(), "lcov-comment-normalizer-missing-"))
  try {
    // Only exact common test-helper sources may sit outside the current
    // workspace root; product source paths outside it still fail closed.
    const packageRoot = join(dir, "packages", "api")
    mkdirSync(join(packageRoot, "src"), { recursive: true })
    writeFileSync(join(packageRoot, "src", "example.ts"), "const value = 1\n")
    const helperLcov = [
      "TN:unit",
      "SF:packages/api/src/example.ts",
      "DA:1,1",
      "LF:1",
      "LH:1",
      "end_of_record",
      "SF:../../quality/testing/diagnostics.cjs",
      "DA:1,0",
      "LF:1",
      "LH:0",
      "end_of_record",
      "SF:../../quality/testing/bun-plugin-loader.mjs",
      "DA:1,0",
      "LF:1",
      "LH:0",
      "end_of_record",
      "SF:../../quality/testing/scenario-context-transform.cjs",
      "DA:1,0",
      "LF:1",
      "LH:0",
      "end_of_record",
    ].join("\n")
    const helperResult = normalizeLcovContent(helperLcov, { repoRoot: dir })
    assert.ok(helperResult.content.includes("SF:packages/api/src/example.ts"))
    assert.ok(!helperResult.content.includes("diagnostics.cjs"))
    assert.deepEqual(helperResult.ignoredTestInfrastructureSources, [
      "../../quality/testing/diagnostics.cjs",
      "../../quality/testing/bun-plugin-loader.mjs",
      "../../quality/testing/scenario-context-transform.cjs",
    ])
    assert.throws(
      () => normalizeLcovContent([
        "TN:unit",
        "SF:../../../outside/production.ts",
        "DA:1,1",
        "LF:1",
        "LH:1",
        "end_of_record",
      ].join("\n"), { repoRoot: packageRoot }),
      /SOURCE_PATH_OUTSIDE_REPOSITORY/,
    )
    assert.throws(
      () => normalizeLcovContent("SF:packages/api/src/missing.ts\nDA:1,0\nend_of_record\n", { repoRoot: dir }),
      /ENOENT/
    )
    assert.throws(
      () => normalizeLcovContent("SF:packages/api/src/asset.css\nDA:1,0\nend_of_record\n", { repoRoot: dir }),
      /UNSUPPORTED_SOURCE_EXTENSION/
    )
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})


test("focused adapter reports retain only the shared helper they directly measure", (t) => {
  reportTestContext(t, {
    initialState: { runtime: "LCOV normalizer with an isolated temporary repository" },
    inputData: { ownerReport: "bun-diagnostics-adapter/lcov.info", preservedSource: "quality/testing/bun-test.mjs" },
    intermediateGateResults: [],
    expected: { bunTestSourceRetained: true, incidentalDiagnosticsSourceRemoved: true },
    actual: { status: "RUNNING" }
  })
  const dir = mkdtempSync(join(tmpdir(), "lcov-focused-helper-"))
  try {
    mkdirSync(join(dir, "quality", "testing"), { recursive: true })
    writeFileSync(join(dir, "quality", "testing", "bun-test.mjs"), "export const adapter = true")
    const lcov = [
      "TN:focused-adapter",
      "SF:quality/testing/bun-test.mjs",
      "DA:1,1",
      "LF:1",
      "LH:1",
      "end_of_record",
      "SF:../../quality/testing/diagnostics.cjs",
      "DA:1,0",
      "LF:1",
      "LH:0",
      "end_of_record"
    ].join("\\n")
    const result = normalizeLcovContent(lcov, {
      repoRoot: dir,
      preserveSharedTestHelperSources: ["quality/testing/bun-test.mjs"]
    })
    assert.ok(result.content.includes("SF:quality/testing/bun-test.mjs"))
    assert.ok(!result.content.includes("diagnostics.cjs"))
    assert.deepEqual(result.ignoredTestInfrastructureSources, ["../../quality/testing/diagnostics.cjs"])
    assert.deepEqual(result.preservedSharedTestHelperSources, ["quality/testing/bun-test.mjs"])
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("focused helper preservation uses exact report owners and rejects unapproved sources", (t) => {
  reportTestContext(t, {
    initialState: { policy: "exact focused-report source ownership" },
    inputData: { reports: ["bun-diagnostics-adapter/lcov.info", "bun-scenario-transform/lcov.info", "api-unit/lcov.info"] },
    intermediateGateResults: [],
    expected: { onlyOneApprovedHelperPerFocusedReport: true, missingOwnerFailsClosed: true },
    actual: { status: "RUNNING" }
  })
  assert.deepEqual(preservedSharedTestHelperSourcesForReport("coverage/bun-diagnostics-adapter/lcov.info"), [
    "quality/testing/bun-test.mjs"
  ])
  assert.deepEqual(preservedSharedTestHelperSourcesForReport("coverage/bun-scenario-transform/lcov.info"), [
    "quality/testing/scenario-context-transform.cjs"
  ])
  assert.deepEqual(preservedSharedTestHelperSourcesForReport("coverage/api-unit-1/lcov.info"), [])
  assert.throws(
    () => normalizeLcovContent("SF:quality/testing/bun-test.mjs\\nDA:1,1\\nend_of_record\\n", {
      preserveSharedTestHelperSources: ["packages/api/src/example.ts"]
    }),
    /UNAPPROVED_SHARED_TEST_HELPER_PRESERVATION/
  )
  assert.throws(
    () => normalizeLcovContent("SF:quality/ci/lcov-comment-normalizer.mjs\\nDA:1,1\\nLF:1\\nLH:1\\nend_of_record\\n", {
      repoRoot: process.cwd(),
      preserveSharedTestHelperSources: ["quality/testing/bun-test.mjs"]
    }),
    /PRESERVED_SHARED_TEST_HELPER_SOURCE_NOT_FOUND/
  )
})

test("Foundation workflow uploads the normalized LCOV output as its diagnostic artifact", () => {
  const workflow = readFileSync(
    join(process.cwd(), ".github/workflows/identity-organization-foundation.yml"),
    "utf8",
  )
  const artifactStart = workflow.indexOf("- name: Preserve normalized LCOV diagnostics (5 days)")
  const artifactEnd = workflow.indexOf("- name:", artifactStart + 1)
  assert.notEqual(artifactStart, -1, "The normalized diagnostic artifact step must exist")
  const artifactStep = workflow.slice(artifactStart, artifactEnd === -1 ? undefined : artifactEnd)
  assert.ok(artifactStep.includes("steps.coverage_normalize.outcome == 'success'"))
  assert.ok(artifactStep.includes("${{ runner.temp }}/dogruadres-lcov-normalized/*.normalized.info"))
  assert.ok(!artifactStep.includes("packages/api/coverage"))
  assert.ok(!artifactStep.includes("coverage/**/lcov.info"))

  const codecovStart = workflow.indexOf("- name: Upload coverage reports to Codecov")
  const codecovEnd = workflow.indexOf("- name:", codecovStart + 1)
  assert.notEqual(codecovStart, -1, "The Codecov upload step must exist")
  const codecovStep = workflow.slice(codecovStart, codecovEnd === -1 ? undefined : codecovEnd)
  assert.ok(codecovStep.includes("files: ${{ steps.coverage_normalize.outputs.files }}"))
})
