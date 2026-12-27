import { readFileSync, writeFileSync } from "node:fs"
import { resolve } from "node:path"
import { pathToFileURL } from "node:url"

/**
 * LCOV produced by a focused test can contain incidental records for
 * dependencies imported by the test. Those records are not evidence for the
 * dependency itself (and may be intentionally mocked by the focused suite).
 *
 * Keep the test's primary source record only after proving that it exists
 * exactly once and every measured executable line in it was hit. Remove only
 * the explicitly named incidental source record. The full API LCOV report and
 * the other focused test's owning report remain in the upload unchanged.
 */
export function normalizeFocusedLcovText(
  source,
  { primarySource, incidentalSource },
) {
  if (typeof source !== "string" || !source.trim()) {
    throw new Error("LCOV report is empty")
  }
  if (!primarySource || !incidentalSource || primarySource === incidentalSource) {
    throw new Error("LCOV primary and incidental source paths must be distinct")
  }

  const lines = source.replace(/\r\n/g, "\n").split("\n")
  const records = []
  let current = []

  for (const line of lines) {
    // Ignore only blank separators between complete LCOV records.
    if (line === "" && current.length === 0) continue
    current.push(line)
    if (line === "end_of_record") {
      records.push(current)
      current = []
    }
  }

  if (current.some((line) => line.trim() !== "")) {
    throw new Error("LCOV report contains an unterminated record")
  }
  if (records.length === 0) {
    throw new Error("LCOV report contains no complete records")
  }

  const sourceFor = (record) => {
    const sources = record
      .filter((line) => line.startsWith("SF:"))
      .map((line) => line.slice(3))
    if (sources.length !== 1) {
      throw new Error("Each LCOV record must contain exactly one SF: source")
    }
    return sources[0]
  }

  const primaryRecords = records.filter((record) => sourceFor(record) === primarySource)
  const incidentalRecords = records.filter((record) => sourceFor(record) === incidentalSource)

  if (primaryRecords.length !== 1) {
    throw new Error(
      "Expected exactly one owning LCOV record for " + primarySource +
      "; found " + primaryRecords.length,
    )
  }
  if (incidentalRecords.length !== 1) {
    throw new Error(
      "Expected exactly one incidental LCOV record for " + incidentalSource +
      "; found " + incidentalRecords.length,
    )
  }

  const lineHits = primaryRecords[0]
    .filter((line) => line.startsWith("DA:"))
    .map((line) => {
      const match = /^DA:(\d+),(\d+)(?:,.*)?$/.exec(line)
      if (!match) throw new Error("Malformed LCOV DA record: " + line)
      return { line: Number(match[1]), hits: Number(match[2]) }
    })

  if (lineHits.length === 0 || lineHits.some((entry) => entry.hits <= 0)) {
    const missing = lineHits.filter((entry) => entry.hits <= 0).map((entry) => entry.line)
    throw new Error(
      "Owning LCOV source is not fully line-covered: " + primarySource +
      "; missing lines: " + (missing.length ? missing.join(",") : "no DA records"),
    )
  }

  const retained = records.filter((record) => sourceFor(record) !== incidentalSource)
  const normalized = retained.map((record) => record.join("\n")).join("\n") + "\n"

  return {
    content: normalized,
    removedRecords: incidentalRecords.length,
    primaryLineCount: lineHits.length,
    primarySource,
    incidentalSource,
  }
}

function normalizeFocusedLcovReport(reportPath, primarySource, incidentalSource) {
  const original = readFileSync(reportPath, "utf8")
  const result = normalizeFocusedLcovText(original, { primarySource, incidentalSource })
  writeFileSync(reportPath, result.content, "utf8")
  return result
}

function main() {
  const reports = [
    {
      path: "coverage/bun-api-security/lcov.info",
      primary: "packages/api/src/modules/dogruadres-access/commerce/job/job-permission.ts",
      incidental: "packages/api/src/modules/dogruadres-access/launchers/company-launcher.ts",
    },
    {
      path: "coverage/bun-api-company-launcher/lcov.info",
      primary: "packages/api/src/modules/dogruadres-access/launchers/company-launcher.ts",
      incidental: "packages/api/src/modules/dogruadres-access/commerce/job/job-permission.ts",
    },
  ]

  for (const report of reports) {
    const result = normalizeFocusedLcovReport(report.path, report.primary, report.incidental)
    console.log(
      "LCOV normalized: " + report.path +
      "; retained " + result.primarySource +
      " (" + result.primaryLineCount + " measured lines, all hit)" +
      "; removed one incidental dependency record for " + result.incidentalSource,
    )
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    main()
  } catch (error) {
    console.error("Focused LCOV normalization failed:", error instanceof Error ? error.message : String(error))
    process.exitCode = 1
  }
}
