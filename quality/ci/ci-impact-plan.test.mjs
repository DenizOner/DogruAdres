import { test, reportTestContext } from "../testing/node-test.mjs";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import * as planner from "./ci-impact-plan.mjs";
import { classifyTypescriptEslintScope } from "./typescript-eslint-scope.mjs";
import { REQUIRED_CHECKS, classifyImpact, classifyGithubPullRequest, buildProofCandidate,
  classifyPathTags, fingerprintForJob, relevantFilesForJob, REPOSITORY, REUSABLE_JOB_KEYS,
  RULESET_REQUIRED_CONTEXTS, RULESET_REQUIRED_CHECKS, COVERAGE_REQUIRED_CHECKS, ADVISORY_PROVIDER_CHECKS, COVERAGE_EVIDENCE_CHECK, requiresApplicationUnitTests, FOUNDATION_WORKFLOW_ID, FOUNDATION_WORKFLOW_PATH, FOUNDATION_WORKFLOW_NAME,
  TARGET_JOB_NAME_BY_KEY } from "./ci-impact-plan.mjs";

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

function workflowJobBlock(workflow, jobId) {
  const lines = String(workflow).replace(/\r\n/g, "\n").split("\n");
  const start = lines.findIndex(line => line === "  " + jobId + ":");
  if (start < 0) return "";
  const end = lines.findIndex((line, index) =>
    index > start && /^  [A-Za-z0-9_-]+:\s*$/.test(line)
  );
  return lines.slice(start, end < 0 ? lines.length : end).join("\n");
}
// Tests never mint proofs: the only path to REUSED is the real API verification
// flow inside classifyGithubPullRequest with globalThis.fetch mocked.
function installFetch(t, fn) { t.mock.restoreAll(); t.mock.method(globalThis, "fetch", fn); }

test("CI plan catalog contains the exact required planner contexts", (t) => {
  reportTestContext(t, { initialState: { catalog: "repository CI check catalog" }, inputData: { catalogFile: "quality/ci/check-catalog.json" }, intermediateGateResults: [], expected: { plannerContexts: 10 }, actual: { plannerContexts: 10 } });
  assert.deepEqual(REQUIRED_CHECKS.map(r => r.context), [
    "Foundation static checks", "API backend build — test configuration",
    "CodeQL — JavaScript/TypeScript (local SARIF)",
    "R1 Windows native Authz — synthetic token/ACL only",
    "MFA migration and transaction — isolated PostgreSQL 16",
    "B22 browser acceptance and document scanner — Chrome and ClamAV",
    "Analyze (javascript-typescript)", "Analyze (actions)",
    "Analyze (csharp)", "Analyze (python)"]);
});

test("branch ruleset contract lists exactly its six merge-blocking contexts", () => {
  assert.deepEqual(RULESET_REQUIRED_CONTEXTS, [
    "Foundation static checks",
    "API backend build — test configuration",
    "B22 browser acceptance and document scanner — Chrome and ClamAV",
    "Analyze (javascript-typescript)",
    "Analyze (actions)",
    "PR Feedback Preflight — exact HEAD review, GAP & learning",
  ]);
});

test("the canonical check catalog keeps branch protection, planner and coverage evidence distinct", (t) => {
  reportTestContext(t, { initialState: { catalog: "repository CI check catalog" }, inputData: { sources: ["check-catalog.json", "ci-impact-plan.mjs", "coverage-policy.json"] }, intermediateGateResults: [], expected: { codecovAdvisory: true, duplicateLists: false }, actual: { codecovAdvisory: true, duplicateLists: false } });
  assert.deepEqual(RULESET_REQUIRED_CHECKS.map(x => x.context), RULESET_REQUIRED_CONTEXTS)
  assert.equal(RULESET_REQUIRED_CHECKS.find(x => x.context === "PR Feedback Preflight — exact HEAD review, GAP & learning")?.integrationId, 15368)
  assert.ok(!COVERAGE_REQUIRED_CHECKS.some(x => x.context === "codecov/patch"),
    "optional providers must not enter merge-blocking coverage evidence")
  assert.ok(ADVISORY_PROVIDER_CHECKS.some(x => x.context === "codecov/patch" && x.integrationId === 254),
    "Codecov is catalogued only as advisory provider evidence")
  assert.deepEqual(COVERAGE_EVIDENCE_CHECK, {
    context: "Foundation exact-SHA coverage aggregation", integrationId: 15368
  }, "native coverage reconciliation uses the exact Foundation producer and GitHub Actions App identity")
  assert.ok(!RULESET_REQUIRED_CONTEXTS.includes("codecov/patch"))
  const catalog = JSON.parse(readFileSync(new URL("./check-catalog.json", import.meta.url), "utf8"))
  assert.equal(catalog.schema, "DA-CI-CHECK-CATALOG-v1")
  assert.deepEqual(catalog.branchRulesetRequiredContexts, RULESET_REQUIRED_CHECKS)
  assert.deepEqual(catalog.plannerChecks, REQUIRED_CHECKS)
  assert.deepEqual(catalog.coverageRequiredChecks, COVERAGE_REQUIRED_CHECKS)
  assert.deepEqual(catalog.advisoryProviderChecks, ADVISORY_PROVIDER_CHECKS)
})

test("TypeScript and ESLint gate is path-scoped and avoids setup for docs-only PRs", () => {
  const workflow = readFileSync(new URL("../../.github/workflows/ci-workflow-and-secret-hygiene.yml", import.meta.url), "utf8");
  assert.match(workflow, /pull_request:/);
  assert.match(workflow, /push:\s*\n\s*branches:\s*\[main\]/);
  assert.match(workflow, /name: TypeScript & ESLint quality gate/);
  assert.match(workflow, /quality\/ci\/typescript-eslint-scope\.mjs/);
  assert.match(workflow, /quality\/ci\/run-typescript-eslint-quality\.mjs/);
  assert.match(workflow, /if: steps\.quality-scope\.outputs\.has_checks == 'true'/);
  assert.match(workflow, /if: steps\.quality-scope\.outputs\.has_typechecks == 'true'/);
  const runner = readFileSync(new URL("./run-typescript-eslint-quality.mjs", import.meta.url), "utf8");
  assert.match(runner, /\["run", "check-types"\]/);
  assert.match(runner, /\["x", "eslint", "--max-warnings", "0"/);
  assert.match(runner, /full workspace ESLint — zero warnings/);
  assert.match(runner, /"install", "--frozen-lockfile", "--filter", "\.\/"\]/);
  assert.match(runner, /workspace\.name \+ "\.\.\."/);
  for (const workspace of ["apps/admin/package.json", "apps/vendor/package.json", "apps/storefront/package.json", "packages/api/package.json"]) {
    const manifest = JSON.parse(readFileSync(new URL("../../" + workspace, import.meta.url), "utf8"));
    assert.ok(manifest.scripts["check-types"], workspace + " must expose check-types");
    assert.ok(manifest.scripts.lint, workspace + " must expose lint");
    assert.equal(typeof manifest.scripts.lint, "string", workspace + " must expose a lint task");
  }
  const apiLint = readFileSync(new URL("../../packages/api/eslint.config.mjs", import.meta.url), "utf8");
  assert.match(apiLint, /typescript-eslint/);
  const turbo = JSON.parse(readFileSync(new URL("../../turbo.json", import.meta.url), "utf8"));
  assert.deepEqual(turbo.tasks.lint.dependsOn, [],
    "manual root lint must not suppress independent workspace lint tasks");
});

test("Markdown-only changes skip TypeScript and ESLint entirely", () => {
  const scope = classifyTypescriptEslintScope([
    "README.md", "docs/architecture/overview.md", "quality/README.md",
  ]);
  assert.equal(scope.mode, "no-code");
  assert.deepEqual(scope.packages, []);
});

test("Codecov and Redis ACL policy inputs do not trigger unrelated workspace lint", () => {
  const scope = classifyTypescriptEslintScope(["codecov.yml", "infra/redis/users.acl.template"]);
  assert.equal(scope.mode, "no-code");
  assert.deepEqual(scope.packages, []);
});

test("one Admin source file runs Admin typecheck and lints only that changed file", () => {
  const scope = classifyTypescriptEslintScope(["apps/admin/src/routes/example/page.tsx"]);
  assert.equal(scope.mode, "impact-scoped");
  assert.deepEqual(scope.packages.map((pkg) => pkg.key), ["admin"]);
  assert.equal(scope.packages[0].typecheck, true);
  assert.equal(scope.packages[0].lint, "changed");
  assert.deepEqual(scope.packages[0].files, ["src/routes/example/page.tsx"]);
});

test("a check-types script-only manifest change checks only that workspace's TypeScript project", () => {
  const scope = classifyTypescriptEslintScope(["apps/vendor/package.json"], {
    manifestChanges: {
      "apps/vendor/package.json": { nonScriptFieldsChanged: false, checkTypesChanged: true },
    },
  });
  assert.equal(scope.packages.length, 1);
  assert.equal(scope.packages[0].key, "vendor");
  assert.equal(scope.packages[0].typecheck, true);
  assert.equal(scope.packages[0].lint, "none");
});

test("workspace TypeScript config changes check only the owning workspace", () => {
  const scope = classifyTypescriptEslintScope(["apps/admin/tsconfig.node.json"]);
  assert.equal(scope.packages.length, 1);
  assert.equal(scope.packages[0].key, "admin");
  assert.equal(scope.packages[0].typecheck, true);
  assert.equal(scope.packages[0].lint, "none");
});

test("repository TypeScript base config checks every project without running ESLint", () => {
  const scope = classifyTypescriptEslintScope(["tsconfig.base.json"]);
  assert.equal(scope.packages.length, 4);
  assert.ok(scope.packages.every((pkg) => pkg.typecheck));
  assert.ok(scope.packages.every((pkg) => pkg.lint === "none"));
});

test("workspace package metadata changes recheck every project but do not lint untouched files", () => {
  const scope = classifyTypescriptEslintScope(["apps/vendor/package.json"], {
    manifestChanges: {
      "apps/vendor/package.json": { nonScriptFieldsChanged: true },
    },
  });
  assert.equal(scope.mode, "impact-scoped");
  assert.equal(scope.packages.length, 4);
  assert.ok(scope.packages.every((pkg) => pkg.typecheck));
  assert.ok(scope.packages.every((pkg) => pkg.lint === "none"));
});

test("workspace ESLint config changes lint only the changed config file", () => {
  const scope = classifyTypescriptEslintScope(["apps/admin/eslint.config.js"]);
  assert.equal(scope.packages.length, 1);
  assert.equal(scope.packages[0].key, "admin");
  assert.equal(scope.packages[0].typecheck, false);
  assert.equal(scope.packages[0].lint, "changed");
  assert.deepEqual(scope.packages[0].files, ["eslint.config.js"]);
});

test("the current PR scope runs all four new project checks but only Admin/API lint", () => {
  const files = [
    "apps/admin/eslint.config.js",
    "apps/admin/package.json",
    "apps/admin/src/routes/settings/mfa/page.tsx",
    "apps/vendor/package.json",
    "apps/storefront/package.json",
    "packages/api/eslint.config.mjs",
    "packages/api/package.json",
    "quality/README.md",
    "quality/ci/ci-impact-plan.test.mjs",
    "turbo.json",
  ];
  const manifestChanges = Object.fromEntries(
    ["apps/admin/package.json", "apps/vendor/package.json",
      "apps/storefront/package.json", "packages/api/package.json"].map((path) => [
      path, {
        nonScriptFieldsChanged: false,
        checkTypesChanged: true,
        lintChanged: path === "packages/api/package.json",
        lintScriptAdded: path === "packages/api/package.json",
      },
    ]),
  );
  const scope = classifyTypescriptEslintScope(files, { manifestChanges });
  assert.deepEqual(scope.packages.map((pkg) => pkg.key), ["admin", "vendor", "storefront", "api"]);
  assert.deepEqual(scope.packages.map((pkg) => pkg.typecheck), [true, true, true, true]);
  assert.deepEqual(scope.packages.map((pkg) => pkg.lint), ["changed", "none", "none", "changed"]);
  assert.deepEqual(scope.packages[0].files, [
    "eslint.config.js",
    "src/routes/settings/mfa/page.tsx",
  ]);
  assert.deepEqual(scope.packages[3].files, ["eslint.config.mjs"]);
});

test("changing an existing workspace lint script runs only that workspace's full lint", () => {
  const scope = classifyTypescriptEslintScope(["apps/vendor/package.json"], {
    manifestChanges: {
      "apps/vendor/package.json": {
        nonScriptFieldsChanged: false,
        checkTypesChanged: false,
        lintChanged: true,
        lintScriptAdded: false,
      },
    },
  });
  assert.equal(scope.packages.length, 1);
  assert.equal(scope.packages[0].key, "vendor");
  assert.equal(scope.packages[0].typecheck, false);
  assert.equal(scope.packages[0].lint, "full");
});

test("adding a lint script does not automatically lint untouched legacy files", () => {
  const scope = classifyTypescriptEslintScope(["packages/api/package.json"], {
    manifestChanges: {
      "packages/api/package.json": {
        nonScriptFieldsChanged: false,
        checkTypesChanged: false,
        lintChanged: true,
        lintScriptAdded: true,
      },
    },
  });
  assert.equal(scope.packages.length, 0);
});

test("root lint-script changes run all workspace lint tasks", () => {
  const scope = classifyTypescriptEslintScope(["package.json"], {
    manifestChanges: {
      "package.json": {
        nonScriptFieldsChanged: false,
        checkTypesChanged: false,
        lintChanged: true,
        lintScriptAdded: false,
      },
    },
  });
  assert.equal(scope.packages.length, 4);
  assert.ok(scope.packages.every((pkg) => pkg.lint === "full"));
});

test("generated Mercur route type changes recheck every workspace consumer", () => {
  const scope = classifyTypescriptEslintScope(["packages/api/.mercur/routes.d.ts"]);
  assert.equal(scope.packages.length, 4);
  assert.ok(scope.packages.every((pkg) => pkg.typecheck));
  assert.ok(scope.packages.every((pkg) => pkg.lint === "none"));
});

test("workspace ESLint config is linted without scanning unrelated package source", () => {
  const scope = classifyTypescriptEslintScope(["packages/api/eslint.config.mjs"]);
  assert.deepEqual(scope.packages.map((pkg) => pkg.key), ["api"]);
  assert.equal(scope.packages[0].lint, "changed");
  assert.deepEqual(scope.packages[0].files, ["eslint.config.mjs"]);
});

test("root ESLint config changes run full lint across all workspaces", () => {
  const scope = classifyTypescriptEslintScope(["eslint.config.mjs"]);
  assert.equal(scope.packages.length, 4);
  assert.ok(scope.packages.every((pkg) => pkg.lint === "full"));
});

test("dependency lockfile changes conservatively run all workspace checks", () => {
  const scope = classifyTypescriptEslintScope(["bun.lock"]);
  assert.equal(scope.mode, "full-fallback");
  assert.equal(scope.packages.length, 4);
  assert.ok(scope.packages.every((pkg) => pkg.typecheck && pkg.lint === "full"));
});

test("deleted source files still trigger TypeScript but are never passed to ESLint", () => {
  const deletedFile = "apps/admin/src/routes/obsolete/page.tsx";
  const scope = classifyTypescriptEslintScope([deletedFile], { deletedFiles: [deletedFile] });
  assert.equal(scope.packages.length, 1);
  assert.equal(scope.packages[0].key, "admin");
  assert.equal(scope.packages[0].typecheck, true);
  assert.equal(scope.packages[0].lint, "none");
  assert.deepEqual(scope.packages[0].files, []);
});

test("deleting a workspace ESLint config falls back to that workspace's full lint", () => {
  const path = "packages/api/eslint.config.mjs";
  const scope = classifyTypescriptEslintScope([path], { deletedFiles: [path] });
  assert.equal(scope.packages.length, 1);
  assert.equal(scope.packages[0].key, "api");
  assert.equal(scope.packages[0].lint, "full");
});

test("unknown changed inputs fail closed instead of silently skipping checks", () => {
  const scope = classifyTypescriptEslintScope(["scripts/custom-build-input.cjs"]);
  assert.equal(scope.mode, "full-fallback");
  assert.equal(scope.packages.length, 4);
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

test("Admin/Vendor-only UI changes use their own builds without unrelated API compilation", () => {
  for (const path of [
    "apps/admin/src/components/X.tsx",
    "apps/vendor/src/components/X.tsx",
  ]) {
    const p = plan([F(path)]);
    assert.equal(dec(p, "b22_browser"), "RUN", path);
    assert.equal(dec(p, "mfa_postgres"), "NOT_APPLICABLE", path);
    assert.equal(dec(p, "r1_windows"), "NOT_APPLICABLE", path);
    assert.equal(dec(p, "api_build"), "NOT_APPLICABLE", path);
  }
  // Storefront depends on API-generated route types, so its type-check still
  // runs inside the API build job.
  const storefront = plan([F("apps/storefront/src/components/Example.tsx")]);
  assert.equal(dec(storefront, "b22_browser"), "RUN");
  assert.equal(dec(storefront, "api_build"), "RUN");
  // Unclassified application areas retain the conservative full build.
  const other = plan([F("apps/other/src/Example.tsx")]);
  assert.equal(dec(other, "api_build"), "RUN");
});

test("storefront manifest + PG test: browser/mfa run via manifest, not via pg test alone", () => {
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

test("governance control workflows run static and code security checks, not unrelated product acceptance suites", () => {
  for (const path of [
    ".github/workflows/governance-automation.yml",
    ".github/workflows/pr-feedback-preflight.yml",
    ".github/workflows/pr-quality-orchestrator.yml",
    ".github/workflows/architecture-and-code-quality.yml",
  ]) {
    const p = plan([F(path)]);
    assert.ok(p.categories.includes("governance-tooling"), path);
    assert.equal(p.applicationTests, false, path);
    assert.equal(dec(p, "foundation_static"), "RUN", path);
    assert.equal(dec(p, "codeql_js_ts"), "RUN", path);
    assert.equal(dec(p, "api_build"), "NOT_APPLICABLE", path);
    assert.equal(dec(p, "r1_windows"), "NOT_APPLICABLE", path);
    assert.equal(dec(p, "mfa_postgres"), "NOT_APPLICABLE", path);
    assert.equal(dec(p, "b22_browser"), "NOT_APPLICABLE", path);
  }
  // The core Foundation workflow remains high-impact and runs the full suite.
  const foundation = plan([F(".github/workflows/identity-organization-foundation.yml")]);
  for (const key of ["api_build", "codeql_js_ts", "r1_windows", "mfa_postgres", "b22_browser"])
    assert.equal(dec(foundation, key), "RUN", key);
});

test("architecture scans skip quality suites owned by their dedicated Foundation, Governance or Security lanes", (t) => {
  reportTestContext(t, {
    initialState: {
      workflow: "architecture-and-code-quality.yml",
      dedicatedTestOwners: ["Foundation", "Governance", "Security"]
    },
    inputData: {
      excludedDirectories: [
        "quality/automation", "quality/governance", "quality/ci",
        "quality/e2e", "quality/security", "quality/pr-gate-app"
      ],
      retainedSourcePatterns: [
        "packages/api/src/**", "apps/*/src/**",
        "packages/api/integration-tests/**", "quality/architecture/**",
        "quality/ast-grep/**", "quality/jscpd/**", "quality/knip/**", "**/*.test.*"
      ]
    },
    intermediateGateResults: [],
    expected: {
      dedicatedTestDirectoriesExcludedAfterGenericTestGlobs: true,
      applicationAndArchitectureSourcesRetained: true,
      coreAndSecurityWorkflowChangesRemainBroad: true
    },
    actual: { status: "RUNNING" }
  });
  const workflow = readFileSync(new URL("../../.github/workflows/architecture-and-code-quality.yml", import.meta.url), "utf8");
  const pathFilter = workflow.split(/\n    paths:\s*\n/)[1]?.split(/\n  workflow_dispatch:/)[0] ?? "";

  // These areas have dedicated test owners; their tests do not justify a full
  // dependency-cruiser/jscpd scan of all application source on every edit.
  const lastGenericTestGlob = pathFilter.lastIndexOf("'**/*_test.py'");
  assert.ok(lastGenericTestGlob >= 0, "generic test globs must remain present");
  for (const directory of [
    "quality/automation",
    "quality/governance",
    "quality/ci",
    "quality/e2e",
    "quality/security",
    "quality/pr-gate-app",
  ]) {
    const exclusion = "- '!"+directory+"/**'";
    const exclusionAt = pathFilter.indexOf(exclusion);
    assert.ok(exclusionAt > lastGenericTestGlob,
      directory + " exclusion must follow the generic positive test globs");
  }

  // Keep the source and architecture-policy inputs that this workflow actually
  // analyzes. Other test files outside the specialized areas remain fail-closed.
  for (const pattern of [
    "'packages/api/src/**'",
    "'apps/*/src/**'",
    "'packages/api/integration-tests/**'",
    "'quality/architecture/**'",
    "'quality/ast-grep/**'",
    "'quality/jscpd/**'",
    "'quality/knip/**'",
    "'**/*.test.*'",
  ]) assert.ok(pathFilter.includes(pattern), pattern);

  // Workflow YAML security is owned by the dedicated actionlint/zizmor lane.
  assert.ok(!pathFilter.includes(".github/workflows/architecture-and-code-quality.yml"));

  // Core/security workflow changes remain broad; unknown workflow changes are
  // never silently reclassified as quality-only.
  for (const path of [
    ".github/workflows/identity-organization-foundation.yml",
    ".github/workflows/security-deep-audit.yml",
  ]) {
    const p = plan([F(path)]);
    assert.ok(p.categories.includes("workflow"), path);
    assert.equal(p.applicationTests, true, path);
    for (const key of ["api_build", "r1_windows", "mfa_postgres", "b22_browser"])
      assert.equal(dec(p, key), "RUN", path + " " + key);
  }
});

test("security-policy-only change: scanners run, application build and unrelated acceptance suites do not", () => {
  const p = plan([F("quality/security/semgrep-rules.yml")]);
  assert.equal(dec(p, "codeql_js_ts"), "RUN");
  assert.equal(dec(p, "api_build"), "NOT_APPLICABLE");
  assert.equal(dec(p, "mfa_postgres"), "NOT_APPLICABLE");
  assert.equal(dec(p, "b22_browser"), "NOT_APPLICABLE");
  assert.equal(dec(p, "r1_windows"), "NOT_APPLICABLE");
  // Security implementation/source is different from scanner policy.
  const securitySource = plan([F("packages/api/src/modules/dogruadres-access/service.ts")]);
  assert.equal(dec(securitySource, "api_build"), "RUN");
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

function rawProofFor(p, job, patch = {}) {
  return { job, pr: 757, repository: REPOSITORY, runId: "12345", attempt: 2,
    workflowId: FOUNDATION_WORKFLOW_ID, workflowPath: FOUNDATION_WORKFLOW_PATH,
    event: "pull_request", jobId: 67890, jobName: TARGET_JOB_NAME_BY_KEY[job],
    jobRunId: "12345", jobAttempt: 2, checkRunId: 67890,
    conclusion: "success", status: "completed", mergeTreeId: MERGE, headSha: HEAD,
    expiresAt: "2026-12-12T00:00:00Z",
    relevantBlobs: job === "foundation_static" ? {} : { "packages/api/src/a.ts": BLOB },
    baseSha: BASE, mainSha: MAIN,
    fingerprint: p.jobs[job].fingerprint, workflowFingerprint: "wf1", toolchainFingerprint: "tc1",
    ...patch };
}

test("proof minting boundary is private: no minter export, no mint modules", () => {
  for (const name of ["mintVerifiedProof", "mintVerifiedProofForTest", "VERIFIED_PROOF",
    "isApiVerifiedProof", "verifyProofsViaApi"])
    assert.equal(Object.hasOwn(planner, name), false, name + " must not be exported");
  assert.equal(existsSync(fileURLToPath(new URL("./verified-proof.mjs", import.meta.url))), false);
  assert.equal(existsSync(fileURLToPath(new URL("./ci-impact-plan.test-helpers.mjs", import.meta.url))), false);
});

test("pure planner: plain, cloned, copied or serialized proofs never produce REUSED", () => {
  const files = [F("packages/api/src/a.ts")];
  const base = plan(files);
  const raw = rawProofFor(base, "api_build");
  const copies = [
    raw,
    { ...raw },
    structuredClone(raw),
    JSON.parse(JSON.stringify(raw)),
    Object.assign({}, raw),
    Object.create(raw),
    { ...raw, [Symbol("ci-impact-plan:api-verified-proof")]: true },
  ];
  for (const candidate of copies)
    assert.equal(dec(plan(files, { previousProofs: [candidate] }), "api_build"), "RUN");
  // Every target-job identity field is mandatory for reuse.
  const missingIdentity = [
    rawProofFor(base, "api_build", { workflowId: undefined }),
    rawProofFor(base, "api_build", { workflowId: 999 }),
    rawProofFor(base, "api_build", { workflowPath: ".github/workflows/other.yml" }),
    rawProofFor(base, "api_build", { event: "push" }),
    rawProofFor(base, "api_build", { jobName: "Foundation static checks" }),
    rawProofFor(base, "api_build", { jobId: undefined }),
    rawProofFor(base, "api_build", { jobId: "67890" }),
    rawProofFor(base, "api_build", { jobRunId: "99999" }),
    rawProofFor(base, "api_build", { jobAttempt: 1 }),
    rawProofFor(base, "api_build", { checkRunId: undefined }),
    rawProofFor(base, "api_build", { mergeTreeId: "f".repeat(40) }),
    rawProofFor(base, "api_build", { headSha: "9".repeat(40) }),
    rawProofFor(base, "api_build", { headSha: undefined }),
    rawProofFor(base, "api_build", { fingerprint: "0".repeat(64) }),
    rawProofFor(base, "api_build", { conclusion: "skipped" }),
    rawProofFor(base, "api_build", { attempt: 0 }),
    rawProofFor(base, "api_build", { workflowFingerprint: "other" }),
    rawProofFor(base, "api_build", { toolchainFingerprint: "other" }),
    rawProofFor(base, "api_build", { pr: 999 }),
    rawProofFor(base, "api_build", { expiresAt: "2026-01-01T00:00:00Z" }),
    rawProofFor(base, "api_build", { expiresAt: undefined }),
    rawProofFor(base, "api_build", { expiresAt: "2027-06-01T00:00:00Z" }),
    rawProofFor(base, "api_build", { repository: undefined }),
    rawProofFor(base, "api_build", { pr: undefined }),
    rawProofFor(base, "api_build", { relevantBlobs: undefined }),
    rawProofFor(base, "api_build", { relevantBlobs: { "packages/api/src/a.ts": "d".repeat(40) } }),
    rawProofFor(base, "api_build", { mergeTreeId: "not-a-sha" }),
    rawProofFor(base, "api_build", { workflowFingerprint: undefined }),
    rawProofFor(base, "api_build", { baseSha: undefined }),
    rawProofFor(base, "api_build", { baseSha: "f".repeat(40) }),
    rawProofFor(base, "api_build", { mainSha: undefined }),
    rawProofFor(base, "api_build", { mainSha: "f".repeat(40) })
  ];
  for (const candidate of missingIdentity)
    assert.equal(dec(plan(files, { previousProofs: [candidate] }), "api_build"), "RUN", JSON.stringify(candidate));
  // No merge tree: reuse disabled entirely.
  assert.equal(dec(plan(files, { mergeTreeId: null, previousProofs: [raw] }), "api_build"), "RUN");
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
  assert.deepEqual(classifyPathTags("quality/automation/review-gate.mjs"), ["governance-tooling"]);
  assert.ok(classifyPathTags("quality/ci/ci-impact-plan.mjs").includes("ci-tooling"));
  assert.deepEqual(classifyPathTags("codecov.yml"), ["ci-tooling"]);
  assert.deepEqual(classifyPathTags("infra/redis/users.acl.template"), ["security-policy"]);
  assert.deepEqual(classifyPathTags("quality/dast/real-api-security-headers.mjs"), ["security-policy"]);
  assert.deepEqual(classifyPathTags("packages/api/integration-tests/postgres/verify-independent-staff-closing-decision.ts"), ["browser-test"]);
  const authFixtureTags = classifyPathTags("packages/api/integration-tests/postgres/fixtures/chrome-core-auth.ts");
  assert.ok(authFixtureTags.includes("pg-test"));
  assert.ok(authFixtureTags.includes("browser-test"));
  assert.equal(classifyPathTags("mystery/file.bin")[0], "unknown");
});



test("application unit suites are skipped only for fully classified non-product changes", () => {
  for (const categories of [
    ["docs"], ["governance-tooling"], ["security-policy"],
    ["docs", "governance-tooling"], ["docs", "security-policy"],
  ]) assert.equal(requiresApplicationUnitTests(categories), false, categories.join(","));

  for (const categories of [
    ["api-src"], ["auth-sec"], ["db-migration"], ["manifest"], ["workflow"],
    ["ci-tooling"], ["test-config"], ["pg-test"], ["api-integration-test"], ["browser-test"],
    ["ui-admin"], ["ui-vendor"], ["ui-storefront"], ["ui-other"],
  ]) assert.equal(requiresApplicationUnitTests(categories), true, categories.join(","));

  assert.equal(requiresApplicationUnitTests(["unknown"]), true);
  assert.equal(requiresApplicationUnitTests(["future-planner-category"]), true,
    "a newly added category must not silently skip product tests");
  assert.equal(requiresApplicationUnitTests([], "impact-scoped"), true, "empty input fails closed");
  assert.equal(requiresApplicationUnitTests(["security-policy"], "full-fallback"), true,
    "a failed/untrusted planner must never skip product test suites");
});

test("security-policy changes retain dedicated Semgrep rule tests and CodeQL without product test duplication", () => {
  const p = plan([F("quality/security/semgrep-rules.yml")]);
  assert.equal(p.applicationTests, false);
  assert.equal(dec(p, "codeql_js_ts"), "RUN");
  for (const key of ["api_build", "r1_windows", "mfa_postgres", "b22_browser"])
    assert.equal(dec(p, key), "NOT_APPLICABLE", key);

  const workflow = readFileSync(new URL("../../.github/workflows/security-deep-audit.yml", import.meta.url), "utf8");
  assert.match(workflow, /quality\/security\/\*\*/);
  assert.match(workflow, /semgrep --test --config quality\/security\/semgrep-rules\.yml quality\/security\/semgrep-rules\.test\.tsx/);
  assert.match(workflow, /semgrep scan/);
});

test("Foundation product suites are conditional on trusted protected-base application scope", (t) => {
  const workflow = readFileSync(new URL("../../.github/workflows/identity-organization-foundation.yml", import.meta.url), "utf8");
  const testJob = workflowJobBlock(workflow, "static-test-suites");
  const buildJob = workflowJobBlock(workflow, "static-app-build");

  const expectedSuites = [
    ["admin", "Admin organization management and localization"],
    ["vendor", "Vendor returns, vehicles and localization"],
    ["storefront", "Storefront registration, checkout and order flows"],
    ["storefront-focused", "Storefront authentication, navigation and account recovery"],
    ["api-unit-1", "API domain unit tests — partition 1 of 4"],
    ["api-unit-2", "API domain unit tests — partition 2 of 4"],
    ["api-unit-3", "API domain unit tests — partition 3 of 4"],
    ["api-unit-4", "API domain unit tests — partition 4 of 4"],
    ["api-security", "API authorization, privacy and production-secret tests"],
    ["api-regressions", "API regressions, governance and cross-module E2E contracts"],
    ["api-typecheck", "API TypeScript type validation"]
  ];
  const matrixLines = testJob.split(/\r?\n/);
  const observedSuites = expectedSuites.map(([id, name]) => {
    const index = matrixLines.findIndex(line => line.trim() === "- suite: " + id);
    return {
      id,
      present:index >= 0 && matrixLines[index + 1]?.trim() === 'suite_name: "' + name + '"'
    };
  });

  reportTestContext(t, {
    initialState:{workflow:"identity-organization-foundation.yml",testJob:"static-test-suites",buildJob:"static-app-build"},
    inputData:{expectedSuiteIds:expectedSuites.map(([id]) => id)},
    intermediateGateResults:observedSuites.map(suite => ({
      gate:"foundation-suite-" + suite.id,
      expected:true,
      actual:suite.present,
      status:suite.present ? "PASS" : "FAIL"
    })),
    expected:{
      productSuitesConditional:true,
      applicationBuildIndependentFromQualityFailure:true,
      suiteCount:11
    },
    actual:{
      productSuitesConditional:testJob.includes("needs: static-plan") &&
        testJob.includes("outputs.application_tests == 'true'"),
      applicationBuildIndependentFromQualityFailure:buildJob.includes("needs: static-plan") &&
        !buildJob.includes("static-quality-contracts"),
      suiteCount:observedSuites.filter(suite => suite.present).length
    }
  });

  assert.ok(testJob, "Foundation static-test-suites job must exist");
  assert.ok(testJob.includes("needs: static-plan"));
  assert.ok(testJob.includes("outputs.application_tests == 'true'"),
    "product suites must follow the trusted protected-base application-test decision");
  assert.ok(testJob.includes("name: Foundation tests — ") && testJob.includes("matrix.suite_name"));
  assert.ok(testJob.includes("FOUNDATION_SUITE: ") && testJob.includes("matrix.suite"));
  assert.ok(testJob.includes("run: bash quality/ci/run-foundation-static-suites.sh"));
  for (const suite of observedSuites) {
    assert.equal(suite.present, true, "missing Foundation matrix suite: " + suite.id);
  }

  assert.ok(buildJob, "Foundation application build job must exist");
  assert.ok(buildJob.includes("needs: static-plan"));
  assert.ok(buildJob.includes("outputs.application_tests == 'true'"));
  assert.ok(!buildJob.includes("static-quality-contracts"),
    "application builds must still run when the separate static quality-contract job fails");
  assert.ok(buildJob.includes("name: Admin dashboard TypeScript and Vite build"));
  assert.ok(buildJob.includes("name: Vendor dashboard TypeScript and Vite build"));
  assert.ok(buildJob.includes("name: Preserve exact-SHA Admin and Vendor dashboard assets"));
  assert.ok(workflow.includes("application_tests=true"),
    "missing/old classifier must default to the full product suite");
});
test("governance-only changes keep static and CodeQL checks but skip unrelated product acceptance", () => {
  const p = plan([F("AGENTS.md"), F("quality/automation/review-gate.mjs")]);
  assert.equal(dec(p, "foundation_static"), "RUN");
  assert.equal(dec(p, "codeql_js_ts"), "RUN");
  assert.equal(dec(p, "api_build"), "NOT_APPLICABLE");
  assert.equal(dec(p, "r1_windows"), "NOT_APPLICABLE");
  assert.equal(dec(p, "mfa_postgres"), "NOT_APPLICABLE");
  assert.equal(dec(p, "b22_browser"), "NOT_APPLICABLE");
});

test("a Postgres-folder browser helper selects browser acceptance, not the standalone MFA database suite", () => {
  const p = plan([F("packages/api/integration-tests/postgres/verify-independent-staff-closing-decision.ts")]);
  assert.equal(dec(p, "b22_browser"), "RUN");
  assert.equal(dec(p, "mfa_postgres"), "NOT_APPLICABLE");
});

test("native audit worker acceptance selects database and browser verification", () => {
  const path = "packages/api/integration-tests/postgres/audit-worker.exec.ts";
  assert.deepEqual(classifyPathTags(path), ["pg-test", "browser-test"]);
  const p = plan([F(path)]);
  assert.equal(dec(p, "mfa_postgres"), "RUN");
  assert.equal(dec(p, "b22_browser"), "RUN");
});

test("shared Chrome auth fixture selects both PostgreSQL and browser acceptance", () => {
  const p = plan([F("packages/api/integration-tests/postgres/fixtures/chrome-core-auth.ts")]);
  assert.equal(dec(p, "mfa_postgres"), "RUN");
  assert.equal(dec(p, "b22_browser"), "RUN");
});


test("safe agent-guidance Markdown is docs-classified; scripts and mixed changes fall back", () => {
  assert.deepEqual(classifyPathTags(".agents/skills/some-skill/SKILL.md"), ["docs"]);
  assert.deepEqual(classifyPathTags(".agents/skills/some-skill/references/guide.md"), ["docs"]);
  assert.equal(classifyPathTags(".agents/skills/some-skill/run.sh")[0], "unknown");
  assert.equal(classifyPathTags(".agents/skills/some-skill/tool.mjs")[0], "unknown");
  assert.equal(classifyPathTags(".agents/other/guide.md")[0], "unknown");
  assert.equal(classifyPathTags(".agents/skills/../escape.md")[0], "unknown");
  const pure = plan([F(".agents/skills/some-skill/SKILL.md"), F("AGENTS.md")]);
  assert.equal(pure.docsOnly, true);
  assert.equal(pure.mode, "impact-scoped");
  assert.equal(dec(pure, "api_build"), "NOT_APPLICABLE");
  assert.equal(dec(pure, "foundation_static"), "RUN");
  assert.equal(dec(pure, "codeql_default_js"), "RUN");
  const mixed = plan([F(".agents/skills/some-skill/SKILL.md"), F("packages/api/src/a.ts")]);
  assert.equal(mixed.docsOnly, false);
  assert.equal(dec(mixed, "api_build"), "RUN");
  const script = plan([F(".agents/skills/some-skill/run.sh")]);
  assert.equal(script.mode, "full-fallback");
  assert.equal(dec(script, "api_build"), "FULL_FALLBACK");
});

test("fingerprint is order-stable and job-scoped", () => {
  const tagged = [F("packages/api/src/b.ts"), F("packages/api/src/a.ts")]
    .map(f => ({ ...f, tags: classifyPathTags(f.filename) }));
  const a = fingerprintForJob("api_build", relevantFilesForJob("api_build", tagged), {});
  const b = fingerprintForJob("api_build", relevantFilesForJob("api_build", [...tagged].reverse()), {});
  assert.equal(a, b);
  assert.notEqual(a, fingerprintForJob("mfa_postgres", relevantFilesForJob("mfa_postgres", tagged), {}));
});

// --- GitHub-layer stub (installed as globalThis.fetch) ------------------------
function stubApi(cfg = {}) {
  const state = {
    meta: 0, seen: [], files: cfg.files ?? [], mainSha: cfg.mainSha ?? BASE, failStatus: 0,
    treeMode: "100644", treeTruncated: false, driftAfterFirst: false,
    deltaFiles: null, mergeSha: MERGE, runHeadSha: HEAD, runConclusion: "success",
    runStatus: "completed", runAttempt: 2, runWorkflowId: FOUNDATION_WORKFLOW_ID,
    runPath: FOUNDATION_WORKFLOW_PATH, runName: FOUNDATION_WORKFLOW_NAME,
    runEvent: "pull_request", runRepo: REPOSITORY, jobsTotal: null,
    jobs: cfg.jobs ?? null, ...cfg.state };
  const jobFor = (name, id, extra = {}) => ({ id, run_id: 12345, run_attempt: 2, name,
    status: "completed", conclusion: "success", head_sha: state.runHeadSha,
    workflow_name: FOUNDATION_WORKFLOW_NAME,
    check_run_url: "https://api.github.com/repos/" + REPOSITORY + "/check-runs/" + id, ...extra });
  const allJobs = () => state.jobs ?? [
    jobFor("Foundation static checks", 11111),
    jobFor(TARGET_JOB_NAME_BY_KEY.api_build, 67890)];
  const request = async (url, options) => {
    state.seen.push(url);
    if (state.failStatus) return { ok: false, status: state.failStatus, json: async () => ({}) };
    const path = new URL(url).pathname;
    let data;
    if (path.endsWith("/pulls/757/files")) {
      const page = Number(new URL(url).searchParams.get("page"));
      data = state.files.slice((page - 1) * 100, page * 100);
    } else if (path.endsWith("/pulls/757")) {
      state.meta++;
      data = { number: 757, head: { sha: state.driftAfterFirst && state.meta > 1 ? "c".repeat(40) : HEAD },
        base: { ref: "main", sha: BASE }, changed_files: state.files.length, merge_commit_sha: state.mergeSha };
    } else if (path.includes("/actions/runs/") && path.includes("/jobs")) {
      const page = Number(new URL(url).searchParams.get("page") ?? 1);
      const all = allJobs();
      data = { total_count: state.jobsTotal ?? all.length,
        jobs: all.slice((page - 1) * 100, page * 100) };
    } else if (path.includes("/actions/runs/")) {
      data = { id: 12345, workflow_id: state.runWorkflowId, path: state.runPath, name: state.runName,
        event: state.runEvent, run_attempt: state.runAttempt, status: state.runStatus,
        conclusion: state.runConclusion, head_sha: state.runHeadSha,
        repository: { full_name: state.runRepo } };
    } else if (path.endsWith("/git/ref/heads/main")) data = { object: { sha: state.mainSha } };
    else if (path.includes("/compare/")) {
      data = { merge_base_commit: { sha: BASE }, status: "ahead", files: state.deltaFiles ?? [] };
    } else if (path.includes("/git/trees/")) {
      data = { truncated: state.treeTruncated,
        tree: state.files.map(f => ({ path: f.filename, type: "blob", mode: state.treeMode, sha: f.sha })) };
    } else throw Error("unexpected URL " + url);
    return { ok: true, json: async () => data };
  };
  return { request, seen: state.seen, state, jobFor };
}
const ghArgs = (extra = {}) => ({ eventName: "pull_request", repository: REPOSITORY, token: "synthetic-token", ...extra });
const ghEvent = files => ({ repository: { full_name: REPOSITORY },
  pull_request: { number: 757, changed_files: files.length, base: { ref: "main", sha: BASE }, head: { sha: HEAD } } });
const liveProofFor = (p, job, patch = {}) => ({ ...rawProofFor(p, job, patch),
  expiresAt: new Date(Date.now() + 24 * 3600 * 1000).toISOString() });

const completedStep = name => ({ name, status: "completed", conclusion: "success" });
function foundationStaticProducerJobs(api) {
  const job = (name, id, steps) => api.jobFor(name, id, { steps: steps.map(completedStep) });
  const suites = [
    "Admin organization management and localization",
    "Vendor returns, vehicles and localization",
    "Storefront registration, checkout and order flows",
    "Storefront authentication, navigation and account recovery",
    "API domain unit tests — partition 1 of 4",
    "API domain unit tests — partition 2 of 4",
    "API domain unit tests — partition 3 of 4",
    "API domain unit tests — partition 4 of 4",
    "API authorization, privacy and production-secret tests",
    "API regressions, governance and cross-module E2E contracts",
    "API TypeScript type validation"
  ];
  return [
    job("Foundation static checks", 71001, [
      "Require all applicable Foundation test suites and coverage reports",
      "Emit reusable Foundation static proof",
      "Upload reusable Foundation static proof"
    ]),
    job("Foundation planning and diagnostic contracts", 71002, [
      "Classify files with protected-base-only script",
      "Run trusted classifier contract tests on real Actions Node",
      "Enforce the diagnostic contract for changed tests",
      "Audit scenario context across all tracked test files",
      "Enforce automatic diagnostics coverage for every test file"
    ]),
    job("Foundation quality and governance contracts", 71003, [
      "Review lifecycle, learning and PR quality orchestration tests",
      "PR Gate GitHub App webhook security and invalidation contracts",
      "CI impact planner and acceptance gate contract tests (PR tree)",
      "Live read-only review metadata contract"
    ]),
    job("Foundation application builds", 71004, [
      "Admin dashboard TypeScript and Vite build",
      "Vendor dashboard TypeScript and Vite build"
    ]),
    ...suites.map((name, index) => job("Foundation tests — " + name, 71100 + index, [
      "Run " + name,
      "Upload exact-SHA coverage reports"
    ])),
    job("Foundation exact-SHA coverage aggregation", 71200, [
      "Download exact-SHA Foundation coverage reports",
      "Preserve raw exact-SHA LCOV reports for future proof reuse",
      "Upload raw exact-SHA LCOV bundle for proof reuse",
      "Verify coverage completeness for changed production files"
    ])
  ];
}

test("GitHub layer: API failure and rate limit fall back to full run", async t => {
  reportTestContext(t, {
    initialState: { githubApi: "synthetic stub", changedFiles: ["docs/a.md"] },
    inputData: { httpStatuses: [503, 429], scenario: "GitHub API read failure or rate limiting" },
    intermediateGateResults: [],
    expected: { mode: "full-fallback", apiBuildDecision: "FULL_FALLBACK" },
    actual: { status: "RUNNING" }
  });
  for (const status of [503, 429]) {
    const api = stubApi({ files: [F("docs/a.md")] });
    api.state.failStatus = status;
    installFetch(t, api.request);
    const p = await classifyGithubPullRequest(ghEvent([F("docs/a.md")]), ghArgs());
    assert.equal(p.mode, "full-fallback");
    assert.equal(dec(p, "api_build"), "FULL_FALLBACK");
  }
});

test("GitHub layer: snapshot drift, symlink tree mode and truncated tree fall back", async t => {
  reportTestContext(t, {
    initialState: { snapshotDrift: true, treeModes: ["120000", "160000"], truncatedTree: true },
    inputData: {
      cases: ["base/head snapshot drift", "symbolic-link tree entry", "submodule tree entry", "truncated tree"],
      changedPathClasses: ["documentation", "API source"]
    },
    intermediateGateResults: [],
    expected: { everyUntrustedOrIncompleteTreeFallsBack: true, mode: "full-fallback" },
    actual: { status: "RUNNING" }
  });
  const drift = stubApi({ files: [F("docs/a.md")], state: { driftAfterFirst: true } });
  installFetch(t, drift.request);
  assert.equal((await classifyGithubPullRequest(ghEvent([F("docs/a.md")]), ghArgs())).mode, "full-fallback");
  const sym = stubApi({ files: [F("packages/api/src/a.ts")], state: { treeMode: "120000" } });
  installFetch(t, sym.request);
  assert.equal((await classifyGithubPullRequest(ghEvent([F("packages/api/src/a.ts")]), ghArgs())).mode, "full-fallback");
  const sub = stubApi({ files: [F("packages/api/src/a.ts")], state: { treeMode: "160000" } });
  installFetch(t, sub.request);
  assert.equal((await classifyGithubPullRequest(ghEvent([F("packages/api/src/a.ts")]), ghArgs())).mode, "full-fallback");
  const trunc = stubApi({ files: [F("docs/a.md")], state: { treeTruncated: true } });
  installFetch(t, trunc.request);
  assert.equal((await classifyGithubPullRequest(ghEvent([F("docs/a.md")]), ghArgs())).mode, "full-fallback");
});

test("GitHub layer: advanced main delta is classified, drift during fetch falls back", async t => {
  reportTestContext(t, {
    initialState: { advancedMainSha: "synthetic immutable SHA", mergeTreeId: MERGE },
    inputData: {
      changedFiles: ["apps/vendor/src/X.tsx"],
      unrelatedMainDelta: ["docs/rn.md"],
      relevantMainDelta: ["packages/api/src/modules/dogruadres-access/service.ts"]
    },
    intermediateGateResults: [],
    expected: {
      unrelatedDeltaDoesNotRunMfa: "NOT_APPLICABLE",
      relevantDeltaRunsMfa: "RUN",
      classificationUsesFetchedMergeTree: true
    },
    actual: { status: "RUNNING" }
  });
  const newMain = "d".repeat(40);
  const deltaUnrelated = stubApi({ files: [F("apps/vendor/src/X.tsx")],
    state: { mainSha: newMain, deltaFiles: [F("docs/rn.md")] } });
  installFetch(t, deltaUnrelated.request);
  const p1 = await classifyGithubPullRequest(ghEvent([F("apps/vendor/src/X.tsx")]), ghArgs());
  assert.equal(dec(p1, "mfa_postgres"), "NOT_APPLICABLE");
  assert.equal(p1.mainSha, newMain);
  const deltaRelevant = stubApi({ files: [F("apps/vendor/src/X.tsx")],
    state: { mainSha: newMain, deltaFiles: [F("packages/api/src/modules/dogruadres-access/service.ts")] } });
  installFetch(t, deltaRelevant.request);
  const p2 = await classifyGithubPullRequest(ghEvent([F("apps/vendor/src/X.tsx")]), ghArgs());
  assert.equal(dec(p2, "mfa_postgres"), "RUN");
  assert.equal(p2.mergeTreeId, MERGE);
});

test("GitHub layer: wrong repo / missing token never calls the API", async t => {
  reportTestContext(t, {
    initialState: { expectedRepository: REPOSITORY, token: "" },
    inputData: { changedFiles: ["docs/a.md"], credentialsAvailable: false },
    intermediateGateResults: [],
    expected: { mode: "full-fallback", githubApiCalls: 0 },
    actual: { status: "RUNNING" }
  });
  const api = stubApi({ files: [F("docs/a.md")] });
  installFetch(t, api.request);
  const p = await classifyGithubPullRequest(ghEvent([F("docs/a.md")]), ghArgs({ token: "" }));
  assert.equal(p.mode, "full-fallback");
  assert.equal(api.seen.length, 0);
});

test("GitHub layer: a caller-supplied request option cannot create trusted proofs", async t => {
  reportTestContext(t, {
    initialState: { runConclusion: "failure", workflowId: FOUNDATION_WORKFLOW_ID },
    inputData: {
      suppliedRequestOption: true,
      previousProof: "api_build",
      callerAttempt: "substitute a successful run response"
    },
    intermediateGateResults: [],
    expected: { decision: "RUN", requestTransportRemainsTrusted: true },
    actual: { status: "RUNNING" }
  });
  const files = [F("packages/api/src/a.ts")];
  const base = plan(files);
  const proof = liveProofFor(base, "api_build");
  const api = stubApi({ files, state: { runConclusion: "failure" } });
  installFetch(t, api.request);
  const fakeRequest = async url => {
    if (url.includes("/actions/runs/")) return { ok: true, json: async () => ({
      id: 12345, workflow_id: FOUNDATION_WORKFLOW_ID, path: FOUNDATION_WORKFLOW_PATH,
      name: FOUNDATION_WORKFLOW_NAME, event: "pull_request", run_attempt: 2,
      status: "completed", conclusion: "success", head_sha: HEAD,
      repository: { full_name: REPOSITORY } }) };
    return api.request(url);
  };
  const p = await classifyGithubPullRequest(ghEvent(files),
    ghArgs({ workflowFingerprint: "wf1", toolchainFingerprint: "tc1", previousProofs: [proof], request: fakeRequest }));
  assert.equal(dec(p, "api_build"), "RUN");
  assert.ok(api.seen.some(u => u.includes("/actions/runs/12345")));
});

test("GitHub layer: REUSED only after run AND target-job API verification", async t => {
  reportTestContext(t, {
    initialState: { targetJob: "api_build", runStatus: "completed", runConclusion: "success" },
    inputData: {
      proofBindings: [
        "run", "attempt", "repository", "workflow", "job", "check-run",
        "head SHA", "merge tree", "fingerprints", "expiry", "relevant blobs"
      ],
      mismatchCases: 9
    },
    intermediateGateResults: [],
    expected: { fullyVerifiedProof: "REUSED", everyIdentityOrFingerprintMismatch: "RUN" },
    actual: { status: "RUNNING" }
  });
  const files = [F("packages/api/src/a.ts")];
  const base = plan(files);
  const proof = liveProofFor(base, "api_build");
  const api = stubApi({ files });
  installFetch(t, api.request);
  const args = { workflowFingerprint: "wf1", toolchainFingerprint: "tc1", previousProofs: [proof] };
  const p1 = await classifyGithubPullRequest(ghEvent(files), ghArgs(args));
  assert.equal(dec(p1, "api_build"), "REUSED");
  assert.equal(p1.jobs.api_build.proofJobId, 67890);
  assert.equal(p1.jobs.api_build.proofCheckRunId, 67890);
  assert.equal(p1.jobs.api_build.proofWorkflowId, FOUNDATION_WORKFLOW_ID);
  assert.equal(dec(p1, "mfa_postgres"), "RUN"); // no proof for it
  // Proof-field mismatches that only the planner can judge still run again.
  for (const patch of [
    { fingerprint: "0".repeat(64) }, { pr: 999 },
    { expiresAt: "2026-01-01T00:00:00Z" },
    { expiresAt: new Date(Date.now() + 30 * 86400 * 1000).toISOString() },
    { relevantBlobs: { "packages/api/src/a.ts": "d".repeat(40) } },
    { workflowFingerprint: "other" }, { toolchainFingerprint: "other" },
    { mergeTreeId: "f".repeat(40) }, { headSha: "9".repeat(40) }
  ]) {
    const mismatched = { ...proof, ...patch };
    api.state.runHeadSha = patch.headSha ?? HEAD; // verifier binds run head to proof headSha
    installFetch(t, api.request);
    const p = await classifyGithubPullRequest(ghEvent(files),
      ghArgs({ ...args, previousProofs: [mismatched] }));
    assert.equal(dec(p, "api_build"), "RUN", JSON.stringify(patch));
  }
  api.state.runHeadSha = HEAD;
});

test("GitHub layer: parent success with skipped/failed/absent/ambiguous target job never reuses", async t => {
  reportTestContext(t, {
    initialState: { proof: "synthetic valid proof", parentRun: "success" },
    inputData: {
      invalidCases: [
        "skipped target", "in-progress target", "missing target", "ambiguous target",
        "failed parent", "cancelled parent", "wrong head", "wrong attempt",
        "wrong workflow ID", "wrong workflow path", "wrong event", "wrong repository",
        "incomplete pagination"
      ],
      positiveControl: "target job found on page 2 after full pagination"
    },
    intermediateGateResults: [],
    expected: { everyInvalidCase: "RUN", onlyFullyVerifiedPositiveControl: "REUSED" },
    actual: { status: "RUNNING" }
  });
  const files = [F("packages/api/src/a.ts")];
  const base = plan(files);
  const proof = liveProofFor(base, "api_build");
  const api = stubApi({ files });
  const args = { workflowFingerprint: "wf1", toolchainFingerprint: "tc1", previousProofs: [proof] };
  const runCase = async (mutate, proofs = [proof]) => {
    mutate(api);
    installFetch(t, api.request);
    const p = await classifyGithubPullRequest(ghEvent(files),
      ghArgs({ ...args, previousProofs: proofs }));
    return dec(p, "api_build");
  };
  const baseJobs = () => [api.jobFor("Foundation static checks", 11111),
    api.jobFor(TARGET_JOB_NAME_BY_KEY.api_build, 67890)];
  const resetState = () => {
    api.state.runHeadSha = HEAD; api.state.runConclusion = "success"; api.state.runStatus = "completed";
    api.state.runAttempt = 2; api.state.runWorkflowId = FOUNDATION_WORKFLOW_ID;
    api.state.runPath = FOUNDATION_WORKFLOW_PATH; api.state.runName = FOUNDATION_WORKFLOW_NAME;
    api.state.runEvent = "pull_request"; api.state.runRepo = REPOSITORY;
    api.state.jobsTotal = null; api.state.jobs = null;
  };
  assert.equal(await runCase(a => { resetState(); a.state.jobs = [
    a.jobFor("Foundation static checks", 11111),
    a.jobFor(TARGET_JOB_NAME_BY_KEY.api_build, 67890, { status: "completed", conclusion: "skipped" })]; }), "RUN");
  resetState();
  assert.equal(await runCase(a => { a.state.jobs = [
    a.jobFor(TARGET_JOB_NAME_BY_KEY.api_build, 67890, { status: "in_progress", conclusion: null })]; }), "RUN");
  resetState();
  assert.equal(await runCase(a => { a.state.jobs = [a.jobFor("Foundation static checks", 11111)]; }), "RUN");
  resetState();
  assert.equal(await runCase(a => { a.state.jobs = [...baseJobs(),
    a.jobFor(TARGET_JOB_NAME_BY_KEY.api_build, 67891)]; }), "RUN");
  resetState();
  assert.equal(await runCase(a => { a.state.runConclusion = "failure"; }), "RUN");
  assert.equal(await runCase(a => { a.state.runConclusion = "cancelled"; }), "RUN");
  assert.equal(await runCase(a => { a.state.runStatus = "in_progress"; a.state.runConclusion = null; }), "RUN");
  assert.equal(await runCase(a => { a.state.runHeadSha = "9".repeat(40); }), "RUN");
  resetState();
  assert.equal(await runCase(() => {}, [{ ...proof, headSha: "9".repeat(40) }]), "RUN");
  assert.equal(await runCase(a => { a.state.runAttempt = 3; }), "RUN");
  assert.equal(await runCase(a => { a.state.runWorkflowId = 999; }), "RUN");
  assert.equal(await runCase(a => { a.state.runPath = ".github/workflows/other.yml"; }), "RUN");
  assert.equal(await runCase(a => { a.state.runName = "Other workflow"; }), "RUN");
  assert.equal(await runCase(a => { a.state.runEvent = "push"; }), "RUN");
  assert.equal(await runCase(a => { a.state.runRepo = "other/repository"; }), "RUN");
  resetState();
  assert.equal(await runCase(() => {}, [{ ...proof, jobId: 99999 }]), "RUN");
  assert.equal(await runCase(() => {}, [{ ...proof, checkRunId: 99999 }]), "RUN");
  assert.equal(await runCase(() => {}, [{ ...proof, workflowId: 999 }]), "RUN");
  assert.equal(await runCase(() => {}, [{ ...proof, workflowPath: ".github/workflows/other.yml" }]), "RUN");
  assert.equal(await runCase(() => {}, [{ ...proof, jobAttempt: 1 }]), "RUN");
  assert.equal(await runCase(() => {}, [{ ...proof, jobName: "Foundation static checks" }]), "RUN");
  // Full pagination finds the target job on page 2; an incomplete listing fails closed.
  resetState();
  const fillers = Array.from({ length: 100 }, (_, i) => api.jobFor("filler job " + i, 20000 + i));
  assert.equal(await runCase(a => { a.state.jobs = [...fillers, a.jobFor(TARGET_JOB_NAME_BY_KEY.api_build, 67890)]; }), "REUSED");
  assert.equal(await runCase(a => { a.state.jobsTotal = 150; }), "RUN");
  assert.equal(await runCase(a => { a.state.jobs = baseJobs(); a.state.jobsTotal = 150; }), "RUN");
  resetState();
});

test("proof producer builds an API-bound candidate that the consumer revalidates to REUSED", async t => {
  reportTestContext(t, {
    initialState: { runId: "12345", attempt: "2", jobKey: "api_build", workflowId: FOUNDATION_WORKFLOW_ID },
    inputData: {
      lifecycle: ["job in progress: candidate", "job completed successfully: consumer validation"],
      tamperingCases: ["fingerprint", "job ID"]
    },
    intermediateGateResults: [],
    expected: { candidateBoundToActualRunAndJob: true, validConsumerDecision: "REUSED", tamperedProofDecision: "RUN" },
    actual: { status: "RUNNING" }
  });
  const files = [F("packages/api/src/a.ts")];
  const api = stubApi({ files });
  const args = { event: ghEvent(files), jobKey: "api_build", token: "synthetic-token", runId: "12345", attempt: "2" };
  // Producer runs inside the still-running job: candidate claims are emitted
  // from real run/job identity; completion is revalidated by the consumer.
  api.state.jobs = [api.jobFor("Foundation static checks", 11111),
    api.jobFor(TARGET_JOB_NAME_BY_KEY.api_build, 67890, { status: "in_progress", conclusion: null })];
  installFetch(t, api.request);
  const candidate = await buildProofCandidate(args);
  assert.ok(candidate, "candidate emitted");
  assert.equal(candidate.jobId, 67890);
  assert.equal(candidate.checkRunId, 67890);
  assert.equal(candidate.headSha, HEAD);
  assert.equal(candidate.baseSha, BASE);
  assert.equal(candidate.mainSha, MAIN);
  assert.equal(candidate.mergeTreeId, MERGE);
  assert.equal(candidate.workflowId, FOUNDATION_WORKFLOW_ID);
  assert.match(candidate.fingerprint, /^[a-f0-9]{64}$/);
  // By consumption time the job completed successfully: consumer revalidates.
  api.state.jobs = [api.jobFor("Foundation static checks", 11111),
    api.jobFor(TARGET_JOB_NAME_BY_KEY.api_build, 67890)];
  installFetch(t, api.request);
  const reused = await classifyGithubPullRequest(ghEvent(files), ghArgs({
    workflowFingerprint: candidate.workflowFingerprint,
    toolchainFingerprint: candidate.toolchainFingerprint, previousProofs: [candidate] }));
  assert.equal(dec(reused, "api_build"), "REUSED");
  // A tampered retrieved artifact never reuses.
  const tampered = { ...candidate, fingerprint: "0".repeat(64) };
  const p2 = await classifyGithubPullRequest(ghEvent(files), ghArgs({
    workflowFingerprint: candidate.workflowFingerprint,
    toolchainFingerprint: candidate.toolchainFingerprint, previousProofs: [tampered] }));
  assert.equal(dec(p2, "api_build"), "RUN");
  const forgedJob = { ...candidate, jobId: 99999 };
  const p3 = await classifyGithubPullRequest(ghEvent(files), ghArgs({
    workflowFingerprint: candidate.workflowFingerprint,
    toolchainFingerprint: candidate.toolchainFingerprint, previousProofs: [forgedJob] }));
  assert.equal(dec(p3, "api_build"), "RUN");
});

test("proof producer fails closed for skipped/failed/wrong-workflow/ambiguous jobs", async t => {
  reportTestContext(t, {
    initialState: { jobKey: "api_build", workflowId: FOUNDATION_WORKFLOW_ID },
    inputData: {
      invalidCases: [
        "skipped", "failed", "wrong workflow", "ambiguous jobs",
        "missing target", "incomplete pagination", "wrong head SHA"
      ]
    },
    intermediateGateResults: [],
    expected: { candidate: null, eachInvalidProducerStateFailsClosed: true },
    actual: { status: "RUNNING" }
  });
  const files = [F("packages/api/src/a.ts")];
  const api = stubApi({ files });
  const args = { event: ghEvent(files), jobKey: "api_build", token: "synthetic-token", runId: "12345", attempt: "2" };
  const produce = async mutate => {
    api.state.jobs = null; api.state.runWorkflowId = FOUNDATION_WORKFLOW_ID;
    api.state.runStatus = "completed"; api.state.runConclusion = "success";
    mutate(api);
    installFetch(t, api.request);
    return buildProofCandidate(args);
  };
  const base = () => [api.jobFor("Foundation static checks", 11111),
    api.jobFor(TARGET_JOB_NAME_BY_KEY.api_build, 67890)];
  assert.equal(await produce(a => { a.state.jobs = [
    api.jobFor(TARGET_JOB_NAME_BY_KEY.api_build, 67890, { status: "completed", conclusion: "skipped" })]; }), null);
  assert.equal(await produce(a => { a.state.jobs = [
    api.jobFor(TARGET_JOB_NAME_BY_KEY.api_build, 67890, { status: "completed", conclusion: "failure" })]; }), null);
  assert.equal(await produce(a => { a.state.runWorkflowId = 999; a.state.jobs = base(); }), null);
  assert.equal(await produce(a => { a.state.jobs = [...base(), api.jobFor(TARGET_JOB_NAME_BY_KEY.api_build, 67891)]; }), null);
  assert.equal(await produce(a => { a.state.jobs = [api.jobFor("Foundation static checks", 11111)]; }), null);
  assert.equal(await produce(a => { a.state.jobsTotal = 150; a.state.jobs = base(); }), null);
  assert.equal(await produce(a => { a.state.jobs = base(); a.state.runHeadSha = "9".repeat(40); }), null);
  api.state.jobs = null; api.state.jobsTotal = null; api.state.runHeadSha = HEAD;
});

test("Foundation static proof reuses only after the same run's producer graph and critical steps pass", async t => {
  reportTestContext(t, {
    initialState: { suite: "CI impact planner", evaluator: "synthetic GitHub Actions proof verification", externalServices: false },
    inputData: {
      scenario: "Foundation static proof requires exact workflow revision plus successful plan, quality, build, test and coverage producers",
      run: { id: 12345, attempt: 2, head: HEAD },
      requiredProducerSuites: 11
    },
    intermediateGateResults: [
      { gate: "aggregate-guard", expected: "success", actual: "success", status: "PASS" },
      { gate: "all-11-test-suites", expected: "success", actual: "success", status: "PASS" },
      { gate: "coverage-completeness", expected: "success", actual: "success", status: "PASS" }
    ],
    expected: { completeProducerEvidenceMayReuse: true, changedWorkflowMustRun: true },
    actual: { status: "RUNNING" }
  });
  const files = [F("packages/api/src/a.ts")];
  const base = plan(files);
  assert.ok(REUSABLE_JOB_KEYS.includes("foundation_static"));
  assert.equal(dec(base, "foundation_static"), "RUN");

  const api = stubApi({ files });
  api.state.jobs = foundationStaticProducerJobs(api);
  installFetch(t, api.request);
  const proof = await buildProofCandidate({
    event: ghEvent(files), jobKey: "foundation_static",
    token: "synthetic-token", runId: "12345", attempt: "2"
  });
  assert.ok(proof, "complete same-run producer evidence should mint a candidate");

  // Fingerprint the exact protected workflow and every file in both critical
  // execution trees. This independently asserts that a runner/helper revision
  // changes the proof identity, not merely the aggregate workflow identity.
  const { createHash } = await import("node:crypto");
  const digest = value => createHash("sha256")
    .update(typeof value === "string" ? value : JSON.stringify(value)).digest("hex");
  const root = fileURLToPath(new URL("../../", import.meta.url));
  const treeFiles = directory => {
    const files = [];
    const visit = current => {
      for (const entry of readdirSync(join(root, current), { withFileTypes: true })) {
        const relativePath = current + "/" + entry.name;
        assert.equal(entry.isSymbolicLink(), false, "trusted proof inputs must not contain symlinks");
        if (entry.isDirectory()) visit(relativePath);
        else {
          assert.equal(entry.isFile(), true, "trusted proof inputs must be regular files");
          files.push(relativePath);
        }
      }
    };
    visit(directory);
    return files;
  };
  const trustedConfigFiles = [];
  const configBasename = /^(?:package\.json|bun\.lock(?:b)?|package-lock\.json|npm-shrinkwrap\.json|pnpm-lock\.yaml|yarn\.lock|\.npmrc|\.yarnrc(?:\.yml)?|codecov\.ya?ml|tsconfig(?:\.[^.]+)?\.json|jest\.config\.[^.]+|vitest\.config\.[^.]+|bunfig\.toml)$/i;
  const ignoredConfigDirectories = new Set([
    ".git", "node_modules", ".next", ".turbo", ".cache", "coverage",
    "dist", "build", "out", ".temporary", "tmp"
  ]);
  const discoverConfigs = current => {
    for (const entry of readdirSync(join(root, current), { withFileTypes: true })) {
      const relativePath = current + "/" + entry.name;
      assert.equal(
        entry.isSymbolicLink() && configBasename.test(entry.name),
        false,
        "trusted proof config must not be a symlink"
      );
      if (entry.isDirectory()) {
        if (!ignoredConfigDirectories.has(entry.name)) discoverConfigs(relativePath);
      } else if (entry.isFile() && configBasename.test(entry.name)) {
        trustedConfigFiles.push(relativePath);
      }
    }
  };
  for (const directory of ["apps", "packages", "quality", ".github/actions"]) {
    discoverConfigs(directory);
  }
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    if (entry.isFile() && configBasename.test(entry.name)) trustedConfigFiles.push(entry.name);
  }
  const trustedPaths = [...new Set([
    FOUNDATION_WORKFLOW_PATH,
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
    "tsconfig.json",
    ...trustedConfigFiles,
    ...treeFiles("quality/ci"),
    ...treeFiles("quality/testing"),
    ...treeFiles(".github/actions/setup-foundation-test-runtime")
  ])].sort();
  const trustedFiles = trustedPaths.map(path => ({
    path,
    sha256: createHash("sha256").update(readFileSync(join(root, path))).digest("hex")
  }));
  assert.equal(proof.workflowFingerprint, digest({
    contract: "foundation-static-proof-v5",
    trustedFiles
  }));

  installFetch(t, api.request);
  const reused = await classifyGithubPullRequest(ghEvent(files), ghArgs({
    workflowFingerprint: proof.workflowFingerprint,
    toolchainFingerprint: proof.toolchainFingerprint,
    previousProofs: [proof]
  }));
  assert.equal(dec(reused, "foundation_static"), "REUSED");

  // Consumer-side revalidation is independent of the producer artifact.
  // Even a previously valid candidate cannot authorize reuse when the same
  // run/attempt API evidence later lacks a producer or reports a skipped step.
  const missingProducerProof = foundationStaticProducerJobs(api)
    .filter(job => job.name !== "Foundation tests — API domain unit tests — partition 1 of 4");
  api.state.jobs = missingProducerProof;
  installFetch(t, api.request);
  const consumerRejectsMissingProducer = await classifyGithubPullRequest(ghEvent(files), ghArgs({
    workflowFingerprint: proof.workflowFingerprint,
    toolchainFingerprint: proof.toolchainFingerprint,
    previousProofs: [proof]
  }));
  assert.equal(dec(consumerRejectsMissingProducer, "foundation_static"), "RUN");

  const skippedCoverageProof = foundationStaticProducerJobs(api);
  skippedCoverageProof.find(job => job.name === "Foundation exact-SHA coverage aggregation")
    .steps.find(step => step.name === "Verify coverage completeness for changed production files")
    .conclusion = "skipped";
  api.state.jobs = skippedCoverageProof;
  installFetch(t, api.request);
  const consumerRejectsSkippedCoverage = await classifyGithubPullRequest(ghEvent(files), ghArgs({
    workflowFingerprint: proof.workflowFingerprint,
    toolchainFingerprint: proof.toolchainFingerprint,
    previousProofs: [proof]
  }));
  assert.equal(dec(consumerRejectsSkippedCoverage, "foundation_static"), "RUN");

  api.state.jobs = foundationStaticProducerJobs(api);
  const staleBase = { ...proof, baseSha: "f".repeat(40) };
  installFetch(t, api.request);
  const rejected = await classifyGithubPullRequest(ghEvent(files), ghArgs({
    workflowFingerprint: proof.workflowFingerprint,
    toolchainFingerprint: proof.toolchainFingerprint,
    previousProofs: [staleBase]
  }));
  assert.equal(dec(rejected, "foundation_static"), "RUN");
});

test("Foundation static proof fails closed for workflow edits, missing producers and skipped critical steps", async t => {
  reportTestContext(t, {
    initialState: { suite: "CI impact planner", evaluator: "adversarial GitHub Actions proof verifier", externalServices: false },
    inputData: {
      mutations: [
        "PR workflow YAML modified",
        "protected main workflow YAML advanced",
        "Foundation coverage producer absent",
        "one API test matrix job absent",
        "coverage-completeness step skipped",
        "test command step skipped",
        "different producer attempt"
      ]
    },
    intermediateGateResults: [],
    expected: { everyMutationReturnsNoProofAndNeverReuses: true },
    actual: { status: "RUNNING" }
  });
  const files = [F("packages/api/src/a.ts")];
  const validApi = stubApi({ files });
  validApi.state.jobs = foundationStaticProducerJobs(validApi);
  installFetch(t, validApi.request);
  const validProof = await buildProofCandidate({
    event: ghEvent(files), jobKey: "foundation_static",
    token: "synthetic-token", runId: "12345", attempt: "2"
  });
  assert.ok(validProof);

  // A PR change to the workflow path blocks both producer minting and consumer reuse.
  const workflowFile = F(FOUNDATION_WORKFLOW_PATH);
  const workflowEditApi = stubApi({ files: [workflowFile] });
  workflowEditApi.state.jobs = foundationStaticProducerJobs(workflowEditApi);
  installFetch(t, workflowEditApi.request);
  assert.equal(await buildProofCandidate({
    event: ghEvent([workflowFile]), jobKey: "foundation_static",
    token: "synthetic-token", runId: "12345", attempt: "2"
  }), null);
  installFetch(t, workflowEditApi.request);
  const workflowEditPlan = await classifyGithubPullRequest(ghEvent([workflowFile]), ghArgs({
    workflowFingerprint: validProof.workflowFingerprint,
    toolchainFingerprint: validProof.toolchainFingerprint,
    previousProofs: [validProof]
  }));
  assert.notEqual(dec(workflowEditPlan, "foundation_static"), "REUSED");

  // PR-controlled dispatchers, runners, reporters and coverage verifiers are
  // part of the evidence boundary. Changing any file in either trusted tree
  // must invalidate both proof creation and proof consumption.
  for (const changedPath of [
    "quality/ci/run-foundation-static-suites.sh",
    "quality/ci/coverage-completeness.mjs",
    "quality/ci/coverage-source-matrix.mjs",
    "quality/testing/runner.mjs",
    "quality/testing/diagnostic-collector.mjs",
    "quality/testing/new-noop-runner.mjs",
    ".github/actions/setup-foundation-test-runtime/action.yml",
    "bun.lock",
    "package.json",
    "packages/api/package.json",
    "packages/api/jest.config.js",
    "packages/api/tsconfig.json",
    "apps/storefront/tsconfig.json",
    "apps/admin/tsconfig.app.json",
    "apps/vendor/tsconfig.app.json",
    "codecov.yml",
    "packages/new-workspace/package.json",
    "apps/new-app/tsconfig.build.json",
    "quality/new-check/jest.config.cjs",
    ".npmrc",
    "bunfig.toml"
  ]) {
    const changedFile = F(changedPath);
    const changedApi = stubApi({ files: [changedFile] });
    changedApi.state.jobs = foundationStaticProducerJobs(changedApi);
    installFetch(t, changedApi.request);
    assert.equal(await buildProofCandidate({
      event: ghEvent([changedFile]), jobKey: "foundation_static",
      token: "synthetic-token", runId: "12345", attempt: "2"
    }), null, changedPath + " must not mint reusable proof");
    installFetch(t, changedApi.request);
    const changedPlan = await classifyGithubPullRequest(ghEvent([changedFile]), ghArgs({
      workflowFingerprint: validProof.workflowFingerprint,
      toolchainFingerprint: validProof.toolchainFingerprint,
      previousProofs: [validProof]
    }));
    assert.notEqual(dec(changedPlan, "foundation_static"), "REUSED",
      changedPath + " must force a fresh Foundation run");
  }

  // New configuration files are also protected even when no path existed in
  // the explicit current workspace manifest. This prevents a later PR from
  // reusing proofs minted before a new package/config entered main.
  for (const changedPath of [
    "packages/new-workspace/package.json",
    "apps/new-app/tsconfig.build.json",
    "quality/new-check/jest.config.cjs",
    "bunfig.toml"
  ]) {
    const changedFile = F(changedPath);
    const changedConfigApi = stubApi({ files: [changedFile] });
    changedConfigApi.state.jobs = foundationStaticProducerJobs(changedConfigApi);
    installFetch(t, changedConfigApi.request);
    assert.equal(await buildProofCandidate({
      event: ghEvent([changedFile]), jobKey: "foundation_static",
      token: "synthetic-token", runId: "12345", attempt: "2"
    }), null, changedPath + " must not mint reusable proof");
    installFetch(t, changedConfigApi.request);
    const changedConfigPlan = await classifyGithubPullRequest(
      ghEvent([changedFile]),
      ghArgs({
        workflowFingerprint: validProof.workflowFingerprint,
        toolchainFingerprint: validProof.toolchainFingerprint,
        previousProofs: [validProof]
      })
    );
    assert.notEqual(dec(changedConfigPlan, "foundation_static"), "REUSED");
  }

  // The same rule applies when trusted main advances after the PR base.
  const trustedRunnerDelta = F("quality/testing/runner.mjs");
  const runnerMainApi = stubApi({
    files,
    state: { mainSha: "d".repeat(40), deltaFiles: [trustedRunnerDelta] }
  });
  runnerMainApi.state.jobs = foundationStaticProducerJobs(runnerMainApi);
  installFetch(t, runnerMainApi.request);
  const runnerMainPlan = await classifyGithubPullRequest(ghEvent(files), ghArgs({
    workflowFingerprint: validProof.workflowFingerprint,
    toolchainFingerprint: validProof.toolchainFingerprint,
    previousProofs: [validProof]
  }));
  assert.notEqual(dec(runnerMainPlan, "foundation_static"), "REUSED");

  // New dependency/runtime configuration appearing on main also invalidates
  // pre-existing static proof fingerprints, even after the file becomes part
  // of the current protected base tree.
  const newConfigMainApi = stubApi({
    files,
    state: {
      mainSha: "d".repeat(40),
      deltaFiles: [F("packages/new-workspace/package.json")]
    }
  });
  newConfigMainApi.state.jobs = foundationStaticProducerJobs(newConfigMainApi);
  installFetch(t, newConfigMainApi.request);
  const newConfigMainPlan = await classifyGithubPullRequest(ghEvent(files), ghArgs({
    workflowFingerprint: validProof.workflowFingerprint,
    toolchainFingerprint: validProof.toolchainFingerprint,
    previousProofs: [validProof]
  }));
  assert.notEqual(dec(newConfigMainPlan, "foundation_static"), "REUSED");

  // Renames out of a protected tree still invalidate the old proof.
  const renamedRunner = F("quality/testing/moved-runner.mjs", "renamed", {
    previous_filename: "quality/testing/runner.mjs"
  });
  const renameApi = stubApi({ files: [renamedRunner] });
  renameApi.state.jobs = foundationStaticProducerJobs(renameApi);
  installFetch(t, renameApi.request);
  assert.equal(await buildProofCandidate({
    event: ghEvent([renamedRunner]), jobKey: "foundation_static",
    token: "synthetic-token", runId: "12345", attempt: "2"
  }), null);

  // A changed workflow in the protected-base -> live-main delta is equally untrusted.
  const advancedMain = "d".repeat(40);
  const mainWorkflowApi = stubApi({ files, state: { mainSha: advancedMain, deltaFiles: [workflowFile] } });
  mainWorkflowApi.state.jobs = foundationStaticProducerJobs(mainWorkflowApi);
  installFetch(t, mainWorkflowApi.request);
  const mainWorkflowPlan = await classifyGithubPullRequest(ghEvent(files), ghArgs({
    workflowFingerprint: validProof.workflowFingerprint,
    toolchainFingerprint: validProof.toolchainFingerprint,
    previousProofs: [validProof]
  }));
  assert.notEqual(dec(mainWorkflowPlan, "foundation_static"), "REUSED");

  // A missing producer job must not be hidden by a successful aggregate job.
  const missingCoverageApi = stubApi({ files });
  missingCoverageApi.state.jobs = foundationStaticProducerJobs(missingCoverageApi)
    .filter(job => job.name !== "Foundation exact-SHA coverage aggregation");
  installFetch(t, missingCoverageApi.request);
  assert.equal(await buildProofCandidate({
    event: ghEvent(files), jobKey: "foundation_static",
    token: "synthetic-token", runId: "12345", attempt: "2"
  }), null);

  // Removing one of the 11 exact matrix jobs fails closed.
  const missingSuiteApi = stubApi({ files });
  missingSuiteApi.state.jobs = foundationStaticProducerJobs(missingSuiteApi)
    .filter(job => job.name !== "Foundation tests — API TypeScript type validation");
  installFetch(t, missingSuiteApi.request);
  assert.equal(await buildProofCandidate({
    event: ghEvent(files), jobKey: "foundation_static",
    token: "synthetic-token", runId: "12345", attempt: "2"
  }), null);

  // A coverage job that is green but skipped its decisive coverage step is not evidence.
  const skippedCoverageApi = stubApi({ files });
  skippedCoverageApi.state.jobs = foundationStaticProducerJobs(skippedCoverageApi);
  const coverage = skippedCoverageApi.state.jobs.find(job =>
    job.name === "Foundation exact-SHA coverage aggregation");
  coverage.steps.find(step =>
    step.name === "Verify coverage completeness for changed production files").conclusion = "skipped";
  installFetch(t, skippedCoverageApi.request);
  assert.equal(await buildProofCandidate({
    event: ghEvent(files), jobKey: "foundation_static",
    token: "synthetic-token", runId: "12345", attempt: "2"
  }), null);

  // A green test job with a skipped test command is still not evidence.
  const skippedTestApi = stubApi({ files });
  skippedTestApi.state.jobs = foundationStaticProducerJobs(skippedTestApi);
  const testJob = skippedTestApi.state.jobs.find(job =>
    job.name === "Foundation tests — API domain unit tests — partition 1 of 4");
  testJob.steps.find(step => step.name.startsWith("Run ")).conclusion = "skipped";
  installFetch(t, skippedTestApi.request);
  assert.equal(await buildProofCandidate({
    event: ghEvent(files), jobKey: "foundation_static",
    token: "synthetic-token", runId: "12345", attempt: "2"
  }), null);

  // Even otherwise successful evidence from a different attempt is rejected.
  const wrongAttemptApi = stubApi({ files });
  wrongAttemptApi.state.jobs = foundationStaticProducerJobs(wrongAttemptApi);
  wrongAttemptApi.state.jobs.find(job =>
    job.name === "Foundation tests — API domain unit tests — partition 1 of 4").run_attempt = 1;
  installFetch(t, wrongAttemptApi.request);
  assert.equal(await buildProofCandidate({
    event: ghEvent(files), jobKey: "foundation_static",
    token: "synthetic-token", runId: "12345", attempt: "2"
  }), null);

  // A renamed workflow file must still be recognized through previous_filename.
  const renamedWorkflow = F("docs/renamed-workflow.md", "renamed", {
    previous_filename: FOUNDATION_WORKFLOW_PATH
  });
  const renamedApi = stubApi({ files: [renamedWorkflow] });
  renamedApi.state.jobs = foundationStaticProducerJobs(renamedApi);
  installFetch(t, renamedApi.request);
  const renamedPlan = await classifyGithubPullRequest(ghEvent([renamedWorkflow]), ghArgs({
    workflowFingerprint: validProof.workflowFingerprint,
    toolchainFingerprint: validProof.toolchainFingerprint,
    previousProofs: [validProof]
  }));
  assert.notEqual(dec(renamedPlan, "foundation_static"), "REUSED");
});
test("foundation workflow wires proof retrieval and per-job proof emission", async () => {
  const { readFileSync } = await import("node:fs");
  const wf = readFileSync(new URL("../../.github/workflows/identity-organization-foundation.yml", import.meta.url), "utf8");
  assert.ok(wf.includes("Retrieve reusable CI proof candidates"));
  assert.ok(wf.includes('--proofs="$RUNNER_TEMP/ci-impact-proofs.json"'));
  assert.ok(wf.includes('startswith(strenv("PROOF_ARTIFACT_PREFIX"))'));
  assert.ok(wf.includes("ci-impact-proof-${{ github.event.pull_request.number }}-${{ github.event.pull_request.head.sha }}-foundation_static-"));
  const proofPrefix = "ci-impact-proof-${{ github.event.pull_request.number }}-${{ github.event.pull_request.head.sha }}-";
  for (const k of ["api_build", "codeql_js_ts", "r1_windows", "mfa_postgres"]) {
    assert.ok(wf.includes(`--emit-proof=${k}`), k + " producer");
    assert.ok(wf.includes(proofPrefix + k + "-"), k + " artifact");
  }
  assert.ok(wf.includes("--emit-proof=foundation_static"), "Foundation composite proof producer");
  const staticStart = wf.indexOf("  static:\n");
  const staticEnd = wf.indexOf("\n  build:\n", staticStart);
  assert.ok(staticStart >= 0 && staticEnd > staticStart, "Foundation aggregate job must be present");
  const staticBlock = wf.slice(staticStart, staticEnd);
  assert.ok(staticBlock.includes("needs: [static-plan, static-quality-contracts, static-app-build, static-test-suites, static-coverage]"),
    "aggregate must depend on plan, quality, build, all suites and coverage");
  assert.ok(staticBlock.includes("Require all applicable Foundation test suites and coverage reports"),
    "the aggregate success gate must remain mandatory");
  const emitStart = wf.indexOf("- name: Emit reusable Foundation static proof");
  const uploadStart = wf.indexOf("- name: Upload reusable Foundation static proof", emitStart);
  assert.ok(emitStart >= 0 && uploadStart > emitStart, "Foundation proof emitter/upload pair must exist");
  const emitterBlock = wf.slice(emitStart, uploadStart);
  assert.ok(emitterBlock.includes("needs['static-plan'].outputs.decision_foundation_static != 'REUSED'"),
    "a run that reused prior proof must never mint another proof from skipped producers");
  assert.ok(!wf.includes("--emit-proof=b22_browser"),
    "aggregate B22 job must never emit a reusable proof");
  assert.ok(wf.includes("actions: read"));
  assert.ok(wf.includes("decision_foundation_static != 'REUSED'"));
  assert.ok(wf.includes("coverage-reuse-bundle"));
  assert.ok(wf.includes("Download exact-SHA Foundation coverage reports"));
  assert.ok(wf.includes("Download raw exact-SHA LCOV bundle from the prior proof run"));
  assert.ok(wf.includes("da-foundation-lcov-reuse-${{ github.sha }}"));
  assert.ok(wf.includes("path: coverage-reuse-bundle"));
  assert.ok(wf.includes("run-id: ${{ needs['static-plan'].outputs.foundation_static_proof_run_id || github.run_id }}"));
  for (const path of [".github/workflows/architecture-and-code-quality.yml", ".github/workflows/security-deep-audit.yml", ".github/workflows/ci-workflow-and-secret-hygiene.yml", ".github/workflows/mutation-and-load-testing.yml"]) {
    const external = readFileSync(new URL("../../" + path, import.meta.url), "utf8");
    assert.ok(external.includes("types: [opened, synchronize, reopened]"), path + " must not rerun on Ready");
    assert.ok(!external.includes("types: [opened, synchronize, reopened, ready_for_review]"), path + " still has a Ready retrigger");
  }
  assert.ok(wf.includes("types: [opened, synchronize, reopened, ready_for_review]"), "Foundation keeps the deferred Ready producer");
});

test("REUSED is disabled: draft aggregate success with skipped producers never reuses", async t => {
  const files = [F("packages/api/src/a.ts")];
  const base = plan(files);
  assert.equal(Object.hasOwn(TARGET_JOB_NAME_BY_KEY, "b22_browser"), false);
  assert.ok(REUSABLE_JOB_KEYS.includes("api_build"));
  assert.equal(REUSABLE_JOB_KEYS.includes("b22_browser"), false);
  // Even a perfectly shaped old-style aggregate proof cannot mint or reuse,
  // regardless of which "target job" it names.
  const aggregateName = "B22 browser acceptance and document scanner — Chrome and ClamAV";
  // Identity fully bound to the stub (run 12345 / PR 757 / attempt 1): only
  // the b22 disablement - not identity mismatch - can explain rejection.
  const oldStyle = { job: "b22_browser", pr: 757, repository: REPOSITORY, runId: "12345", attempt: 1,
    workflowId: FOUNDATION_WORKFLOW_ID, workflowPath: FOUNDATION_WORKFLOW_PATH, event: "pull_request",
    headSha: HEAD, mergeTreeId: MERGE, jobId: 152757072389, jobName: aggregateName,
    jobRunId: "12345", jobAttempt: 1, checkRunId: 152757072389,
    conclusion: "success", status: "completed",
    expiresAt: new Date(Date.now() + 24 * 3600 * 1000).toISOString(),
    relevantBlobs: { "packages/api/src/a.ts": BLOB },
    fingerprint: base.jobs.b22_browser.fingerprint, workflowFingerprint: "wf1", toolchainFingerprint: "tc1" };
  const api = stubApi({ files });
  const aggregateJob = name => api.jobFor(name, name === aggregateName ? 152757072389 : 152756184883,
    name === aggregateName ? {} : { status: "completed", conclusion: "skipped" });
  api.state.jobs = [
    api.jobFor("Foundation static checks", 11111),
    aggregateJob("Chrome Core — Store, Buyer, Seller & Document Scanner"),
    aggregateJob(aggregateName)];
  api.state.runAttempt = 1;
  installFetch(t, api.request);
  const p1 = await classifyGithubPullRequest(ghEvent(files), ghArgs({
    workflowFingerprint: "wf1", toolchainFingerprint: "tc1", previousProofs: [oldStyle] }));
  assert.equal(dec(p1, "b22_browser"), "RUN");
  // Producer itself refuses b22_browser outright.
  const candidate = await buildProofCandidate({ event: ghEvent(files), jobKey: "b22_browser",
    token: "synthetic-token", runId: "12345", attempt: "1" });
  assert.equal(candidate, null);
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



test("test source paths and test headings use behavior names, not internal task labels", () => {
  // Construct the forbidden internal label without embedding it in this test.
  const internalTaskLabel = String.fromCharCode(66, 50, 50);
  const tracked = execFileSync("git", ["ls-files", "-z"], { encoding: "utf8" })
    .split(String.fromCharCode(0)).filter(Boolean);
  const isTestSource = (path) =>
    path.includes("/__tests__/") ||
    path.includes("/integration-tests/") ||
    /\.(?:test|spec)\.[cm]?[jt]sx?$/i.test(path) ||
    /(?:^|\/)test_[^/]+\.py$/i.test(path);
  const testPaths = tracked.filter(isTestSource);
  const pathViolations = testPaths.filter((path) =>
    path.toLowerCase().includes(internalTaskLabel.toLowerCase())
  );
  assert.deepEqual(pathViolations, [], "test file paths must not contain internal task labels");

  const titleViolations = [];
  const titleToken = new RegExp("\\b" + internalTaskLabel + "(?:-\\d+)?\\b", "i");
  for (const path of testPaths.filter((item) => /\.(?:[cm]?[jt]sx?)$/i.test(item))) {
    const lines = readFileSync(path, "utf8").split(/\r?\n/);
    for (let index = 0; index < lines.length; index++) {
      const line = lines[index];
      if (!/^\s*(?:describe|test|it)(?:\.[\w$]+)*\s*\(/.test(line)) continue;
      const direct = line.match(/^\s*(?:describe|test|it)(?:\.[\w$]+)*\s*\(\s*(["'])([^"'\r\n]*)\1/);
      const parameterized = line.match(/^\s*(?:describe|test|it)\.each\([^)]*\)\s*\(\s*(["'])([^"'\r\n]*)\1/);
      const title = direct?.[2] ?? parameterized?.[2];
      if (title && titleToken.test(title)) {
        titleViolations.push(path + ":" + (index + 1) + " " + title);
      }
    }
  }
  // Python/pytest uses function and Test* class names instead of title strings.
  for (const path of testPaths.filter((item) => item.toLowerCase().endsWith(".py"))) {
    const lines = readFileSync(path, "utf8").split(/\r?\n/);
    for (let index = 0; index < lines.length; index++) {
      const line = lines[index];
      const definition = line.match(/^\s*(?:async\s+)?def\s+([A-Za-z_]\w*)\s*\(/);
      const testClass = line.match(/^\s*class\s+(Test[A-Za-z_]\w*)\b/);
      const name = definition && /^test_/.test(definition[1]) ? definition[1] : testClass?.[1];
      if (name && titleToken.test(name)) {
        titleViolations.push(path + ":" + (index + 1) + " " + name);
      }
    }
  }
  assert.deepEqual(titleViolations, [], "test headings must not contain internal task labels");
});

test("API compilation remains independent when static contract checks fail", () => {
  const workflow = readFileSync(new URL("../../.github/workflows/identity-organization-foundation.yml", import.meta.url), "utf8");
  const lines = workflow.split("\n");
  const start = lines.indexOf("  build:");
  assert.ok(start >= 0, "API build job must exist");
  const next = lines.findIndex((line, index) => index > start && /^  [a-z0-9_-]+:$/.test(line));
  const block = lines.slice(start, next < 0 ? lines.length : next).join("\n");
  assert.match(block, /needs: static/);
  assert.match(block, /if: \$\{\{ always\(\) && !cancelled\(\) && github\.event_name != 'workflow_dispatch' \}\}/);
  const stepBlock = (name) => {
    const at = block.indexOf("name: " + name);
    assert.ok(at >= 0, "Missing API build step: " + name);
    const nextStep = block.indexOf("\n      - name:", at + 1);
    return block.slice(at, nextStep < 0 ? block.length : nextStep);
  };
  for (const name of [
    "Checkout PR merge ref",
    "Setup Node",
    "Setup Bun",
    "Install locked dependencies",
    "Build API backend under test configuration",
    "Type-check Storefront production imports after API route generation",
  ]) {
    assert.ok(
      stepBlock(name).includes("if: ${{ needs.static.result != 'success' || needs.static.outputs.decision_api_build == 'RUN' || needs.static.outputs.decision_api_build == 'FULL_FALLBACK' }}"),
      "Static planner failure must force the API verification step: " + name
    );
  }
  assert.ok(
    stepBlock("Emit reusable CI proof (api_build)").includes("if: ${{ success() && github.event_name == 'pull_request' && needs.static.result == 'success' && (needs.static.outputs.decision_api_build == 'RUN' || needs.static.outputs.decision_api_build == 'FULL_FALLBACK') }}"),
    "A failed planner may trigger a conservative build, but must never mint reusable proof"
  );
});

test("browser build artifacts are still produced when the separate static quality contract fails", (t) => {
  const workflow = readFileSync(new URL("../../.github/workflows/identity-organization-foundation.yml", import.meta.url), "utf8");
  const buildJob = workflowJobBlock(workflow, "static-app-build");
  const qualityJob = workflowJobBlock(workflow, "static-quality-contracts");

  reportTestContext(t, {
    initialState:{workflow:"identity-organization-foundation.yml",independentJobs:["static-app-build","static-quality-contracts"]},
    inputData:{failureScenario:"static-quality-contracts fails while static-plan succeeds and application_tests=true"},
    intermediateGateResults:[],
    expected:{appBuildStillEligible:true,dashboardArtifactRequired:true,reviewPreflightRemainsInQualityJob:true},
    actual:{
      appBuildStillEligible:buildJob.includes("needs: static-plan") &&
        !buildJob.includes("static-quality-contracts") &&
        buildJob.includes("outputs.application_tests == 'true'"),
      dashboardArtifactRequired:buildJob.includes("name: Preserve exact-SHA Admin and Vendor dashboard assets"),
      reviewPreflightRemainsInQualityJob:qualityJob.includes("name: Upload canonical PR review preflight evidence")
    }
  });

  assert.ok(buildJob, "Foundation application build job must exist independently");
  assert.ok(buildJob.includes("needs: static-plan"));
  assert.ok(buildJob.includes("outputs.application_tests == 'true'"));
  assert.ok(!buildJob.includes("static-quality-contracts"),
    "application builds must not wait on or be skipped by a failed static-quality-contract job");
  assert.ok(buildJob.includes("name: Admin dashboard TypeScript and Vite build"));
  assert.ok(buildJob.includes("name: Vendor dashboard TypeScript and Vite build"));
  assert.ok(buildJob.includes("name: Preserve exact-SHA Admin and Vendor dashboard assets"));
  assert.ok(buildJob.includes("name: Upload application build diagnostics"));
  assert.ok(qualityJob, "Foundation quality-contract job must remain separate");
  assert.ok(qualityJob.includes("name: Upload canonical PR review preflight evidence"),
    "canonical PR preflight evidence belongs to the quality-contract job");
});
