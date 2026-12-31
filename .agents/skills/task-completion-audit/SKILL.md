---
name: task-completion-audit
description: Preserve the original user-assigned task scope and conduct an independent strictly read-only end-to-end GAP audit before a parent task or module is declared complete, including omitted requirements across multiple PRs.
---

# Independent task completion / GAP audit

Root [AGENTS.md](../../../AGENTS.md) controls policy. This skill owns the task-level procedure; it does not replace [independent-pr-review](../independent-pr-review/SKILL.md), existing PR readiness, real-runtime/browser acceptance, learning or permission gates. Reuse the existing independent read-only reviewer in a distinct read-only context, not a new permanent agent or runner.

## 0. Per-PR final GAP (mandatory before every merge)

Before any PR merge, after normal independent source review (`REVIEW-PROVENANCE`) findings are adjudicated and applicable CI settles, the trusted GitHub quality orchestrator writes the final `da-learning-checkpoint` from the validated `learning_record` in the Review PASS comment. It then publishes one exact-identity GAP task request. A separately tasked, strictly read-only reviewer execution performs the final GAP audit on exact HEAD/base and emits `TASK-GAP-AUDIT` bound to current feedbackVersion, ciEvidenceFingerprint and exact `learningCheckpointVersion` (from `.snapshot.learningCheckpointVersion` in `review-gate.mjs snapshot-pair`) in the canonical PR/Issue record. If execution separation cannot be authenticated from available identity evidence, the report uses `independence: UNVERIFIED`; that annotation alone does not invalidate GAP PASS or block merge. A positively identified same-execution collision remains `NOT_INDEPENDENT` and cannot pass. It independently re-derives original scope and acceptance criteria, traces changed files plus affected unchanged producers/consumers and callers/callees, backend/frontend/API/data/authorization/error-negative paths, actual test proof, prior reviewer finding closure, new debt/security risk and planned-but-unimplemented work. Reading only the diff is insufficient. The auditor is strictly read-only and never acts as a test runner. The only per-PR exception is the strict low-risk documentation profile in root AGENTS.md: a full scoped independent document review plus applicable CI replaces the duplicate per-PR GAP and learning checkpoint. This does not waive any parent-task/integrated GAP, and all policy, architecture, CI, security, code, tests, operations and unknown changes remain on the full GAP path.

The final GAP auditor must independently assess the PR-body learning checkpoint against source, original scope, all review/feedback findings and real test/CI evidence. For `no-material-learning`, verify that the rationale and deduplication search credibly explain why no durable lesson exists and do not omit material friction. For material outcomes, verify the observation, cause status and uncertainty, control gap, corrective action, prevention mechanism, verification status and evidence; distinguish a diagnosed root cause from a hypothesis and a proposed safeguard from an implemented/tested one. `dedupChecked`, field presence and `PR-READY-08` are structural signals, not semantic proof. The report may set `learning_checkpoint: VERIFIED` only when the exact parsed checkpoint is substantively supported; otherwise use `FINDINGS` or `INCOMPLETE` and do not issue `GAP PASS`. Use the current `TASK-GAP-AUDIT-v4` receipt schema, which adds a stable finding registry and finding-level reconciliation. A valuable lesson need not produce an AGENTS.md proposal when a test, code or skill change is the appropriate remedy. The independent reviewer does not rewrite the checkpoint.

Exact first-line field format (one field per line, verdict values `GAP PASS | GAP FINDINGS | GAP BLOCKED`):

```
TASK-GAP-AUDIT-v4
target: DenizOner/DogruAdres PR #<number>
HEAD_SHA: <full SHA>
base_SHA: <full SHA>
feedbackVersion: <64-hex from review-gate snapshot, GAP-excluded>
ciEvidenceFingerprint: <64-hex from review-gate snapshot, settled CI only>
writer_session_ids: <varsa bilinen writer execution identity token'ları; yoksa boş bırak veya alanı atla>
reviewer_session_id: <varsa read-only reviewer execution identity token'ı>
reviewer_provenance: <varsa kimlik kaynağı/context; bilinmeyen bilgi uydurulmaz>
transport: <access path>
inspected: <complete coverage incl. unchanged dependencies>
coverage: <requirement-by-requirement GAP coverage>
evidence: <verified tests/CI/evidence>
learning_checkpoint: VERIFIED | FINDINGS | INCOMPLETE
learning_checkpoint_version: <64-hex exact parsed checkpoint digest | NONE if missing/unreadable>
findings: none | <real gaps only>
finding_registry: <one-line JSON array; use stable GAP-... IDs and 64-hex fingerprints>
feedback_dispositions: <one-line JSON array; every source-feedback key/64-hex version, status and evidence; use receipt_version only for an exact malformed task-bound receipt being reconciled>
request_key: <normal PR: copy from the active Automated quality handoff; PR #955 bootstrap: use bootstrap-request 955 gap>
required_proof: VERIFIED | INCOMPLETE
independence: VERIFIED | UNVERIFIED | NOT_INDEPENDENT
independence_note: <UNVERIFIED ise kısa bilgilendirme şerhi>
read_only: true
resolves: none | <comma-separated adverse report versions this PASS reconciles>
verdict: GAP PASS | GAP FINDINGS | GAP BLOCKED
```


**Malformed task-bound receipt reconciliation:** A malformed report-shaped reply tied to an authentic GitHub-generated task is a separate audit receipt, not source feedback. If a later GAP report reconciles it, add one extra `feedback_dispositions` object with `key: "conversation:<commentId>"`, `receipt_version: "<commentId>:<SHA-256(JSON.stringify([updated_at, body]))>"`, `status`, and substantive `evidence`; do not add a `version` field to that object. Use this only for a malformed reply with the exact request key from the real task comment. An ordinary or unbound malformed report remains source feedback and uses its normal 64-hex `version`.

**GitHub task handoff:** The current GAP task is embedded in the same persistent `PR Quality Process` status comment. On the first publication of a new exact GAP request key, that status comment includes one `@codex` task invocation with this skill's read-only instructions; subsequent status refreshes preserve the request but omit the invocation so the agent is not repeatedly started. Copy its exact `request_key`, HEAD/base, feedbackVersion, CI evidence fingerprint, learning checkpoint version and feedback item versions. Independently verify the live PR and every applicable requirement. The first GAP response creates exactly one PR conversation report comment. On later GAP audits, edit that same report comment ID in place using GitHub's comment PATCH endpoint; the same GitHub identity that authored it must edit it. Never create a second GAP report comment for the same stage. If the previous comment cannot be edited, stop and report the permission/identity blocker rather than posting a duplicate. Do not dispatch a workflow, edit the PR Quality status comment, or ask the user to trigger a check. A genuine user/App-authored report create/edit event wakes the orchestrator, which re-reads live GitHub state and advances automatically. A report for an obsolete HEAD, CI fingerprint, learning checkpoint or feedback version cannot advance the process. For bootstrap PR #955 only, the new workflow is not yet on `main`; after Review PASS, final learning and settled CI exist, use the explicit PR-body handoff and the read-only `bootstrap-request 955 gap` helper to obtain the exact GAP key. It does not create comments, check-runs or dispatch workflows.

When a local repository shell is available, the auditor should validate the exact raw receipt body before publishing:

```bash
node quality/automation/review-gate.mjs validate-gap-report <PR> <gap-report.txt>
```

This optional local helper catches formatting and target-binding mistakes early. A GitHub Actions/connector-only auditor is not required to create a local temporary file: use the live snapshot and final gate as the authoritative checks instead. A correctly bound `GAP FINDINGS` or `GAP BLOCKED` receipt is valid evidence to publish even though it does not clear the merge gate; only `GAP PASS` can do that, and it still requires the current verified learning digest and settled CI. Skipping local prevalidation is not a PASS, and any malformed/stale report remains blocking.


Execution identity annotation (same semantics as root AGENTS.md and independent-pr-review):
- Record native or already-available execution IDs when present; writer and reviewer identity fields may be omitted when unavailable.
- Never fabricate historical IDs, mint retrospective tokens, or request Product Owner attestation.
- If writer/reviewer separation cannot be established, set `independence: UNVERIFIED` and add a brief note. This is informational only and does not block GAP PASS or parent-task completion.
- If the same execution is positively identified on both sides, set `independence: NOT_INDEPENDENT`; that receipt cannot claim an independent PASS.
- `UNVERIFIED` is not the same as a missing source, missing acceptance proof or incomplete audit. Those substantive gaps continue to block PASS.


`review-gate.mjs check` requires a valid v4 `GAP PASS` (`PR-GAP-01`) whose `feedbackVersion`, `ciEvidenceFingerprint` and `learning_checkpoint_version` are independently recomputed by the gate (never trusted from the report); the checkpoint digest must match the current valid final learning record, and any later checkpoint edit invalidates GAP although the slot is excluded from feedbackVersion; legacy v1/v2/v3 reports remain historical evidence but cannot authorize a new merge. `GAP FINDINGS`/`GAP BLOCKED`, stale HEAD/base/feedback/CI bindings, a positively identified same-session writer/reviewer, pending/unsettled CI or non-read-only reports block merge. Missing or unverifiable session IDs are recorded as a non-blocking `UNVERIFIED` annotation. Posting the GAP report itself does not change its feedbackVersion (GAP reports and the learning slot are excluded); CI progress alone does not change feedbackVersion but does change the CI fingerprint. Real defects are fixed by the Task Lead, affected tests rerun, and GAP repeated on the new exact HEAD. Category B optional recommendations alone never block GAP PASS. Any source/test/feedback/base or relevant settled-CI evidence change after the report invalidates it. For multi-PR parent outcomes the integrated parent GAP (§1–5) additionally covers the combined result and does not gratuitously block safe individual PR merges.

## 0.5 Five non-substitutable verification layers

These layers are evidence for different claims and **never substitute for one another**:

| Layer | Question it answers | Output |
|---|---|---|
| 1. Pre-task approach / reuse assessment (`task-approach-challenge`, `mercur-medusa-reuse-check`) | Is the proposed approach the smallest sufficient one? | Assessment note; grants no approval |
| 2. In-flight technical verification (unit/integration/browser tests run by the implementer) | Does the changed code behave as intended in the tested boundary? | Test output bound to exact HEAD |
| 3. Per-PR GAP audit (§0, `TASK-GAP-AUDIT`) | Is **this PR's diff** complete against its acceptance scope? | PR-scoped `GAP PASS` |
| 4. Parent-task GAP audit (§1–5, `TASK-COMPLETION-PROVENANCE-v2`, `kind: "parent-task"`) | Is the **entire user-assigned outcome**, integrated across all PRs/modules, complete? | Parent Task Completion Receipt |
| 5. Closure verification (completion gate `check` + manual parent closure) | Is the parent receipt structurally bound to the exact integrated HEAD with metadata verified? | `TASK COMPLETION METADATA VERIFIED` (metadata only, §4) |

Rules: a layer-3 PASS is input evidence to layer 4, never layer 4 itself. Layer 4 requires its own independent reviewer (§3), its own receipt (`kind: "parent-task"`), and the layer-5 gate (`task-completion-gate.mjs check`). A parent task with one or more PRs is COMPLETE only after all contributing PRs are integrated **and** layer 4 + layer 5 succeed on the exact integrated HEAD. Code existing (layer 2) does not prove the user-facing function complete (layer 4) — backend/API evidence cannot PASS a criterion whose required proof is a real browser journey (§4 evidence-type matching).

## 1. Preserve the parent scope from intake

- Assign a stable parent task identity to the actual user-requested outcome, not a slice/PR. Reuse the canonical task Issue where available; otherwise use the existing private task record. Separate independently assigned user tasks; internal decomposition never shrinks their original scope.
- Preserve the full initial user command or assigned Issue/Discussion, all applicable amendments, canonical Issue/Discussion content including relevant comments, binding approvals/ADRs, explicit exclusions and acceptance criteria. Keep source identity, revision/timestamp and content hash; follow necessary references and authority/precedence rules. Do not silently resolve conflicts, assume unapproved proposals are requirements, or treat an agent-authored summary as the original. If a required source is inaccessible, preserve the blocker.
- Maintain the requirement-to-source and acceptance-criterion inventory as the work progresses; give each stable ID, including approved exclusions and superseded requirements. Track slices, PRs, remaining obligations and exact evidence references in the existing record. Preserve original requirements even when no planned slice covers them. New user instructions update the scope with provenance; no unilateral deferral. Carry the complete private source bundle and current scope through context/session handoffs. Never publish private prompts, secrets or exploitable evidence to public GitHub.
- **Decision and Source Ledger (mandatory, `scope.decisionLedger`):** for every governing product decision record `{id, decision, sourceId, date, status, supersedes?, conflictsWith?, affectedRequirements?, governing?}`. Precedence: a later **explicit** Product Owner decision (assignment/amendment/decision/ADR source kinds) supersedes conflicting older issue text; the superseded entry is marked `SUPERSEDED` or named in `supersedes`, never silently dropped. Two APPROVED entries at the same authority level in conflict with neither marked `governing: true` fail the gate (`Unresolved decision conflict`) — the reviewer reports BLOCKED/UNVERIFIED for the affected criteria; the agent must not choose alone. A `governing: true` entry must be `APPROVED` with an authorization-kind source, an ISO `YYYY-MM-DD` date, and — when it predates an APPROVED conflict — a **direct** `supersedes` edge to that entry (transitive-only supersession is fail-closed rejected; declare the direct edge). Old issue "out of scope" labels do not override later explicit owner approvals; code presence is not a product decision. Inaccessible sources are recorded and their criteria stay `UNVERIFIED`, never PASS.
- **Individuation:** every requirement, every acceptance criterion, and every named end-to-end scenario is its own row (`scope.scenarios[]` + report `scenarioRows[]` when scenarios are declared). Grouped category summaries ("7 categories cover the scenarios") are insufficient: one missing scenario row blocks completion even if sibling criteria pass.
- Keep one private untracked scope manifest, its versioned history index, actual source/evidence files and genuine review receipts in the existing authorized task workspace outside tracked source. Anchor the initial scope at intake, append every material scope revision and prior receipt before the next audit, and carry the history across handoffs. Keep the latest history SHA-256 in the existing canonical task record (sanitized Issue comment/status or private task record for non-Issue work). Do not create a parallel persistent archive, extra branch, worktree or CI job. The manifest is an index, not a replacement for reading original sources.

## 2. Trigger at the correct boundary

Run the full independent GAP audit when the Task Lead believes the entire user-assigned task is delivered, before any COMPLETE claim, final success report or canonical task closure. Intermediate PRs, slice checkpoints, context handoffs and progress reports do not trigger a full parent GAP audit; every PR instead receives the bounded per-PR final GAP of §0 before its merge. For high-risk irreversible design boundaries a justified bounded early check is allowed; it is not final acceptance. Preserve all per-PR gates and cross-PR integration planning. A small single-PR task may combine both independent protocols in one separate reviewer execution, producing both distinct verdicts; if merge/integration or scope changes invalidate evidence, reconcile before claiming task completion. Never require parent-task PASS to merge an intermediate PR. A parent task is not a slice: use non-closing references (`Refs #<parent>`) in PR bodies, commit messages and squash titles/messages, including the final slice. Audit actual closing keywords and linked closing Issues before merge; only genuinely completed slice Issues may auto-close. After final integration and all applicable gates, close the parent manually only with the current successful task-completion receipt. If a parent closed automatically too early, reopen it with a concise status explanation; do not reopen a correctly completed slice or override an owner's explicit closure decision.

Freeze the actual authorized integrated source: live branch ref, full HEAD and tree, baseline where relevant, all contributing PRs/commits and applicable execution evidence. Multiple separately green PRs are not joint acceptance. For a task requiring delivered functionality, verify the actual integrated result and applicable user journeys; for an explicitly requested analysis or draft-publication task, audit that bounded deliverable without claiming product, merge or deployment acceptance. Bind non-code outputs to their actual artifact hashes; do not force a new commit/PR for research. Missing joint execution or a genuine authorization/environment blocker means BLOCKED for the affected completion claim, not fabricated PASS. Progress and truthful incomplete/BLOCKED final responses remain permitted.

## 3. Independent delegation (English command)

Send the independent read-only reviewer the following instantiated directive. Supply original sources first and hold the Task Lead's scope matrix, findings and completion claims until the reviewer has independently derived the requirement inventory and traced actual implementation. The Task Lead cannot author the independent receipt; the reviewer should not have authored/fixed the audited work. Record native or already-available execution IDs when present. If identity evidence is unavailable, mark `UNVERIFIED` with a note rather than requesting Product Owner attestation or inventing tokens. A positively identified same execution cannot claim independent PASS.

> **Independent Task Completion / GAP Audit — STRICT READ-ONLY.** Repository: DenizOner/DogruAdres. Parent task: <identity>. Audit target: <authorized integrated ref, exact full HEAD/tree and baseline where applicable>. You did not author or fix this work. Read the complete original user request and all applicable amendments, referenced Issues, Discussions, decisions, ADRs and authorized exclusions: <versioned original source references and private source bundle access>. Independently derive every mandatory requirement and applicable acceptance criterion, with source provenance, including any not represented in the implementation plan. Trace each requirement against the actual integrated code and deliverables, including unchanged or missing functionality. Verify actual positive/negative user journeys, frontend/backend/API/persistence, authorization/isolation, integration, lifecycle, failure, concurrency, accessibility, regressions and executed test evidence as applicable; do not infer runtime success from source or mocks. Verify joint behavior across the contributing slices/PRs. Only after independently deriving the inventory and source findings, reconcile the Task Lead's manifest, author claims and exact acceptance evidence. Identify every missing, partial, incorrect, unverified or unauthorized behavior; distinguish absent product functionality from missing proof. Return TASK-COMPLETION-PROVENANCE-v2 with a complete requirement/criterion matrix, source/implementation/test references, actual independence, exact target, all findings, any Category B engineering recommendations in the optional `engineeringRecommendations` property, and explicit prior-report reconciliation. PASS only with all mandatory requirements individually complete, sufficient applicable proof and no unresolved in-scope findings. Unverified session identity is an informational annotation; a positively identified same-session reviewer is not an independent PASS. Remain strictly read-only; no file/ref/DB mutation, mutating tests, CI triggers, issue closure, thread resolution or merge. Missing sources or substantive acceptance proof block PASS; unverified session identity alone does not. Return the receipt and detailed findings to the Task Lead; do not publish sensitive evidence.

That inheritance includes the independent-pr-review Engineering Challenge Pass as scoped to the audited integrated result: confirmed in-scope engineering findings are in-scope GAP findings (`findings[]`), while Category B non-blocking recommendations go only in the optional `engineeringRecommendations` property — never in `findings[]`, which must remain empty for a PASS — and never make a requirement incomplete by themselves. `reportVersion` covers the whole parsed report, so recommendations are immutable once issued; the gate validates their shape when present and ignores the property when absent (historical reports).

Use the existing independent PR review skill for the read-only/security/source tracing discipline and authorized temporary task-specific test helper/runner for necessary real tests. The GAP reviewer does not execute mutating tests. Prior independent evidence may be reused only after explicit exact-source applicability/impact analysis; do not narrow the task to the diff.

## 4. Evidence contract and local completion gate

Use the existing task workspace and free local Node/Git; the helper checks observable consistency only. The Task Lead must refresh all relevant mutable GitHub/source records and amendments before each snapshot/check, compare captured bytes with live source, and keep prior scope versions and receipts append-only. The independent reviewer obtains the latest history anchor from the existing canonical record separately from the mutable manifest, checks its continuity against prior handoffs/receipts and verifies the actual source of authorization. Use one current sanitized task status/anchor with preserved prior versions/evidence in the normal task record; never replace an adverse receipt. If history is missing, inconsistent or cannot be independently reconstructed, BLOCKED; do not initialize an empty history to erase prior work. For an already running task, reconstruct from genuine accessible prior task records and explicitly mark unavailable evidence; no fabricated retroactive snapshots. The helper does not fetch semantic Issue/Discussion content, authenticate reviewer identity, prove authorization or execute tests. Missing access/uncertainty blocks completion. All files below are private temporary task records, not committed project documents.

Scope JSON (`TASK-SCOPE-v1`):

```json
{
  "schema": "TASK-SCOPE-v1",
  "task": "<stable parent ID>",
  "outcome": "<authorized deliverable and completion boundary>",
  "writers": ["<known writer execution identity tokens, when available; use [] when unavailable>"],
  "ref": "refs/heads/main",
  "sources": [{"id":"S1","kind":"assignment","reference":"<original source>","revision":"<version>","file":"<private absolute path>","sha256":"<64 hex>"}],
  "requirements": [{"id":"R1","description":"<requirement>","sources":["S1"],"disposition":"required","criteria":[{"id":"C1","description":"<acceptance criterion>","proof":"executed"}]}],
  "decisionLedger": [{"id":"DL1","decision":"<governing decision text>","sourceId":"S1","date":"2026-12-01","status":"APPROVED","governing":true,"affectedRequirements":["R1"]}],
  "scenarios": [{"id":"E2E-01","requirementId":"R1","criterionId":"C1"}],
  "deliveries": [{"id":"D1","description":"<applicable PR/integration/acceptance obligation>"}],
  "artifacts": [],
  "priorReports": []
}
```

Source kinds: assignment, amendment, issue, discussion, decision, adr, acceptance. Include the initial assignment even if it is an Issue/Discussion; separately identify all relevant source records. Each file hash is SHA-256 of actual captured bytes. For explicit exclusion retain the requirement ID and sources, set `disposition: "excluded"`, `criteria: []`, and `exclusion: {source, reason}` pointing to an actual applicable owner authorization (assignment/amendment/decision/ADR). Do not use an implementation issue or an agent decision as exclusion authority. Keep the prior report ID and exact-byte hash in `priorReports: [{id,file,sha256}]` (all prior GAP receipts, including non-PASS and previous PASS); never rewrite or omit one. Non-code/output artifacts use `artifacts: [{id,file,sha256}]`. Use absolute private paths; scope records remain available through review and final check. List every actual applicable delivery obligation, including contributing PR acceptance and integrated runtime evidence where required; an empty list is allowed only when no such obligation exists. Source-only, executed and independent-executed criteria use the proof values `source`, `executed`, `independent-executed`; do not downgrade required evidence. Proof kinds also include `postgres-executed` (real PostgreSQL persistence) and `browser-executed` (real browser user journey). A criterion may declare `proofKinds: [...]` (non-empty allow-list containing its `proof`); the independent report's proof must be in that list — API/service evidence supplied for a `browser-executed` criterion (or mock evidence for a `postgres-executed` criterion) fails the gate. `decisionLedger` is required and non-empty (§1); Scenario declaration is mandatory in every current scope: either declare every named end-to-end scenario in `scenarios` (each individually evidenced in the report `scenarioRows[]`, `VERIFIED` with evidence), or declare `scenarioDeclaration: {status: "none-applicable", reason: <text>, sourceIds: [<existing source IDs>]}`. An absent or empty `scenarios` field without that reasoned declaration fails the gate closed; declaring both is ambiguous and rejected. Scenarios anchored in history cannot be dropped by switching to a none-applicable declaration. The gate verifies declaration metadata only — it cannot discover undeclared scenarios in source text; the independent reviewer must verify the declaration against the sources, and an incomplete source investigation leaves criteria `UNVERIFIED`, never PASS. Historical scopes captured before this requirement remain valid through the anchored history; new snapshots after this change must carry the ledger.

Versioned private history (`TASK-HISTORY-v1`):

```json
{
  "schema":"TASK-HISTORY-v1",
  "task":"<same parent task>",
  "scopes":[{"id":"scope-1","file":"<private immutable scope snapshot>","sha256":"<64 hex of file bytes>"}],
  "reports":[]
}
```

Include every captured scope revision in chronological order, beginning with the original intake and ending with a byte-versioned copy of the current manifest. `reports` contains every earlier actual receipt (including adverse and PASS) as `{id,file,sha256}`, matching `scope.priorReports` exactly; each receipt's scopeVersion must exist in `scopes`. The report being produced for this snapshot is not its own prior report: retain it separately, then append it if another audit is needed. Each record has a stable unique ID and actual file-byte SHA-256. Record the history-file byte SHA-256 in the existing canonical task record, with task ID and current scope status; only a verified append/update may advance the anchor. The reviewer independently checks that the new index extends the prior custody record. Do not trust a freshly calculated hash from an unexamined file or from the mutable scope alone. Private tasks use the existing private custody record; lack of independently accessible history/anchor blocks completion. No hash makes a dishonest same-writer history immutable.

From the authorized, clean integrated checkout run (the last argument comes from the independently verified existing record):

```bash
node quality/automation/task-completion-gate.mjs snapshot <scope.json> <history.json> <history-sha256>
```

The snapshot returns `task`, `scopeVersion` (SHA-256 of the parsed scope JSON serialization), `historyVersion` (actual independently anchored file-byte SHA-256), and `target: {repository,ref,head,tree}`. It checks history bytes, prior scope/report retention, unchanged criterion definitions/proof or explicitly authorized exclusion, and current scope identity. The helper checks captured source/artifact/prior-receipt byte hashes and the actual live remote branch against the clean local commit/tree. A detached exact checkout is permitted; no fetch/checkout or mutation by the reviewer. If exact integration is unavailable, report BLOCKED. Use this identity in the independent receipt. After independent discovery, compare the Task Lead inventory with the reviewer inventory; add omitted obligations, preserve prior IDs, update scope and obtain independently revalidated receipt for the new snapshot. Do not just copy the new version into the old report.

Independent report JSON (`TASK-COMPLETION-PROVENANCE-v2`):

```json
{
  "schema":"TASK-COMPLETION-PROVENANCE-v2",
  "kind":"parent-task",
  "reportId":"<unique actual review execution ID>",
  "task":"<task>",
  "scopeVersion":"<snapshot scopeVersion>",
  "historyVersion":"<snapshot historyVersion>",
  "target":{"repository":"DenizOner/DogruAdres","ref":"refs/heads/main","head":"<40 hex>","tree":"<40 hex>"},
  "reviewerSessionId":"<optional reviewer execution identity token when available>",
  "writerSessionIds":["<optional known writer execution identity tokens; omit or use [] when unavailable>"],
  "independence":"UNVERIFIED",
  "readOnly":true,
  "reviewerProvenance":"<optional provenance for identity evidence actually available>",
  "independenceNote":"<brief note when identity separation cannot be verified>",
  "sources":["S1"],
  "rows":[{"id":"R1","sources":["S1"],"status":"COMPLETE","implementation":["<exact source lines or artifact evidence>"],"criteria":[{"id":"C1","status":"VERIFIED","proof":"executed","evidence":["<exact target, actual command/run, exit/result and assertions>"]}]}],
  "reconciles":[
    {
      "priorReportId":"<prior report ID>",
      "priorSchema":"TASK-COMPLETION-PROVENANCE-v1",
      "priorReportSha256":"<64 hex SHA-256 of prior report bytes>",
      "evidence":["<summary reconciliation reference>"],
      "findings":[
        {
          "findingId":"<canonical or derived findingId from extractPriorReportFindings>",
          "fingerprint":"<mandatory 64 hex finding fingerprint>",
          "status":"RESOLVED",
          "relatedRequirementId":"<required when prior finding has requirementId>",
          "relatedCriterionId":"<required when prior finding has criterionId>",
          "resolutionEvidence":["<source/commit/PR locator AND test/CI verification locator>"]
        }
      ]
    }
  ],
  "findings":[],
  "engineeringRecommendations":[],
  "verdict":"PASS"
}
```

`engineeringRecommendations` is optional, shape-validated by the gate when present (each entry: `decision`, `evidence`, `optionalBenefit`, `scenario`, `whyCurrentAcceptable`, `alternative`, `tradeOffs[]`, optional `status` (`VERIFIED`/`UNVERIFIED`)), and covered by `reportVersion`; omitting it never blocks an otherwise valid PASS.

Each mandatory requirement has exactly one row with all authoritative source IDs and all criteria. Non-PASS rows use PARTIAL, MISSING, INCORRECT or UNVERIFIED with precise findings/remaining proof; keep criteria IDs even if unverified. Excluded rows use AUTHORIZED EXCLUSION, `authorizationSource`, `rationale` and empty criteria. Include all original sources even those not mapped to a new requirement, explaining material exclusions or supersessions in the detailed report.

**Prior-report & historical v1 reconciliation (`reconciles[]`):** Every entry in `scope.priorReports` must have a matching entry in `report.reconciles[]` (`id`/`priorReportId` and exact `sha256`/`priorReportSha256`, plus optional `priorSchema` matching the prior report's schema). Historical `TASK-COMPLETION-PROVENANCE-v1` reports are read-only historical records: a `v1 PASS` never substitutes for a `v2 PASS`, and unreadable/malformed or findingless non-PASS legacy reports fail closed (`UNREADABLE_OR_UNRECONCILABLE_LEGACY_REPORT`). When a prior report has zero findings (`VALID_HISTORICAL_ZERO_FINDINGS`), `evidence: [...]` is required. When a prior report has any findings (extracted from top-level `findings`, row `status`/`findings`, criterion `status`/`findings`, `required_proof`, or `risks`/`openRisks`), `findings: [...]` is **mandatory** with an exact 1-to-1 set of `findingId`s (no omissions, duplicates, or unknown IDs), each requiring:
- `findingId` (exact match)
- `fingerprint` (mandatory 64-hex SHA-256 matching `extractPriorReportFindings`)
- `status: "RESOLVED"`
- `relatedRequirementId` (mandatory when the prior finding is bound to a requirement; must match)
- `relatedCriterionId` (mandatory when the prior finding is bound to a criterion; must match)
- `resolutionEvidence`: non-empty string array containing **both** a concrete source/change locator (file path, line/diff, commit SHA, or PR `#`) **and** a concrete verification locator (test file/command, `PASS`/`exit 0`, or CI run/check reference). Generic prose alone (e.g. `"düzeltildi"`, `"fixed"`, or unreferenced sentences) and source-only paths without verification evidence are rejected.

Old requirements/criteria must not disappear or change meaning/proof under the same ID. Preserve historical source IDs, versions and captured bytes, writers and delivery obligations. New source revisions get new IDs rather than overwrite old ones; maintain original mapping. For a genuine owner-approved changed requirement/criterion, retain its old ID/description and explicitly exclude it with the newly applicable authorization source (a new source association relative to the prior requirement), then add a new ID for changed meaning/proof. Reactivation likewise needs an applicable additional authority. The reviewer verifies actual authorization, not just source kind. Explicit exclusion of an obsolete requirement is recorded, not deletion; the original criteria remain in the anchored scope history. A superseded individual criterion retains its ID/description with `disposition: "excluded"`, `exclusion: {source, reason}`, no `proof`, and its authorizing source among the parent requirement sources; its report criterion uses `status: "AUTHORIZED EXCLUSION"`, `authorizationSource` and `rationale`. At least one applicable criterion must remain for a required requirement. The report writer identities must exactly match the accountable scope writer inventory. The reviewer supplies the actual separate execution receipt; the Task Lead may serialize it losslessly but must not invent, edit or self-approve a PASS.

For the exact report version, run `node --input-type=module -e "import {readFileSync} from 'node:fs'; import {reportVersion} from './quality/automation/task-completion-gate.mjs'; console.log(reportVersion(JSON.parse(readFileSync(process.argv[1], 'utf8'))))" <report.json>` from the authorized checkout.

After the audit PASS, complete the existing continuous-improvement checkpoint and all applicable delivery/acceptance obligations. Use a private closure JSON with exact snapshot identity, `reportVersion` (SHA-256 of JSON.stringify(parsed report)), `learning: {status:"COMPLETE", evidence:[<existing checkpoint reference>]}`, and `deliveries: [{id,status:"VERIFIED",evidence:[<exact independent PR/CI/integration/other acceptance references>]}]` covering exactly the scope delivery IDs. Never fabricate a completed learning record or omit an applicable delivery obligation. Verify and reconcile live sources, actual independent receipt, latest adverse findings, exact target and evidence applicability immediately before checking:

```bash
node quality/automation/task-completion-gate.mjs check <scope.json> <history.json> <history-sha256> <report.json> <closure.json>
```

**Parent Task Completion Receipt — minimum contents:** parent task ID; every covered Issue/PR/Discussion ID; requirement/criterion totals; per-criterion evidence links with proof kind; per-scenario evidence when scenarios are declared; exact integrated HEAD + tree + ref; test commands and real results; UI/browser evidence where required; security/authorization evidence; known exceptions and excluded items with authorization; independent reviewer identity and report link/ID; audited commit; invalidation rule (any later source/test/feedback/base change requires revalidation on the new exact HEAD). The receipt is the gate `check` JSON output (`receiptKind:"parent-task"`, `metadataOnly:true`, `semanticGuarantee:false`) together with the independent `TASK-COMPLETION-PROVENANCE-v2` report — never an implementer self-declaration, and never a per-PR GAP report (§0.5). The gate output carries only the binding fields (task, scope/history versions, exact HEAD/tree/ref, report/closure versions, counts); the remaining minimum contents above (covered IDs, test commands/results, evidence links, exceptions) are **reviewer obligations** recorded in the independent report's rows/evidence and the canonical task record — the gate does not invent or verify that prose.

**Gate scope (fail-closed honesty):** `task-completion-gate.mjs check` verifies only observable consistency — receipt kind/identity binding, ledger presence and conflict resolution, exact requirement/criterion/scenario coverage, reviewer≠writer separation as declared, evidence-type allow-lists, prior-report reconciliation, and live HEAD/tree/ref equality. Its PASS (`metadataOnly:true`) does **not** prove product behavior is correct, the reviewer judged correctly, or the UI is usable; semantic verification remains the independent reviewer's duty (§3). Reports must never phrase a gate PASS as "everything verified".

Only successful `TASK COMPLETION METADATA VERIFIED` plus actual semantic, authorization, independent review, integration, test, learning and other applicable gates permits the completion claim. Retain the real JSON output as the completion receipt; publish its sanitized task ID, scopeVersion/historyVersion, exact integrated HEAD/TREE/ref, independent report ID/reportVersion and closureVersion (SHA-256 of parsed closure JSON serialization), required/verified/excluded requirement and criterion counts, reconciled report/delivery counts and gate result in the existing canonical task status and final user report (private if identifiers are sensitive). Include a safe evidence pointer. Do not copy private source files or raw sensitive evidence into GitHub. A missing/stale receipt is INCOMPLETE/BLOCKED, not COMPLETE. Check again if relevant state changes before closure/reporting. The helper validates input consistency and live Git identity, not the truth of assertions; it cannot guarantee that an omitted source or undiscovered defect was supplied. No successful output grants merge/deploy authority. If scope, source bytes, receipt, artifacts or integrated revision changes, revalidate affected evidence and obtain a current receipt; never relabel stale results. A new unrelated commit still requires exact-target impact reconciliation; no full redundant audit if unaffected evidence is proven retained.

## 5. Close the loop and report

On CHANGES REQUIRED, the Task Lead owns remediation of every confirmed in-scope defect/omission and missing mandatory acceptance proof: correct, execute relevant tests, obtain existing PR review/CI and then independent GAP revalidation of the affected requirements and retained prior gains. On BLOCKED, resolve available evidence/authorization blockers without manufacturing PASS; continue other safe authorized work. An out-of-scope finding is handled under the existing fix-or-track policy with a named owner and canonical issue; never reclassify a mandatory requirement to advance. Repeat until all required rows/criteria are verified or a genuine blocker prevents completion. Record the actual completion receipt and concise counts by status, exact task/target, independent verdict, remaining blockers, actual evidence and learning disposition in the existing canonical task record before manual parent closure and the final user report. Keep the evidence/receipt available through acceptance and authorized cleanup; do not delete the only private custody record. Interim reports must not say the parent task/module is complete. No duplicate historical log in AGENTS.md or skills.

Measure in existing task/learning records: mandatory verified coverage (target 100%); omitted requirements discovered before/after completion; completion claims without independent audit (target zero); repeat full audits without material need (target zero); verified prior gains retained (target 100%). Count only adjudicated findings and distinguish actual product omissions from evidence gaps. Do not weaken a previous requirement or test to improve the metric.


## Stable finding lifecycle and feedback reconciliation

Every GAP finding receives a stable `GAP-...` ID and a deterministic 64-hex fingerprint equal to SHA-256 of `JSON.stringify(["DA-AUDIT-FINDING-v1", id, severity, summary.trim()])`. Keep both unchanged across subsequent audits of the same issue. `OPEN` blocks PASS. `RESOLVED` requires source/change and regression/acceptance evidence; `NOT_A_FINDING` requires explicit adjudication evidence; `ACCEPTED` requires a tracking Issue, named owner, a verifiable Product Owner authorization reference and acceptance evidence. Carry every prior registry item forward with the same ID and fingerprint; every earlier OPEN finding must be represented in a later GAP PASS registry with the same ID/fingerprint and a closed status; the exact prior report version must also be listed in `resolves`. The parser checks shape and continuity only; the independent auditor verifies semantic quality and authorization.

The PR feedback inventory keeps every record bound into `feedbackVersion` and classifies it as `ACTIONABLE`, `INFORMATIONAL` or `AUDIT_RECORD`. Only a structurally valid current PASS that resolves the exact immutable receipt version and all its stable findings can supply an automatic disposition for that audit record. Ordinary human feedback, unresolved findings, malformed/stale reports and unsupported claims still require explicit Task Lead assessment. Auto-reconciled records are not deleted or omitted from the inventory; they remain visible and fingerprinted, but do not require duplicate manual disposition work.

## Current v4 machine receipt contract

## Current v4 machine receipt contract

The parser accepts a new merge-authorizing completion audit only as `TASK-GAP-AUDIT-v4`. The first physical line must be exactly this schema name; do not prepend a Markdown heading. Emit each field once:

```text
TASK-GAP-AUDIT-v4
target: DenizOner/DogruAdres PR #<number>
HEAD_SHA: <exact 40-hex PR head>
base_SHA: <exact 40-hex base commit>
feedbackVersion: <64-hex source-feedback version>
ciEvidenceFingerprint: <exact settled CI evidence fingerprint>
transport: <how the independent read-only auditor inspected the PR>
inspected: <complete PR diff, relevant source and evidence inspected>
coverage: <requirements and acceptance criteria traced end-to-end>
evidence: <commands, test/CI evidence and source references>
learning_checkpoint: VERIFIED | FINDINGS | INCOMPLETE
learning_checkpoint_version: <64-hex final learning checkpoint version, or NONE when not verified>
findings: none | <real completion gaps only>
required_proof: VERIFIED | INCOMPLETE
independence: VERIFIED | UNVERIFIED | NOT_INDEPENDENT
read_only: true
resolves: none | <comma-separated immutable earlier GAP receipt versions>
verdict: GAP PASS | GAP FINDINGS | GAP BLOCKED
finding_registry: <one-line JSON array>
feedback_dispositions: <one-line JSON array>
request_key: <64-hex key copied from the active GAP task request>
```

**Feedback disposition coverage is mandatory.** Use the exact source-feedback inventory, not the report comments or machine status/task comments. Emit exactly one object for every source item, with exact `key` and `version` from the live inventory. Shape and allowed statuses are identical to REVIEW v3: `informational`, `fixed`, `not-a-defect`, `tracked-out-of-scope`, or `awaiting-independent-confirmation`; each requires 8–1200 characters of evidence; tracked out-of-scope additionally requires a real positive Issue number and named owner. No duplicate keys, omitted items, invented versions or conflicting dispositions. GAP PASS cannot contain `awaiting-independent-confirmation`.

**Exact request binding is mandatory.** On normal PRs, copy `request_key` from the current machine-authored GAP task marker. On PR #955 bootstrap only, copy it from the read-only `node quality/automation/review-gate.mjs bootstrap-request 955 gap` output after its prerequisites pass. It binds the exact PR/HEAD/base, feedback version, CI evidence fingerprint and learning checkpoint version. A stale or mismatching request key is INVALID; it cannot be rescued by a correct-looking PASS verdict.

Every prior `GAP-...` finding must remain in the registry with the same stable ID and deterministic fingerprint. Close previously OPEN findings only with the specified change + regression evidence (RESOLVED), explicit adjudication (NOT_A_FINDING), or a real tracking Issue, owner, Product Owner authorization and acceptance evidence (ACCEPTED). Carry forward previously closed findings too; do not silently delete ledger history. Resolve the exact earlier report receipt version in `resolves`. A GAP PASS must be read-only, exact-HEAD/base, independent, use the current feedback/CI/checkpoint fingerprints, and have every finding and feedback item fully adjudicated.

The Review and GAP audit reports are two separate PR conversation comments. The GAP report has its own stable comment ID and its own immutable receipt history; never reuse, edit, replace or resolve the Review report comment as a GAP report. Before editing the GAP comment in place, the orchestrator must archive its exact previous body, updated_at, author and immutable version in the GAP-specific status ledger. The shared PR Quality status comment is orchestration metadata, not either auditor's report; it stores separate Review and GAP history entries and does not merge the reports.

The orchestrator posts the GAP task when the current Review PASS and learning checkpoint are valid. The independent auditor creates one structured v4 GAP report comment on the first run and edits that same GAP comment ID on every later GAP run. Before each edit, preserve the complete prior report body, updated_at, author and immutable version in the GAP-specific status ledger; resolve only prior GAP receipt versions in `resolves`. If that archive or same-comment edit is unavailable, stop rather than opening another GAP report comment. Do not write PASS on behalf of the reviewer, modify source code, update the learning slot, mark the PR Ready, enable auto-merge or merge it.
