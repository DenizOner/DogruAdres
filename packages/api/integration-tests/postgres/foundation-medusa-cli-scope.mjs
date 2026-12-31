// Keep scope selection and authorization outside the standalone .test.ts source-transform
// path. This decision controls which native PG16/Chrome scenarios may execute.
const ALLOWED_SCOPES = Object.freeze([
  "all", "mfa", "verification", "registration",
  "b22-ui", "b19-ui", "b02", "b04",
  "b04-ui", "b05-ui", "b06-ui", "b07-ui", "b08-ui", "b22-audit"
])

const DISPATCH_ONLY = Object.freeze({
  "b04-ui": "B04_UI_DISPATCH_SCOPE",
  "b05-ui": "B05_UI_DISPATCH_SCOPE",
  "b06-ui": "B06_UI_DISPATCH_SCOPE",
  "b07-ui": "B07_UI_DISPATCH_SCOPE",
  "b08-ui": "B08_UI_DISPATCH_SCOPE"
})

function authorizationFailure(scope, env) {
  const eventName = String(env.GITHUB_EVENT_NAME || "")
  if (Object.hasOwn(DISPATCH_ONLY, scope) &&
      (eventName !== "workflow_dispatch" || env[DISPATCH_ONLY[scope]] !== scope)) {
    return `REFUSED: ${scope.toUpperCase()} requires explicit workflow_dispatch scope=${scope}`
  }

  if (scope === "b22-ui") {
    const approvedPullRequest = eventName === "pull_request" && env.B22_UI_AUTO_SCOPE === scope
    const approvedDispatch = eventName === "workflow_dispatch" && env.B22_UI_DISPATCH_SCOPE === scope
    if (!approvedPullRequest && !approvedDispatch) {
      return "REFUSED: task-owned B22 UI only from approved PR or workflow_dispatch"
    }
  }

  if (scope === "b22-audit") {
    const approvedPullRequest = eventName === "pull_request" && env.B22_AUDIT_AUTO_SCOPE === scope
    const approvedDispatch = eventName === "workflow_dispatch" && env.B22_AUDIT_DISPATCH_SCOPE === scope
    if (!approvedPullRequest && !approvedDispatch) {
      return "REFUSED: task-owned B22 audit only from approved PR or workflow_dispatch"
    }
  }

  if (scope === "b19-ui") {
    const approvedPullRequest = eventName === "pull_request" && env.B19_UI_AUTO_SCOPE === scope
    const approvedDispatch = eventName === "workflow_dispatch" && env.B19_UI_DISPATCH_SCOPE === scope
    if (!approvedPullRequest && !approvedDispatch) {
      return "REFUSED: task-owned B19 UI only from approved PR or workflow_dispatch"
    }
  }

  return null
}

export function resolveFoundationPg16Scope(argv = [], env = {}) {
  if (!Array.isArray(argv) || !env || typeof env !== "object") {
    throw new TypeError("Invalid PG16 scope inputs")
  }

  const cliArgument = argv.find(argument =>
    typeof argument === "string" && argument.startsWith("--scope=")
  )
  const cliScope = cliArgument === undefined
    ? null
    : cliArgument.slice("--scope=".length)
  const environmentScope = typeof env.PG_MFA_TEST_SCOPE === "string"
    ? env.PG_MFA_TEST_SCOPE
    : null

  // An explicit CLI scope remains the narrowest request and overrides ambient
  // workflow state. The selected value is carried as one immutable object.
  const selectedScope = (cliScope || environmentScope || "all").toLowerCase()
  const trace = Object.freeze({
    selectedScope,
    source: cliScope ? "command-line" : environmentScope ? "environment" : "default",
    cliScope: cliScope || null,
    environmentScope,
    environmentMismatch: Boolean(cliScope && environmentScope &&
      cliScope.toLowerCase() !== environmentScope.toLowerCase()),
    eventName: env.GITHUB_EVENT_NAME || null,
    b22UiAutoAuthorizationPresent: env.B22_UI_AUTO_SCOPE === "b22-ui",
    b22UiDispatchAuthorizationPresent: env.B22_UI_DISPATCH_SCOPE === "b22-ui"
  })

  if (!ALLOWED_SCOPES.includes(selectedScope)) {
    throw new Error(
      `REFUSED: invalid PG_MFA_TEST_SCOPE: "${selectedScope}". Allowed: ${ALLOWED_SCOPES.join(", ")}`
    )
  }

  const failure = authorizationFailure(selectedScope, env)
  if (failure) {
    throw new Error(failure + "; scope=" + JSON.stringify(trace))
  }

  return Object.freeze({ scope: selectedScope, trace })
}

export { ALLOWED_SCOPES as FOUNDATION_PG16_ALLOWED_SCOPES }
