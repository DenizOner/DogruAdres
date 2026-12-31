import assert from "node:assert/strict"
import { test, reportTestContext } from "../testing/node-test.mjs"
import { resolveFoundationPg16Scope, FOUNDATION_PG16_ALLOWED_SCOPES } from "../../packages/api/integration-tests/postgres/foundation-medusa-cli-scope.mjs"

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

test("unauthorized UI scope requests fail closed with the exact selected scope in diagnostics", () => {
  assert.throws(
    () => resolveFoundationPg16Scope(["--scope=b22-ui"], baseEnv()),
    error => error instanceof Error &&
      /task-owned B22 UI only from approved PR or workflow_dispatch/.test(error.message) &&
      /"selectedScope":"b22-ui"/.test(error.message)
  )
})

test("an approved pull-request UI scope requires its matching authorization", () => {
  const result = resolveFoundationPg16Scope(["--scope=b22-ui"], {
    ...baseEnv(),
    B22_UI_AUTO_SCOPE: "b22-ui"
  })
  assert.equal(result.scope, "b22-ui")
})

test("a manual UI run requires its matching dispatch authorization", () => {
  const result = resolveFoundationPg16Scope(["--scope=b22-ui"], {
    ...baseEnv(),
    GITHUB_EVENT_NAME: "workflow_dispatch",
    B22_UI_DISPATCH_SCOPE: "b22-ui"
  })
  assert.equal(result.scope, "b22-ui")
})

test("audit and messaging scopes retain independent event-bound permissions", () => {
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

test("restricted UI scopes remain workflow-dispatch-only", () => {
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

test("unknown scope values fail closed and the catalogue contains unique entries", () => {
  assert.throws(
    () => resolveFoundationPg16Scope(["--scope=made-up"], baseEnv()),
    /REFUSED: invalid PG_MFA_TEST_SCOPE/
  )
  assert.ok(FOUNDATION_PG16_ALLOWED_SCOPES.includes("registration"))
  assert.ok(FOUNDATION_PG16_ALLOWED_SCOPES.includes("b22-ui"))
  assert.equal(new Set(FOUNDATION_PG16_ALLOWED_SCOPES).size, FOUNDATION_PG16_ALLOWED_SCOPES.length)
})
