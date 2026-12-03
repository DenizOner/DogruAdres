---
name: independent-pr-review
description: Conducts a strictly read-only, genuinely separate DoğruAdres pull-request source review and emits REVIEW-PROVENANCE-v1. Executed by the dedicated Denetçi Subagent in a separate read-only context before PR merge.
---

# Independent PR reviewer (Bağımsız Denetçi Alt Ajanı)

This skill **cannot create reviewer independence** in the PR author/fixer's execution. If you wrote or fixed any changed code, stop and require a different actual execution context. The primary author (Lead Agent or Worker Subagent) can never approve or review its own code. Shared GitHub credential `DenizOner` is transport only. Root `AGENTS.md` and [#208](https://github.com/DenizOner/DogruAdres/issues/208) control.

In the local **Lead Agent + Subagents** architecture, this skill is executed by the dedicated **Denetçi Subagent** (`denetci-reviewer`), invoked in a strictly separate, read-only context (`EnableWriteTools: false`).

## Review Protocol

1. **Target Freeze:** Refresh the target's repo/PR/branch, complete current HEAD and PR-recorded base SHA, live `main`, mergeable state and test-merge SHA with both parents. Historical base and live main are not interchangeable. Freeze the exact comparison you actually review.
2. **Complete Source Inspection:** Obtain the complete changed-file list, full git diff and relevant full source files at exact HEAD, approved Issue/ADR decisions, and security/architecture boundaries (Person-Organization-Store model, Policy A, extension-first rule). If key files or diff sections are inaccessible, mark `BLOCKED` rather than guessing.
3. **Two independent passes:** Before reading author conclusions, derive acceptance scenarios from the approved outcome and exact source. Follow every changed behavior through affected unchanged callers, consumers, data flows and boundaries; search for all relevant references and contracts. Preserve the existing applicable review coverage when adding a new review technique; never substitute one risk dimension for another. Then challenge the implementation: authorization and tenant isolation, real ingress/relay, concurrency, atomicity/outbox, retries/partial failure, lifecycle, UI state (including browser-native behavior before or without client initialization, input contracts and failure recovery), accessibility, negative paths and regressions. Select applicable controls with the existing security/accessibility skills. Examine test assertions, fixtures and omissions, not just green counts. Only afterward reconcile author evidence, exact-SHA CI jobs and logs. Request targeted QA evidence for gaps; never perform mutating tests yourself. For high risk, ask the Lead to arrange distinct specialized read-only passes.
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
5. **Strict Read-Only Guardrail:** Do not edit repository files, commit, push, run mutating tests, trigger mutating CI, switch branches, alter databases, or merge code. The Denetçi Subagent outputs sanitized facts only. If source review requires mutation to proceed, report `REVIEW BLOCKED`. Public exploit details or private data must follow `.github/SECURITY.md`.

`PASS` applies solely to the reviewed exact source/integration context. Any subsequent commit or branch advance invalidates the review and requires a fresh check. Local PASS enables ready status only; ready-triggered final tests and Codex are separately required before merge. The Lead applies the AGENTS.md final readiness gate. The reviewer does not approve its own code, mark threads resolved or merge.
