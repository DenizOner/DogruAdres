# DoğruAdres GitHub-First Quality, Architecture & Security Tooling

This directory and its companion workflows under `.github/workflows/` implement the approved GitHub-first quality automation (Refs #716, #722–#729) under the zero-cost policy (`GÜV-ÜCRETSİZ-001`, Discussion #571) and minimal local resource usage (#229).

## Execution Classes

- **Class A (Fast PR checks):** `Gitleaks` OSS CLI scans the PR commit diff (`ci-workflow-and-secret-hygiene.yml`). The TypeScript/ESLint required check uses `quality/ci/typescript-eslint-scope.mjs`: Markdown/docs-only and CI-tooling-only changes skip compiler/linter setup; source changes type-check only the affected workspace and lint only changed files; a workspace-local ESLint config change lints that config file plus changed source files, while root ESLint config or dependency/toolchain changes widen checks to all affected workspaces (or use a full fallback). `bun install --filter` installs the root toolchain plus only selected workspaces and their workspace dependencies. The same base-to-head scope is applied to pushes on `main`; manual dispatch runs all workspaces.
- **Class B (Change-scoped PR checks):**
  - `actionlint` + `zizmor` on `.github/workflows/**` changes (`ci-workflow-and-secret-hygiene.yml`).
  - `dependency-cruiser`, `ast-grep`, `jscpd` on source/config changes (`architecture-and-code-quality.yml`).
  - `OSV-Scanner` on `bun.lock` / `package.json` changes and `Semgrep CE` (OSS local rules only) on source changes (`security-deep-audit.yml`).
- **Class C (Risk-based deep checks):** `StrykerJS` mutation testing on critical `dogruadres-access` and `dogruadres-vehicle` modules (`mutation-and-load-testing.yml`).
- **Class D (Periodic weekly):** Full-history `Gitleaks`, full `actionlint`/`zizmor`, `Knip` unused inventory, `OSV-Scanner`, `Semgrep CE`, synthetic-target `OWASP ZAP`, `StrykerJS`, and synthetic `k6 OSS` smoke; additionally, separate real Medusa + disposable PG16 k6 and passive ZAP runs execute weekly on Wednesday.
- **Class E (On-demand):** `workflow_dispatch` on all four workflows.


## B22 source-marker inventory and extraction boundary

- `quality/ci/chrome-scenario-manifest.json` inventories **207** direct line-start Chrome/PG16/activation producer markers across 17 source files: the monolithic runner, PG16 harness, R1 activation fixture and local acceptance helpers. The current declaration inventory has 199 `PASS`, 5 `OBSERVED`, and 3 `NOT TESTED` entries; these states are not interchangeable.
- Scenario IDs are derived from the exact source path and marker text, not line numbers. A source-file Git blob SHA is pinned in the manifest; moving code without changing the marker preserves the ID, while changing marker/source content requires an explicit manifest refresh.
- Candidate analysis tags (identity/access, Store lifecycle, Buyer/Seller commerce, documents/review, security/session and reliability) are planning metadata only. Every entry remains owned by `b22-browser-core`, uses the shared task-owned fixture boundary, and is marked `NOT_EXTRACTED` / not independently runnable.
- The manifest extracts constant string literals written via `process.stdout.write` or `console.log`; it is a source declaration inventory, not runtime PASS evidence. Actual execution remains proven only by the exact run's producer artifact/log, required markers, artifact hashes and job conclusion. All nine producer-required core markers are cross-checked against this inventory.
- Do not split a tagged area into a separate job until its fixture is independently created and torn down, no-cross-shard-state is demonstrated, producer provenance is exact-SHA/run-attempt bound, and the complete parallel acceptance workflow has three consecutive successful runs. The Redis Cart's natural 120-second lease and native audit/worker recovery semantics must remain unchanged.

## Periodic real-application acceptance

- `.github/workflows/real-api-load.yml` runs every Wednesday at **06:13 UTC** and remains available for relevant PR changes and manual dispatch. It starts a fresh real Medusa server with a disposable PostgreSQL 16.15 service, executes the measured k6 business scenarios, verifies every expected scenario check, and runs its named negative-threshold control.
- `.github/workflows/real-application-dast.yml` runs every Wednesday at **08:13 UTC** and remains available for relevant PR changes and manual dispatch. It scans the fresh real Medusa loopback service anonymously and with a synthetic authenticated account using passive ZAP baseline checks only.
- The scheduled jobs are separated by two hours; each has a 45-minute timeout and its own runner/database. Reports are retained for seven days. Their combined configured upper bound is 90 GitHub-hosted runner minutes per week (actual runtime is measured and usually lower). The jobs do not target production hosts, production databases, production accounts, or production documents.
- All Medusa API success, denial and routed error responses apply `X-Content-Type-Options: nosniff`; the real Express application disables the `X-Powered-By` framework banner before response serialization. The real k6 journey asserts both headers across session, Organization, Vehicle, Quote and Inventory responses, while passive ZAP checks the actual HTTP surface.
- The real-app jobs complement rather than replace the synthetic scheduled k6/ZAP checks. The k6 thresholds are measured CI regression guards, not production capacity claims; the ZAP workflow is passive baseline analysis, not an active penetration test.

## Coverage and test-evidence contract

- Codecov's patch target remains **100%** with an informational provider status (`informational: true`, `if_not_found: success`); the provider is not a required branch-ruleset context. The orchestrator reads measured results from the Codecov App's exact-HEAD Check Run. A below-target result is shown as `RECONCILED` only when the exact-HEAD Foundation coverage aggregation job from GitHub Actions App ID 15368 is tied to the trusted Foundation workflow and proves all changed executable lines through `coverage-completeness.mjs`. While native proof is in flight the status reports `WAITING_FOR_NATIVE_PROOF`; missing/failed proof is shown as `UNRECONCILED`, while the existing Foundation static check remains the blocking control. A malformed provider result is `UNPARSEABLE / ADVISORY`; no Codecov report or quota/status-only provider event remains advisory. Do not add behaviorless tests, reshape production code, or add coverage-ignore directives merely to raise the provider metric. Function signatures/declaration-only lines excluded by the AST executable-line contract are not artificial test obligations.
- `coverage-completeness.mjs` checks exact PR base/head revisions, changed executable AST lines, normalized LCOV records and source-matrix alternatives. An empty, malformed, truncated or unterminated LCOV report is an evidence failure; a coverage-ignore directive in changed production source is rejected rather than used to waive executable lines.
- Alternative evidence is source-specific: for example, SQL and migration behavior must be exercised by the named disposable PostgreSQL 16 test and that test must appear in a workflow `run:` command. A step title, YAML comment, environment variable or echo-only line is not execution evidence.
- `coverage-inventory.mjs` is a static inventory of test paths referenced by configured workflow commands. It does **not** prove that a job or step ran or passed; the actual GitHub Actions run ID, conclusion and step outcome must be inspected for that claim. API `TEST_TYPE=unit` suites are credited to the glob only while the Foundation workflow contains the complete Jest coverage step using the repository's actual `jest.config.js` test match.
- The Foundation API unit coverage is produced by one complete Jest `TEST_TYPE=unit` glob. Repeated named subsets of the same Jest suites are not run again or uploaded as overlapping LCOV reports. Separate Bun/Node contracts, disposable PG16 tests, Chrome acceptance, security checks, and build jobs remain independent layers and are not removed by this consolidation.
- B22 scenario sharding is not complete merely because the large runner is split into files. Preserve fixture isolation, shared native commerce ordering, Redis lock TTL and audit lease semantics. Treat the proposed parallelisation as incomplete until the full acceptance suite completes three consecutive successful runs with verified producer provenance and no cross-shard contamination.
- Load and DAST evidence have different scopes: the scheduled k6 smoke and synthetic ZAP baseline target isolated synthetic services; real API load and real-application passive DAST have their own PR/manual triggers. Do not describe the synthetic jobs as production-environment performance or security proof.

## CI Impact Planner (`CI-IMPACT-PLAN-v1`)

`quality/ci/ci-impact-plan.mjs` is the single deterministic decision source for required-check
selection on PRs. It runs from the trusted PR-base checkout in the Foundation workflow and emits
per-required-check decisions: `RUN`, `REUSED` (verified previous real run with matching input
fingerprint for the exact SHA), `NOT_APPLICABLE` (proven no impact), or `FULL_FALLBACK` (any
uncertainty runs everything). `quality/ci/docs-only-classifier.mjs` is a thin legacy wrapper
delegating to the planner; it remains only as a bootstrap fallback for bases predating the planner.
The separate `TypeScript & ESLint quality gate` job in `ci-workflow-and-secret-hygiene.yml` is intended to be a merge-blocking ruleset context. Its job name remains stable, but its work is scope-aware: documentation-only changes report a successful skipped quality job without installing dependencies; source changes install selected workspaces and run the compiler for affected workspace(s) and ESLint against only changed files; workspace-local lint/config changes lint only changed files and the changed config itself; root dependency/toolchain changes fail closed to all workspaces. TypeScript compiles the complete affected workspace project rather than isolated changed files because TypeScript module/type dependencies span files. The branch ruleset must list this exact context and enforce strict up-to-date branches before the gate can block merges. The four
GitHub default CodeQL checks always run. `closure-20x` stays manual-only (`workflow_dispatch`).
Previous-proof reuse is accepted only via proof records (`--proofs=<file>` or
`CI_IMPACT_PROOFS_JSON`) that pass strict pure-shape checks (mandatory repository/PR, matching
relevant-input fingerprint, exact blob map, workflow/toolchain fingerprints, unexpired within a
7-day TTL) AND are verified read-only against a real completed successful Foundation Actions run
(run id, attempt, conclusion, head SHA) in the GitHub layer; absence or non-verification of proof
always means `RUN`.

## 13-Tool Decisions

| Tool | Verdict | Environment | Notes |
|---|---|---|---|
| `actionlint` | ENTEGRE | GitHub runner | Workflow syntax/expression validation (`v1.7.12`, SHA256-verified) |
| `zizmor` | ENTEGRE | GitHub runner | Workflow security & SHA-pinning audit (`v1.33.1`, SHA256-verified) |
| `Gitleaks` | ENTEGRE | GitHub runner | OSS CLI PR-diff and periodic history scans (`v8.30.1`, `--redact`, no paid Action) |
| `dependency-cruiser` | ENTEGRE | GitHub runner | ADR-0005/0006/0007 module/layer boundaries |
| `ast-grep` | ENTEGRE | GitHub runner | Fast structural rules (`0.51.3`, positive/negative tests) |
| `jscpd` | ENTEGRE | GitHub runner | Duplication threshold monitoring |
| `Knip` | ENTEGRE | GitHub runner | Periodic/dispatch unused inventory; advisory only and never auto-deletes |
| `Stryker` | ENTEGRE | GitHub runner | Critical-path PR mutation tests plus broader periodic/dispatch execution |
| `OSV-Scanner` | ENTEGRE | GitHub runner | `bun.lock` and dependency vulnerability audit (`v2.7.1`, SHA256-verified) |
| `Semgrep CE` | KISMEN ENTEGRE | GitHub runner | OSS local rules (`SEMGREP_SEND_METRICS=off`); not a hosted ruleset or full commercial scan |
| `OWASP ZAP` | KISMEN ENTEGRE | GitHub runner | Synthetic loopback baseline on schedule/dispatch; separate passive real-app DAST on relevant PRs/manual dispatch |
| `k6 OSS` | KISMEN ENTEGRE | GitHub runner | Synthetic loopback smoke on schedule/dispatch; real Medusa + disposable PG16 load checks are PR/manual scoped, not periodic |
| `Serena` | MEVCUT ARAÇLA KARŞILANIYOR | Not installed | Native IDE/agent + `tsc` symbol navigation sufficient without local RAM/CPU overhead |


## Shared machine-readable test diagnostics

All test adapters and the forward-looking test contract live in [quality/testing/README.md](testing/README.md). Node, Jest, Bun and Python results use the shared da-test-diagnostic-v1 JSONL schema. CI stores sanitized per-job records as short-lived Actions artifacts; standalone PostgreSQL/browser/load acceptance commands also emit run, gate and exit-code diagnostics. This contract supplements, and never replaces, real test, coverage, security, PostgreSQL or browser acceptance gates.
