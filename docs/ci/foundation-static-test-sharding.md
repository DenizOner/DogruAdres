# Foundation static test sharding

## Required-check contract

The existing GitHub ruleset requires the exact check context `Foundation static checks`. Keep the workflow job and its published check name unchanged. Sharding happens inside the job's test steps, and each step exits non-zero if any child shard fails. This avoids changing branch protection or creating duplicate required contexts.

## Independent Node contract groups

The former Review/learning/orchestration step ran six independent Node test files serially in one invocation. It now launches three isolated diagnostic-runner processes:

1. `review-gate.test.mjs`
2. `pr-quality-orchestrator.test.mjs` and `task-completion-gate.test.mjs`
3. `documentation-consistency.test.mjs`, `session-contract.test.mjs` and `repo-pulse.test.mjs`

Each runner owns a separate diagnostic JSONL file. The parent step waits for every PID and succeeds only when all groups exit zero. The final artifact upload still collects all diagnostic JSONL files.

## Complete API Jest unit coverage

The `TEST_TYPE=unit` Jest `testMatch` is partitioned with Jest 29.7's `--shard=1/2` and `--shard=2/2` options. Both processes use independent Jest cache directories and LCOV output directories. They run concurrently, and the parent step fails if either process fails.

Coverage is not reported from only one partition: both LCOV files are required inputs to normalization, Codecov upload and the changed-production-source completeness guard. The completeness checker merges line evidence across reports using its existing max-wins policy. The coverage-inventory guard recognizes the full API unit glob only when every shard index is present exactly once with a consistent denominator; a missing or duplicated shard cannot earn coverage credit.

The step ID `api_unit_all` remains stable for downstream summary/evidence references. Its success means both shards passed; it does not mean coverage is complete unless the separate LCOV and AST completeness checks also pass.

## Chrome Core is intentionally not split yet

The `CHROME_CORE_SHARD=q1|q2|q3|q4` selector represents cumulative checkpoints in one stateful B22 execution, not disjoint shards: q2 replays q1, q3 replays q1–q2, and q4 runs the whole path. Those later sections reuse live browser and domain state produced earlier. Making them independent CI jobs now would lose state or duplicate expensive infrastructure without proving equivalent complete acceptance coverage.

Normal pull-request runs therefore continue to execute B22 with `all`. The optional `workflow_dispatch` selector is a diagnostic/reproduction control only and is not part of the automatic PR progression.

## Failure and retry semantics

A child failure is surfaced by the enclosing required step, never converted to a warning or skipped result. The workflow's normal PR events and CI evidence update wake the PR quality orchestrator; no manual workflow dispatch is needed for future PRs. Retries re-run the exact current HEAD, while stale-run cancellation and exact-SHA checks prevent prior shard results from satisfying a newer commit.
