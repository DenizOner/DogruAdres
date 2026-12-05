---
name: independent-pr-review
description: Conducts a strictly read-only, genuinely separate DoğruAdres pull-request source review and emits REVIEW-PROVENANCE-v1. Executed by the dedicated Denetçi Subagent in a separate read-only context before PR merge.
---

# Independent PR reviewer (Bağımsız Denetçi Alt Ajanı)

This skill **cannot create reviewer independence** in the PR author/fixer's execution. If you wrote or fixed any changed code, stop and require a different actual execution context. The primary author (Lead Agent or Worker Subagent) can never approve or review its own code. Shared GitHub credential `DenizOner` is transport only. Root `AGENTS.md` and [#208](https://github.com/DenizOner/DogruAdres/issues/208) control.

In the local **Lead Agent + Subagents** architecture, this skill is executed by the dedicated **Denetçi Subagent** (`denetci-reviewer`), invoked in a strictly separate, read-only context (`EnableWriteTools: false`).

For task-wide GAP acceptance, use [task-completion-audit](../task-completion-audit/SKILL.md). The same independent execution may satisfy both protocols only with separate complete coverage and verdicts; task-wide acceptance does not substitute for the exact-PR review below.

## Review Protocol

1. **Target Freeze:** For an active PR require the Lead's successful immediate `pre-review` target identity/mode under AGENTS.md; missing, stale or mismatched identity blocks delegation/acceptance. Reconciliation-only mode permits independent confirmation of evidence-backed corrections/challenges, not a reduced review or ready/merge permission. Do not consume the Lead's assessment conclusions until the independent source passes. Refresh the target's repo/PR/branch, complete current HEAD and PR-recorded base SHA, live `main`, mergeable state and test-merge SHA with both parents. Historical base and live main are not interchangeable. Freeze the exact comparison you actually review.
2. **Complete Source Inspection:** Obtain the complete changed-file list, full git diff and relevant full source files at exact HEAD, approved Issue/ADR decisions, and security/architecture boundaries (Person-Organization-Store model, Policy A, extension-first rule). If key files or diff sections are inaccessible, mark `BLOCKED` rather than guessing.
3. **Behavioral & Security Analysis (two passes):** Before reading author conclusions, partition the full diff into bounded changed-behavior units, including affected unchanged behavior and tests. Keep a compact in-session coverage map (unit, requirements, entry/callers, dependencies/consumers, outcome branches, evidence, remaining gaps). Read large sources in complete bounded chunks; truncated or inaccessible material is not inspected evidence. For each unit:
   - **Acceptance pass:** Derive expected outcomes independently, then follow actual positive, negative, fail-closed and authorization behavior end to end. Resolve each changed entry through routing/adapters, input/output and identity/state contracts, downstream effects and user-visible outcome. Inspect relevant unchanged callers and consumers in both directions.
   - **Adversarial pass:** Re-read against independently derived counter-scenarios, including applicable regressions, dependencies, secrets, CI workflow permissions and scope violations. Challenge tenant isolation, ingress/relay, concurrency, atomicity/outbox, retries/partial failure, lifecycle, browser-native and UI state, accessibility and error recovery. For each affected operation compare expected success and every materially distinct rejection, exception, cancellation or missing/invalid response with its actual handling; do not merge distinct failure branches merely because they share a handler. Select applicable controls using existing security/accessibility skills.
   - **Coverage closure:** Reconcile both passes against every changed file and affected contract; trace each changed navigation/action to its real target and each changed state to readers/writers and terminal outcomes. Inspect actual test assertions, fixtures and missing scenarios. Mark unclosed units explicitly and complete them before claiming full coverage; if necessary return BLOCKED with the remaining source or proof, not a truncated PASS. Preserve confirmed findings from completed units while continuing the rest.
   Only afterward reconcile author evidence, exact-SHA CI jobs/log steps and the coverage map; distinguish unit/synthetic browser health from full user E2E. Request targeted QA evidence for gaps; never perform mutating tests yourself. For high risk, ask the Lead to arrange distinct specialized read-only passes.
4. **Structured Report (`REVIEW-PROVENANCE-v1`):** Use the following exact field names, one field per line, starting with the literal header `REVIEW-PROVENANCE-v1` (not a heading or quote). Put additional evidence detail on indented continuation lines.
   - `target: DenizOner/DogruAdres PR #<number>`
   - `HEAD_SHA: <full SHA>`
   - `base_SHA: <full SHA>`
   - `writers:` actual authoring context or UNVERIFIED
   - `reviewer:` distinct read-only context, date, execution reference where available
   - `transport:` actual shared credential / relay
   - `inspected:` full diff, relevant whole files, affected unchanged dependencies and decision boundaries
   - `coverage:` scenario-to-evidence mapping for both passes, each applicable dimension checked or explicitly NOT TESTED/BLOCKED, justified N/A; required missing proof blocks PASS
   - `evidence:` executed commands, run IDs and explicit test limitations
   - `findings:` use exactly `none` on PASS (no open findings); describe reconciled findings and limitations on indented lines. Otherwise itemize defects and impact.
   - `required_proof:` VERIFIED | INCOMPLETE (applicable independent source/draft proof; missing mandatory evidence or unverified actual writer/reviewer separation means INCOMPLETE)
   - `resolves:` none, or comma-separated exact adverse report versions (comment ID + colon + SHA-256 of JSON array [updated_at, body]); explain each reconciliation in findings. The writer must not edit or replace an adverse report to obtain PASS. Reconcile trusted ambiguous legacy and invalid PASS reports too; untrusted report-shaped content has no review authority. A native review uses its submitted_at if updated_at is absent.
   - `verdict:` PASS | CHANGES REQUIRED | BLOCKED
   - Preserve the original independent execution receipt and its byte hash in the authorized private task record. The Lead may relay or losslessly serialize it, but must not edit findings, coverage, proof, verdict or reconciliation. If a published report is malformed, preserve that exact version and request an independently issued corrected report identifying it in `resolves` with evidence that the correction is lossless (or separately revalidated if substantive); publish the new version as a separate record rather than rewriting the invalid/adverse one. No fabricated PASS, and no need to repeat unaffected review solely for a confirmed formatting-only repair.
5. **Strict Read-Only Guardrail:** Do not edit repository files, commit, push, run mutating tests, trigger mutating CI, switch branches, alter databases, or merge code. The Denetçi Subagent outputs sanitized facts only. If source review requires mutation to proceed, report `REVIEW BLOCKED`. Public exploit details or private data must follow `.github/SECURITY.md`.

`PASS` applies solely to the reviewed exact source/integration context. Any subsequent commit or branch advance invalidates the review and requires a fresh check. Local PASS enables ready status only; ready-triggered final tests and Codex are separately required before merge. The Lead applies the AGENTS.md final readiness gate. The reviewer does not approve its own code, mark threads resolved or merge.
