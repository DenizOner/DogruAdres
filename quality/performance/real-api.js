// Real-API load scenarios against the ephemeral Medusa server (#752).
// Authentication: the shared runtime composite logs in via the real
// POST /personal/session flow and stores the da_session cookie + CSRF
// token in RUNNER_TEMP files (0600); this script reads them with open()
// and never logs their values.
import http from "k6/http"
import { check, sleep } from "k6"

const BASE = __ENV.REALAPP_BASE_URL
const COOKIE = open(__ENV.REALAPP_COOKIE_FILE).trim()
const CSRF = open(__ENV.REALAPP_CSRF_FILE).trim()
const NEGATIVE = __ENV.K6_NEGATIVE === "1"

export const options = {
  scenarios: {
    main: { executor: "constant-vus", vus: 3, duration: "20s" },
  },
  thresholds: NEGATIVE
    ? { http_req_duration: ["p(95)<1"] }
    : { http_req_failed: ["rate<0.05"], http_req_duration: ["p(95)<3000"], checks: ["rate>0.9"] },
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

let cachedOrgId = null

export default function () {
  // 1) Identity: session introspection over the real cookie.
  const identityRes = http.get(`${BASE}/personal/session`, authHeaders())
  check(identityRes, { "identity introspection 200": (r) => r.status === 200 })

  // Organization discovery from the real list endpoint (per-VU cache).
  if (!cachedOrgId) {
    const orgsRes = http.get(`${BASE}/organization`, authHeaders())
    check(orgsRes, { "organization list 200": (r) => r.status === 200 })
    const body = orgsRes.json()
    const orgs = body.organizations || body.organization || (Array.isArray(body) ? body : [])
    cachedOrgId = (Array.isArray(orgs) ? orgs[0]?.id : orgs?.id) || null
    check(null, { "organization discovered": () => cachedOrgId !== null })
  }
  if (!cachedOrgId) {
    // Fail loud: silently skipping the remaining scenarios would manufacture
    // a pass (caught in CI run 48846545361 check breakdown).
    throw new Error("organization discovery failed: no organization in GET /organization response")
  }
  const org = encodeURIComponent(cachedOrgId)

  // 2) Vehicle create + persisted read-back via quote target verification.
  const plate = `K6${String(__VU).padStart(2, "0")}${String(__ITER).padStart(4, "0")}`
  const vehicleRes = http.post(
    `${BASE}/organization/vehicles?organization=${org}`,
    JSON.stringify({ plate }),
    authHeaders()
  )
  check(vehicleRes, { "vehicle create 2xx": (r) => r.status >= 200 && r.status < 300 })
  const vehicleId = vehicleRes.json("vehicle.id") || vehicleRes.json("id") || null
  check(vehicleRes, { "vehicle id returned": () => typeof vehicleId === "string" && vehicleId.length > 0 })

  // 3) Catalog: product drafts list for the organization.
  const catalogRes = http.get(`${BASE}/organization/product-drafts?organization=${org}`, authHeaders())
  check(catalogRes, { "catalog product-drafts 200": (r) => r.status === 200 })

  // 4) Quote create against the just-created vehicle (real FK/target check).
  if (vehicleId) {
    const quoteRes = http.post(
      `${BASE}/organization/quotes?organization=${org}`,
      JSON.stringify({ vehicle_id: vehicleId }),
      authHeaders()
    )
    check(quoteRes, { "quote create 2xx": (r) => r.status >= 200 && r.status < 300 })
  }

  // 5) Inventory create (unique SKU per iteration) + list read.
  const sku = `K6-SKU-${__VU}-${__ITER}`
  const invRes = http.post(
    `${BASE}/organization/inventory?organization=${org}`,
    JSON.stringify({ organization_id: cachedOrgId, sku, title: `k6 stock ${sku}`, quantity_on_hand: 5 }),
    authHeaders()
  )
  check(invRes, { "inventory create 2xx": (r) => r.status >= 200 && r.status < 300 })
  const invListRes = http.get(`${BASE}/organization/inventory?organization=${org}`, authHeaders())
  check(invListRes, { "inventory list 200": (r) => r.status === 200 })

  // 6) Order assignments list (read; creation needs seeded order fixtures,
  // tracked as a documented gap in PR #752 — assignment create is not faked).
  const ordersRes = http.get(`${BASE}/organization/vehicles/orders?organization=${org}`, authHeaders())
  check(ordersRes, { "vehicle orders list 200": (r) => r.status === 200 })

  sleep(0.5)
}
