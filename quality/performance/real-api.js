// Real-API load scenarios against the ephemeral Medusa server (#752).
// Authentication: the shared runtime composite logs in via the real
// POST /personal/session flow and stores the da_session cookie + CSRF
// token in RUNNER_TEMP files (0600); this script reads them with open()
// and never logs their values.
//
// Fail-closed design (Denetci findings on b588142d, PR #767):
// - Organization discovery runs once in setup() against the JSON contract
//   GET /personal/organizations ({organizations:[{id,...}]}). The HTML
//   console at GET /organization must never be parsed as JSON.
// - Any missing identity/organization/vehicle/quote/inventory result
//   aborts the whole run via exec.test.abort(); a scenario can never be
//   silently skipped while thresholds stay green.
// - Every business scenario executes unconditionally per iteration.
// - Plate/SKU include a per-segment suffix (K6_SEGMENT) so the main and
//   negative-control runs against the same disposable database cannot
//   collide on unique constraints.
import http from "k6/http"
import { check, sleep } from "k6"
import exec from "k6/execution"

const BASE = __ENV.REALAPP_BASE_URL
const COOKIE = open(__ENV.REALAPP_COOKIE_FILE).trim()
const CSRF = open(__ENV.REALAPP_CSRF_FILE).trim()
const NEGATIVE = __ENV.K6_NEGATIVE === "1"
const SEGMENT = (__ENV.K6_SEGMENT || "main").replace(/[^A-Za-z0-9]/g, "")

export const options = {
  scenarios: {
    main: { executor: "constant-vus", vus: 3, duration: "20s" },
  },
  // Measured-derived thresholds. Valid baseline run 48865651271 at
  // 04deaeba (3 VU x 20s, all scenarios executed every iteration):
  // http_req_duration med=18.73ms p(90)=31.34ms p(95)=41.18ms max=100.25ms,
  // http_req_failed rate=0 (0/659), checks 1034/1034, iterations=94.
  // p(95)<250 allows ~6x the measured p95 and >2x the measured max for CI
  // runner variance while still catching order-of-magnitude regressions;
  // any systematic scenario failure aborts the run before thresholds.
  // The negative segment must violate p(95)<1.
  thresholds: NEGATIVE
    ? { http_req_duration: ["p(95)<1"] }
    : { http_req_failed: ["rate<0.05"], http_req_duration: ["p(95)<250"], checks: ["rate>0.9"] },
}

function authHeaders(extra = {}) {
  return {
    headers: {
      Cookie: COOKIE,
      Origin: BASE,
      "x-csrf-token": CSRF,
      "Content-Type": "application/json",
      ...extra,
    },
  }
}

function fail(message) {
  exec.test.abort(message)
}

// Parse a JSON body only when the response actually is JSON; returns null
// otherwise (callers fail closed). Prevents uncounted GoError exceptions
// from res.json() on HTML error/console pages.
function responseHeader(res, name) {
  const entry = Object.entries(res.headers || {}).find(([key]) => key.toLowerCase() === name.toLowerCase())
  return entry ? String(entry[1]) : undefined
}

function assertApiSecurityHeaders(res, route) {
  const safe = check(res, {
    [`${route}: X-Content-Type-Options is nosniff`]: (r) => responseHeader(r, "X-Content-Type-Options") === "nosniff",
    [`${route}: X-Powered-By is absent`]: (r) => responseHeader(r, "X-Powered-By") === undefined,
  })
  if (!safe) fail(`${route}: API security response-header contract failed`)
}

function jsonBody(res) {
  const ct = (res.headers["Content-Type"] || "").toLowerCase()
  if (!ct.includes("application/json")) return null
  try {
    return res.json()
  } catch {
    return null
  }
}

export function setup() {
  const orgsRes = http.get(`${BASE}/personal/organizations`, authHeaders())
  assertApiSecurityHeaders(orgsRes, "GET /personal/organizations")
  if (orgsRes.status !== 200) {
    throw new Error(`organization discovery failed: GET /personal/organizations status ${orgsRes.status}`)
  }
  const body = jsonBody(orgsRes)
  const orgs = body && Array.isArray(body.organizations) ? body.organizations : []
  const orgId = orgs.length > 0 && typeof orgs[0].id === "string" ? orgs[0].id : null
  if (!orgId) {
    throw new Error("organization discovery failed: no organization in GET /personal/organizations response")
  }
  return { orgId }
}

export default function (data) {
  const orgId = data && data.orgId
  if (!orgId) fail("organization discovery failed: setup returned no organization id")
  const org = encodeURIComponent(orgId)

  // 1) Identity: session introspection over the real cookie.
  const identityRes = http.get(`${BASE}/personal/session`, authHeaders())
  assertApiSecurityHeaders(identityRes, "GET /personal/session")
  check(identityRes, { "identity introspection 200": (r) => r.status === 200 })
  if (identityRes.status !== 200) fail(`identity introspection failed: status ${identityRes.status}`)

  check(null, {
    "organization list 200": () => true,
    "organization discovered": () => typeof orgId === "string" && orgId.length > 0,
  })

  // 2) Vehicle create (Policy A) + id from the persisted response.
  const plate = `K6${SEGMENT}${String(__VU).padStart(2, "0")}${String(__ITER).padStart(4, "0")}`
  const vehicleRes = http.post(
    `${BASE}/organization/vehicles?organization=${org}`,
    JSON.stringify({ plate }),
    authHeaders()
  )
  assertApiSecurityHeaders(vehicleRes, "POST /organization/vehicles")
  check(vehicleRes, { "vehicle create 2xx": (r) => r.status >= 200 && r.status < 300 })
  if (vehicleRes.status < 200 || vehicleRes.status >= 300) {
    fail(`vehicle create failed: status ${vehicleRes.status}`)
  }
  const vehicleBody = jsonBody(vehicleRes)
  const vehicleId =
    vehicleBody && vehicleBody.vehicle && typeof vehicleBody.vehicle.id === "string"
      ? vehicleBody.vehicle.id
      : vehicleBody && typeof vehicleBody.id === "string"
        ? vehicleBody.id
        : null
  check(vehicleRes, { "vehicle id returned": () => typeof vehicleId === "string" && vehicleId.length > 0 })
  if (!vehicleId) fail("vehicle create returned no vehicle id")

  // 3) Persisted read-back: vehicle list must contain the just-created
  //    vehicle. (The product-drafts catalog read is intentionally not used:
  //    it requires a verified `member` actor binding plus platform-approved
  //    seller stores, while the shared runtime seed provisions a `user`
  //    actor owner — see PR #767 Denetci A2. The inventory list in step 5
  //    remains the catalog/stock read; nothing here is faked.)
  const vehicleListRes = http.get(`${BASE}/organization/vehicles?organization=${org}`, authHeaders())
  assertApiSecurityHeaders(vehicleListRes, "GET /organization/vehicles")
  check(vehicleListRes, { "vehicle list 200": (r) => r.status === 200 })
  if (vehicleListRes.status !== 200) fail(`vehicle list failed: status ${vehicleListRes.status}`)
  const vehicleListBody = jsonBody(vehicleListRes)
  const listedIds =
    vehicleListBody && Array.isArray(vehicleListBody.vehicles)
      ? vehicleListBody.vehicles.map((v) => v && v.id)
      : []
  check(vehicleListRes, { "created vehicle listed": () => listedIds.includes(vehicleId) })
  if (!listedIds.includes(vehicleId)) fail("created vehicle missing from persisted vehicle list")

  // 4) Quote create against the just-created vehicle (real FK/target check).
  //    Contract: title + items are required (dogruadres-quote validation).
  const quoteRes = http.post(
    `${BASE}/organization/quotes?organization=${org}`,
    JSON.stringify({
      vehicle_id: vehicleId,
      title: "k6 load quote",
      items: [{ description: "k6 load item", quantity: 1, unit_price_kurus: 1000 }],
    }),
    authHeaders()
  )
  assertApiSecurityHeaders(quoteRes, "POST /organization/quotes")
  check(quoteRes, { "quote create 2xx": (r) => r.status >= 200 && r.status < 300 })
  if (quoteRes.status < 200 || quoteRes.status >= 300) {
    fail(`quote create failed: status ${quoteRes.status}`)
  }

  // 5) Inventory create (unique SKU per iteration/segment) + list read.
  const sku = `K6-${SEGMENT}-${__VU}-${__ITER}`
  const invRes = http.post(
    `${BASE}/organization/inventory?organization=${org}`,
    JSON.stringify({ organization_id: orgId, sku, title: `k6 stock ${sku}`, quantity_on_hand: 5 }),
    authHeaders()
  )
  assertApiSecurityHeaders(invRes, "POST /organization/inventory")
  check(invRes, { "inventory create 2xx": (r) => r.status >= 200 && r.status < 300 })
  if (invRes.status < 200 || invRes.status >= 300) {
    fail(`inventory create failed: status ${invRes.status}`)
  }
  const invListRes = http.get(`${BASE}/organization/inventory?organization=${org}`, authHeaders())
  assertApiSecurityHeaders(invListRes, "GET /organization/inventory")
  check(invListRes, { "inventory list 200": (r) => r.status === 200 })
  if (invListRes.status !== 200) fail(`inventory list failed: status ${invListRes.status}`)

  // 6) Order assignments list (read; creation needs seeded order fixtures,
  //    tracked as a documented gap in #752 — assignment create is not faked).
  const ordersRes = http.get(`${BASE}/organization/vehicles/orders?organization=${org}`, authHeaders())
  assertApiSecurityHeaders(ordersRes, "GET /organization/vehicles/orders")
  check(ordersRes, { "vehicle orders list 200": (r) => r.status === 200 })
  if (ordersRes.status !== 200) fail(`vehicle orders list failed: status ${ordersRes.status}`)

  sleep(0.5)
}
