import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { test, reportTestContext } from "../testing/node-test.mjs"
import { resolveFoundationPg16Scope, FOUNDATION_PG16_ALLOWED_SCOPES } from "../../packages/api/integration-tests/postgres/foundation-medusa-cli-scope.mjs"

const PG16_FIXTURE_PATH = join(process.cwd(), "packages/api/integration-tests/postgres/foundation-medusa-cli.pg16.test.ts")

const baseEnv = () => ({
  GITHUB_EVENT_NAME: "pull_request",
  PG_MFA_TEST_SCOPE: "registration"
})

test("an explicit registration scope overrides ambient scope without requiring UI authorization", (t) => {
  reportTestContext(t, {
    initialState: { runtime: "pure PG16 scope resolver", externalServices: false },
    inputData: { argv: ["--scope=registration"], environmentScope: "b22-ui", eventName: "pull_request" },
    intermediateGateResults: [],
    expected: { scope: "registration", source: "command-line", authorized: true },
    actual: { status: "RUNNING" }
  })
  const result = resolveFoundationPg16Scope(["--scope=registration"], {
    ...baseEnv(),
    PG_MFA_TEST_SCOPE: "b22-ui"
  })
  assert.equal(result.scope, "registration")
  assert.equal(result.trace.source, "command-line")
  assert.equal(result.trace.environmentMismatch, true)
  assert.ok(Object.isFrozen(result))
  assert.ok(Object.isFrozen(result.trace))
})

test("unauthorized UI scope requests fail closed with the exact selected scope in diagnostics", (t) => {
  reportTestContext(t, {
    initialState: { runtime: "pure PG16 scope resolver", externalServices: false },
    inputData: { requestedScope: "b22-ui", eventName: "pull_request", matchingAuthorization: false },
    intermediateGateResults: [],
    expected: { accepted: false, reason: "missing event-specific authorization" },
    actual: { status: "RUNNING" }
  })
  assert.throws(
    () => resolveFoundationPg16Scope(["--scope=b22-ui"], baseEnv()),
    error => error instanceof Error &&
      /task-owned B22 UI only from approved PR or workflow_dispatch/.test(error.message) &&
      /"selectedScope":"b22-ui"/.test(error.message)
  )
})

test("an approved pull-request UI scope requires its matching authorization", (t) => {
  reportTestContext(t, {
    initialState: { runtime: "pure PG16 scope resolver", externalServices: false },
    inputData: { requestedScope: "b22-ui", eventName: "pull_request", matchingAuthorization: true },
    intermediateGateResults: [],
    expected: { scope: "b22-ui", accepted: true },
    actual: { status: "RUNNING" }
  })
  const result = resolveFoundationPg16Scope(["--scope=b22-ui"], {
    ...baseEnv(),
    B22_UI_AUTO_SCOPE: "b22-ui"
  })
  assert.equal(result.scope, "b22-ui")
})

test("a manual UI run requires its matching dispatch authorization", (t) => {
  reportTestContext(t, {
    initialState: { runtime: "pure PG16 scope resolver", externalServices: false },
    inputData: { requestedScope: "b22-ui", eventName: "workflow_dispatch", matchingAuthorization: true },
    intermediateGateResults: [],
    expected: { scope: "b22-ui", accepted: true },
    actual: { status: "RUNNING" }
  })
  const result = resolveFoundationPg16Scope(["--scope=b22-ui"], {
    ...baseEnv(),
    GITHUB_EVENT_NAME: "workflow_dispatch",
    B22_UI_DISPATCH_SCOPE: "b22-ui"
  })
  assert.equal(result.scope, "b22-ui")
})

test("audit and messaging scopes retain independent event-bound permissions", (t) => {
  reportTestContext(t, {
    initialState: { runtime: "pure PG16 scope resolver", externalServices: false },
    inputData: { requestedScopes: ["b22-audit", "b19-ui"], eventName: "pull_request", authorizationIsScopeSpecific: true },
    intermediateGateResults: [],
    expected: { eachScopeRequiresItsOwnMatchingAuthorization: true },
    actual: { status: "RUNNING" }
  })
  assert.throws(
    () => resolveFoundationPg16Scope(["--scope=b22-audit"], baseEnv()),
    /task-owned B22 audit only/
  )
  assert.throws(
    () => resolveFoundationPg16Scope(["--scope=b19-ui"], baseEnv()),
    /task-owned B19 UI only/
  )
  assert.equal(resolveFoundationPg16Scope(["--scope=b22-audit"], {
    ...baseEnv(), B22_AUDIT_AUTO_SCOPE: "b22-audit"
  }).scope, "b22-audit")
  assert.equal(resolveFoundationPg16Scope(["--scope=b19-ui"], {
    ...baseEnv(), B19_UI_AUTO_SCOPE: "b19-ui"
  }).scope, "b19-ui")
})

test("restricted UI scopes remain workflow-dispatch-only", (t) => {
  reportTestContext(t, {
    initialState: { runtime: "pure PG16 scope resolver", externalServices: false },
    inputData: { requestedScopes: ["b04-ui", "b05-ui", "b06-ui", "b07-ui", "b08-ui"], acceptedEvent: "workflow_dispatch" },
    intermediateGateResults: [],
    expected: { ordinaryPullRequestRequestsRejected: true, matchingDispatchRequestsAccepted: true },
    actual: { status: "RUNNING" }
  })
  for (const scope of ["b04-ui", "b05-ui", "b06-ui", "b07-ui", "b08-ui"]) {
    assert.throws(
      () => resolveFoundationPg16Scope(["--scope=" + scope], baseEnv()),
      /requires explicit workflow_dispatch/
    )
    const env = { ...baseEnv(), GITHUB_EVENT_NAME: "workflow_dispatch" }
    env[{ "b04-ui":"B04_UI_DISPATCH_SCOPE", "b05-ui":"B05_UI_DISPATCH_SCOPE",
      "b06-ui":"B06_UI_DISPATCH_SCOPE", "b07-ui":"B07_UI_DISPATCH_SCOPE",
      "b08-ui":"B08_UI_DISPATCH_SCOPE" }[scope]] = scope
    assert.equal(resolveFoundationPg16Scope(["--scope=" + scope], env).scope, scope)
  }
})

test("unknown scope values fail closed and the catalogue contains unique entries", (t) => {
  reportTestContext(t, {
    initialState: { runtime: "pure PG16 scope resolver", externalServices: false },
    inputData: { requestedScope: "made-up", declaredScopes: FOUNDATION_PG16_ALLOWED_SCOPES },
    intermediateGateResults: [],
    expected: { unknownScopeRejected: true, catalogueUnique: true },
    actual: { status: "RUNNING" }
  })
  assert.throws(
    () => resolveFoundationPg16Scope(["--scope=made-up"], baseEnv()),
    /REFUSED: invalid PG_MFA_TEST_SCOPE/
  )
  assert.ok(FOUNDATION_PG16_ALLOWED_SCOPES.includes("registration"))
  assert.ok(FOUNDATION_PG16_ALLOWED_SCOPES.includes("b22-ui"))
  assert.equal(new Set(FOUNDATION_PG16_ALLOWED_SCOPES).size, FOUNDATION_PG16_ALLOWED_SCOPES.length)
})
test("PG16 native proof markers use real newline escapes for line-start provenance", (t) => {
  reportTestContext(t, {
    initialState: { runtime: "PG16 fixture stdout contract", externalServices: false },
    inputData: { markers: ["PG16_TEST_SCOPE", "PASS B22 HR migration ledger", "PASS B22 PG16 Mercur 2.4.0"], encoding: "single JavaScript newline escape" },
    intermediateGateResults: [],
    expected: { eachMarkerStartsOnItsOwnPhysicalLine: true },
    actual: { status: "RUNNING" }
  })
  const lines = readFileSync(PG16_FIXTURE_PATH, "utf8").split(/\\r?\\n/)
  const markers = ["PG16_TEST_SCOPE", "PASS B22 HR migration ledger:", "PASS B22 PG16 Mercur 2.4.0 legacy token hash repair:"]
  for (const marker of markers) {
    const line = lines.find((candidate) => candidate.includes(marker))
    assert.ok(line, "missing PG16 stdout marker source: " + marker)
    assert.match(line, /\\\\n/, "marker must end with one real JavaScript newline escape: " + marker)
    assert.doesNotMatch(line, /\\\\\\\\n/, "marker must not emit the literal backslash-n sequence: " + marker)
  }
})
