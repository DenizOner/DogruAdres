import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import test from "node:test"

const source = readFileSync(new URL("../../packages/api/scripts/native-preflight.cjs", import.meta.url), "utf8")

test("native-preflight requires the exact expected head and designated task branch", () => {
  for (const part of ["B20_EXPECTED_HEAD", "rev-parse", "HEAD", "feature/m0-identity-session-ingress-vertical"]) {
    assert.ok(source.includes(part), "missing exact-provenance guard: " + part)
  }
})

test("native-preflight owns only its disposable tmpfs PG16 container", () => {
  for (const part of ["org.dogruadres.task=B20", "org.dogruadres.owner=", "--tmpfs", "/var/lib/postgresql/data:rw", "assertOwnedTmpfs", "docker", "stop", "rm"]) {
    assert.ok(source.includes(part), "missing resource ownership guard: " + part)
  }
})

test("native-preflight snapshots protected evidence and denies environment-file reads", () => {
  for (const part of ["protectedBefore", "protectedPaths.flatMap(digestTree)", "launcherEvidenceBefore", "launcherEvidenceHashes()", "B20_ENV_FILE_FORBIDDEN"]) {
    assert.ok(source.includes(part), "missing read-only guard: " + part)
  }
})
