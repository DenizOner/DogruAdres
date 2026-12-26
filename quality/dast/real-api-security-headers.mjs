import assert from "node:assert/strict"

const rawBase = process.env.REALAPP_BASE_URL
if (!rawBase) throw new Error("REALAPP_BASE_URL is required")
const base = new URL(rawBase)
const loopbackHosts = new Set(["127.0.0.1", "localhost", "[::1]"])
if (base.protocol !== "http:" || !loopbackHosts.has(base.hostname)) {
  throw new Error("Refusing to test response headers against a non-loopback HTTP target")
}

const paths = [
  "/",
  "/personal",
  "/robots.txt",
  "/sitemap.xml",
  "/personal/session",
  "/organization/vehicles",
]

for (const path of paths) {
  const url = new URL(path, base)
  const response = await fetch(url, {
    method: "GET",
    redirect: "manual",
    signal: AbortSignal.timeout(5000),
    headers: { Accept: "application/json, text/html;q=0.9, */*;q=0.8" },
  })
  const poweredBy = response.headers.get("X-Powered-By")
  const noSniff = response.headers.get("x-content-type-options")
  await response.arrayBuffer()
  assert.equal(poweredBy, null, path + " exposed the Express framework banner")
  assert.equal(noSniff?.toLowerCase(), "nosniff", path + " omitted X-Content-Type-Options: nosniff")
  if (path === "/personal") assert.equal(response.status, 200, "The anonymous DAST entrypoint must be reachable")
  console.log("PASS API response security headers " + path + " status=" + response.status)
}
