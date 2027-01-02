import {
  redactAuditWorkerDiagnostic,
  sanitizeAuditWorkerParentDiagnostic
} from "../../../integration-tests/postgres/audit-worker-diagnostics";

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

describe("audit worker diagnostic redaction", () => {
  it("redacts credential formats without removing useful failure context", () => {
    const syntheticJwt = ["eyJsyntheticheader123", "eyJsyntheticpayload456", "signatureValue123"].join(".");
    const raw = [
      "connect failed SQLSTATE 23505 for postgres://worker:synthetic-db-password@127.0.0.1:5432/isolated",
      "Authorization: Bearer synthetic-bearer-token",
      "session da_session=synthetic-session-cookie; Path=/; HttpOnly",
      "Cookie: auth=synthetic-cookie; theme=dark",
      "request ?access_token=synthetic-query-token",
      '"api_key": "synthetic-api-key"',
      '{ "da_session": "synthetic-json-session-cookie", "sessionId": "synthetic-json-session-id" }',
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
      "synthetic-json-session-cookie",
      "synthetic-json-session-id",
      "github_pat_syntheticgithubtoken1234567890",
      syntheticJwt
    ];
    for (const secret of forbidden) expect(safe).not.toContain(secret);
    expect(safe).toContain("SQLSTATE 23505");
    expect(safe).toContain("connect failed");

    reportTestContext({
      scenario: {
        name: "worker log redaction preserves failure diagnostics",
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

    expect(forbidden.some(secret => safe.includes(secret))).toBe(false);
  });


  it("sanitizes JSON and plain-text diagnostics at the PG16 parent capture boundary", () => {
    reportTestContext({
      scenario: {
        name: "PG16 parent diagnostic capture redacts secrets before log publication",
        contract: "the actual parent line formatter filters diagnostic lines and removes bearer, session, API-key and known database credentials"
      },
      initialState: { fixture: "synthetic B22 PG16 parent-process log lines" },
      inputData: {
        formats: ["JSON error line", "plain-text error line"],
        credentials: ["Authorization Bearer", "da_session", "api_key", "known database password"]
      },
      intermediateGateResults: [],
      expected: { leakedCredentials: 0, usefulErrorContextPreserved: true, unrelatedInfoFiltered: true },
      actual: { status: "RUNNING" }
    });
    const bearer = "synthetic-parent-bearer-token";
    const session = "synthetic-parent-session-cookie";
    const apiKey = "synthetic-parent-api-key";
    const adminPassword = "synthetic-parent-admin-password";
    const jsonLine = JSON.stringify({
      level: "error",
      message: "B22 worker failed ECONNRESET; Authorization: Bearer " + bearer +
        "; da_session=" + session + "; api_key=" + apiKey + "; db_password=" + adminPassword
    });
    const captured = sanitizeAuditWorkerParentDiagnostic("stderr", jsonLine, [adminPassword]);

    expect(captured).not.toBeNull();
    for (const secret of [bearer, session, apiKey, adminPassword]) {
      expect(captured).not.toContain(secret);
    }
    expect(captured).toContain("worker failed");
    expect(captured).toContain("ECONNRESET");

    const plain = sanitizeAuditWorkerParentDiagnostic(
      "stdout",
      "B22 worker failed Authorization: Bearer " + bearer +
        " da_session=" + session + " api_key=" + apiKey
    );
    expect(plain).not.toBeNull();
    for (const secret of [bearer, session, apiKey]) {
      expect(plain).not.toContain(secret);
    }
    expect(plain).toContain("B22 worker failed");

    expect(sanitizeAuditWorkerParentDiagnostic(
      "stderr", "informational startup complete"
    )).toBeNull();
  });
});
