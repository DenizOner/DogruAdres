# Foundation static test suites and parallel execution

## Required-check contract

The live ruleset still requires the exact context **Foundation static checks**. The workflow preserves that context as a final aggregator job named static; it does not weaken branch protection or replace the required context with optional child checks.

The former 25+ minute monolithic job has been split into independent GitHub Actions runners:

1. **static-plan — classification and repository-wide diagnostics.** Reads exact PR/base provenance, uses the protected-base classifier, inventories every tracked test file and scenario context, and runs Node/Python/Bun diagnostic-adapter contracts.
2. **static-quality-contracts — Review and governance.** Runs Review/learning/orchestration tests in three isolated processes, then PR Gate App, trusted coverage-baseline, CI planner and live review-metadata contracts.
3. **static-app-build — production builds.** Runs branch-specific Storefront acceptance when that exact branch is under test, plus Admin and Vendor production builds. It preserves the exact-SHA dashboard artifact.
4. **static-test-suites — eleven independent test groups.** Admin organization management, Vendor returns and vehicles, Storefront account and order flows, API unit tests (four partitions), API authorization/privacy, API regressions/governance and API TypeScript validation each run independently. fail-fast is disabled so one failure does not hide the remaining results.
5. **static-coverage — exact-SHA coverage aggregation.** Downloads only this run's artifacts for the exact merge SHA, requires all expected LCOV reports, normalizes source ownership and comment-only rows, verifies changed-source completeness and uploads the complete report to Codecov.
6. **static — required-check aggregator.** The original Foundation static checks context succeeds only when planning, quality contracts and every applicable build/test/coverage lane succeeds. Docs-only changes may skip application lanes; a skipped test is never reported as passed.

A Ready transition does not repeat every successful Draft check. The protected-base planner may mark Foundation static as `REUSED` only after GitHub Actions API verification of the exact prior workflow run, target job/check, PR HEAD, PR base, live `main`, merge tree, workflow fingerprint and toolchain. The final Foundation aggregator emits this composite proof only after its original build/test/coverage fan-out succeeded. On reuse, the workflow still refreshes the live PR feedback snapshot and re-runs exact-HEAD coverage completeness from the prior raw LCOV reports; it skips the application build and eleven test groups. A missing, expired, mismatched or unverifiable proof falls back to a complete Foundation run. The three B22 Chrome/ClamAV/PG16 producer jobs are never reused from the Draft aggregate and must execute after Ready.

## API and application test suites

The complete API Jest unit-test set is divided by Jest's built-in `--shard=1/4` through `--shard=4/4` selectors. Each partition runs on a separate GitHub Actions runner, with a partition-specific persistent Jest transform cache, diagnostics and LCOV artifact. The matrix, shell dispatcher and coverage collector must all enumerate exactly partitions 1–4; missing or duplicate partitions fail closed. The existing max-parallel ceiling remains nine.

Admin, Vendor and Storefront suites also run on separate runners. Focused Storefront tests retain individual Bun processes to prevent module-mock leakage. API SMTP/privacy, authorization, company-launcher and production-secret tests remain separate diagnostic-runner invocations within the API security suite. The API regression suite retains governance/e2e, public-front-door, measured-observation, OrderGroup, native HTTP syntax and CDP/timing coverage tests.

Every test process uses quality/testing/runner.mjs. Each test suite uploads machine-readable JSONL diagnostics and its coverage reports even on failure. Artifact upload does not turn a failed suite into success.

## Coverage provenance

Every LCOV producer uploads an artifact whose name includes the exact github.sha. The coverage job downloads only the da-foundation-coverage-<sha>-* artifact family from its own workflow run. All four API Jest partition reports are mandatory to represent the complete unit-test suite; coverage-inventory.mjs and coverage-completeness.mjs remain mandatory.

Requirements preserved:

- Missing or duplicated API partition evidence cannot earn coverage credit.
- Every focused Bun report is required; only Storefront price coverage remains optional because its producer is branch-gated.
- Source paths are normalized before upload, and every changed production file must be represented.
- Any child failure remains a failure at the Foundation static checks required context.
- Diagnostic artifacts are evidence for debugging, not a substitute for successful tests.

## Chrome Core remains deliberately stateful

CHROME_CORE_CHECKPOINT=q1|q2|q3|q4 represents cumulative checkpoints in one stateful B22 execution, not disjoint test partitions: later checkpoints reuse browser/domain state created earlier. Splitting those stages into independent runners would lose required state or duplicate expensive infrastructure without proving equivalent acceptance coverage. The normal PR workflow therefore continues to execute the complete B22 path; the optional workflow_dispatch selector remains a diagnostic/reproduction control only.

## Failure and retry semantics

All independent matrix test suites finish even when one fails. The final Foundation static checks aggregator verifies every applicable child result and rejects any missing/failed lane. Every artifact is tied to the exact SHA and workflow run, so prior-run artifacts cannot satisfy a newer commit. Verified same-HEAD evidence is reusable only within its bounded proof lifetime and only while the PR base, live `main`, merge tree, workflow and toolchain identities remain unchanged. Normal PR events trigger required suites automatically; a Ready-only event reuses valid Draft evidence and starts the deferred B22 producers without duplicating unrelated workflows.
