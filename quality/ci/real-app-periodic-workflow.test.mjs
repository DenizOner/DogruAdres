import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import test from "node:test"

const load = readFileSync(new URL("../../.github/workflows/real-api-load.yml", import.meta.url), "utf8")
const dast = readFileSync(new URL("../../.github/workflows/real-application-dast.yml", import.meta.url), "utf8")
const headerPreflight = readFileSync(new URL("../dast/real-api-security-headers.mjs", import.meta.url), "utf8")

function scheduleCrons(source) {
  const on = source.match(/^on:\s*\n([\s\S]*?)^permissions:/m)?.[1] ?? ""
  const schedule = on.match(/^\s{2}schedule:\s*\n((?:^\s{4}-\s+cron:.*\n)+)/m)?.[1] ?? ""
  return [...schedule.matchAll(/^\s{4}-\s+cron:\s*["']?([^"'\n]+)["']?\s*$/gm)].map(m => m[1])
}

function cronMinuteOfWeek(cron) {
  const parts = cron.trim().split(/\s+/)
  assert.equal(parts.length, 5, "weekly cron must use five fields")
  const minute = Number(parts[0])
  const hour = Number(parts[1])
  const dayOfWeek = Number(parts[4])
  assert.ok(Number.isInteger(minute) && minute >= 0 && minute < 60)
  assert.ok(Number.isInteger(hour) && hour >= 0 && hour < 24)
  assert.ok(Number.isInteger(dayOfWeek) && dayOfWeek >= 0 && dayOfWeek <= 6)
  assert.equal(parts[2], "*")
  assert.equal(parts[3], "*")
  return dayOfWeek * 1440 + hour * 60 + minute
}

test("real API k6 and real-app passive DAST have separate weekly Wednesday schedules", () => {
  const loadSchedules = scheduleCrons(load)
  const dastSchedules = scheduleCrons(dast)
  assert.deepEqual(loadSchedules, ["13 6 * * 3"])
  assert.deepEqual(dastSchedules, ["13 8 * * 3"])
  const delta = Math.abs(cronMinuteOfWeek(dastSchedules[0]) - cronMinuteOfWeek(loadSchedules[0]))
  assert.equal(delta, 120, "two 45-minute disposable runner jobs must be separated by at least two hours")
})

test("weekly schedules retain their relevant PR and manual triggers", () => {
  for (const [name, workflow] of [["real API load", load], ["real app DAST", dast]]) {
    const on = workflow.match(/^on:\s*\n([\s\S]*?)^permissions:/m)?.[1] ?? ""
    assert.match(on, /^\s{2}pull_request:/m, name + " must keep the change-scoped PR trigger")
    assert.match(on, /^\s{2}workflow_dispatch:/m, name + " must keep manual dispatch")
    assert.match(on, /^\s{2}schedule:/m, name + " must keep exactly one scheduled trigger")
    assert.match(workflow, /permissions:\s*\n\s{2}contents:\s*read/m)
    assert.doesNotMatch(workflow, /contents:\s*write|pull-requests:\s*write/)
    assert.match(workflow, /timeout-minutes:\s*45/)
    assert.match(workflow, /image:\s*postgres:16\.15/)
    assert.match(workflow, /uses:\s*\.\/\.github\/actions\/real-app-runtime/)
    assert.match(workflow, /seed:\s*["']true["']/)
    assert.match(workflow, /if:\s*always\(\)/, name + " must preserve teardown/artifact cleanup on failure")
    assert.match(workflow, /retention-days:\s*7/)
  }
})

test("real API schedule preserves measured business scenarios and fail-closed negative control", () => {
  for (const marker of [
    "k6 run --summary-export=",
    "quality/performance/real-api.js",
    "http_req_duration",
    "http_req_failed",
    "p(95)<1",
    "negative control did not fail on the named p(95)<1 threshold",
    "scenario check failed at least once",
    "all business scenario checks executed and passed",
    "realapi-k6-summaries",
  ]) assert.ok(load.includes(marker), "missing real API load contract: " + marker)
  assert.doesNotMatch(load, /https?:\/\/(?:api\.)?dogruadres\.com/i,
    "scheduled load must not target a production hostname")
})

test("real-app DAST schedule remains passive and uses only disposable loopback runtime", () => {
  const headerCheck = dast.indexOf("node quality/dast/real-api-security-headers.mjs")
  const anonymousScan = dast.indexOf("zap-baseline.py")
  assert.ok(headerCheck >= 0 && headerCheck < anonymousScan,
    "real API response headers must be checked before the anonymous ZAP crawl")
  for (const marker of [
    "X-Powered-By",
    "X-Content-Type-Options",
    "nosniff",
    "127.0.0.1",
    "localhost",
  ]) assert.ok(headerPreflight.includes(marker), "missing loopback API header contract: " + marker)
  assert.ok(dast.includes("zap-baseline.py"), "anonymous passive ZAP baseline is required")
  const anonymousStart = dast.indexOf("- name: Anonymous passive baseline scan (OWASP ZAP)")
  const authenticatedStart = dast.indexOf("- name: Test ZAP API client transport retry policy", anonymousStart)
  assert.ok(anonymousStart >= 0 && authenticatedStart > anonymousStart,
    "the anonymous baseline step must be isolated before authenticated scanning")
  const anonymousStep = dast.slice(anonymousStart, authenticatedStart)
  assert.match(anonymousStep, /for attempt in 1 2/,
    "the anonymous scan permits only one bounded retry")
  assert.ok(anonymousStep.includes('echo "--- generated Automation Framework plan ---"'),
    "ZAP failure diagnostics must remain valid shell syntax")
  assert.ok(anonymousStep.includes('scan_status=${PIPESTATUS[0]}'),
    "the Docker scanner exit code must be preserved through tee")
  assert.ok(anonymousStep.includes('scan_status" -eq 3'),
    "only the Automation Framework startup error may be considered for retry")
  assert.ok(anonymousStep.includes('Failed to access summary file /home/zap/zap_out.json'),
    "retry must be restricted to the observed missing Automation Framework summary")
  assert.ok(anonymousStep.includes('[ ! -s "$attempt_dir/zap-anon.json" ]'),
    "a failed attempt without its required JSON report must never be accepted")
  assert.ok(anonymousStep.includes('exit "$scan_status"'),
    "unrecognized ZAP errors and alert failures must retain their non-zero exit")
  assert.ok(anonymousStep.includes('scan_status=3'),
    "a successful process exit without a required report must still fail closed")
  assert.ok(anonymousStep.includes('test -s "$RUNNER_TEMP/zap-anon/zap-anon.json"'),
    "a successful retry still requires the complete JSON report")
  assert.ok(dast.includes("python3 quality/dast/zap-authenticated-scan.py"),
    "authenticated passive ZAP check is required")
  assert.ok(dast.includes("network.localServers.mainProxy.address=127.0.0.1"),
    "ZAP main proxy must bind only to the runner loopback interface")
  assert.ok(dast.includes("network.localServers.mainProxy.port=8091"),
    "ZAP main proxy must use the isolated 8091 port instead of colliding with the app port")
  assert.doesNotMatch(dast, /zap-full-scan\.py|zap-api-scan\.py|zap-active-scan\.py/i,
    "weekly real-app scan must not silently become an active scan")
  assert.doesNotMatch(dast, /https?:\/\/(?:api\.)?dogruadres\.com/i,
    "scheduled DAST must not target a production hostname")
})
