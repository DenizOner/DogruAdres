// CI-IMPACT-PLAN-v1: deterministic single decision source for required-check
// selection. Run from the trusted main/base checkout, never from PR-authored
// code. Fail closed: any doubt yields FULL_FALLBACK (run everything).
import { createHash } from "node:crypto";
import { appendFileSync, readFileSync, writeFileSync, readdirSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import { join } from "node:path";

export const REPOSITORY = "DenizOner/DogruAdres";
export const MAX_CHANGED_FILES = 2999;
export const PLAN_SCHEMA = "CI-IMPACT-PLAN-v1";
export const TOOLCHAIN_FINGERPRINT = "node24.22.1-bun1.4.2-pg16.15-ubuntu24.04";
export const DECISIONS = ["RUN", "REUSED", "NOT_APPLICABLE", "FULL_FALLBACK"];

// All CI and branch-protection context names live in one reviewed catalog.
// Required native checks and optional provider outputs (for example Codecov)
// remain explicitly separated so provider availability cannot block delivery.
const CHECK_CATALOG = JSON.parse(readFileSync(new URL("./check-catalog.json", import.meta.url), "utf8"));
if (CHECK_CATALOG.schema !== "DA-CI-CHECK-CATALOG-v1" ||
    !Array.isArray(CHECK_CATALOG.branchRulesetRequiredContexts) ||
    !Array.isArray(CHECK_CATALOG.plannerChecks) ||
    !Array.isArray(CHECK_CATALOG.coverageRequiredChecks) ||
    !Array.isArray(CHECK_CATALOG.advisoryProviderChecks) ||
    !CHECK_CATALOG.coverageEvidenceCheck ||
    typeof CHECK_CATALOG.coverageEvidenceCheck.context !== "string" ||
    !Number.isSafeInteger(CHECK_CATALOG.coverageEvidenceCheck.integrationId) ||
    CHECK_CATALOG.coverageEvidenceCheck.integrationId < 1) {
  throw new Error("INVALID_CI_CHECK_CATALOG");
}
export const RULESET_REQUIRED_CHECKS = Object.freeze(CHECK_CATALOG.branchRulesetRequiredContexts);
export const RULESET_REQUIRED_CONTEXTS = Object.freeze(RULESET_REQUIRED_CHECKS.map(x => x.context));
export const COVERAGE_REQUIRED_CHECKS = Object.freeze(CHECK_CATALOG.coverageRequiredChecks);
export const ADVISORY_PROVIDER_CHECKS = Object.freeze(CHECK_CATALOG.advisoryProviderChecks);
// Exact-HEAD Foundation job that runs coverage-completeness.mjs and proves
// changed executable-line coverage through normalized LCOV plus AST analysis.
export const COVERAGE_EVIDENCE_CHECK = Object.freeze(CHECK_CATALOG.coverageEvidenceCheck);
export const REQUIRED_CHECKS = Object.freeze(CHECK_CATALOG.plannerChecks);
export const MANUAL_CHECKS = [{ key: "closure-20x", decision: "MANUAL_ONLY" }];

// Approved workflow identity for REUSED proofs. Bound by workflow ID and path
// (not display name alone); a proof naming any other workflow never verifies.
export const FOUNDATION_WORKFLOW_ID = 387945085;
export const FOUNDATION_WORKFLOW_PATH = ".github/workflows/identity-organization-foundation.yml";
export const FOUNDATION_WORKFLOW_NAME = "Identity Organization Foundation";
// Increment whenever the static-proof evidence contract changes. Reusable proof
// binds the exact protected workflow, execution trees, local runtime bootstrap,
// dependency manifests/lockfile, and test/coverage compiler configuration.
// All inputs are read from the protected-base checkout only.
const FOUNDATION_STATIC_PROOF_CONTRACT_VERSION = "foundation-static-proof-v5";
const FOUNDATION_STATIC_PROOF_TRUSTED_TREES = Object.freeze([
  "quality/ci",
  "quality/testing",
  ".github/actions/setup-foundation-test-runtime"
]);
const FOUNDATION_STATIC_PROOF_TRUSTED_FILES = Object.freeze([
  ".npmrc",
  ".yarnrc.yml",
  "bun.lock",
  "codecov.yml",
  "package.json",
  "apps/admin/package.json",
  "apps/admin/tsconfig.app.json",
  "apps/admin/tsconfig.json",
  "apps/admin/tsconfig.node.json",
  "apps/storefront/package.json",
  "apps/storefront/tsconfig.json",
  "apps/vendor/package.json",
  "apps/vendor/tsconfig.app.json",
  "apps/vendor/tsconfig.json",
  "apps/vendor/tsconfig.node.json",
  "packages/api/.npmrc",
  "packages/api/jest.config.js",
  "packages/api/package.json",
  "packages/api/tsconfig.json",
  "quality/knip/package.json",
  "tsconfig.base.json",
  "tsconfig.json"
]);
const FOUNDATION_STATIC_TEST_JOB_NAMES = Object.freeze([
  "Foundation tests — Admin organization management and localization",
  "Foundation tests — Vendor returns, vehicles and localization",
  "Foundation tests — Storefront registration, checkout and order flows",
  "Foundation tests — Storefront authentication, navigation and account recovery",
  "Foundation tests — API domain unit tests — partition 1 of 4",
  "Foundation tests — API domain unit tests — partition 2 of 4",
  "Foundation tests — API domain unit tests — partition 3 of 4",
  "Foundation tests — API domain unit tests — partition 4 of 4",
  "Foundation tests — API authorization, privacy and production-secret tests",
  "Foundation tests — API regressions, governance and cross-module E2E contracts",
  "Foundation tests — API TypeScript type validation"
]);
// Planner job key -> exact target job/check name in the Foundation workflow.
// The context string is the exact Actions job/check name used for proof
// binding. It is not necessarily a branch-ruleset-required status context.
// b22_browser is deliberately ABSENT: its required context names the
// AGGREGATE acceptance job, not either actual browser producer job
// (b22-browser-core / b22-browser-admin-vehicle-verify). Aggregate success
// cannot prove producer execution (draft-mode aggregate passes with both
// producers skipped), so B22 REUSED stays disabled and relevant B22 always
// runs. Re-enabling requires composite proof evidence for BOTH producers.
export const REUSABLE_JOB_KEYS = Object.freeze(["api_build", "codeql_js_ts", "r1_windows", "mfa_postgres", "foundation_static"]);
export const TARGET_JOB_NAME_BY_KEY = Object.freeze(
  Object.fromEntries(REQUIRED_CHECKS.filter(r => r.controllable && REUSABLE_JOB_KEYS.includes(r.key))
    .map(r => [r.key, r.context])));

// Proof-minting trust boundary (module-private). The registry and minter are
// not exported; no other module can mint, import, or inject a trusted proof.
// Minted proofs never leave classifyGithubPullRequest, so spread, structured
// clone, JSON round-trips and symbol copies cannot reproduce membership.
const verifiedProofRegistry = new WeakSet();
function mintVerifiedProof(proof) {
  const minted = { ...proof };
  verifiedProofRegistry.add(minted);
  return minted;
}
function isApiVerifiedProof(proof) {
  return proof !== null && typeof proof === "object" && verifiedProofRegistry.has(proof);
}

const sha256 = v => createHash("sha256").update(typeof v === "string" ? v : JSON.stringify(v)).digest("hex");
const validSha = s => typeof s === "string" && /^[0-9a-f]{40}$/.test(s);
const nonempty = v => typeof v === "string" && v.trim().length > 0;

// --- Document-path predicate (moved here; docs-only-classifier delegates) ---
export function isAllowedDocumentPath(filename) {
  if (filename === "AGENTS.md" || filename === "README.md") return true;
  if (typeof filename !== "string") return false;
  // Safe agent-guidance Markdown: .agents/skills/**/*.md only (explicit
  // allowlist; scripts, symlinks, submodules and unknown paths never match).
  const prefixes = ["docs/", ".agents/skills/"];
  const prefix = prefixes.find(p => filename.startsWith(p));
  if (!prefix) return false;
  const segments = filename.slice(prefix.length).split("/");
  const minDepth = prefix === "docs/" ? 1 : 2;
  return segments.length >= minDepth && segments.every((segment, i) =>
    /^[A-Za-z0-9][A-Za-z0-9 _.\-]*$/.test(segment) &&
    segment !== "." && segment !== ".." &&
    (i !== segments.length - 1 || segment.endsWith(".md")));
}

// Strict docs-only file validation (legacy docs-only-classifier semantics).
export function classifyDocsOnlyFiles(files, declaredCount) {
  const full = reason => ({ mode: "full", docsOnly: false, reason });
  if (!Number.isSafeInteger(declaredCount) || declaredCount < 1 ||
      declaredCount > MAX_CHANGED_FILES) return full("invalid_file_count");
  if (!Array.isArray(files) || files.length !== declaredCount) return full("incomplete_file_list");
  const names = new Set();
  for (const file of files) {
    if (!file || typeof file !== "object" || typeof file.filename !== "string" ||
        !Number.isSafeInteger(file.changes) || file.changes < 1 ||
        !Number.isSafeInteger(file.additions) || file.additions < 0 ||
        !Number.isSafeInteger(file.deletions) || file.deletions < 0 ||
        file.changes !== file.additions + file.deletions ||
        typeof file.patch !== "string" || file.patch.length === 0 ||
        !["added", "modified"].includes(file.status) ||
        Object.hasOwn(file, "previous_filename") ||
        !isAllowedDocumentPath(file.filename) || names.has(file.filename))
      return full("untrusted_or_non_document_change");
    names.add(file.filename);
  }
  return { mode: "docs-only", docsOnly: true, reason: "allowed_document_paths", count: files.length };
}

// --- Change-list validation for impact planning (deletions/renames valid) ---
const VALID_STATUSES = ["added", "modified", "removed", "renamed"];
function validPath(p) {
  return typeof p === "string" && p.length > 0 && !p.startsWith("/") &&
    !p.includes("\\") && !p.includes("//") &&
    p.split("/").every(s => s !== "" && s !== "." && s !== "..");
}
export function validateFileList(files, declaredCount, { allowZero = false } = {}) {
  if (!Number.isSafeInteger(declaredCount) || declaredCount < (allowZero ? 0 : 1) ||
      declaredCount > MAX_CHANGED_FILES) return { ok: false, reason: "invalid_file_count" };
  if (!Array.isArray(files) || files.length !== declaredCount) return { ok: false, reason: "incomplete_file_list" };
  const names = new Set();
  for (const file of files) {
    if (!file || typeof file !== "object" || !validPath(file.filename) ||
        !VALID_STATUSES.includes(file.status) || names.has(file.filename))
      return { ok: false, reason: "invalid_file_entry" };
    if (file.sha !== undefined && file.sha !== null && !validSha(file.sha))
      return { ok: false, reason: "invalid_blob_sha" };
    if (file.previous_filename !== undefined && !validPath(file.previous_filename))
      return { ok: false, reason: "invalid_previous_filename" };
    for (const k of ["changes", "additions", "deletions"]) {
      if (file[k] !== undefined && (!Number.isSafeInteger(file[k]) || file[k] < 0))
        return { ok: false, reason: "invalid_change_counts" };
    }
    names.add(file.filename);
  }
  return { ok: true, reason: "ok" };
}

// --- Path classification ----------------------------------------------------
// Returns tag array. Unknown paths yield ["unknown"] -> FULL_FALLBACK.
const AUTH_RE = /(dogruadres-access|authorization|session|mfa|permission|tenant|ingress|authentication|secret)/i;
export function classifyPathTags(filename) {
  const tags = [];
  const add = t => { if (!tags.includes(t)) tags.push(t); };
  const base = filename.split("/").pop();
  if (isAllowedDocumentPath(filename)) add("docs");
  else if (filename === "bun.lock" || base === "package.json" ||
           filename === ".npmrc" || filename === ".yarnrc.yml") add("manifest");
  // These PR-quality/governance workflows govern CI feedback and review
  // orchestration, not application runtime. The architecture/code-quality
  // workflow is also a dedicated static-analysis lane. Their own workflow
  // security, Foundation contracts, CodeQL and governance tests are required;
  // unrelated API/DB/Windows/Chrome acceptance is not.
  else if (filename === ".github/workflows/governance-automation.yml" ||
           filename === ".github/workflows/pr-feedback-preflight.yml" ||
           filename === ".github/workflows/pr-quality-orchestrator.yml" ||
           filename === ".github/workflows/architecture-and-code-quality.yml") add("governance-tooling");
  else if (filename.startsWith(".github/workflows/") || filename.startsWith(".github/actions/") ||
           filename.startsWith(".github/scripts/")) add("workflow");
  else if (filename === "codecov.yml") add("ci-tooling");
  // Deployment/runtime security templates and the isolated passive DAST
  // preflight have dedicated workflow contracts; they are not unknown paths.
  else if (filename.startsWith("infra/redis/") || filename.startsWith("quality/dast/")) add("security-policy");
  else if (filename.startsWith("quality/security/")) add("security-policy");
  else if (filename.startsWith("quality/automation/") || filename.startsWith("quality/governance/")) add("governance-tooling");
  else if (filename.startsWith("quality/ci/") || filename.startsWith("quality/architecture/") ||
           filename.startsWith("quality/ast-grep/") || filename.startsWith("quality/jscpd/") ||
           filename.startsWith("quality/knip/") || filename.startsWith("quality/mutation/") ||
           filename.startsWith("quality/performance/")) add("ci-tooling");
  else if (filename.startsWith("quality/e2e/")) add("browser-test");
  else if (filename === "packages/api/integration-tests/postgres/verify-independent-staff-closing-decision.ts") add("browser-test");
  else if (filename.startsWith("packages/api/integration-tests/postgres/")) add("pg-test");
  else if (filename.startsWith("packages/api/integration-tests/")) add("api-integration-test");
  else if (filename.startsWith("packages/api/")) add("api-src");
  else if (filename.startsWith("apps/admin/")) add("ui-admin");
  else if (filename.startsWith("apps/vendor/")) add("ui-vendor");
  else if (filename.startsWith("apps/storefront/")) add("ui-storefront");
  else if (filename.startsWith("apps/")) add("ui-other");
  else if (filename === "turbo.json" || filename === "compose.dev.yml" ||
           base.startsWith("tsconfig") && base.endsWith(".json")) add("test-config");
  else if (filename.includes("/migrations/") || filename.startsWith("migrations/")) add("db-migration");
  else add("unknown");
  if (filename.includes("/migrations/") && !tags.includes("db-migration")) add("db-migration");
  if (filename === "packages/api/integration-tests/postgres/fixtures/chrome-core-auth.ts") add("browser-test");
  // This task-owned PG16 worker is the B22 native audit-relay producer.
  // Keep its general pg-test tag and explicitly select the B22 Chrome gate.
  if (filename === "packages/api/integration-tests/postgres/audit-worker.exec.ts") add("browser-test");
  if ((filename.startsWith("packages/api/src/") || filename.startsWith("quality/security/")) && AUTH_RE.test(filename))
    add("auth-sec");
  return tags;
}

function tagsForFile(file) {
  const tags = new Set(classifyPathTags(file.filename));
  if (file.previous_filename) for (const t of classifyPathTags(file.previous_filename)) tags.add(t);
  return [...tags];
}

// Jobs whose RUN is triggered by a tag set (initial §7.3 mapping, fail-closed).
const JOB_TRIGGERS = {
  foundation_static: null, // always considered; only an independently verified full proof may reuse it
  // The API build job also generates API routes before Storefront type-checking.
  // Admin/Vendor have their own build checks; an isolated UI edit there does not
  // justify compiling the unrelated API backend. Unknown/mixed changes stay broad.
  api_build: ["api-src", "auth-sec", "manifest", "workflow", "ci-tooling",
    "test-config", "db-migration", "unknown", "ui-storefront", "ui-other"],
  codeql_js_ts: "not-docs-only",
  r1_windows: ["api-src", "auth-sec", "manifest", "workflow", "ci-tooling", "test-config", "db-migration", "unknown"],
  mfa_postgres: ["api-src", "auth-sec", "pg-test", "api-integration-test", "db-migration", "manifest", "workflow", "ci-tooling", "test-config", "unknown"],
  b22_browser: ["ui-admin", "ui-vendor", "ui-storefront", "ui-other", "api-src", "auth-sec", "api-integration-test", "browser-test", "db-migration", "manifest", "workflow", "ci-tooling", "test-config", "unknown"]
};

export function relevantFilesForJob(jobKey, taggedFiles) {
  const trigger = JOB_TRIGGERS[jobKey];
  if (trigger === null || trigger === undefined) return [];
  if (trigger === "not-docs-only") return taggedFiles.filter(f => f.tags.some(t => t !== "docs"));
  if (trigger === "not-docs-or-governance") return taggedFiles.filter(f => f.tags.some(t => t !== "docs" && t !== "governance-tooling"));
  return taggedFiles.filter(f => f.tags.some(t => trigger.includes(t)));
}

export function fingerprintForJob(jobKey, relevant, { workflowFingerprint = "", toolchainFingerprint = "" } = {}) {
  const entries = relevant.map(f => ({ p: f.filename, s: f.status, sha: f.sha ?? null, prev: f.previous_filename ?? null }))
    .sort((a, b) => (a.p < b.p ? -1 : a.p > b.p ? 1 : 0));
  return sha256({ job: jobKey, relevant: entries, workflowFingerprint, toolchainFingerprint });
}

const PROOF_MAX_TTL_MS = 7 * 24 * 3600 * 1000;
// Pure-shape proof check (necessary, never sufficient for REUSED).
// Production REUSED additionally requires every proof to be verified against
// a real GitHub Actions run (verifyProofsViaApi) in classifyGithubPullRequest;
// self-asserted JSON alone is never sufficient there. All binding fields are
// mandatory and fail closed when absent.
function proofReusable(proof, jobKey, currentFingerprint, relevant, ctx) {
  if (!REUSABLE_JOB_KEYS.includes(jobKey)) return false;
  if (!proof || typeof proof !== "object" || proof.job !== jobKey) return false;
  if (proof.conclusion !== "success" || proof.status !== "completed") return false;
  if (!Number.isSafeInteger(proof.attempt) || proof.attempt < 1) return false;
  if (!(typeof proof.runId === "string" && proof.runId.trim()) && !Number.isSafeInteger(proof.runId)) return false;
  // Target-job binding: every identity field is mandatory and must match the
  // approved workflow/job. Declared values are claims; the API verifier has
  // already confirmed them against the real run and job records.
  if (proof.workflowId !== FOUNDATION_WORKFLOW_ID || proof.workflowPath !== FOUNDATION_WORKFLOW_PATH) return false;
  if (proof.event !== "pull_request") return false;
  if (proof.jobName !== TARGET_JOB_NAME_BY_KEY[jobKey]) return false;
  if (!Number.isSafeInteger(proof.jobId) || proof.jobId < 1) return false;
  if (String(proof.jobRunId) !== String(proof.runId)) return false;
  if (!Number.isSafeInteger(proof.jobAttempt) || proof.jobAttempt !== proof.attempt) return false;
  if (!Number.isSafeInteger(proof.checkRunId) || proof.checkRunId < 1) return false;
  if (proof.fingerprint !== currentFingerprint) return false;
  if (!nonempty(proof.workflowFingerprint) || proof.workflowFingerprint !== ctx.workflowFingerprint) return false;
  if (!nonempty(ctx.toolchainFingerprint) || proof.toolchainFingerprint !== ctx.toolchainFingerprint) return false;
  if (proof.repository !== REPOSITORY) return false;
  if (ctx.pr === null || ctx.pr === undefined || proof.pr !== ctx.pr) return false;
  if (!validSha(proof.mergeTreeId)) return false;
  if (!ctx.mergeTreeId || !validSha(ctx.mergeTreeId)) return false;
  if (proof.mergeTreeId !== ctx.mergeTreeId) return false;
  // Source identity is distinct from merge-tree identity: real Actions runs
  // report head_sha = PR head SHA, never the merge commit SHA.
  if (!validSha(proof.headSha) || proof.headSha !== ctx.headSha) return false;
  // Reuse requires the same PR base and live main, not only the same PR head.
  if (!validSha(proof.baseSha) || proof.baseSha !== ctx.baseSha ||
      !validSha(proof.mainSha) || proof.mainSha !== ctx.mainSha) return false;
  const exp = Date.parse(proof.expiresAt);
  if (!Number.isFinite(exp) || exp <= ctx.now || exp > ctx.now + PROOF_MAX_TTL_MS) return false;
  if (!proof.relevantBlobs || typeof proof.relevantBlobs !== "object" || Array.isArray(proof.relevantBlobs)) return false;
  const current = {};
  for (const f of relevant) {
    if (!validSha(f.sha)) return false;
    current[f.filename] = f.sha;
  }
  const keys = Object.keys(current).sort(), pkeys = Object.keys(proof.relevantBlobs).sort();
  if (keys.length !== pkeys.length || keys.some((k, i) => k !== pkeys[i])) return false;
  if (keys.some(k => proof.relevantBlobs[k] !== current[k])) return false;
  return true;
}

// Module-private proof verification. Not exported and takes no caller-supplied
// request function: the only transport is globalThis.fetch (tests may mock
// globalThis.fetch around this real flow). A proof verifies only when the real
// GitHub API confirms BOTH the parent run AND the exact target job/check:
// run id/attempt, workflow ID + path + name, event, repository, head SHA
// (= proof headSha, distinct from the merge-tree identity), and the target job's own id, run id, attempt, name,
// status/conclusion, head SHA and check-run identity. A successful parent
// workflow with a skipped target job never verifies. Any API error, missing
// or ambiguous job data, pagination gap or identity mismatch fails closed.
function makeGhGet(token) {
  const headers = { "Accept": "application/vnd.github+json", "Authorization": "Bearer " + token, "X-GitHub-Api-Version": "2022-11-28" };
  return async function ghGet(path) {
    const res = await globalThis.fetch("https://api.github.com/repos/" + REPOSITORY + path, { headers });
    if (!res?.ok) return null;
    return await res.json();
  };
}
// Attempt-scoped job list with strict pagination: incomplete pages,
// duplicate job IDs, or an over-long listing fail closed (null).
async function fetchAttemptJobs(ghGet, runIdInt, attempt) {
  const jobs = [], jobIds = new Set();
  for (let page = 1; page <= 10; page++) {
    const batch = await ghGet("/actions/runs/" + runIdInt + "/attempts/" + attempt +
      "/jobs?per_page=100&page=" + page);
    if (!batch || !Number.isSafeInteger(batch.total_count) || !Array.isArray(batch.jobs)) return null;
    for (const j of batch.jobs) {
      if (!j || !Number.isSafeInteger(j.id) || jobIds.has(j.id)) return null;
      jobIds.add(j.id); jobs.push(j);
    }
    if (jobs.length >= batch.total_count) return jobs.length === batch.total_count ? jobs : null;
    if (batch.jobs.length === 0) return null;
  }
  return null;
}
// Reuse is unsafe when a PR or base-to-main delta changes any part of the
// executable CI evidence chain. Detect renames through previous_filename too.
// The full trusted quality/ci and quality/testing trees are also byte-fingerprinted
// below, so a no-op dispatcher, test runner, reporter or coverage verifier cannot
// mint proof from a green job name alone.
const FOUNDATION_STATIC_PROOF_CONFIG_BASENAME =
  /^(?:package\.json|bun\.lock(?:b)?|package-lock\.json|npm-shrinkwrap\.json|pnpm-lock\.yaml|yarn\.lock|\.npmrc|\.yarnrc(?:\.yml)?|codecov\.ya?ml|tsconfig(?:\.[^.]+)?\.json|jest\.config\.[^.]+|vitest\.config\.[^.]+|bunfig\.toml)$/i;

function foundationStaticProofConfigPath(path) {
  return typeof path === "string" &&
    FOUNDATION_STATIC_PROOF_CONFIG_BASENAME.test(path.split("/").at(-1));
}

function foundationStaticProofInputsChanged(files = [], mainDeltaFiles = []) {
  const criticalExactPaths = new Set([
    FOUNDATION_WORKFLOW_PATH,
    ...FOUNDATION_STATIC_PROOF_TRUSTED_FILES
  ]);
  return [...files, ...mainDeltaFiles].some(file =>
    [file?.filename, file?.previous_filename].some(path =>
      typeof path === "string" &&
      (criticalExactPaths.has(path) ||
        foundationStaticProofConfigPath(path) ||
        FOUNDATION_STATIC_PROOF_TRUSTED_TREES.some(directory =>
          path === directory || path.startsWith(directory + "/")))));
}
function contextRequiresApplicationTests(ctx) {
  const tagged = [...(ctx.files ?? []), ...(ctx.mainDeltaFiles ?? [])]
    .map(file => ({ ...file, tags: tagsForFile(file) }));
  return requiresApplicationUnitTests([...new Set(tagged.flatMap(file => file.tags))]);
}

async function verifyProofsViaApi(proofs, { token, ctx } = {}) {
  if (!Array.isArray(proofs) || typeof token !== "string" || !token ||
      !ctx?.ok || foundationStaticProofInputsChanged(ctx.files, ctx.mainDeltaFiles)) return [];
  const ghGet = makeGhGet(token);
  const verified = [];
  for (const p of proofs) {
    try {
      const runIdInt = Number(p?.runId);
      if (!p || typeof p !== "object" || !validSha(p.mergeTreeId) || !validSha(p.headSha) ||
          !Number.isSafeInteger(runIdInt) || runIdInt < 1 || String(p.runId) !== String(runIdInt) ||
          !Number.isSafeInteger(p.attempt) || p.attempt < 1 ||
          !Object.hasOwn(TARGET_JOB_NAME_BY_KEY, p.job) ||
          !validSha(p.baseSha) || !validSha(p.mainSha) ||
          p.workflowId !== FOUNDATION_WORKFLOW_ID || p.workflowPath !== FOUNDATION_WORKFLOW_PATH ||
          p.event !== "pull_request" || p.jobName !== TARGET_JOB_NAME_BY_KEY[p.job] ||
          !Number.isSafeInteger(p.jobId) || p.jobId < 1 ||
          String(p.jobRunId) !== String(runIdInt) ||
          !Number.isSafeInteger(p.jobAttempt) || p.jobAttempt !== p.attempt ||
          !Number.isSafeInteger(p.checkRunId) || p.checkRunId < 1) continue;
      const run = await ghGet("/actions/runs/" + runIdInt);
      if (!run || String(run.id) !== String(runIdInt) || run.workflow_id !== FOUNDATION_WORKFLOW_ID ||
          run.path !== FOUNDATION_WORKFLOW_PATH || run.name !== FOUNDATION_WORKFLOW_NAME ||
          run.event !== "pull_request" || run.run_attempt !== p.attempt ||
          run.status !== "completed" || run.conclusion !== "success" ||
          run.head_sha !== p.headSha || run.repository?.full_name !== REPOSITORY) continue;
      const jobs = await fetchAttemptJobs(ghGet, runIdInt, p.attempt);
      if (!jobs) continue;
      const matches = jobs.filter(j => j.name === TARGET_JOB_NAME_BY_KEY[p.job]);
      if (matches.length !== 1) continue;
      const job = matches[0];
      // Producer jobs (api_build/codeql/r1/mfa) may be in_progress at emission
      // inside their own job; the consumer requires completed+success here.
      // The aggregate B22 job can never satisfy this: its producers are not
      // the named target job, and its draft-mode success proves nothing.
      const checkMatch = typeof job.check_run_url === "string"
        ? job.check_run_url.match(/\/check-runs\/(\d+)$/) : null;
      if (job.id !== p.jobId || job.run_id !== runIdInt || job.run_attempt !== p.attempt ||
          job.status !== "completed" || job.conclusion !== "success" ||
          job.head_sha !== p.headSha || job.workflow_name !== FOUNDATION_WORKFLOW_NAME ||
          !checkMatch || Number(checkMatch[1]) !== p.checkRunId) continue;
      if (p.job === "foundation_static" &&
          !verifyFoundationStaticProducerEvidence(jobs, run, {
            applicationTests: contextRequiresApplicationTests(ctx),
            phase: "consumer"
          })) continue;
      verified.push(mintVerifiedProof(p));
    } catch { continue; }
  }
  return verified;
}

// --- Foundation static producer evidence ----------------------------------
function uniqueNamedJob(jobs, name) {
  const matches = jobs.filter(job => job?.name === name);
  return matches.length === 1 ? matches[0] : null;
}
function jobBelongsToRun(job, run) {
  return Boolean(job && Number.isSafeInteger(job.id) && job.id > 0 &&
    job.run_id === run.id && job.run_attempt === run.run_attempt &&
    job.head_sha === run.head_sha &&
    job.workflow_name === FOUNDATION_WORKFLOW_NAME);
}
function stepSucceeded(job, name) {
  const matches = (Array.isArray(job?.steps) ? job.steps : [])
    .filter(step => step?.name === name);
  return matches.length === 1 &&
    matches[0].status === "completed" &&
    matches[0].conclusion === "success";
}
function completedJobSucceeded(job, run, requiredSteps = []) {
  return jobBelongsToRun(job, run) &&
    job.status === "completed" && job.conclusion === "success" &&
    requiredSteps.every(name => stepSucceeded(job, name));
}
function verifyFoundationStaticProducerEvidence(jobs, run, {
  applicationTests = true, phase = "consumer"
} = {}) {
  if (!Array.isArray(jobs) || !run || !Number.isSafeInteger(run.id) ||
      !Number.isSafeInteger(run.run_attempt) || !validSha(run.head_sha)) return false;

  const aggregate = uniqueNamedJob(jobs, "Foundation static checks");
  if (!jobBelongsToRun(aggregate, run)) return false;
  const aggregateRunning = phase === "producer" &&
    aggregate.status === "in_progress";
  const aggregateComplete = aggregate.status === "completed" &&
    aggregate.conclusion === "success";
  if (!aggregateRunning && !aggregateComplete) return false;
  if (!stepSucceeded(aggregate,
    "Require all applicable Foundation test suites and coverage reports")) return false;
  if (phase === "consumer" && (
      !stepSucceeded(aggregate, "Emit reusable Foundation static proof") ||
      !stepSucceeded(aggregate, "Upload reusable Foundation static proof"))) return false;

  const plan = uniqueNamedJob(jobs, "Foundation planning and diagnostic contracts");
  if (!completedJobSucceeded(plan, run, [
    "Classify files with protected-base-only script",
    "Run trusted classifier contract tests on real Actions Node",
    "Enforce the diagnostic contract for changed tests",
    "Audit scenario context across all tracked test files",
    "Enforce automatic diagnostics coverage for every test file"
  ])) return false;

  const quality = uniqueNamedJob(jobs, "Foundation quality and governance contracts");
  if (!completedJobSucceeded(quality, run, [
    "Review lifecycle, learning and PR quality orchestration tests",
    "PR Gate GitHub App webhook security and invalidation contracts",
    "CI impact planner and acceptance gate contract tests (PR tree)",
    "Live read-only review metadata contract"
  ])) return false;

  // Product changes require every configured build, independent test suite and
  // exact-SHA coverage check. Non-product scopes may skip these lanes only
  // because the same protected workflow's aggregate guard explicitly allows it.
  if (applicationTests) {
    const appBuild = uniqueNamedJob(jobs, "Foundation application builds");
    if (!completedJobSucceeded(appBuild, run, [
      "Admin dashboard TypeScript and Vite build",
      "Vendor dashboard TypeScript and Vite build"
    ])) return false;

    const suites = jobs.filter(job =>
      typeof job?.name === "string" &&
      job.name.startsWith("Foundation tests — "));
    if (suites.length !== FOUNDATION_STATIC_TEST_JOB_NAMES.length) return false;
    const suiteNames = new Set();
    for (const suite of suites) {
      if (suiteNames.has(suite.name) ||
          !FOUNDATION_STATIC_TEST_JOB_NAMES.includes(suite.name) ||
          !completedJobSucceeded(suite, run,
            ["Upload exact-SHA coverage reports"])) return false;
      suiteNames.add(suite.name);
      const runSteps = (suite.steps ?? []).filter(step =>
        typeof step?.name === "string" && step.name.startsWith("Run "));
      if (runSteps.length !== 1 || runSteps[0].status !== "completed" ||
          runSteps[0].conclusion !== "success") return false;
    }
    if (FOUNDATION_STATIC_TEST_JOB_NAMES.some(name => !suiteNames.has(name))) return false;

    const coverage = uniqueNamedJob(jobs, "Foundation exact-SHA coverage aggregation");
    if (!completedJobSucceeded(coverage, run, [
      "Download exact-SHA Foundation coverage reports",
      "Preserve raw exact-SHA LCOV reports for future proof reuse",
      "Upload raw exact-SHA LCOV bundle for proof reuse",
      "Verify coverage completeness for changed production files"
    ])) return false;
  }
  return true;
}

// Trusted proof producer (used by the Foundation workflow inside a target
// job after its work succeeds). Candidate emission is allowed only after the
// exact workflow and all applicable producer work have been independently read
// back from GitHub's Actions API.
export async function buildProofCandidate({ event, jobKey, token, runId, attempt, now = Date.now() } = {}) {
  try {
    if (typeof token !== "string" || !token || !Object.hasOwn(TARGET_JOB_NAME_BY_KEY, jobKey)) return null;
    const runIdInt = Number(runId), attemptInt = Number(attempt);
    if (!Number.isSafeInteger(runIdInt) || runIdInt < 1 || String(runId) !== String(runIdInt) ||
        !Number.isSafeInteger(attemptInt) || attemptInt < 1 || String(attempt) !== String(attemptInt)) return null;
    const ghGet = makeGhGet(token);
    const run = await ghGet("/actions/runs/" + runIdInt);
    if (!run || String(run.id) !== String(runIdInt) || run.workflow_id !== FOUNDATION_WORKFLOW_ID ||
        run.path !== FOUNDATION_WORKFLOW_PATH || run.name !== FOUNDATION_WORKFLOW_NAME ||
        run.event !== "pull_request" || run.run_attempt !== attemptInt ||
        !validSha(run.head_sha) || run.repository?.full_name !== REPOSITORY) return null;
    const jobs = await fetchAttemptJobs(ghGet, runIdInt, attemptInt);
    if (!jobs) return null;
    const matches = jobs.filter(j => j.name === TARGET_JOB_NAME_BY_KEY[jobKey]);
    if (matches.length !== 1) return null;
    const job = matches[0];
    const checkMatch = typeof job.check_run_url === "string"
      ? job.check_run_url.match(/\/check-runs\/(\d+)$/) : null;
    if (job.run_id !== runIdInt || job.run_attempt !== attemptInt ||
        job.head_sha !== run.head_sha || job.workflow_name !== FOUNDATION_WORKFLOW_NAME ||
        !checkMatch) return null;
    // At emission the job is normally still in_progress (producer step runs
    // inside it, gated by success()); a completed job must already be success.
    if (!(job.status === "in_progress" ||
        (job.status === "completed" && job.conclusion === "success"))) return null;
    const ctx = await fetchPullRequestContext(event,
      { eventName: "pull_request", repository: REPOSITORY, token });
    if (!ctx.ok || ctx.headSha !== run.head_sha || !validSha(ctx.mergeTreeId) ||
        foundationStaticProofInputsChanged(ctx.files, ctx.mainDeltaFiles)) return null;
    if (jobKey === "foundation_static" &&
        !verifyFoundationStaticProducerEvidence(jobs, run, {
          applicationTests: contextRequiresApplicationTests(ctx),
          phase: "producer"
        })) return null;
    const tagged = [...ctx.files, ...ctx.mainDeltaFiles].map(f => ({ ...f, tags: tagsForFile(f) }));
    const relevant = relevantFilesForJob(jobKey, tagged);
    const relevantBlobs = Object.fromEntries(relevant.map(f => [f.filename, f.sha]));
    const workflowFingerprint = selfFingerprint();
    if (!nonempty(workflowFingerprint)) return null;
    const fingerprint = fingerprintForJob(jobKey, relevant,
      { workflowFingerprint, toolchainFingerprint: TOOLCHAIN_FINGERPRINT });
    return { job: jobKey, pr: ctx.pr, repository: REPOSITORY, runId: String(runIdInt),
      attempt: attemptInt, workflowId: FOUNDATION_WORKFLOW_ID, workflowPath: FOUNDATION_WORKFLOW_PATH,
      event: "pull_request", headSha: run.head_sha, baseSha: ctx.baseSha,
      mainSha: ctx.mainSha, mergeTreeId: ctx.mergeTreeId,
      jobId: job.id, jobName: job.name, jobRunId: String(job.run_id), jobAttempt: job.run_attempt,
      checkRunId: Number(checkMatch[1]), status: "completed", conclusion: "success",
      expiresAt: new Date(now + 6 * 24 * 3600 * 1000).toISOString(),
      relevantBlobs, fingerprint, workflowFingerprint, toolchainFingerprint: TOOLCHAIN_FINGERPRINT };
  } catch { return null; }
}

function fullFallbackPlan(ctx, reason, extra = {}) {
  const jobs = {};
  for (const rc of REQUIRED_CHECKS) {
    jobs[rc.key] = { context: rc.context, decision: rc.controllable ? "FULL_FALLBACK" : "RUN", reason };
  }
  return basePlan(ctx, "full-fallback", reason, jobs, extra);
}
// Application unit/build suites are relevant only when the changed tree can
// alter product/runtime behavior or its integration/test configuration.
// Docs, governance tooling and security policy have dedicated validation lanes:
// security-policy changes run the separate Security Deep Audit workflow (Semgrep
// positive/negative rule tests plus a source scan) and CodeQL, not product tests.
// Unknown categories and full fallback remain fail-closed.
const NON_APPLICATION_TEST_TAGS = new Set([
  'docs', 'governance-tooling', 'security-policy'
])
export function requiresApplicationUnitTests(categories, mode = 'impact-scoped') {
  // Skip only when every category is explicitly known to be non-product.
  // Unknown or newly introduced planner categories must run the full suite.
  if (mode !== 'impact-scoped' || !Array.isArray(categories) || categories.length === 0) return true
  return categories.some(tag => !NON_APPLICATION_TEST_TAGS.has(tag))
}
function basePlan(ctx, mode, reason, jobs, extra = {}) {
  return {
    schema: PLAN_SCHEMA, repository: REPOSITORY,
    pr: ctx.pr ?? null, headSha: ctx.headSha ?? null, baseSha: ctx.baseSha ?? null,
    mainSha: ctx.mainSha ?? null, mergeTreeId: ctx.mergeTreeId ?? null,
    mode, reason, docsOnly: Boolean(extra.docsOnly),
    changedFiles: extra.changedFiles ?? [], mainDeltaFiles: extra.mainDeltaFiles ?? [],
    categories: extra.categories ?? [],
    applicationTests: extra.applicationTests !== undefined ? extra.applicationTests : true,
    jobs, manualChecks: MANUAL_CHECKS
  };
}

// Pure deterministic planner. Extra fields on file entries are ignored
// (untrusted PR data can never inject a decision).
export function classifyImpact(input = {}) {
  const ctx = {
    pr: input.pr ?? null, headSha: input.headSha ?? null, baseSha: input.baseSha ?? null,
    mainSha: input.mainSha ?? null, mergeTreeId: input.mergeTreeId ?? null,
    workflowFingerprint: input.workflowFingerprint ?? "",
    toolchainFingerprint: input.toolchainFingerprint ?? "",
    now: typeof input.now === "number" ? input.now : Date.now()
  };
  const files = input.files, delta = input.mainDeltaFiles ?? [];
  const v1 = validateFileList(files, input.declaredCount);
  if (!v1.ok) return fullFallbackPlan(ctx, v1.reason);
  const v2 = validateFileList(delta, delta.length, { allowZero: true });
  if (!v2.ok) return fullFallbackPlan(ctx, "invalid_main_delta:" + v2.reason);
  if (input.mergeTreeId !== null && input.mergeTreeId !== undefined && !validSha(input.mergeTreeId))
    return fullFallbackPlan(ctx, "invalid_merge_tree");
  const deltaPaths = new Set(delta.map(f => f.filename));
  if (files.some(f => deltaPaths.has(f.filename)))
    return fullFallbackPlan(ctx, "pr_main_path_overlap");
  const unsafe = new Set(input.unsafePaths ?? []);
  if (unsafe.size && [...files, ...delta].some(f => unsafe.has(f.filename) || unsafe.has(f.previous_filename)))
    return fullFallbackPlan(ctx, "unsafe_tree_entry");

  const tagged = [...files, ...delta].map(f => ({ ...f, tags: tagsForFile(f) }));
  const categories = [...new Set(tagged.flatMap(f => f.tags))].sort();
  const docsCheck = classifyDocsOnlyFiles(files, input.declaredCount);
  const docsOnly = docsCheck.docsOnly && delta.length === 0;
  if (categories.includes("unknown"))
    return fullFallbackPlan(ctx, "unknown_path_category", {
      changedFiles: files.map(f => f.filename), mainDeltaFiles: delta.map(f => f.filename),
      categories, docsOnly: false });

  // REUSED boundary: only objects registered in this module's private
  // WeakSet by the internal API verifier can reuse. The registry and minter
  // are unexported, minted proofs never leave classifyGithubPullRequest, and
  // caller-supplied JSON/clones/copies can never reproduce membership. Pure
  // classifyImpact called with raw previousProofs therefore never emits
  // REUSED; tests exercise the real flow by mocking globalThis.fetch.
  const proofs = (Array.isArray(input.previousProofs) ? input.previousProofs : [])
    .filter(p => isApiVerifiedProof(p));
  const jobs = {};
  for (const rc of REQUIRED_CHECKS) {
    if (!rc.controllable) { jobs[rc.key] = { context: rc.context, decision: "RUN", reason: "default_codeql_not_job_skippable" }; continue; }
    if (rc.key === "foundation_static") {
      const relevant = relevantFilesForJob(rc.key, tagged);
      const fingerprint = fingerprintForJob(rc.key, relevant, ctx);
      const reused = proofs.find(proof => proofReusable(proof, rc.key, fingerprint, relevant, ctx));
      jobs[rc.key] = reused
        ? { context: rc.context, decision: "REUSED", reason: "verified_previous_proof", fingerprint,
            proofRunId: String(reused.runId), proofAttempt: reused.attempt,
            proofWorkflowId: reused.workflowId, proofWorkflowPath: reused.workflowPath,
            proofHeadSha: reused.headSha, proofJobId: reused.jobId,
            proofJobName: reused.jobName, proofCheckRunId: reused.checkRunId }
        : { context: rc.context, decision: "RUN", reason: "planner_host_always_runs", fingerprint };
      continue;
    }
    const relevant = relevantFilesForJob(rc.key, tagged);
    const fingerprint = fingerprintForJob(rc.key, relevant, ctx);
    if (relevant.length === 0) {
      jobs[rc.key] = { context: rc.context, decision: "NOT_APPLICABLE", reason: docsOnly ? "strict_docs_only" : "no_relevant_impact", fingerprint };
      continue;
    }
    const reused = proofs.find(p => proofReusable(p, rc.key, fingerprint, relevant, ctx));
    jobs[rc.key] = reused
      ? { context: rc.context, decision: "REUSED", reason: "verified_previous_proof", fingerprint,
          proofRunId: String(reused.runId), proofAttempt: reused.attempt,
          proofWorkflowId: reused.workflowId, proofWorkflowPath: reused.workflowPath,
          proofHeadSha: reused.headSha,
          proofJobId: reused.jobId, proofJobName: reused.jobName, proofCheckRunId: reused.checkRunId }
      : { context: rc.context, decision: "RUN", reason: "relevant_impact", fingerprint };
  }
  return basePlan(ctx, "impact-scoped", docsOnly ? "strict_docs_only" : "impact_classified", jobs, {
    changedFiles: files.map(f => f.filename), mainDeltaFiles: delta.map(f => f.filename), categories, docsOnly,
    applicationTests: requiresApplicationUnitTests(categories) });
}

// --- GitHub read-only context fetch (shared by planner + docs wrapper) -----
function fallbackContext(reason) { return { ok: false, reason }; }
export async function fetchPullRequestContext(event, { eventName, repository, token, treeCheck = "always" } = {}) {
  if (eventName !== "pull_request" || repository !== REPOSITORY ||
      !event || event.repository?.full_name !== REPOSITORY ||
      event.pull_request?.base?.ref !== "main" ||
      !Number.isSafeInteger(event.pull_request?.number) || event.pull_request.number < 1 ||
      !validSha(event.pull_request?.head?.sha) || !validSha(event.pull_request?.base?.sha) ||
      typeof token !== "string" || token.length === 0)
    return fallbackContext("untrusted_event_or_missing_token");
  const pr = event.pull_request;
  const count = pr.changed_files;
  if (!Number.isSafeInteger(count) || count < 1 || count > MAX_CHANGED_FILES)
    return fallbackContext("invalid_file_count");
  async function get(path) {
    const res = await globalThis.fetch("https://api.github.com/repos/" + REPOSITORY + path, {
      headers: { "Accept": "application/vnd.github+json", "Authorization": "Bearer " + token, "X-GitHub-Api-Version": "2022-11-28" }
    });
    if (!res?.ok) throw Error("api_failed");
    return await res.json();
  }
  async function snapshot() {
    const live = await get("/pulls/" + pr.number);
    const ok = live?.number === pr.number && live?.head?.sha === pr.head.sha &&
      live?.base?.sha === pr.base.sha && live?.base?.ref === "main" && live?.changed_files === count;
    return { ok, mergeTreeId: validSha(live?.merge_commit_sha) ? live.merge_commit_sha : null };
  }
  try {
    const first = await snapshot();
    if (!first.ok) return fallbackContext("pr_version_changed");
    const main1 = await get("/git/ref/heads/main");
    const mainSha1 = main1?.object?.sha;
    if (!validSha(mainSha1)) return fallbackContext("invalid_main_ref");
    // Main-delta: only relevant when main advanced beyond the PR base.
    let mainDeltaFiles = [];
    if (mainSha1 !== pr.base.sha) {
      const cmp = await get("/compare/" + pr.base.sha + "..." + mainSha1);
      if (!cmp || cmp.merge_base_commit?.sha !== pr.base.sha || !Array.isArray(cmp.files) || cmp.files.length > 300)
        return fallbackContext("main_delta_unavailable");
      mainDeltaFiles = cmp.files;
    }
    const files = [];
    for (let page = 1; files.length < count && page <= 30; page++) {
      const batch = await get("/pulls/" + pr.number + "/files?per_page=100&page=" + page);
      if (!Array.isArray(batch) || batch.length < 1 || batch.length > 100)
        return fallbackContext("incomplete_file_list");
      files.push(...batch);
      if (files.length > count) return fallbackContext("file_count_changed");
    }
    const docsCandidate = classifyDocsOnlyFiles(files, count).docsOnly;
    let tree = null, unsafePaths = [];
    if (treeCheck === "always" || docsCandidate) {
      tree = await get("/git/trees/" + pr.head.sha + "?recursive=1");
      if (!tree || tree.truncated !== false || !Array.isArray(tree.tree))
        return fallbackContext("incomplete_git_tree");
      const byPath = new Map(tree.tree.map(e => [e.path, e]));
      for (const f of files) {
        const e = byPath.get(f.filename);
        if (e && (e.mode === "120000" || e.mode === "160000")) unsafePaths.push(f.filename);
      }
      if (docsCandidate) {
        const eligible = new Map(files.map(f => [f.filename, f.sha]));
        const seen = new Set();
        for (const entry of tree.tree) {
          if (!eligible.has(entry.path)) continue;
          if (seen.has(entry.path) || entry.type !== "blob" || entry.mode !== "100644" ||
              !validSha(entry.sha) || entry.sha !== eligible.get(entry.path))
            return fallbackContext("unsafe_document_blob");
          seen.add(entry.path);
        }
        if (seen.size !== files.length) return fallbackContext("missing_document_blob");
      }
    }
    const second = await snapshot();
    if (!second.ok) return fallbackContext("pr_version_changed");
    const main2 = await get("/git/ref/heads/main");
    if (main2?.object?.sha !== mainSha1) return fallbackContext("main_version_changed");
    return { ok: true, reason: "ok", pr: pr.number, headSha: pr.head.sha, baseSha: pr.base.sha,
      mainSha: mainSha1, declaredCount: count, files, mainDeltaFiles,
      mergeTreeId: second.mergeTreeId, unsafePaths, tree };
  } catch { return fallbackContext("api_unavailable"); }
}

export async function classifyGithubPullRequest(event, opts = {}) {
  const started = Date.now();
  const ctxFetch = await fetchPullRequestContext(event, opts);
  const baseCtx = { pr: event?.pull_request?.number ?? null, headSha: event?.pull_request?.head?.sha ?? null,
    baseSha: event?.pull_request?.base?.sha ?? null, mainSha: null, mergeTreeId: null,
    workflowFingerprint: opts.workflowFingerprint ?? "", toolchainFingerprint: opts.toolchainFingerprint ?? "", now: started };
  if (!ctxFetch.ok) return fullFallbackPlan(baseCtx, ctxFetch.reason);
  const verifiedProofs = foundationStaticProofInputsChanged(ctxFetch.files, ctxFetch.mainDeltaFiles)
    ? []
    : await verifyProofsViaApi(opts.previousProofs ?? [], { token: opts.token, ctx: ctxFetch });
  return classifyImpact({
    ...baseCtx, pr: ctxFetch.pr, headSha: ctxFetch.headSha, baseSha: ctxFetch.baseSha,
    mainSha: ctxFetch.mainSha, mergeTreeId: ctxFetch.mergeTreeId,
    files: ctxFetch.files, declaredCount: ctxFetch.declaredCount,
    mainDeltaFiles: ctxFetch.mainDeltaFiles, unsafePaths: ctxFetch.unsafePaths,
    previousProofs: verifiedProofs
  });
}

function trustedTreeFilePaths(root, directory) {
  const files = [];
  const visit = current => {
    for (const entry of readdirSync(join(root, current), { withFileTypes: true })) {
      const relativePath = current + "/" + entry.name;
      // Symlinks and special files are not valid trusted source inputs.
      if (entry.isSymbolicLink()) throw new Error("UNTRUSTED_PROOF_SYMLINK:" + relativePath);
      if (entry.isDirectory()) visit(relativePath);
      else if (entry.isFile()) files.push(relativePath);
      else throw new Error("UNTRUSTED_PROOF_FILE_TYPE:" + relativePath);
    }
  };
  visit(directory);
  return files;
}

function trustedProofConfigurationPaths(root) {
  const roots = ["apps", "packages", "quality", ".github/actions"];
  const ignoredDirectories = new Set([
    ".git", "node_modules", ".next", ".turbo", ".cache", "coverage",
    "dist", "build", "out", ".temporary", "tmp"
  ]);
  const files = [];
  const visit = current => {
    for (const entry of readdirSync(join(root, current), { withFileTypes: true })) {
      const relativePath = current + "/" + entry.name;
      if (entry.isSymbolicLink()) {
        // A symlinked config could resolve outside the protected checkout.
        if (foundationStaticProofConfigPath(relativePath)) {
          throw new Error("UNTRUSTED_PROOF_CONFIG_SYMLINK:" + relativePath);
        }
        continue;
      }
      if (entry.isDirectory()) {
        if (!ignoredDirectories.has(entry.name)) visit(relativePath);
      } else if (entry.isFile()) {
        if (foundationStaticProofConfigPath(relativePath)) files.push(relativePath);
      } else {
        throw new Error("UNTRUSTED_PROOF_CONFIG_FILE_TYPE:" + relativePath);
      }
    }
  };

  // Workspace trees plus root-level package-manager/compiler policy files.
  for (const directory of roots) visit(directory);
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    if (entry.isFile() && foundationStaticProofConfigPath(entry.name)) {
      files.push(entry.name);
    } else if (entry.isSymbolicLink() && foundationStaticProofConfigPath(entry.name)) {
      throw new Error("UNTRUSTED_PROOF_CONFIG_SYMLINK:" + entry.name);
    }
  }
  return files;
}

function selfFingerprint() {
  try {
    // This module is executed from .ci_trusted_base. Resolve every input relative
    // to that checkout, never the untrusted PR workspace.
    const root = fileURLToPath(new URL("../../", import.meta.url));
    const trustedPaths = [...new Set([
      FOUNDATION_WORKFLOW_PATH,
      ...FOUNDATION_STATIC_PROOF_TRUSTED_FILES,
      ...trustedProofConfigurationPaths(root),
      ...FOUNDATION_STATIC_PROOF_TRUSTED_TREES.flatMap(directory =>
        trustedTreeFilePaths(root, directory))
    ])].sort();
    const trustedFiles = trustedPaths.map(path => ({
      path,
      sha256: createHash("sha256").update(readFileSync(join(root, path))).digest("hex")
    }));
    return sha256({
      contract: FOUNDATION_STATIC_PROOF_CONTRACT_VERSION,
      trustedFiles
    });
  } catch {
    // Missing, unreadable or non-regular trusted inputs must prevent proof reuse.
    return "";
  }
}

async function main() {
  const emitArg = process.argv.find(a => a.startsWith("--emit-proof="));
  if (emitArg) {
    const jobKey = emitArg.slice("--emit-proof=".length);
    const proofOutArg = process.argv.find(a => a.startsWith("--proof-out="));
    try {
      const event = JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, "utf8"));
      const candidate = await buildProofCandidate({ event, jobKey,
        token: process.env.GITHUB_TOKEN, runId: process.env.GITHUB_RUN_ID,
        attempt: process.env.GITHUB_RUN_ATTEMPT });
      if (!candidate || !proofOutArg) {
        process.stderr.write("CI proof emission failed closed for " + jobKey + "\n");
        process.exitCode = 1;
        return;
      }
      writeFileSync(proofOutArg.slice("--proof-out=".length), JSON.stringify(candidate, null, 2) + "\n");
      process.stdout.write("CI proof candidate emitted for " + jobKey + "\n");
    } catch {
      process.stderr.write("CI proof emission failed closed for " + jobKey + "\n");
      process.exitCode = 1;
    }
    return;
  }
  const outPathArg = process.argv.find(a => a.startsWith("--out="));
  let plan = null;
  try {
    const event = JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, "utf8"));
    let previousProofs = [], proofsInvalid = false;
    const proofsPath = process.argv.find(a => a.startsWith("--proofs="))?.slice("--proofs=".length);
    try {
      const raw = proofsPath ? readFileSync(proofsPath, "utf8") : process.env.CI_IMPACT_PROOFS_JSON;
      if (raw) previousProofs = JSON.parse(raw);
      if (!Array.isArray(previousProofs)) proofsInvalid = true;
    } catch { proofsInvalid = true; }
    plan = await classifyGithubPullRequest(event, {
      eventName: process.env.GITHUB_EVENT_NAME, repository: process.env.GITHUB_REPOSITORY,
      token: process.env.GITHUB_TOKEN, workflowFingerprint: selfFingerprint(),
      toolchainFingerprint: TOOLCHAIN_FINGERPRINT, previousProofs
    });
    if (proofsInvalid) {
      plan = fullFallbackPlan({ pr: plan.pr, headSha: plan.headSha, baseSha: plan.baseSha, mainSha: plan.mainSha, mergeTreeId: plan.mergeTreeId }, "invalid_proofs_input",
        { changedFiles: plan.changedFiles, mainDeltaFiles: plan.mainDeltaFiles, categories: plan.categories });
    }
  } catch {
    plan = fullFallbackPlan({}, "invalid_event");
  }
  const keyOf = k => "decision_" + k;
  process.stdout.write("CI impact plan: " + plan.mode + " (" + plan.reason + ")\n");
  const lines = [
    "docs_only=" + String(plan.docsOnly),
    "classification=" + (plan.docsOnly ? "docs-only" : "full"),
    "plan_schema=" + PLAN_SCHEMA,
    "plan_mode=" + plan.mode,
    "application_tests=" + String(plan.applicationTests !== false),
    "foundation_static_proof_supported=" + String(REUSABLE_JOB_KEYS.includes("foundation_static")),
    "foundation_static_proof_run_id=" + (plan.jobs.foundation_static?.decision === "REUSED" ? String(plan.jobs.foundation_static.proofRunId) : ""),
    ...REQUIRED_CHECKS.filter(r => r.controllable).map(r => keyOf(r.key) + "=" + plan.jobs[r.key].decision)
  ];
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, lines.join("\n") + "\n");
  else if (process.env.GITHUB_ACTIONS === "true") {
    process.stderr.write("GITHUB_OUTPUT missing: cannot publish classification\n");
    process.exitCode = 1;
  }
  if (process.env.GITHUB_STEP_SUMMARY) {
    const rows = REQUIRED_CHECKS.map(r => "| " + r.context + " | " + plan.jobs[r.key].decision + " |").join("\n");
    appendFileSync(process.env.GITHUB_STEP_SUMMARY,
      "### CI impact plan (" + PLAN_SCHEMA + ", mode=" + plan.mode + ", reason=" + plan.reason + ")\n" +
      "REUSED means a verified prior real run was reused for this exact SHA; NOT_APPLICABLE means proven no impact. Neither claims a fresh test execution.\n\n" +
      "| Required check | Decision |\n|---|---|\n" + rows + "\n");
  }
  const outPath = outPathArg ? outPathArg.slice("--out=".length) : process.env.CI_IMPACT_PLAN_OUT;
  if (outPath) writeFileSync(outPath, JSON.stringify(plan, null, 2) + "\n");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main();
}
