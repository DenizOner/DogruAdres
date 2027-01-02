import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { redactAuditWorkerDiagnostic } from "../../../integration-tests/postgres/audit-worker-diagnostics";

function reportTestContext(details: Record<string, unknown>): void {
  const diagnostics = (
    globalThis as typeof globalThis & {
      __DA_TEST_DIAGNOSTICS__?: {
        reportTestContext: (testContext: unknown, details: Record<string, unknown>) => unknown;
      };
    }
  ).__DA_TEST_DIAGNOSTICS__;
  if (typeof diagnostics?.reportTestContext !== "function") {
    throw new Error("Shared test diagnostics adapter is not installed.");
  }
  diagnostics.reportTestContext(null, details);
}

describe("B22 audit worker diagnostic redaction", () => {
  it("redacts credential formats without removing useful failure context", () => {
    const syntheticJwt = ["eyJsyntheticheader123", "eyJsyntheticpayload456", "signatureValue123"].join(".");
    const raw = [
      "connect failed SQLSTATE 23505 for postgres://worker:synthetic-db-password@127.0.0.1:5432/isolated",
      "Authorization: Bearer synthetic-bearer-token",
      "session da_session=synthetic-session-cookie; Path=/; HttpOnly",
      "Cookie: auth=synthetic-cookie; theme=dark",
      "request ?access_token=synthetic-query-token",
      '"api_key": "synthetic-api-key"',
      "github_pat_syntheticgithubtoken1234567890",
      syntheticJwt
    ].join("\n");
    const safe = redactAuditWorkerDiagnostic(raw);

    const forbidden = [
      "synthetic-db-password",
      "synthetic-bearer-token",
      "synthetic-session-cookie",
      "synthetic-cookie",
      "synthetic-query-token",
      "synthetic-api-key",
      "github_pat_syntheticgithubtoken1234567890",
      syntheticJwt
    ];
    for (const secret of forbidden) assert.equal(safe.includes(secret), false, secret);
    assert.ok(safe.includes("SQLSTATE 23505"), "retain actionable database error code");
    assert.ok(safe.includes("connect failed"), "retain safe diagnostic context");

    reportTestContext({
      scenario: {
        name: "B22 worker log redaction preserves failure diagnostics",
        contract: "mask secrets before crash and startup details enter test output"
      },
      initialState: { fixture: "synthetic worker diagnostic payload" },
      inputData: {
        secretClasses: ["database credentials", "Bearer", "session cookie", "API key", "JWT", "GitHub token"],
        outputPolicy: "no raw credential bytes; retain SQLSTATE and non-sensitive message"
      },
      intermediateGateResults: forbidden.map(secret => ({
        gate: "redacted:" + secret.slice(0, 12),
        expected: false,
        actual: safe.includes(secret),
        status: safe.includes(secret) ? "FAIL" : "PASS"
      })),
      expected: { secretCount: forbidden.length, safeContextPreserved: true },
      actual: {
        redactedSecretCount: forbidden.filter(secret => !safe.includes(secret)).length,
        safeContextPreserved: safe.includes("SQLSTATE 23505") && safe.includes("connect failed")
      }
    });

    assert.equal(forbidden.some(secret => safe.includes(secret)), false);
  });
});
