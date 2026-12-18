import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import test from "node:test"

const source = readFileSync(new URL("../../packages/api/scripts/Test-BrowserPrerequisites.ps1", import.meta.url), "utf8")

test("browser preflight requires explicit inputs and loopback HTTPS only", () => {
  for (const part of ["ProfileUserDataDirectory", "BrowserDiagnosticsRoot", "CertificatePath", "$Origin.Scheme -ne", "127.0.0.1", "Explicit loopback HTTPS origin required"]) {
    assert.ok(source.includes(part), "missing loopback/input guard: " + part)
  }
})

test("browser preflight inspects existing trust without installation or trust writes", () => {
  assert.ok(source.includes("Cert:"))
  assert.ok(source.includes("Get-Item -LiteralPath"))
  assert.ok(source.includes("CODEX_CHROMIUM_USER_DATA_DIR"))
  for (const forbidden of ["Import-Certificate", "Import-PfxCertificate", "certutil -addstore"]) {
    assert.equal(source.includes(forbidden), false, "unexpected trust/install operation: " + forbidden)
  }
})

test("browser preflight does not label HTTP readiness as a browser journey", () => {
  for (const part of ["BrowserJourney=", "NOT TESTED", "HTTP READY (NOT BROWSER ACCEPTANCE)", "Status="]) {
    assert.ok(source.includes(part), "missing explicit evidence boundary: " + part)
  }
})
