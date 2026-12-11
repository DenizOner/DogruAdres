import test from "node:test";
import assert from "node:assert/strict";
import { REQUIRED_CHECKS, classifyImpact, classifyGithubPullRequest,
  classifyPathTags, fingerprintForJob, relevantFilesForJob, REPOSITORY } from "./ci-impact-plan.mjs";
import { mintVerifiedProofForTest } from "./ci-impact-plan.test-helpers.mjs";

const HEAD = "b".repeat(40), BASE = "a".repeat(40), MAIN = BASE, MERGE = "e".repeat(40);
const BLOB = "c".repeat(40);
const F = (filename, status = "modified", extra = {}) => ({
  filename, status, sha: BLOB, changes: 1, additions: 1, deletions: 0,
  patch: "@@ -0,0 +1 @@\n+x", ...extra });
const plan = (files, extra = {}) => classifyImpact({
  pr: 757, headSha: HEAD, baseSha: BASE, mainSha: MAIN, mergeTreeId: MERGE,
  files, declaredCount: files.length, workflowFingerprint: "wf1", toolchainFingerprint: "tc1",
  now: Date.parse("2026-12-11T00:00:00Z"), ...extra });
const dec = (p, k) => p.jobs[k].decision;

test("required check contexts are exactly the 10 ruleset names", () => {
  assert.deepEqual(REQUIRED_CHECKS.map(r => r.context), [
    "Foundation static checks", "API backend build — test configuration",
    "CodeQL — JavaScript/TypeScript (local SARIF)",
    "R1 Windows native Authz — synthetic token/ACL only",
    "MFA migration and transaction — isolated PostgreSQL 16",
    "B22 browser acceptance and document scanner — Chrome and ClamAV",
    "Analyze (javascript-typescript)", "Analyze (actions)",
    "Analyze (csharp)", "Analyze (python)"]);
});

test("manifest + lockfile change runs dependency-sensitive jobs", () => {
  const p = plan([F("package.json"), F("bun.lock")]);
  for (const k of ["api_build", "codeql_js_ts", "r1_windows", "mfa_postgres", "b22_browser"])
    assert.equal(dec(p, k), "RUN", k);
  assert.equal(p.mode, "impact-scoped");
});

test("API source change runs all controllable jobs", () => {
  const p = plan([F("packages/api/src/modules/dogruadres-access/service.ts")]);
  for (const k of ["foundation_static", "api_build", "codeql_js_ts", "r1_windows", "mfa_postgres", "b22_browser"])
    assert.equal(dec(p, k), "RUN", k);
  assert.ok(p.categories.includes("auth-sec"));
});

test("UI-only change: browser runs, versioned PG/R1 do not", () => {
  const p = plan([F("apps/admin/src/components/X.tsx")]);
  assert.equal(dec(p, "b22_browser"), "RUN");
  assert.equal(dec(p, "mfa_postgres"), "NOT_APPLICABLE");
  assert.equal(dec(p, "r1_windows"), "NOT_APPLICABLE");
  assert.equal(dec(p, "api_build"), "RUN"); // non-docs change: build stays (fail-safe)
});

test("storefront manifest + PG test (#757-shaped): browser/mfa run via manifest, not via pg test alone", () => {
  const p = plan([F("apps/storefront/package.json"), F("bun.lock"),
    F("packages/api/integration-tests/postgres/store-ui.exec.ts")]);
  assert.equal(dec(p, "b22_browser"), "RUN");
  assert.equal(dec(p, "mfa_postgres"), "RUN");
  const pgOnly = plan([F("packages/api/integration-tests/postgres/store-ui.exec.ts")]);
  assert.equal(dec(pgOnly, "b22_browser"), "NOT_APPLICABLE");
  assert.equal(dec(pgOnly, "mfa_postgres"), "RUN");
  assert.equal(dec(pgOnly, "r1_windows"), "NOT_APPLICABLE");
});

test("migration change runs PG and browser; workflow/CI tooling changes run everything", () => {
  const mig = plan([F("packages/api/src/modules/x/migrations/20260101_init.ts")]);
  assert.equal(dec(mig, "mfa_postgres"), "RUN");
  assert.equal(dec(mig, "b22_browser"), "RUN");
  for (const path of [".github/workflows/identity-organization-foundation.yml", "quality/ci/ci-impact-plan.mjs"]) {
    const p = plan([F(path)]);
    for (const k of ["api_build", "codeql_js_ts", "r1_windows", "mfa_postgres", "b22_browser"])
      assert.equal(dec(p, k), "RUN", path + k);
  }
});

test("security-policy-only change: scanners run, PG/browser/R1 proven unaffected", () => {
  const p = plan([F("quality/security/semgrep-rules.yml")]);
  assert.equal(dec(p, "codeql_js_ts"), "RUN");
  assert.equal(dec(p, "mfa_postgres"), "NOT_APPLICABLE");
  assert.equal(dec(p, "b22_browser"), "NOT_APPLICABLE");
  assert.equal(dec(p, "r1_windows"), "NOT_APPLICABLE");
});

test("strict docs-only: heavy jobs NOT_APPLICABLE, static + default CodeQL still RUN", () => {
  const p = plan([F("docs/ci/notes.md"), F("AGENTS.md")]);
  assert.equal(p.docsOnly, true);
  for (const k of ["api_build", "codeql_js_ts", "r1_windows", "mfa_postgres", "b22_browser"])
    assert.equal(dec(p, k), "NOT_APPLICABLE", k);
  assert.equal(dec(p, "foundation_static"), "RUN");
  assert.equal(dec(p, "codeql_default_js"), "RUN");
});

test("unrelated main delta does not invalidate; relevant main delta flips decision", () => {
  const ui = [F("apps/vendor/src/X.tsx")];
  const unrelated = plan(ui, { mainDeltaFiles: [F("docs/release-notes.md")] });
  assert.equal(dec(unrelated, "mfa_postgres"), "NOT_APPLICABLE");
  const relevant = plan(ui, { mainDeltaFiles: [F("packages/api/src/modules/dogruadres-access/service.ts")] });
  assert.equal(dec(relevant, "mfa_postgres"), "RUN");
  assert.equal(dec(relevant, "r1_windows"), "RUN");
});

function proofFor(p, job, patch = {}) {
  return mintVerifiedProofForTest({ job, pr: 757, repository: REPOSITORY, runId: "12345", attempt: 2,
    conclusion: "success", status: "completed", mergeTreeId: "f".repeat(40),
    expiresAt: "2026-12-12T00:00:00Z",
    relevantBlobs: { "packages/api/src/a.ts": BLOB },
    fingerprint: p.jobs[job].fingerprint, workflowFingerprint: "wf1", toolchainFingerprint: "tc1",
    ...patch });
}
function rawProofFor(p, job, patch = {}) {
  const { ...rest } = proofFor(p, job, patch);
  return rest;
}

test("verified previous proof reuses; every mismatch runs again", () => {
  const files = [F("packages/api/src/a.ts")];
  const base = plan(files);
  const ok = plan(files, { previousProofs: [proofFor(base, "api_build")] });
  assert.equal(dec(ok, "api_build"), "REUSED");
  // Self-asserted JSON (no API-verification marker) can never produce REUSED.
  assert.equal(dec(plan(files, { previousProofs: [rawProofFor(base, "api_build")] }), "api_build"), "RUN");
  assert.equal(dec(ok, "mfa_postgres"), "RUN"); // no proof for it
  const mismatches = [
    proofFor(base, "api_build", { fingerprint: "0".repeat(64) }),
    proofFor(base, "api_build", { conclusion: "skipped" }),
    proofFor(base, "api_build", { status: "completed", conclusion: "success", attempt: 0 }),
    proofFor(base, "api_build", { workflowFingerprint: "other" }),
    proofFor(base, "api_build", { toolchainFingerprint: "other" }),
    proofFor(base, "api_build", { pr: 999 }),
    proofFor(base, "api_build", { expiresAt: "2026-01-01T00:00:00Z" }),
    proofFor(base, "api_build", { relevantBlobs: { "packages/api/src/a.ts": "d".repeat(40) } }),
    proofFor(base, "api_build", { expiresAt: undefined }),
    proofFor(base, "api_build", { expiresAt: "2027-06-01T00:00:00Z" }),
    proofFor(base, "api_build", { repository: undefined }),
    proofFor(base, "api_build", { pr: undefined }),
    proofFor(base, "api_build", { relevantBlobs: undefined }),
    proofFor(base, "api_build", { mergeTreeId: "not-a-sha" }),
    proofFor(base, "api_build", { workflowFingerprint: undefined })
  ];
  for (const proof of mismatches) {
    assert.equal(dec(plan(files, { previousProofs: [proof] }), "api_build"), "RUN", JSON.stringify(proof));
  }
  // Matching blob map is accepted.
  const withBlobs = plan(files, { previousProofs: [proofFor(base, "api_build",
    { relevantBlobs: { "packages/api/src/a.ts": BLOB } })] });
  assert.equal(dec(withBlobs, "api_build"), "REUSED");
  // Old-SHA green run whose fingerprint covered different inputs is invalid now.
  const changed = plan([F("packages/api/src/a.ts"), F("packages/api/src/b.ts")],
    { previousProofs: [proofFor(base, "api_build")] });
  assert.equal(dec(changed, "api_build"), "RUN");
  // Future expiry accepted; missing merge tree disables reuse entirely.
  const noMerge = plan(files, { mergeTreeId: null, previousProofs: [proofFor(base, "api_build")] });
  assert.equal(dec(noMerge, "api_build"), "RUN");
});

test("fail closed: incomplete list, unknown path, overlap, unsafe tree, rename to code", () => {
  const incomplete = classifyImpact({ files: [F("docs/a.md")], declaredCount: 2, mergeTreeId: MERGE });
  assert.equal(incomplete.mode, "full-fallback");
  assert.equal(dec(incomplete, "api_build"), "FULL_FALLBACK");
  const unknown = plan([F("some-new-top-level-dir/file.txt")]);
  assert.equal(unknown.mode, "full-fallback");
  const overlap = plan([F("packages/api/src/a.ts")], { mainDeltaFiles: [F("packages/api/src/a.ts")] });
  assert.equal(overlap.mode, "full-fallback");
  const unsafe = plan([F("docs/a.md")], { unsafePaths: ["docs/a.md"] });
  assert.equal(unsafe.mode, "full-fallback");
  const rename = plan([F("packages/api/src/a.ts", "renamed", { previous_filename: "docs/old.md" })]);
  assert.equal(dec(rename, "api_build"), "RUN");
  const deleted = plan([F("packages/api/src/a.ts", "removed")]);
  assert.equal(dec(deleted, "mfa_postgres"), "RUN");
});

test("untrusted extra fields on file entries cannot inject decisions", () => {
  const evil = F("packages/api/src/a.ts", "modified",
    { decision: "NOT_APPLICABLE", docsOnly: true, mode: "docs-only", jobs: {} });
  const p = plan([evil]);
  assert.equal(dec(p, "api_build"), "RUN");
  assert.equal(p.docsOnly, false);
});

test("path tags cover the main surfaces", () => {
  assert.ok(classifyPathTags("bun.lock").includes("manifest"));
  assert.ok(classifyPathTags("apps/admin/package.json").includes("manifest"));
  assert.ok(classifyPathTags(".github/actions/setup-x/action.yml").includes("workflow"));
  assert.ok(classifyPathTags("packages/api/integration-tests/postgres/x.pg16.test.ts").includes("pg-test"));
  assert.ok(classifyPathTags("docs/guide.md").includes("docs"));
  assert.equal(classifyPathTags("mystery/file.bin")[0], "unknown");
});

test("fingerprint is order-stable and job-scoped", () => {
  const tagged = [F("packages/api/src/b.ts"), F("packages/api/src/a.ts")]
    .map(f => ({ ...f, tags: classifyPathTags(f.filename) }));
  const a = fingerprintForJob("api_build", relevantFilesForJob("api_build", tagged), {});
  const b = fingerprintForJob("api_build", relevantFilesForJob("api_build", [...tagged].reverse()), {});
  assert.equal(a, b);
  assert.notEqual(a, fingerprintForJob("mfa_postgres", relevantFilesForJob("mfa_postgres", tagged), {}));
});

// --- GitHub-layer stub ------------------------------------------------------
function stubApi({ files, mainSha = BASE, failStatus = 0, treeMode = "100644", treeTruncated = false,
  driftAfterFirst = false, deltaFiles = null, mergeSha = MERGE, runHeadSha = "f".repeat(40),
  runConclusion = "success" } = {}) {
  let meta = 0; const seen = [];
  const request = async (url, options) => {
    seen.push(url);
    if (failStatus) return { ok: false, status: failStatus, json: async () => ({}) };
    const path = new URL(url).pathname;
    let data;
    if (path.endsWith("/pulls/757")) {
      meta++;
      data = { number: 757, head: { sha: driftAfterFirst && meta > 1 ? "c".repeat(40) : HEAD },
        base: { ref: "main", sha: BASE }, changed_files: files.length, merge_commit_sha: mergeSha };
    } else if (path.includes("/actions/runs/")) {
      data = { id: 12345, run_attempt: 2, status: "completed", conclusion: runConclusion,
        head_sha: runHeadSha, name: "Identity Organization Foundation",
        repository: { full_name: REPOSITORY } };
    } else if (path.endsWith("/git/ref/heads/main")) data = { object: { sha: mainSha } };
    else if (path.includes("/compare/")) {
      data = { merge_base_commit: { sha: BASE }, status: "ahead", files: deltaFiles ?? [] };
    } else if (path.includes("/git/trees/")) {
      data = { truncated: treeTruncated, tree: files.map(f => ({ path: f.filename, type: "blob", mode: treeMode, sha: f.sha })) };
    } else if (path.endsWith("/pulls/757/files")) {
      const page = Number(new URL(url).searchParams.get("page"));
      data = files.slice((page - 1) * 100, page * 100);
    } else throw Error("unexpected URL " + url);
    return { ok: true, json: async () => data };
  };
  return { request, seen };
}
const ghArgs = request => ({ eventName: "pull_request", repository: REPOSITORY, token: "synthetic-token", request });
const ghEvent = files => ({ repository: { full_name: REPOSITORY },
  pull_request: { number: 757, changed_files: files.length, base: { ref: "main", sha: BASE }, head: { sha: HEAD } } });

test("GitHub layer: API failure and rate limit fall back to full run", async () => {
  for (const status of [503, 429]) {
    const api = stubApi({ files: [F("docs/a.md")], failStatus: status });
    const p = await classifyGithubPullRequest(ghEvent([F("docs/a.md")]), ghArgs(api.request));
    assert.equal(p.mode, "full-fallback");
    assert.equal(dec(p, "api_build"), "FULL_FALLBACK");
  }
});

test("GitHub layer: snapshot drift, symlink tree mode and truncated tree fall back", async () => {
  const drift = stubApi({ files: [F("docs/a.md")], driftAfterFirst: true });
  assert.equal((await classifyGithubPullRequest(ghEvent([F("docs/a.md")]), ghArgs(drift.request))).mode, "full-fallback");
  const sym = stubApi({ files: [F("packages/api/src/a.ts")], treeMode: "120000" });
  assert.equal((await classifyGithubPullRequest(ghEvent([F("packages/api/src/a.ts")]), ghArgs(sym.request))).mode, "full-fallback");
  const sub = stubApi({ files: [F("packages/api/src/a.ts")], treeMode: "160000" });
  assert.equal((await classifyGithubPullRequest(ghEvent([F("packages/api/src/a.ts")]), ghArgs(sub.request))).mode, "full-fallback");
  const trunc = stubApi({ files: [F("docs/a.md")], treeTruncated: true });
  assert.equal((await classifyGithubPullRequest(ghEvent([F("docs/a.md")]), ghArgs(trunc.request))).mode, "full-fallback");
});

test("GitHub layer: advanced main delta is classified, drift during fetch falls back", async () => {
  const newMain = "d".repeat(40);
  const deltaUnrelated = stubApi({ files: [F("apps/vendor/src/X.tsx")], mainSha: newMain, deltaFiles: [F("docs/rn.md")] });
  const p1 = await classifyGithubPullRequest(ghEvent([F("apps/vendor/src/X.tsx")]), ghArgs(deltaUnrelated.request));
  assert.equal(dec(p1, "mfa_postgres"), "NOT_APPLICABLE");
  assert.equal(p1.mainSha, newMain);
  const deltaRelevant = stubApi({ files: [F("apps/vendor/src/X.tsx")], mainSha: newMain,
    deltaFiles: [F("packages/api/src/modules/dogruadres-access/service.ts")] });
  const p2 = await classifyGithubPullRequest(ghEvent([F("apps/vendor/src/X.tsx")]), ghArgs(deltaRelevant.request));
  assert.equal(dec(p2, "mfa_postgres"), "RUN");
  assert.equal(p2.mergeTreeId, MERGE);
});

test("GitHub layer: wrong repo / missing token never calls the API", async () => {
  const api = stubApi({ files: [F("docs/a.md")] });
  const p = await classifyGithubPullRequest(ghEvent([F("docs/a.md")]),
    { ...ghArgs(api.request), token: "" });
  assert.equal(p.mode, "full-fallback");
  assert.equal(api.seen.length, 0);
});

test("GitHub layer: REUSED only after Actions API verification of the proof run", async () => {
  const files = [F("packages/api/src/a.ts")];
  const base = plan(files);
  const proof = proofFor(base, "api_build");
  // verifyProofsViaApi expiry uses wall clock; use a far-future (within TTL of real now is
  // impossible in tests) — instead pass workflow/toolchain and a proof expiring in 1 day
  // from real now, which also satisfies the pure 7-day TTL window.
  const liveProof = { ...proof, expiresAt: new Date(Date.now() + 24 * 3600 * 1000).toISOString() };
  const apiOk = stubApi({ files });
  const p1 = await classifyGithubPullRequest(ghEvent(files),
    { ...ghArgs(apiOk.request), workflowFingerprint: "wf1", toolchainFingerprint: "tc1", previousProofs: [liveProof] });
  assert.equal(dec(p1, "api_build"), "REUSED");
  // Run head mismatch (proof merge tree is not the verified run's head) -> RUN.
  const apiBad = stubApi({ files, runHeadSha: "9".repeat(40) });
  const p2 = await classifyGithubPullRequest(ghEvent(files),
    { ...ghArgs(apiBad.request), workflowFingerprint: "wf1", toolchainFingerprint: "tc1", previousProofs: [liveProof] });
  assert.equal(dec(p2, "api_build"), "RUN");
  // Non-successful run conclusion -> RUN.
  const apiFail = stubApi({ files, runConclusion: "failure" });
  const p3 = await classifyGithubPullRequest(ghEvent(files),
    { ...ghArgs(apiFail.request), workflowFingerprint: "wf1", toolchainFingerprint: "tc1", previousProofs: [liveProof] });
  assert.equal(dec(p3, "api_build"), "RUN");
});

test("CLI: malformed event publishes full-fallback decisions; missing output fails in Actions", async () => {
  const { spawnSync } = await import("node:child_process");
  const { mkdtempSync, writeFileSync, readFileSync, rmSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const dir = mkdtempSync(join(tmpdir(), "da-ci-impact-"));
  try {
    const eventFile = join(dir, "event.json"), outFile = join(dir, "out.txt"), planFile = join(dir, "plan.json");
    writeFileSync(eventFile, "{invalid", "utf8");
    const env = { ...process.env, GITHUB_ACTIONS: "true", GITHUB_EVENT_NAME: "pull_request",
      GITHUB_REPOSITORY: REPOSITORY, GITHUB_EVENT_PATH: eventFile, GITHUB_OUTPUT: outFile, GITHUB_TOKEN: "" };
    const { fileURLToPath } = await import("node:url");
    const cliPath = fileURLToPath(new URL("./ci-impact-plan.mjs", import.meta.url));
    const run = spawnSync(process.execPath, [cliPath, "--out=" + planFile], { env, encoding: "utf8" });
    assert.equal(run.status, 0, run.stderr);
    const out = readFileSync(outFile, "utf8");
    assert.match(out, /docs_only=false/);
    assert.match(out, /decision_api_build=FULL_FALLBACK/);
    assert.equal(JSON.parse(readFileSync(planFile, "utf8")).schema, "CI-IMPACT-PLAN-v1");
    const env2 = { ...env }; delete env2.GITHUB_OUTPUT;
    const run2 = spawnSync(process.execPath, [cliPath], { env: env2, encoding: "utf8" });
    assert.equal(run2.status, 1);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
