// CI-IMPACT-PLAN-v1: deterministic single decision source for required-check
// selection. Run from the trusted main/base checkout, never from PR-authored
// code. Fail closed: any doubt yields FULL_FALLBACK (run everything).
import { createHash } from "node:crypto";
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

export const REPOSITORY = "DenizOner/DogruAdres";
export const MAX_CHANGED_FILES = 2999;
export const PLAN_SCHEMA = "CI-IMPACT-PLAN-v1";
export const DECISIONS = ["RUN", "REUSED", "NOT_APPLICABLE", "FULL_FALLBACK"];

// Required status-check contexts (ruleset). Names are contractual; the four
// GitHub default CodeQL checks cannot be job-if skipped from this repository,
// so they always RUN and are never relabelled.
export const REQUIRED_CHECKS = [
  { key: "foundation_static", context: "Foundation static checks", controllable: true },
  { key: "api_build", context: "API backend build — test configuration", controllable: true },
  { key: "codeql_js_ts", context: "CodeQL — JavaScript/TypeScript (local SARIF)", controllable: true },
  { key: "r1_windows", context: "R1 Windows native Authz — synthetic token/ACL only", controllable: true },
  { key: "mfa_postgres", context: "MFA migration and transaction — isolated PostgreSQL 16", controllable: true },
  { key: "b22_browser", context: "B22 browser acceptance and document scanner — Chrome and ClamAV", controllable: true },
  { key: "codeql_default_js", context: "Analyze (javascript-typescript)", controllable: false },
  { key: "codeql_default_actions", context: "Analyze (actions)", controllable: false },
  { key: "codeql_default_csharp", context: "Analyze (csharp)", controllable: false },
  { key: "codeql_default_python", context: "Analyze (python)", controllable: false }
];
export const MANUAL_CHECKS = [{ key: "closure-20x", decision: "MANUAL_ONLY" }];

const sha256 = v => createHash("sha256").update(typeof v === "string" ? v : JSON.stringify(v)).digest("hex");
const validSha = s => typeof s === "string" && /^[0-9a-f]{40}$/.test(s);
const nonempty = v => typeof v === "string" && v.trim().length > 0;

// --- Document-path predicate (moved here; docs-only-classifier delegates) ---
export function isAllowedDocumentPath(filename) {
  if (filename === "AGENTS.md" || filename === "README.md") return true;
  if (typeof filename !== "string" || !filename.startsWith("docs/")) return false;
  const segments = filename.slice("docs/".length).split("/");
  return segments.length > 0 && segments.every((segment, i) =>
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
  else if (filename.startsWith(".github/workflows/") || filename.startsWith(".github/actions/") ||
           filename.startsWith(".github/scripts/")) add("workflow");
  else if (filename.startsWith("quality/security/")) add("security-policy");
  else if (filename.startsWith("quality/ci/") || filename.startsWith("quality/automation/") ||
           filename.startsWith("quality/governance/") || filename.startsWith("quality/architecture/") ||
           filename.startsWith("quality/ast-grep/") || filename.startsWith("quality/jscpd/") ||
           filename.startsWith("quality/knip/") || filename.startsWith("quality/mutation/") ||
           filename.startsWith("quality/performance/")) add("ci-tooling");
  else if (filename.startsWith("quality/e2e/")) add("browser-test");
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
  foundation_static: null, // always RUN (planner host)
  api_build: "not-docs-only",
  codeql_js_ts: "not-docs-only",
  r1_windows: ["api-src", "auth-sec", "manifest", "workflow", "ci-tooling", "test-config", "db-migration", "unknown"],
  mfa_postgres: ["api-src", "auth-sec", "pg-test", "api-integration-test", "db-migration", "manifest", "workflow", "ci-tooling", "test-config", "unknown"],
  b22_browser: ["ui-admin", "ui-vendor", "ui-storefront", "ui-other", "api-src", "auth-sec", "api-integration-test", "browser-test", "db-migration", "manifest", "workflow", "ci-tooling", "test-config", "unknown"]
};

export function relevantFilesForJob(jobKey, taggedFiles) {
  const trigger = JOB_TRIGGERS[jobKey];
  if (trigger === null || trigger === undefined) return [];
  if (trigger === "not-docs-only") return taggedFiles.filter(f => f.tags.some(t => t !== "docs"));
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
  if (!proof || typeof proof !== "object" || proof.job !== jobKey) return false;
  if (proof.conclusion !== "success" || proof.status !== "completed") return false;
  if (!Number.isSafeInteger(proof.attempt) || proof.attempt < 1) return false;
  if (!(typeof proof.runId === "string" && proof.runId.trim()) && !Number.isSafeInteger(proof.runId)) return false;
  if (proof.fingerprint !== currentFingerprint) return false;
  if (!nonempty(proof.workflowFingerprint) || proof.workflowFingerprint !== ctx.workflowFingerprint) return false;
  if (!nonempty(ctx.toolchainFingerprint) || proof.toolchainFingerprint !== ctx.toolchainFingerprint) return false;
  if (proof.repository !== REPOSITORY) return false;
  if (ctx.pr === null || ctx.pr === undefined || proof.pr !== ctx.pr) return false;
  if (!validSha(proof.mergeTreeId)) return false;
  if (!ctx.mergeTreeId || !validSha(ctx.mergeTreeId)) return false;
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

// Verify each candidate proof against a real completed successful Actions run:
// run id, attempt, status/conclusion, head SHA (= proof merge tree), workflow
// name and repository must all match read-only GitHub API truth.
const VERIFIED_PROOF = Symbol("ci-impact-plan:api-verified-proof");
export function mintVerifiedProofForTest(proof) {
  Object.defineProperty(proof, VERIFIED_PROOF, { value: true, enumerable: false });
  return proof;
}
export async function verifyProofsViaApi(proofs, { token, request = fetch } = {}) {
  if (!Array.isArray(proofs) || typeof token !== "string" || !token) return [];
  const verified = [];
  for (const p of proofs) {
    try {
      if (!p || typeof p !== "object" || !validSha(p.mergeTreeId) ||
          !Number.isSafeInteger(Number(p.runId))) continue;
      const res = await request("https://api.github.com/repos/" + REPOSITORY + "/actions/runs/" + p.runId, {
        headers: { "Accept": "application/vnd.github+json", "Authorization": "Bearer " + token, "X-GitHub-Api-Version": "2022-11-28" }
      });
      if (!res?.ok) continue;
      const run = await res.json();
      if (String(run?.id) !== String(p.runId) || run.run_attempt !== p.attempt ||
          run.status !== "completed" || run.conclusion !== "success" ||
          run.head_sha !== p.mergeTreeId || run.name !== "Identity Organization Foundation" ||
          run.repository?.full_name !== REPOSITORY) continue;
      verified.push(mintVerifiedProofForTest({ ...p }));
    } catch { continue; }
  }
  return verified;
}

function fullFallbackPlan(ctx, reason, extra = {}) {
  const jobs = {};
  for (const rc of REQUIRED_CHECKS) {
    jobs[rc.key] = { context: rc.context, decision: rc.controllable ? "FULL_FALLBACK" : "RUN", reason };
  }
  return basePlan(ctx, "full-fallback", reason, jobs, extra);
}
function basePlan(ctx, mode, reason, jobs, extra = {}) {
  return {
    schema: PLAN_SCHEMA, repository: REPOSITORY,
    pr: ctx.pr ?? null, headSha: ctx.headSha ?? null, baseSha: ctx.baseSha ?? null,
    mainSha: ctx.mainSha ?? null, mergeTreeId: ctx.mergeTreeId ?? null,
    mode, reason, docsOnly: Boolean(extra.docsOnly),
    changedFiles: extra.changedFiles ?? [], mainDeltaFiles: extra.mainDeltaFiles ?? [],
    categories: extra.categories ?? [], jobs, manualChecks: MANUAL_CHECKS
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

  // REUSED boundary: only proofs carrying the internal verification marker
  // can reuse. verifyProofsViaApi mints it as a non-enumerable Symbol-keyed
  // property that caller-supplied JSON (parsed from files/env/API payloads)
  // cannot reproduce; pure classifyImpact called with raw previousProofs
  // therefore never emits REUSED. Internal test helpers in this package use
  // mintVerifiedProofForTest(), which is not exported to production callers.
  const proofs = (Array.isArray(input.previousProofs) ? input.previousProofs : [])
    .filter(p => p && p[VERIFIED_PROOF] === true);
  const jobs = {};
  for (const rc of REQUIRED_CHECKS) {
    if (!rc.controllable) { jobs[rc.key] = { context: rc.context, decision: "RUN", reason: "default_codeql_not_job_skippable" }; continue; }
    if (rc.key === "foundation_static") { jobs[rc.key] = { context: rc.context, decision: "RUN", reason: "planner_host_always_runs" }; continue; }
    const relevant = relevantFilesForJob(rc.key, tagged);
    const fingerprint = fingerprintForJob(rc.key, relevant, ctx);
    if (relevant.length === 0) {
      jobs[rc.key] = { context: rc.context, decision: "NOT_APPLICABLE", reason: docsOnly ? "strict_docs_only" : "no_relevant_impact", fingerprint };
      continue;
    }
    const reused = proofs.find(p => proofReusable(p, rc.key, fingerprint, relevant, ctx));
    jobs[rc.key] = reused
      ? { context: rc.context, decision: "REUSED", reason: "verified_previous_proof", fingerprint, proofRunId: String(reused.runId), proofAttempt: reused.attempt }
      : { context: rc.context, decision: "RUN", reason: "relevant_impact", fingerprint };
  }
  return basePlan(ctx, "impact-scoped", docsOnly ? "strict_docs_only" : "impact_classified", jobs, {
    changedFiles: files.map(f => f.filename), mainDeltaFiles: delta.map(f => f.filename), categories, docsOnly });
}

// --- GitHub read-only context fetch (shared by planner + docs wrapper) -----
function fallbackContext(reason) { return { ok: false, reason }; }
export async function fetchPullRequestContext(event, { eventName, repository, token, request = fetch, treeCheck = "always" } = {}) {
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
    const res = await request("https://api.github.com/repos/" + REPOSITORY + path, {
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
  const verifiedProofs = await verifyProofsViaApi(opts.previousProofs ?? [],
    { token: opts.token, request: opts.request ?? fetch });
  return classifyImpact({
    ...baseCtx, pr: ctxFetch.pr, headSha: ctxFetch.headSha, baseSha: ctxFetch.baseSha,
    mainSha: ctxFetch.mainSha, mergeTreeId: ctxFetch.mergeTreeId,
    files: ctxFetch.files, declaredCount: ctxFetch.declaredCount,
    mainDeltaFiles: ctxFetch.mainDeltaFiles, unsafePaths: ctxFetch.unsafePaths,
    previousProofs: verifiedProofs
  });
}

function selfFingerprint() {
  try { return sha256(readFileSync(new URL(import.meta.url), "utf8")); } catch { return "ci-impact-plan-v1"; }
}

async function main() {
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
      toolchainFingerprint: "node24.22.1-bun1.4.2-pg16.15-ubuntu24.04", previousProofs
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
