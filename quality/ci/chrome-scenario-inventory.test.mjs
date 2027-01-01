import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import test from "node:test"
import { PRODUCER_DEFINITIONS } from "./produce-provenance.mjs"
import { collectChromeSourceMarkers, gitBlobSha, stableChromeScenarioId } from "./chrome-scenario-inventory.mjs"

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..", "..")
const manifest = JSON.parse(readFileSync(
  new URL("./chrome-scenario-manifest.json", import.meta.url),
  "utf8",
))
const allowedTags = new Set(manifest.candidateTags)

test("Chrome source-marker extractor accepts static stdout and console string literals only", () => {
  const source = [
    'process.stdout.write("PASS B22 from double-quoted stdout\\n")',
    "console.log('PASS B06 disposable native activation via existing R1 CAS/readback; TEST_FIXTURE NOT_AUTHORITY')",
    "console.log('PASS B22 ' + dynamic)",
    "process.stdout.write(dynamicMarker)",
  ].join("\n")
  assert.deepEqual(collectChromeSourceMarkers(source), [
    "PASS B22 from double-quoted stdout",
    "PASS B06 disposable native activation via existing R1 CAS/readback; TEST_FIXTURE NOT_AUTHORITY",
  ])
})

test("Chrome source-marker manifest is bound to exact source blobs", () => {
  assert.equal(manifest.schema, "CHROME-SOURCE-MARKER-INVENTORY-v1")
  assert.equal(manifest.executionBoundary.workflowJob, "Chrome Core — Store, Buyer, Seller & Document Scanner")
  assert.equal(manifest.executionBoundary.independentlyRunnable, false)
  assert.equal(manifest.executionBoundary.splitStatus, "NOT_EXTRACTED")

  for (const source of manifest.sourceFiles) {
    const bytes = readFileSync(join(repoRoot, source.path))
    const actual = collectChromeSourceMarkers(bytes.toString("utf8"))
    const expected = manifest.entries
      .filter(entry => entry.sourcePath === source.path)
      .map(entry => entry.marker)
    assert.deepEqual([...actual].sort(), [...expected].sort(),
      "source marker declarations changed without an inventory update: " + source.path)
    assert.equal(source.markerCount, actual.length)
    assert.equal(new Set(actual).size, actual.length,
      "duplicate source marker in " + source.path)
  }
})

test("Scenario identifiers are line-number independent and unique per source marker", () => {
  const ids = new Set()
  const pairs = new Set()
  for (const entry of manifest.entries) {
    assert.equal(entry.id, stableChromeScenarioId(entry.sourcePath, entry.marker))
    assert.ok(!ids.has(entry.id), "duplicate scenario ID: " + entry.id)
    ids.add(entry.id)
    const pair = entry.sourcePath + "\0" + entry.marker
    assert.ok(!pairs.has(pair), "duplicate source marker: " + pair)
    pairs.add(pair)
    assert.ok(entry.analysisTags.length > 0)
    for (const tag of entry.analysisTags) assert.ok(allowedTags.has(tag), "unknown analysis tag: " + tag)
    assert.equal(entry.currentOwnerJob, "b22-browser-core")
    assert.equal(entry.independentlyRunnable, false)
    assert.equal(entry.splitStatus, "NOT_EXTRACTED")
    const kind = entry.marker.startsWith("NOT TESTED") ? "NOT_TESTED" :
      entry.marker.startsWith("OBSERVED") ? "OBSERVED" :
      entry.marker.startsWith("FAIL") ? "FAIL" : "PASS"
    assert.equal(entry.markerKind, kind)
  }
})

test("all core producer-required markers are represented in the source inventory", () => {
  const producer = PRODUCER_DEFINITIONS["b22-browser-core"]
  assert.ok(producer, "B22 core producer definition must remain present")
  const required = producer.tests.flatMap(item => item.markers)
  assert.deepEqual(manifest.producerDefinition.requiredMarkers, required)
  for (const marker of required) {
    const entry = manifest.entries.find(item => item.producerRequired && item.marker.startsWith(marker))
    assert.ok(entry, "producer-required marker missing from source inventory: " + marker)
  }
  for (const entry of manifest.entries) {
    const match = required.find(marker => entry.marker.startsWith(marker)) ?? null
    assert.equal(entry.producerRequired, match !== null)
    assert.equal(entry.producerMarkerPrefix, match)
  }
})

test("source inventory preserves PASS, OBSERVED and NOT TESTED as distinct states", () => {
  const counts = Object.fromEntries(["PASS", "OBSERVED", "NOT_TESTED", "FAIL"].map(kind => [
    kind,
    manifest.entries.filter(entry => entry.markerKind === kind).length,
  ]))
  assert.deepEqual(counts, { PASS: 201, OBSERVED: 5, NOT_TESTED: 3, FAIL: 0 })
  assert.equal(manifest.sourceFiles.length, 27)
  assert.equal(manifest.entries.length, 209)

  // The isolated native crash fixture must publish both sides of its proof:
  // the child lease claim before SIGKILL, and the parent's durable lease check.
  const crashRecoveryMarkers = [
    "PASS B22 crash child: correct row claimed, attempt=2, PostgreSQL lease persisted; sending SIGKILL",
    "PASS B22 crash child: SIGKILL, pending row, attempt=2 and durable 60s lease; Index projection count=0",
  ]
  for (const marker of crashRecoveryMarkers) {
    const entry = manifest.entries.find(item =>
      item.sourcePath === "packages/api/integration-tests/postgres/audit-worker.exec.ts" &&
      item.marker === marker)
    assert.ok(entry, "native crash recovery proof marker missing: " + marker)
    assert.equal(entry.markerKind, "PASS")
    assert.equal(entry.analysisTags.includes("reliability"), true)
    assert.equal(entry.producerRequired, false)
  }
})
