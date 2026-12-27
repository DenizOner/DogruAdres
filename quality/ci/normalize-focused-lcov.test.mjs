import assert from "node:assert/strict"
import { describe, it } from "node:test"
import { normalizeFocusedLcovText } from "./normalize-focused-lcov.mjs"

const PRIMARY = "packages/api/src/modules/example/primary.ts"
const INCIDENTAL = "packages/api/src/modules/example/incidental.ts"
const UNRELATED = "packages/api/src/modules/example/unrelated.ts"

function record(source, dataLines) {
  return [
    "TN:",
    "SF:" + source,
    ...dataLines,
    "LF:" + dataLines.length,
    "LH:" + dataLines.filter((line) => Number(line.split(",")[1]) > 0).length,
    "end_of_record",
  ].join("\n")
}

describe("focused LCOV source ownership normalization", () => {
  it("removes only the explicitly incidental record and preserves complete owning and unrelated records", () => {
    const primary = record(PRIMARY, ["DA:10,2", "DA:11,1"])
    const incidental = record(INCIDENTAL, ["DA:20,0"])
    const unrelated = record(UNRELATED, ["DA:30,4"])
    const input = [primary, incidental, unrelated].join("\n") + "\n"

    const result = normalizeFocusedLcovText(input, {
      primarySource: PRIMARY,
      incidentalSource: INCIDENTAL,
    })

    assert.equal(result.removedRecords, 1)
    assert.equal(result.primaryLineCount, 2)
    assert.equal(result.primarySource, PRIMARY)
    assert.equal(result.incidentalSource, INCIDENTAL)
    assert.ok(result.content.includes(primary))
    assert.ok(result.content.includes(unrelated))
    assert.ok(!result.content.includes("SF:" + INCIDENTAL))
    assert.equal(result.content, [primary, unrelated].join("\n") + "\n")
  })

  it("removes multiple explicitly incidental dependencies while preserving the owned source", () => {
    const service = "packages/api/src/modules/dogruadres-access/service.ts"
    const primary = record(PRIMARY, ["DA:10,2", "DA:11,1"])
    const incidental = record(INCIDENTAL, ["DA:20,0"])
    const incidentalService = record(service, ["DA:413,0"])
    const unrelated = record(UNRELATED, ["DA:30,4"])

    const result = normalizeFocusedLcovText(
      [primary, incidental, incidentalService, unrelated].join("\n") + "\n",
      {
        primarySource: PRIMARY,
        incidentalSource: INCIDENTAL,
        additionalIncidentalSources: [service],
      },
    )

    assert.equal(result.removedRecords, 2)
    assert.deepEqual(result.incidentalSources, [INCIDENTAL, service])
    assert.ok(result.content.includes(primary))
    assert.ok(result.content.includes(unrelated))
    assert.ok(!result.content.includes("SF:" + INCIDENTAL))
    assert.ok(!result.content.includes("SF:" + service))
  })

  it("fails closed when an additional incidental source is absent or duplicated", () => {
    const service = "packages/api/src/modules/dogruadres-access/service.ts"
    const primary = record(PRIMARY, ["DA:10,1"])
    const incidental = record(INCIDENTAL, ["DA:20,1"])
    const extra = record(service, ["DA:413,0"])

    assert.throws(
      () => normalizeFocusedLcovText([primary, incidental].join("\n") + "\n", {
        primarySource: PRIMARY,
        incidentalSource: INCIDENTAL,
        additionalIncidentalSources: [service],
      }),
      /Expected exactly one incidental LCOV record.*service\.ts/,
    )
    assert.throws(
      () => normalizeFocusedLcovText([primary, incidental, extra, extra].join("\n") + "\n", {
        primarySource: PRIMARY,
        incidentalSource: INCIDENTAL,
        additionalIncidentalSources: [service],
      }),
      /Expected exactly one incidental LCOV record.*service\.ts/,
    )
  })

  it("fails closed if the owning focused suite has any uncovered measured line", () => {
    const primary = record(PRIMARY, ["DA:10,2", "DA:11,0"])
    const incidental = record(INCIDENTAL, ["DA:20,1"])

    assert.throws(
      () => normalizeFocusedLcovText([primary, incidental].join("\n") + "\n", {
        primarySource: PRIMARY,
        incidentalSource: INCIDENTAL,
      }),
      /Owning LCOV source is not fully line-covered.*11/,
    )
  })

  it("fails closed if the owning source record is absent or duplicated", () => {
    const incidental = record(INCIDENTAL, ["DA:20,1"])
    assert.throws(
      () => normalizeFocusedLcovText(incidental + "\n", {
        primarySource: PRIMARY,
        incidentalSource: INCIDENTAL,
      }),
      /Expected exactly one owning LCOV record/,
    )

    const primary = record(PRIMARY, ["DA:10,1"])
    assert.throws(
      () => normalizeFocusedLcovText([primary, primary, incidental].join("\n") + "\n", {
        primarySource: PRIMARY,
        incidentalSource: INCIDENTAL,
      }),
      /Expected exactly one owning LCOV record/,
    )
  })

  it("fails closed if the expected incidental record is missing or duplicated", () => {
    const primary = record(PRIMARY, ["DA:10,1"])
    assert.throws(
      () => normalizeFocusedLcovText(primary + "\n", {
        primarySource: PRIMARY,
        incidentalSource: INCIDENTAL,
      }),
      /Expected exactly one incidental LCOV record/,
    )

    const incidental = record(INCIDENTAL, ["DA:20,1"])
    assert.throws(
      () => normalizeFocusedLcovText([primary, incidental, incidental].join("\n") + "\n", {
        primarySource: PRIMARY,
        incidentalSource: INCIDENTAL,
      }),
      /Expected exactly one incidental LCOV record/,
    )
  })

  it("rejects malformed, empty and unterminated LCOV input", () => {
    assert.throws(
      () => normalizeFocusedLcovText("", {
        primarySource: PRIMARY,
        incidentalSource: INCIDENTAL,
      }),
      /LCOV report is empty/,
    )
    assert.throws(
      () => normalizeFocusedLcovText("SF:" + PRIMARY + "\nDA:10,1\n", {
        primarySource: PRIMARY,
        incidentalSource: INCIDENTAL,
      }),
      /unterminated record/,
    )
    const malformedPrimary = [
      "TN:",
      "SF:" + PRIMARY,
      "DA:10,1",
      "DA:not-a-valid-entry",
      "end_of_record",
    ].join("\n")
    const validIncidental = record(INCIDENTAL, ["DA:20,1"])
    assert.throws(
      () => normalizeFocusedLcovText(
        [malformedPrimary, validIncidental].join("\n") + "\n",
        { primarySource: PRIMARY, incidentalSource: INCIDENTAL },
      ),
      /Malformed LCOV DA record/,
    )
  })
})
