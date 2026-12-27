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
  { primarySource, incidentalSource, additionalIncidentalSources = [] },
) {
  if (typeof source !== "string" || !source.trim()) {
    throw new Error("LCOV report is empty")
  }
  if (!primarySource || !incidentalSource || primarySource === incidentalSource ||
      !Array.isArray(additionalIncidentalSources)) {
    throw new Error("LCOV primary and incidental source paths must be distinct")
  }
  const incidentalSources = [incidentalSource, ...additionalIncidentalSources]
  if (incidentalSources.some((item) => typeof item !== "string" || !item.trim() ||
      item === primarySource) || new Set(incidentalSources).size !== incidentalSources.length) {
    throw new Error("LCOV incidental source paths must be non-empty, unique and distinct from the primary source")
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
  const incidentalRecordsBySource = new Map(
    incidentalSources.map((sourcePath) => [
      sourcePath,
      records.filter((record) => sourceFor(record) === sourcePath),
    ]),
  )
  const incidentalRecords = [...incidentalRecordsBySource.values()].flat()

  if (primaryRecords.length !== 1) {
    throw new Error(
      "Expected exactly one owning LCOV record for " + primarySource +
      "; found " + primaryRecords.length,
    )
  }
  for (const sourcePath of incidentalSources) {
    const sourceRecords = incidentalRecordsBySource.get(sourcePath)
    if (sourceRecords.length !== 1) {
      throw new Error(
        "Expected exactly one incidental LCOV record for " + sourcePath +
        "; found " + sourceRecords.length,
      )
    }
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

  const incidentalSourceSet = new Set(incidentalSources)
  const retained = records.filter((record) => !incidentalSourceSet.has(sourceFor(record)))
  const normalized = retained.map((record) => record.join("\n")).join("\n") + "\n"

  return {
    content: normalized,
    removedRecords: incidentalRecords.length,
    primaryLineCount: lineHits.length,
    primarySource,
    incidentalSource,
    incidentalSources,
  }
}

function normalizeFocusedLcovReport(reportPath, primarySource, incidentalSource, additionalIncidentalSources = []) {
  const original = readFileSync(reportPath, "utf8")
  const result = normalizeFocusedLcovText(original, { primarySource, incidentalSource, additionalIncidentalSources })
  writeFileSync(reportPath, result.content, "utf8")
  return result
}

function main() {
  const reports = [
    {
      path: "coverage/bun-api-security/lcov.info",
      primary: "packages/api/src/modules/dogruadres-access/commerce/job/job-permission.ts",
      incidental: "packages/api/src/modules/dogruadres-access/launchers/company-launcher.ts",
      additionalIncidentalSources: [
        // The focused Job Permission suite imports the Access module service
        // through its module graph but does not own/test every service method.
        // The full API suite owns this service's actual transaction-lock call.
        "packages/api/src/modules/dogruadres-access/service.ts",
      ],
    },
    {
      path: "coverage/bun-api-company-launcher/lcov.info",
      primary: "packages/api/src/modules/dogruadres-access/launchers/company-launcher.ts",
      incidental: "packages/api/src/modules/dogruadres-access/commerce/job/job-permission.ts",
    },
  ]

  for (const report of reports) {
    const result = normalizeFocusedLcovReport(
      report.path, report.primary, report.incidental, report.additionalIncidentalSources ?? [],
    )
    console.log(
      "LCOV normalized: " + report.path +
      "; retained " + result.primarySource +
      " (" + result.primaryLineCount + " measured lines, all hit)" +
      "; removed " + result.removedRecords + " explicitly incidental dependency record(s)",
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
