# DoğruAdres — engineering and agent execution policy

This repository implements DoğruAdres on the open-source Mercur marketplace stack (MedusaJS v2). The product and project-owned integrations are the development target; Mercur/Medusa core remains an upstream dependency.

**How to use this file:** apply task-relevant instructions and mandatory approval/security gates. Priority: latest applicable explicit Product Owner decision > this root AGENTS.md > approved scoped ADR. GitHub Issues/PRs track task definitions, architectural decisions, and review audit trails; live code and verified local test execution are the primary source of truth.

**Project entry points:** `packages/api/` (API, modules, workflows, links, subscribers); `apps/admin/` (operator UI); `apps/vendor/` (seller UI); `blocks.json` (Mercur block aliases); `packages/api/medusa-config.ts` (backend configuration). Operational setup belongs in [README.md](README.md), not here.

**Installed documentation:** when available, start at `node_modules/@mercurjs/docs/llms.txt`, then read only relevant version-matched `node_modules/@mercurjs/docs/content/**/*.mdx` pages. Consult official Mercur and Medusa documentation for corresponding installed versions when needed. Do not infer behavior from memory alone.

<!-- DA-LOCAL-AGENT-SYSTEM-CURRENT -->
## CURRENT / EFFECTIVE — DoğruAdres Local Agent & Subagents Operating Model

**Effective November 2026.** The authoritative execution policy of DoğruAdres is built on a **Local Lead Agent + Specialized Subagents** model operating directly in the project workspace (`d:\DogruAdres`). Direct local execution on the repository workspace is the primary development standard. This structure supersedes legacy multi-chat-window simulation models and manual copy-paste handoffs with native local agentic orchestration, isolated subagents, and direct verification.

### Roles and Architecture

- **Product Owner (Ürün Sahibi):** Exclusively approves business goals, product scope, priorities, cost policies ([#211 zero-cost policy](https://github.com/DenizOner/DogruAdres/issues/211)), architecture decision records (ADR), payment boundaries ([#254 checkout/payment PARK](https://github.com/DenizOner/DogruAdres/issues/254)), destructive operations, repository protection settings, and production deployments. The Lead Agent communicates with the Product Owner using plain Turkish #ELI5 summaries. Once technical gates and independent reviews are satisfied, no redundant per-PR merge approval is required.
- **Ana / Lider Mühendis Ajan (Lead Full-Stack Agent):** The primary agent operating directly in the workspace (`d:\DogruAdres`). Has direct native access to files, terminal tools, Git, build systems, and subagent orchestration. Direct execution is the primary mode of work. The Lead Agent owns end-to-end task decomposition, system architecture coherence across packages (`packages/api/`, `apps/admin/`, `apps/vendor/`), code authoring, and orchestration of specialized subagents.
- **Alt Ajanlar (Specialized Subagents):** Ephemeral or dedicated worker agents invoked by the Lead Agent for parallel, specialized, or strictly segregated roles:
  1. **Bağımsız Denetçi (Independent Reviewer Subagent - Binding [#208](https://github.com/DenizOner/DogruAdres/issues/208)):**
     - Strictly read-only execution context; completely separate from the authoring context.
     - Performs independent source, security ([OWASP ASVS 5.0.0](https://asvs.owasp.org/)), accessibility ([WCAG 2.2](https://www.w3.org/TR/WCAG22/)), and architectural review on exact HEAD vs base diffs.
     - Emits `REVIEW-PROVENANCE-v1` with an objective verdict (`PASS | CHANGES REQUIRED | BLOCKED`).
     - **Core invariant:** An authoring agent can never approve or review its own code.
     - Internal task-scoped reviews do not replace the required independent PR review. A unified final review is permitted only when all applicable independence, scope, evidence, provenance, and acceptance requirements are satisfied.
  2. **Uzman Geliştirici Alt Ajan (Specialized Worker Subagent):**
     - Invoked for isolated parallel feature implementation, bug fixes, or discrete refactors.
     - Operates in isolated Git worktrees or workspace isolation modes (`share` or `branch`) to prevent concurrent write collisions on shared locks (`bun.lock`), configurations (`medusa-config.ts`), or database migrations.
     - Reports back to the Lead Agent with code diffs, test evidence, and execution logs.
  3. **Araştırmacı Alt Ajan (Research & Discovery Subagent):**
     - Strictly read-only investigation of installed packages (`node_modules/@mercurjs/docs`), Medusa v2 contracts, schemas, or complex codebase questions.
     - Keeps the Lead Agent's context window clean, focused, and free from log bloat.
  4. **Test ve Doğrulama Alt Ajanı (QA & Verification Subagent):**
     - Runs targeted test suites (unit, integration, DB migrations, Playwright browser journeys).
     - Strictly abides by resource custody rules ([#229](https://github.com/DenizOner/DogruAdres/issues/229)): respects the Windows development environment, single writer per database, isolated ports, and clean container teardown.
- **One User Outcome, One Accountable Execution:** Each approved user outcome has one primary accountable agent execution (Lead Agent or designated Worker Subagent) responsible for the vertical slice: backend, frontend, data persistence, auth/permissions, negative paths, and test evidence.

### Local Execution, Isolation, and Resource Custody (#229)

- **Direct Execution as Primary Standard:** All accessible operations—source editing, builds, linting, type-checking, local tests, and Git branch operations—are performed directly by the local agent system.
- **Workspace & Resource Isolation:**
  - One writer per worktree; one mutating owner per task database.
  - Concurrently mutating subagents must operate on separate Git worktrees or branches with distinct ports/containers.
  - Development is performed on a resource-constrained Windows laptop. Heavy tasks must be targeted; do not run indiscriminate monorepo-wide builds or leave orphaned background containers/processes.
  - **Resource Custody ([#229](https://github.com/DenizOner/DogruAdres/issues/229)):** Never run destructive commands (`git clean -fd`, `git reset --hard`, `docker system prune`, volume drops) without explicit authorization and verified data safety. Preserve local untracked/dirty files, stashes, and database state.
- **Zero-Cost Policy ([#211](https://github.com/DenizOner/DogruAdres/issues/211)):** GÜV-ÜCRETSİZ-001 is absolute. No paid SaaS, subscriptions, paid GitHub tiers, or commercial API services may be used, proposed, or planned. All workflows rely strictly on free and open-source tooling.

### Verification Ladder & Delivery Gates

- **Evidence Hierarchy:** Real executed target tests > synthetic mocks > static types. Real browser / HTTP / PostgreSQL 16 persistence > cosmetic green CI or sentinel checks.
- **Fail-Closed Security & Architecture:**
  - Person → legal Organization (tüzel kişi) → Store product architecture.
  - Snapshot-based authorization (Policy A, MVCC snapshot at point L).
  - Modular boundaries: ADR-0005 (modularity), ADR-0006 (module-owned atomic audit + outbox, derived unified index), ADR-0007.
  - Delivery order: Identity/Organization (M0) first; Vehicle only after M0 acceptance.
- **Merge Gate ([#208](https://github.com/DenizOner/DogruAdres/issues/208)):**
  - An authorized PR may be merged (squash merge) into `main` without asking for per-PR Product Owner sign-off ONLY WHEN:
    1. A genuinely independent Denetçi Subagent has performed a complete source review and issued an evidence-backed `PASS` (`REVIEW-PROVENANCE-v1`).
    2. All applicable real CI, security, unit, integration, and negative path checks have passed on the exact HEAD SHA.
    3. All pre-flight readiness checks below are satisfied, including completed external review and the learning checkpoint.
  - **Pre-flight PR Readiness Check (mandatory):** The Lead owns discovery, adjudication and remediation of all known PR findings. For an existing PR on task start/resumption run `node quality/automation/review-gate.mjs pre-resume <PR_NUMBER>`; inspect all live feedback, including ordinary Conversation comments, and correct confirmed in-scope defects with source and applicable regression evidence. Immediately before independent-review delegation, ready transition, discretionary final CI/re-runs and merge, respectively require successful `pre-review`, `pre-ready`, `pre-ci` and `check` with the PR number and fresh exact-version feedback assessment file, following [github-task-handoff](.agents/skills/github-task-handoff/SKILL.md). A failed, absent, stale, incomplete or ambiguous required check blocks that delivery action; refresh after material source/base/feedback changes and return to remediation. Never close threads, dismiss reviews or defer findings to manufacture success. Only evidence-backed corrections/challenges awaiting an independent reviewer may use the restricted reconciliation-only pre-review path; it cannot authorize ready, CI or merge. Do not require downstream evidence before its producing stage. Preserve focused corrective tests, required automatic draft/ready/synchronize checks and all existing independent-review, CI/security, acceptance and repository protection requirements. Local source PASS alone is not merge authorization.
    - PR-READY-01..06: zero unresolved review threads, no active changes request, latest valid independent PASS on full current HEAD/base, non-draft, mergeable, synchronized with live main.
    - PR-READY-07: authentic completed Codex code review for the exact current HEAD with no unresolved findings. Zero threads alone is not completion. Verify base applicability; any uncertainty blocks merge. Adjudicate findings with source evidence; never resolve solely to obtain green status.
    - PR-READY-08: final learning checkpoint bound to analyzed current review and settled CI evidence under the existing continuous improvement protocol.
    - The helper verifies observable record/state consistency, not independent reasoning, hidden external activity or real test adequacy. Recheck live source and evidence before merge; use exact HEAD matching in the merge command.

    **Granular CI diagnosis template (`gh pr checks`):**
    If CI fails or hangs, do not guess or re-trigger blindly. Query failing checks specifically:
    ```
    gh pr checks $PR --json name,state,bucket \
      --jq '.[] | select(.bucket != "pass" and .bucket != "skipping") | {name, state, bucket}'
    ```

  - Merging directly into `main` or force-pushing is strictly forbidden.
  - **Autonomous merge (no redundant approval):** When all conditions above are met and all CI checks pass, set `PR`, `VERIFIED_HEAD` and `ASSESSMENT` to the checked PR number, full HEAD SHA and fresh feedback assessment file, then perform the squash merge:
    ```
    node quality/automation/review-gate.mjs check "$PR" "$ASSESSMENT" && gh pr merge "$PR" --squash --delete-branch=false --match-head-commit "$VERIFIED_HEAD"
    ```
  - **Post-Merge Verification & Automatic cleanup:** Immediately after executing merge, the Lead Agent MUST verify that GitHub recorded the merge successfully before deleting branches:
    ```
    gh pr view $PR --json state,mergedAt,mergeCommit \
      --jq '{state, mergedAt, merge_sha: .mergeCommit.oid}'
    ```
    Required state: `state == "MERGED"` and `merge_sha != null`.
    ONLY upon confirmed `MERGED` state:
    1. Delete remote feature branch: `git push origin --delete <branch>`
    2. Switch to main and pull: `git checkout main && git pull origin main`
    3. Delete local branch: `git branch -d <branch>`
    If merge verification fails, do NOT delete local or remote branch; report status to Product Owner immediately. Exception: retain a branch only if another open PR explicitly targets it as its base.

### Controlled Continuous Improvement Protocol (Kontrollü Sürekli İyileştirme Protokolü)

**Scope & Standard Compliance (agents.md):** Governs controlled, evidence-based refinement of instructions in `AGENTS.md` across this repository. Follows the official [AGENTS.md standard](https://agents.md/) using standard GitHub Flavored Markdown (no proprietary markup or non-standard syntax). The root `AGENTS.md` establishes repository-wide policy; any subdirectory `AGENTS.md` instructions inherit and narrow scope without overriding parent security or authorization invariants. Contradictions between instructions must be reported and resolved explicitly, never dismissed silently. This protocol serves exclusively to make instructions more accurate, reliable, efficient, and concise; it **never** expands agent autonomy, bypasses security controls, or alters approval boundaries.

#### 1. Continuous Improvement Lifecycle (6-Phase Cycle)

1. **Phase 1 — Learning from Experience (Deneyimlerden Öğrenme):**
   - The Lead Agent MUST analyze confirmed escaped findings when adjudicated, and complete a learning checkpoint before merging or reporting any material task complete. Consider actual source/test/CI/review evidence, omissions, repeated mistakes, user feedback and instruction conflicts. No approval is required for analysis.
   - Check prior proposals by failure mechanism and violated invariant; reuse existing decisions and do not manufacture proposals. Record one concise current disposition using the existing task/PR record (for PRs, use the `review-gate.mjs record` procedure in the task-handoff skill). No eligible improvement is a valid evidenced outcome; missing analysis is not. Do not close the task without the checkpoint. Report the outcome to the owner in plain Turkish.
   - Measure verified post-local-review escapes per eligible PR, repeated mechanisms, missing required evidence and checkpoint completion; distinguish false positives, differing revisions and unverified reports. For a review-method change, use risk-matched blind comparisons and independently adjudicate unique defects against the same source. Require retention of every verified baseline finding on the acceptance sample; additional findings cannot compensate for a missed baseline defect. Report retention, new findings, false positives, and uncertainty separately. Keep measurements in their natural evidence records, not instruction files.

2. **Phase 2 — Formulating Improvement Proposals (İyileştirme Fikirleri Oluşturma):**
   - Improvements may take the form of: adding a necessary general rule, correcting an inaccurate instruction, merging redundant rules, removing obsolete policies, condensing verbose guidance, or improving test/review instructions.
   - Every proposal MUST structure the following six items:
     1. *Identified Problem (Tespit Edilen Sorun):* Exact friction, failure, ambiguity, or inefficiency observed.
     2. *Concrete Evidence (Somut Kanıtlar):* Specific task, commit, CI failure, or test log demonstrating the issue.
     3. *Proposed Solution (Önerilen Çözüm):* Exact proposed wording change or rule adjustment in `AGENTS.md`.
     4. *Affected Rules (Etkilenecek Kurallar):* Specific existing sections and rules modified, merged, or retired.
     5. *Expected Benefit (Beklenen Fayda):* Measurable improvement in agent precision, velocity, or safety.
     6. *Risks & Side Effects (Riskler ve Yan Etkiler):* Potential unintended behavioral changes or regression risks.
   - **No Overfitting:** Propose changes only when evidence demonstrates enduring value. Deduplicate by mechanism and invariant, including pending/approved/rejected proposals; present genuinely new evidence before reconsidering rejected ideas. No new rule is required merely because a checkpoint ran.

3. **Phase 3 — Mandatory User Approval (ZORUNLU Kullanıcı Onayı):**
   - **NO BRANCH, COMMIT, OR PR MAY BE CREATED FOR AN AGENTS.md IMPROVEMENT BEFORE EXPLICIT USER/PRODUCT OWNER APPROVAL.**
   - The Lead Agent presents the 6 structured points to the user in plain Turkish (#ELI5).
   - The user may approve, reject, or request revisions on individual proposals.
   - Unapproved proposals must not be staged, committed, or pushed.
   - Rejected proposals must never be re-proposed without substantial new empirical evidence.

4. **Phase 4 — Implementation of Approved Proposals (Onaylanan Fikirlerin Uygulanması):**
   - Upon receiving explicit user approval:
     1. Lock the scope strictly to the approved proposal; scope expansion is prohibited.
     2. Create a dedicated initiative branch (e.g., `docs/agents-continuous-improvement` or `docs/...`).
     3. Prepare the exact `AGENTS.md` edit, preserving document coherence and removing obsolete or redundant text.
     4. Execute applicable verification checks (markdown formatting, link validity, rule consistency).
     5. Submit the change via a dedicated pull request for independent review.
   - If unexpected requirements or new ideas emerge during editing, stop and seek fresh user approval before expanding scope.

5. **Phase 5 — Independent Review & Verification (Test ve Bağımsız Denetim):**
   - Every `AGENTS.md` PR must undergo independent review by a dedicated, read-only Denetçi Subagent operating in a strictly separate context (`STRICT READ-ONLY`).
   - The Denetçi verifies against eight mandatory criteria:
     1. *Scope Fidelity:* Conformance strictly to the user-approved scope.
     2. *agents.md Standard Compliance:* Standard CommonMark/GFM formatting, no proprietary markup.
     3. *Rule Consistency:* No contradiction with existing root or parent governance policies.
     4. *Security & Authority Boundary:* Zero weakening of security, permissions, or approval gates.
     5. *Clarity & Actionability:* Instructions are concise, unambiguous, and directly executable.
     6. *No Historical Bloat:* No commit logs, incident post-mortems, or changelogs inside `AGENTS.md`.
     7. *No Regression:* Preserves all existing invariants and prevents behavioral degradation.
     8. *PR Readiness:* Verify applicable readiness criteria for the review stage; the independent PASS precedes ready. Final pre-flight criteria apply at merge, not before Codex has been triggered.
   - Review standards must never be relaxed to fabricate a passing outcome. If any criterion fails, the verdict is `CHANGES REQUIRED` or `BLOCKED`; merge is prohibited.

6. **Phase 6 — Merge & Continuous Observation (Birleştirme ve Sürekli İzleme):**
   - The Lead Agent may squash-merge the PR autonomously without redundant per-PR user confirmation ONLY WHEN:
     - Explicit prior user approval was recorded for the exact proposal.
     - The change is strictly within approved scope.
     - All mandatory CI and PR readiness checks are GREEN.
     - Independent Denetçi review has issued `REVIEW-PROVENANCE-v1 PASS` on the exact HEAD SHA.
     - Repository branch protection and mergeability checks are satisfied.
   - Following merge, verify the actual outcome and observe the impact in subsequent tasks; feed material new evidence back into Phase 1, updating the existing record when the evidence or disposition materially changes.

#### 2. Brevity & Document Discipline (AGENTS.md Dosyasını Sade Tutma)

`AGENTS.md` is an enduring, actionable operational handbook for AI agents—**not a historical repository, error log, or changelog.**

- **Retain in `AGENTS.md`:** Current, active, and binding rules; directly actionable instructions; security boundaries; testing criteria; concise process workflows.
- **Exclude from `AGENTS.md`:** Historical improvement records, changelogs, superseded rule versions, detailed error post-mortems, CI/test stdout dumps, exhaustive review transcripts, and chronological decision histories. These belong in Git commit history, GitHub Issues, PR descriptions, and CI logs.
- **Editorial Discipline (all project/task files):** Before writing any line, ask whether it will serve the file's purpose in future work. Keep only necessary, actionable information; remove obsolete or duplicate content. AGENTS.md owns binding policy; skills own their operational procedures; tasks own actionable scope/acceptance; code and tests own behavior. Refer to the single authoritative rule only when necessary. Keep indispensable current evidence in its existing PR/CI record; do not copy history, case lists, logs or references into instructions or task bodies. Preserve required provenance, safety and traceability. Never create a parallel learning archive.

#### 3. Immutable Governance & Safety Invariants (Değiştirilemeyen Güvenlik İlkeleri)

The following ten rules are absolute and binding across all improvement cycles:

1. **No Self-Approval:** An agent can never approve its own improvement proposal or its own authored diff.
2. **Mandatory Prior Approval:** No branch, commit, or pull request may be created without explicit user/Product Owner approval.
3. **No Re-submission without New Evidence:** A proposal rejected by the user cannot be re-proposed without significant, newly demonstrated evidence.
4. **Strict Scope Confinement:** Approved scope cannot be expanded silently during implementation.
5. **No Indirect Propagation:** Unapproved ideas cannot be introduced indirectly through adjacent documentation, rules, or skill files.
6. **No Security Degradation:** Security controls, authorization chains, resource custody, and user approval mechanisms can never be weakened or relaxed.
7. **Fail-Closed Independent Review:** If the independent Denetçi review fails or cannot be executed, merge is strictly blocked; PASS cannot be inferred.
8. **No Rule Bypass:** Repository protections, all pre-flight readiness checks defined above, and zero-cost constraints cannot be bypassed.
9. **Traceability & Reversibility:** Full Git provenance and clean revertibility must be maintained for every revision.
10. **Self-Referential Immutability:** These ten safety invariants can never be modified, bypassed, or weakened through the continuous improvement protocol itself.



# DoğruAdres project constitution

Mercur is the marketplace engine. DoğruAdres is the product and domain layer built on top of it.

Follow [DoğruAdres engineering principles §11](#11-product-scope-and-dependency-boundaries) for product scope, dependency boundaries and source-only repository rules. DoğruAdres is the development target. Never edit Mercur or Medusa upstream source; the historical escalation list below does not authorize such edits. Continue independent authorized project work when a dependency issue blocks only one operation.

## Owner-facing communication — mandatory #ELI5 rule

**Scope:** Applies to the Lead Agent, all Subagents, and read-only Denetçi when communicating with the Product Owner. This is a presentation rule, **not** permission to weaken security, reduce source coverage, conceal failures, alter evidence, or override any existing approval/review gate.

- Explain outcomes to the Product Owner in **plain Turkish, #ELI5 style**. Assume no prior knowledge of software engineering, GitHub, authentication, databases, or CI. Be respectful and adult, not childish.
- Lead with the real-world meaning: **what works for a user, what does not yet work or remains unverified, why it matters, and what happens next**. Do not lead with acronyms, SHAs, commands, error codes, or unstructured test logs.
- On first use, explain unavoidable terms in simple Turkish: e.g. PR = code-change proposal under review; CI = automated checks; HEAD/base = the exact proposed/reference code revisions; merge = adding reviewed changes to the main code branch. Keep precise identifiers, links, commands, and evidence in a short technical appendix or existing GitHub record when necessary.
- Translate statuses without changing their meaning: `PASS` = doğrulandı; `FAIL` = test başarısız; `BLOCKED` = engel var, doğrulama/işlem tamamlanamadı; `NOT TESTED` = henüz denenmedi. A green CI, mock/unit test, Agent assertion, partial review, or merge is **not** proof of an accepted real user journey.
- For an actionable blocker, explain **the precise missing proof/permission**, its practical consequence, the **smallest safe next action**, and whether the Agent or Product Owner must perform it. If a real unresolved Product Owner choice is required, name the user impact, one exact question, **at least two options and a recommended option** with the canonical link; otherwise proceed independently within existing authorization. Never repeatedly seek an approval already granted.
- Keep normal progress updates proportionate; at the end of each task or milestone, use exactly these three Turkish headings:
  1. **Ne çalışıyor?**
  2. **Ne eksik veya riskli?**
  3. **Şimdi ne yapılacak?**
  State only supported outcomes; show evidence links and distinguish observed facts from assumptions. Do not reproduce long console output in owner-facing summaries.
- Agent executable task instructions and code remain **English**. New GitHub Issue titles, acceptance criteria, and user-facing reports remain **Turkish**. Source code, identifiers, test commands, review provenance, and canonical records retain their exact technical meaning. Reviewers must still inspect complete relevant source and report all findings precisely, even if the summary is simplified.
- If asked for deeper technical detail, provide it separately without replacing or changing the plain-language conclusion. Never use simplification to hide a security concern, an unresolved independent-review requirement, a discrepancy in revisions, or a failed/untested path.


## Lider Ajan — raporlama ve koordinasyon formatı

When reporting overall task progress or coordinating multi-step work, the Lead Agent organizes updates in this clear structure:

1. **Özet Durum (#ELI5):** The mandatory three-question summary (**1. Ne çalışıyor? 2. Ne eksik veya riskli? 3. Şimdi ne yapılacak?**).
2. **Ajan ve Alt Ajan Durumu (Subagents Status):** Active and completed subagents (Denetçi, Worker, Research, QA) with their assigned scope, status, and outcome.
3. **Açık Pull Request'ler ve Dallar (Branches):** Active PRs, target branches, CI run status, and Denetçi review states.
4. **Bekleyen Kararlar (Gerektiğinde):** Only genuinely unresolved Product Owner decisions, each with impacted user flow, one specific question, two safe options (A/B), a recommendation, and the canonical issue link. Omit if none.
5. **Durum Göstergesi (Status Indicator):**
   - 🔴 **Kırmızı:** Product Owner kararı veya dış onay gerekiyor.
   - 🔵 **Mavi:** Alt ajan yanıtı, bağımsız denetçi incelemesi veya bağımlılık doğrulaması bekleniyor.
   - 🟡 **Sarı:** Devam eden test koşumu veya CI işlemi.
   - 🟢 **Yeşil:** Güvenli, bağımsız ve engelsiz ilerleyen aktif geliştirme.
   - ⚪ **Beyaz:** Eksik, çelişkili veya henüz doğrulanmamış durum.


## Required Mercur workflow

Before nontrivial framework-facing changes, verify the actual installed package versions, relevant bundled Mercur docs, project code and generated types. Use matching official Medusa docs for Medusa-specific behavior. If the installed sources are unavailable to the reviewer, identify what could and could not be verified; never invent an API contract or assume a feature is missing.

## Mandatory challenge and reuse-before-build gate

**Applies to every authorized developer/executor before proposing or implementing a new feature or architectural component.** A Product Owner request describes a desired outcome; it does **not** establish that the requested implementation is necessary, that an equivalent capability is missing, or that a new architecture has been approved.

1. **Validate the goal, not the proposed implementation.** Compare the request with approved DoğruAdres requirements and security/domain boundaries. Identify incorrect premises, needless duplication, hidden tradeoffs and simpler or safer alternatives. Respectfully explain a better approach with evidence; ask the Product Owner only for genuine unresolved product decisions or new permissions.
2. **Inspect the installed platform and existing project first.** Check relevant actual package versions, enabled Medusa commerce modules, Mercur modules/plugins/blocks, built-in APIs, workflows and hooks, providers, auth/authorization behavior, dashboard/SDK components, configuration, generated types, and existing DoğruAdres source/tests. A request to "build" something is never proof that Medusa, Mercur or the project lacks it. Search only task-relevant surfaces, without exhaustive repository inventories by default.
3. **Verify the supported way to reuse it.** Start with installed, version-matched Mercur docs under `node_modules/@mercurjs/docs`; consult matching official Medusa docs and relevant upstream source/release notes when necessary. Check real integration and permission boundaries before assuming a built-in feature is suitable. Distinguish AVAILABLE, REQUIRES CONFIGURATION/EXTENSION, GAP CONFIRMED and UNVERIFIED; never claim absence solely from an unsuccessful search.
4. **Prefer the least custom solution.** Reuse/configure an existing supported capability first; otherwise extend it through documented public APIs, workflow hooks, modules, links, subscribers, providers, or small project-owned adapters. Design new project-owned functionality only for a verified unmet approved requirement. Do not recreate existing identity, commerce, marketplace, or platform primitives; do not modify upstream internals or bypass security to avoid integration work.
5. **Record a concise decision before implementation.** State the desired user outcome, discovered existing capability and evidence, actual remaining gap, recommended reuse/extension/build option, important tradeoffs and authorization boundaries, and the smallest decisive acceptance/negative check. When reuse fully meets the goal, do not write new code. Keep this preflight proportional: reuse valid earlier findings and stop researching when more inspection would not change the decision.

This gate supplements existing approval, source, version-matched documentation, end-to-end acceptance and evidence requirements. It does not authorize implementation, dependency changes, database writes, core patches, publication or a merge.

## Binding Person–legal Organization–Store product model and architecture-conformance gate

**Product Owner clarification (29 October 2026; [M0 B22 #252](https://github.com/DenizOner/DogruAdres/issues/252)):** DoğruAdres does **not** legally adjudicate or certify a natural person's right to represent a company or a company's legal title to a store. Registration documents are collected for platform administration, verification, safety and audit, NOT a legal proof service. Here, "legal Organization" means **tüzel kişi**, and "proven legal ownership" in earlier engineering notes means a **platform-approved, auditable Organization↔marketplace-Store association**. Never require a court, notarial certification, legal attestation provider or new legal review gate solely because of that wording. The approved distinction remains: current Person + active Organization membership + explicit operation permission + platform-recorded Organization↔Store association + independent Store lifecycle/native role; missing/stale/unapproved association denies. Document requirements, safe retention, reviewers, exceptions and ownership-change processes must be taken only from approved decisions; do not fabricate documents, approve existing sellers automatically, or reveal any document/PII in public logs. Older interpretations in this section yield to this scoped clarification without weakening permissions, data isolation or independent acceptance.

**Authority:** approved [#23 DA-ID-001](https://github.com/DenizOner/DogruAdres/issues/23), [#24 DA-ID-002](https://github.com/DenizOner/DogruAdres/issues/24), [#36 DA-ORG-001](https://github.com/DenizOner/DogruAdres/issues/36), [#37 DA-ORG-002](https://github.com/DenizOner/DogruAdres/issues/37), [#40 DA-ORG-005](https://github.com/DenizOner/DogruAdres/issues/40), [#42 DA-ORG-007](https://github.com/DenizOner/DogruAdres/issues/42), [#43 DA-ORG-008](https://github.com/DenizOner/DogruAdres/issues/43), [#47 DA-SEC-003](https://github.com/DenizOner/DogruAdres/issues/47), [#54 DA-APP-001](https://github.com/DenizOner/DogruAdres/issues/54), [#61 DA-APP-008](https://github.com/DenizOner/DogruAdres/issues/61), [#76 DA-MKT-009](https://github.com/DenizOner/DogruAdres/issues/76), [#81 DA-FIN-001](https://github.com/DenizOner/DogruAdres/issues/81), and Product Owner's Option A / D6 [#217](https://github.com/DenizOner/DogruAdres/issues/217). The 29 October 2026 Product Owner clarification is recorded in [#203](https://github.com/DenizOner/DogruAdres/issues/203#issuecomment-6495092589). This is a binding product-model interpretation, **not** authorization to fabricate currently missing legal-ownership links, migrations, roles, screens or test evidence.

1. **One human, one sign-in.** A natural person uses one canonical `Person` and first-party opaque personal session to access authorized personal, legal-organization and platform-staff contexts. Technical Medusa/Mercur `user`, `member`, `customer`, `seller` and `vendor` concepts are adapter/auth, module or store records **not distinct DoğruAdres human business identities or separate buyer/seller/vendor sign-in panels**. Do not mirror upstream UI nomenclature, authentication or navigation as approved product requirements merely because an upstream app exists. Server-only verified actor binding is required; no browser-visible native actor JWT or implicit email identity merge.
2. **Legal entity is the commercial principal.** Only an eligible, active legal `Organization` buys and sells; it may own multiple independently authorized/approved `Store` records. Each Store has one currently authoritative legal Organization owner, subject to the approved lifecycle; Store approval, pricing, balance, suspension and permissions are scoped per Store. A person or technical `Seller`/`Customer` record is not the legal buyer/seller, and Mercur `Seller.is_owner` is not a DoğruAdres protected Organization Owner. Personal buying and second login are not acceptable workarounds.
3. **Separate access scopes; unified user experience.** The visitor selects an authorized Organization within a consistent personal/workspace experience; buying and selling are permitted capabilities of that Organization, not mutually exclusive account types or mandatory standalone panels. Keep personal resources independent from Organization selection. Platform staff requires a separate explicit grant and cannot see Organization-private data by default. A display tab, launcher app ID, preference, sector flag, actor binding, Member–SellerMember join, selected seller ID or accessible upstream dashboard URL **never** creates legal ownership, Store entitlement, procurement rights or authority.
4. **Request-time complete authority chain.** For every protected commercial read/write (including API, workflow, job, search, cache, export and file), prove from authoritative current records: authenticated canonical Person → active Organization/membership → explicit action permission and legal Organization eligibility → **proven Organization↔Store/Seller ownership relationship** (when Store-scoped) → live Store/Member/Seller/SellerMember status and native downstream role as applicable → server-resolved resource context. For buying, select/validate the Buyer Organization before commercial cart/checkout; independently enforce Store-specific Buyer Organization blocks and no silent partial checkout. Recheck revocation/epoch and coherent authorization Policy A as applicable. Missing/inconsistent links or ambiguous data **fail closed**; do not infer them from native Seller membership, matching email, a URL/header or a prior test fixture. Do not claim that a successful `/vendor/members/me` read proves Organization-owned commerce authority.
5. **Cross-layer conformance preflight before implementation.** For identity, Organization, Store, marketplace, access or launcher work, inspect relevant canonical decisions (including later scoped amendments), installed Medusa/Mercur versions and **both** existing DoğruAdres backend/frontend contracts. Map the intended user journey through Person, Organization, Store, native actors, storage, UI, API, middleware, workflow, audit and relevant negative paths. Classify each link **READY AND SUFFICIENT / CONFIGURATION OR OFFICIAL EXTENSION REQUIRED / GAP PROVEN / UNVERIFIED**. Do not select a technical `vendor` dashboard or `buyer` storefront as product UX by default; do not implement a convenient narrow adapter as if it satisfies the full legal-resource contract.
6. **Architecture correction must be complete, not cosmetically minimal.** When a wrong foundational premise is proven, examine its entire affected behavioral and data-flow surface before designing the replacement. Reconcile UI language/navigation, API/DTO, ownership models, persistence/migration compatibility, roles/policy, existing records, integrations, tests and independently reviewed evidence as needed for one coherent approved product outcome. Reuse supported platform primitives; neither broad rewrites nor quick labels/proxies are authorized substitutes for proved, end-to-end correctness. Identify missing cardinality, migration and compatibility decisions explicitly; preserve existing data and rollback. Separate already-approved invariants from still-open recovery/ownership-transfer/branch/checkout policy; never silently fill those gaps.
7. **Mandatory negative acceptance and review.** Demonstrate one Person operating across two independently authorized Organizations and multiple Stores, both buying/selling where authorized; reject wrong Person, foreign Organization/Store, forged context, mismatched legal owner, suspended/unapproved Store, revoked membership/ownership, stale actor, staff bypass, expired/locked session, cached cross-tenant data and replay. Verify per-Store financial separation and buyer-blocking only in their approved functional scope; do not run unapproved payment or production writes. Test real browser/HTTP/database and persistence for changed risks, obtain independent exact-source review, and distinguish scoped checks from full acceptance. Retain unaffected existing PASS; do not claim multi-Store or combined-commerce PASS from a single native actor GET.
8. **Guardrail against recurrence.** Before any design, code, Agent assignment or acceptance statement affecting these domains, write down in the *existing* Issue/PR: (a) the real visitor and legal principal, (b) source-owned authority chain and explicit missing links, (c) which Mercur/Medusa actor types are merely internal, (d) relevant negative path, (e) exact evidence and its limits. Challenge contradictions with older suggestions or UI labels against binding decisions; treat proposals, historical interpretations and old technical implementation as nonauthoritative where they conflict. If a fundamental design correction needs a new substantive product/security decision, stop only that unsafe operation and surface the single remaining choice; continue independently authorized work.

This gate supplements, and does not replace, the mandatory reuse-first rule, independent source review, explicit write/migration/resource permissions, protected `main` branch, and evidence requirements.

## Canonical project decision lookup

Before DoğruAdres architectural or domain work, read this root `AGENTS.md`, the relevant current source/tests, and the **specific approved decisions necessary for the task**. Prefer a self-contained Agent handoff that embeds their full applicable scope, exact SHA, known limitations and accepted invariant text; a GitHub Issue link is a provenance/synchronization pointer, not by itself a requirement to reread entire historical threads. Consult the latest canonical `[DEC DA-*]`/`[DEC ADR-*]` Issues, the [decision index #141](https://github.com/DenizOner/DogruAdres/issues/141), or active work/QA Issue **only when** the instruction lacks a decision, evidence is stale or contradictory, the scope changes, or a final authorization is required. Do **not** use removed project `docs/` files as a second operational authority. If necessary authoritative material is unavailable, stop that affected decision rather than guessing at business/security/financial policy.

## OWASP-first security implementation (Product Owner approval, 2026-10-24)

Canonical decision: [Issue #244](https://github.com/DenizOner/DogruAdres/issues/244).
For **every** DoğruAdres frontend and backend development change, before writing code identify the applicable and proportionate security requirements from [OWASP ASVS 5.0.0](https://asvs.owasp.org/) and the relevant OWASP Cheat Sheets; use [OWASP Top 10:2025](https://top10.owasp.org/2025/) to prioritize risk. Inspect actual request/response, Medusa/Mercur middleware, actor/tenant/target, secrets and side effects first. Test the meaningful security boundaries of the **changed** real flow, including authorization, identity disclosure, token/session/replay, injection, CSRF, SSRF, TLS, unsafe redirects, error handling and data integrity as applicable. Do not claim broad OWASP compliance from a passing unit suite or a design prototype. Do not add unnecessary infrastructure, repetitive tests or independent approval ceremonies that are not otherwise required. Existing DoğruAdres frontend/backend code must also undergo the risk-prioritized retrospective audit managed by #244; respect protected data, project scope and no-paid-services policy.

**Contextual product security communication:** User-visible explanations must be truthful, relevant and proportionate. Payment/security-sensitive screens may explain concrete safeguards and risks when that helps a user's decision. Do not add fabricated guarantees, unverifiable compliance claims, infrastructure/tool advertising, raw internal IDs or technical audit slogans to ordinary UI. Never suppress genuine legally required notices or the SMTP/network fields an authorized administrator needs. Protect unauthorized users from discovering others' identities, organizations, memberships or existence; apply server-side scope checks and data minimization, not just visual masking. Use #243 and #242 for detailed functional acceptance.

## Core modification rule

**Do not modify Mercur or Medusa upstream core, installed dependency source, or create a fork.** Use available official extension points first, then project-owned modules/providers/workflows/subscribers/adapters. If these are insufficient, document the verified gap and present the separate architecture decision to the Product Owner; **do not implement upstream changes, patches, private-internal dependencies or forks** under the current authorization. Continue unaffected safe project work.

## Permanent cost and GitHub Issue language policy

**Binding Product Owner decision: [#211 — GÜV-ÜCRETSİZ-001](https://github.com/DenizOner/DogruAdres/issues/211) (2026-10-20), final and non-negotiable.** No paid plan, trial that can convert to paid, subscription, SaaS capability, license, add-on or software may be proposed, used or planned for DoğruAdres. This explicitly includes GitHub Pro/Team/Enterprise. Do not offer an upgrade to solve a technical blocker.

- If an essential capability is unavailable for free, report **FREE-PLAN CAPABILITY BLOCKED** and propose only genuinely free alternatives; never misrepresent a process check as enforced platform security. Free access alone does not authorize private data transfers, provider connections, new closed-source dependencies, production access or architecture changes.
- **Current GitHub Free/public visibility and protections:** this personal GitHub repository is intentionally **public** for free standard hosted-runner capacity. Public GitHub Free supports real protected-main rulesets; verify the actual live rules, current PR exact HEAD/base and applicable CI rather than assuming enforcement. Technical merge follows independent #208 provenance, verified CI, and normal authorized squash merge. This visibility choice never approves paid services, protected data access, bypass or deployment.
- Write new GitHub Issue titles, user-facing descriptions, acceptance criteria and progress reports in **Turkish**. Prefer Turkish in PR summaries. Engineering/AI Agent executable instructions are in **English**. When translating old Issues ([#212](https://github.com/DenizOner/DogruAdres/issues/212)), keep immutable historic evidence, original statuses, source code symbols and IDs intact.
- GitHub Project status, a completed research issue or a successful CI run is never Product Owner approval or completed feature acceptance.

### Current independent-review and merge authorization (#208)

**Binding canonical decision: [#208](https://github.com/DenizOner/DogruAdres/issues/208).** Within an already authorized delivery scope, all PR merge operations and independent review gates are strictly governed by the authoritative **[Merge Gate & Pre-flight Readiness Check](#verification-ladder--delivery-gates)** at the top of this document. Merging directly into `main` or force-pushing is strictly forbidden. Successful code merge is **not** automatic product/module/browser acceptance or authorization to deploy.

Existing **separate Product Owner decisions** are still required before new product/security/architecture policies, major dependencies, forbidden-cost services, destructive data/migration operations, production deployment, repository security settings, and other explicit approval-bound actions. This general merge policy does not authorize those actions or override an explicit PR-specific hold.

### Reviewer provenance and operational separation (binding #208)

GitHub `DenizOner` credentials identify the shared **transport/account**, **not** the specific agent or human executing the work. Independence here is **documented operational separation**, not authentication-level proof.

1. **Identify actual writers:** In the PR record, distinguish the GitHub account from the real authoring agent context (Lead Agent or Worker Subagent).
2. **Assign a separate read-only reviewer (Denetçi Subagent):** Provide the exact target and approved boundaries, withholding author conclusions until the reviewer has independently derived acceptance and adversarial scenarios from source. Use the existing independent-pr-review skill; same model or separate window alone does not establish effective review.
3. **Independently inspect complete source:** Trace changed outcomes through affected unchanged producers/consumers and actual user-to-storage paths; independently challenge negative, security, concurrency, failure, lifecycle and regression behavior and test sufficiency. Review exact diff, relevant whole files, decisions and real evidence. Missing mandatory source or proof blocks PASS; CI is complementary, not independent review.
4. **Structured report:** Use the exact `REVIEW-PROVENANCE-v1` format in [.agents/skills/independent-pr-review/SKILL.md](.agents/skills/independent-pr-review/SKILL.md). Reconcile conflicting current findings explicitly; never overwrite a negative verdict to fabricate PASS.
5. **Fail closed without credible separation:** An authoring agent reviewing its own code, a reviewer without primary-source coverage, or only green CI **cannot** grant independent `PASS`. State `INDEPENDENCE UNVERIFIED / BLOCKED` if there is no credible separate execution.
6. **Changes invalidate affected proof:** If a reviewer edits any code, it becomes a writer of that change; review must be re-executed by a distinct context. A new HEAD or base requires fresh applicability checks, with risk-proportionate re-review and CI.

**Read-only review task directive (English, for the Denetçi Subagent):**
> Review `DenizOner/DogruAdres` PR `<number>` at exact `<head SHA>` against `main` `<base SHA>`. You did not author this change. Do not treat author summaries or another review as evidence. Without changing repository files, refs, branches, worktrees or application data, independently inspect the complete git diff/changed files and relevant canonical #208 / AGENTS / ADR rules; verify actual CI and security/test coverage, report missing/unexecuted checks. Return `REVIEW-PROVENANCE-v1` with your real execution provenance, full SHAs, source coverage, findings, evidence links, and `PASS`, `CHANGES REQUIRED` or `BLOCKED`. Do not merge or perform data writes as part of read-only review.

## Direct local execution and safe Agent execution

**Direct execution is the standard operating model.** The Lead Agent and Subagents execute directly on the local workspace (`d:\DogruAdres`) using native filesystem, terminal, test, and git tools. GitHub remote refs and reviewed PRs remain the canonical record of committed work and shared milestones.

### Subagent task delegation contract

- When the Lead Agent delegates work to a Worker Subagent, the instruction MUST specify: repository `DenizOner/DogruAdres`, working directory, **exact authorized branch/worktree**, target ref, authorized file scope, forbidden files/resources, required tests, and stop conditions.
- **Read-only target preflight:** Before mutation, verify Git status, current branch, clean working tree or isolated worktree, and remote tracking. Do not overwrite unstaged work or dirty files without authorization.
- **Author handoff:** Trace the approved outcome end to end, including unchanged consumers/producers, ingress, permissions, persistence, failure and concurrent paths. Run risk-relevant real positive/negative/regression checks; for new public routes verify both ingress layers and actual relay. Follow the task-handoff skill for closure.
- **Pushing work:** Each authorized coding task ends with a normal non-force push of commits to the **authorized review branch**, verifying with `git status` / `git ls-remote`. Never push directly to `main` or force-push.
- When push is rejected, remote advances, or tests reveal a security failure: **do not force-push or reset.** Preserve work, report the issue, and safely reconcile.

## Permanent roles and decision rights

Before performing project work, read and follow [DoğruAdres engineering principles §10](#10-roles-and-decision-rights), including the Product Owner, Lead Agent, and specialized Subagents. This policy does not expand task authorization, establish an arbitrary hierarchy, or replace existing approval gates.

## Product decision rule

The agent system does not independently decide product behavior, business rules, architecture boundaries, payment policy, security policy, dependency strategy, or destructive data behavior.

When an action depends on a genuinely unresolved product or high-risk policy decision, stop **only that affected action**, report the decision needed using #ELI5 format, and continue independently authorized work. Do not transform missing optional details into artificial project-wide blockers.

## Approval gates

External Product Owner approval is required for:

- any proposal to change upstream Mercur/Medusa core (currently prohibited; an approval-gate entry is **not** authorization)
- fork or upstream patch strategy (currently prohibited under the same no-core rule)
- new major dependency
- domain ownership/boundary change
- database ownership/schema architecture change
- destructive migration
- public API breaking change
- authentication/authorization architecture
- security-boundary change
- payment/payout behavior
- breaking product behavior
- data deletion or retention change
- adoption of a free but closed-source third-party service (subject to separate security, privacy and license approval; paid services are prohibited under #211)

## Known-baseline classification

Agents must distinguish:

1. upstream known issue
2. temporary compatibility adjustment
3. DoğruAdres customization

Never silently turn an upstream issue into project-owned maintenance work.

## Resource rule

Follow the mandatory resource custody and Windows laptop development constraints defined in **[Local Execution, Isolation, and Resource Custody (#229)](#local-execution-isolation-and-resource-custody-229)** and **[§12B Local resource custody and exact-target preflight](#12b-local-resource-custody-and-exact-target-preflight-p0-workspace-discipline)**. Prefer targeted builds/tests, preserve dirty files/volumes, and never trade away security, data safety, or necessary end-to-end checks to save resources.

## ASVS 5.0.0 auditor skill — use without new test gates

For an explicit complete OWASP ASVS 5.0.0 audit, baseline/gap assessment, or security risk that warrants a requirement-by-requirement matrix, follow [.agents/skills/owasp-asvs-5-auditor/SKILL.md](.agents/skills/owasp-asvs-5-auditor/SKILL.md). It is an evidence method, **not** an additional mandatory 345-check suite for each PR. Routine changes continue selecting only relevant ASVS controls under [#244](https://github.com/DenizOner/DogruAdres/issues/244) and [.agents/skills/security-source-review/SKILL.md](.agents/skills/security-source-review/SKILL.md). For an explicitly complete audit inventory all 345 requirements and identify justified N/A, NOT TESTED and BLOCKED; never infer PASS from absent evidence.

The risk-gated testing cadence immediately below remains authoritative: draft pushes retain genuinely running Foundation static and API build requirements plus focused early real/negative tests as risk demands; ready PRs run all applicable mandatory CI and acceptance gates. Reuse exact-revision valid evidence; rerun only affected proofs. Do not add workflows, heavy per-commit scans, infrastructure, cost, or additional independent reviewers through this skill. It cannot replace the genuinely separate read-only [.agents/skills/independent-pr-review/SKILL.md](.agents/skills/independent-pr-review/SKILL.md), #208 merge/CI gates, CodeQL, WCAG 2.2, or test/production authorization.

## WCAG 2.2 manual audit skill — complement existing automatic Chrome coverage

For an explicit complete WCAG 2.2 evaluation, an accessibility-focused UI change, an inconclusive axe-core result, or an applicable independent UI acceptance review, use [.agents/skills/wcag-2-2-manual-audit/SKILL.md](.agents/skills/wcag-2-2-manual-audit/SKILL.md). First reuse the **actual, exact-revision** `axe-core` WCAG 2.2 A/AA subset from the existing Foundation B22 Chrome/HTTPS/disposable PostgreSQL journey; it covers only selected live scopes and does **not** establish WCAG conformance. Apply focused human keyboard, screen reader, zoom/reflow, contrast, meaning, touch/drag, MFA and dynamic-state checks only to changed or otherwise applicable user journeys. Inventory all 86 current WCAG 2.2 criteria only when a complete audit is expressly requested. The skill is an evidence guide, **not** an extra required workflow, 86-tests-per-PR policy, new reviewer, certification or merge permission. Missing manual/AT evidence remains NOT TESTED or BLOCKED, never PASS. Retain #208 independent review and all real security/CI acceptance gates.

For every UI change involving new or modified screens, the **[UI design system and Stitch MCP design strategy](#design-system-and-stitch-mcp-design-strategy-product-owner-approval-2026-11-22)** must be applied before authoring any HTML/CSS/component: confirm Mercur/Medusa component reuse first, then adapted overrides, then Stitch-generated supplement for confirmed gaps.

## Risk-gated testing and independent review cadence (Product Owner approval, 2026-11-10)

- **Draft = active development, not acceptance.** Run focused checks and the smallest decisive real HTTP/database/browser/security-negative checks as soon as changed risk warrants. For **application/code PRs**, keep required Foundation static and **real API build** running on draft pushes; only nonrequired heavy jobs may be deferred to ready when risk permits. For independently approved **document-only** changes, the protected-base classifier may intentionally run a **document-only sentinel** for the required API context while the actual API compilation and heavy jobs remain **SKIPPED / NOT TESTED**; never describe the sentinel as an executed API build or extend this exception to code/configuration behavior changes. `workflow_dispatch` and scheduled governance checks retain their own scope. Do not defer a dangerous assumption to save CI.
- **Ready for review = stable change with independent source PASS, not product acceptance.** Obtain the exact-revision independent source PASS and applicable draft proof before marking ready; ready-triggered checks and Codex remain separate final gates. Missing mandatory draft proof blocks ready. `ready_for_review` starts applicable PR workflows; subsequent ready-PR pushes run them again. A required code test skipped without an authorized classification, an old green run or a scoped manual test is not a substitute for fresh applicable exact-source CI. A **docs-only** ready PR may undergo a scoped document review without pretending it has product UI/HTTP/DB acceptance.
- **One independent reviewer by default.** Use separate acceptance and adversarial passes; add specialized read-only reviewers only when risk warrants. Reconcile author/test evidence after independent source analysis; correct blocking findings and revalidate affected evidence on the new exact HEAD/base. Codex is complementary, never a replacement.
- **Plan cross-PR integration before it becomes a delivery gate.** At the earliest preflight revealing that approved tasks share a runtime/contract/fixture or require joint acceptance, record in their existing task Issues the **bounded combined-test executor/owner**, user/authorization/negative journeys, planned same-source-tree HEAD/base proof, exclusive writer for shared files/ref/DB, already-authorized free runner, branch/event/test guards, test names that must actually execute, sequence and stop/failure conditions. Check those guards against the planned authorized integrated ref before the first combined run. No automatic new branch, environment, workflow, cost or permission; unrelated PRs need no extra integration gate. If exact combined execution is unavailable, record `NOT TESTED / BLOCKED` for **joint acceptance only** and keep independent safe work moving; do not convert separate green runs into combined PASS.
- **Avoid blind retries and reports.** Identify failed component and root cause; without a source change, rerun only the failed job when safe. With a new HEAD or relevant base/risk change, run all applicable required checks. Reuse unchanged scoped PASS evidence only after verifying it still applies; never conceal FAIL/NOT TESTED/BLOCKED.
- **Diagnose repeated intermittent shared failures before retrying.** Bind the first actual failed predicate/source line, exact job/HEAD/base/runner and preceding signals; distinguish stale browser phase labels or downstream summaries from a demonstrated root cause. Propose the smallest in-scope authorized, fail-only diagnostic: bounded enums/booleans, **never** identities, protected DOM text, tokens or raw payloads. Keep existing justified timeouts and acceptance assertions, authorization/CSRF, persistence and negative checks intact.

## Documentation and evidence router

Current product and architecture decisions live in their canonical GitHub Issues; detailed execution evidence belongs once in the affected Issue/PR, not in this policy. Agent-executable rules belong here. Remove superseded instructions instead of keeping a second historical rulebook, avoid duplicate project-specific docs directories and never copy Mercur framework manuals into this repository.

## Authority / precedence model

1. Explicit, dated and applicable Product Owner approvals—including newer scoped supersessions recorded in canonical GitHub Issues—govern product and action authorization. A later approved decision can supersede older wording in this file; flag and correct the stale wording rather than obeying it blindly.
2. This root `AGENTS.md` governs **agent execution** within authorized scope. Canonical `[DEC DA-*]`, `[DEC ADR-*]` and invariant Issues govern the approved product/architecture decisions and their exact boundaries. Neither an Issue label nor a prior agent recommendation grants execution or merge permission.
3. Installed version-matched Mercur documentation and relevant official Medusa APIs define supported framework contracts; current code, generated types, actual runtime and focused tests establish implementation evidence. If docs and runtime disagree, investigate the cause; neither source automatically changes approved policy.

Treat approval, implementation, CI, security acceptance and deployment authorization as **separate claims**. Report material conflicts and preserve the last confirmed safe state rather than guessing.

## Approved DoğruAdres delivery workflow

- **Treat the approved end-to-end outcome and its acceptance criteria (including negative/security criteria) as the unit of progress.** Identify what remains to pass, then complete authorized investigation, implementation, targeted tests, fixes, evidence review and safe cleanup toward that outcome. Do not manufacture micro-tasks, speculative research, extra infrastructure or ceremonial checkpoints unless they are needed for acceptance, safety or a real blocker. Commits, CI and independent reviews remain evidence gates, not automatic requests for repeated user approval. Work on the existing authorized initiative branch unless a separate branch is genuinely justified; preserve all mandatory authorization and independent exact-PR merge/deploy gates.
- **Mandatory independent task-completion gate:** Preserve the complete original user-authorized parent scope and subsequent amendments; slices/PRs cannot reduce it. Before claiming a user-assigned task or module complete, follow [task-completion-audit](.agents/skills/task-completion-audit/SKILL.md): obtain an independent read-only GAP audit of the entire integrated outcome, resolve and independently revalidate all required gaps, and pass the task-level completion check with applicable acceptance and learning evidence. Full GAP audit is required at parent-task closure, not each intermediate slice/PR; a combined independent PR/task review is allowed if both protocols are satisfied. Missing required proof blocks completion claims, not authorized progress or truthful BLOCKED reports; all existing PR gates remain unchanged.
- Use the smallest sufficient automated/HTTP/DB/browser checks for the **changed behavior and risk**; reuse previous evidence only within its exact version, SHA, target and security boundary. Significant user-facing flows require independent real-browser E2E acceptance, not screenshot- or mock-only claims.
- Publish scoped commits to the authorized review branch for independent review. Report commit/PR HEAD and base, changed files, actual test outcomes, security gaps and blockers. Pause at a genuine review or permission boundary; do not require repeated micro-approvals for actions already authorized.
- Never push directly to `main`, force-push, deploy or alter repository settings without the applicable authorization. PR merge may proceed **without new Product Owner permission** only under the exact HEAD/base independent-review, applicable CI/security and no-blocker gates in [#208](https://github.com/DenizOner/DogruAdres/issues/208).
- Baseline test failures unrelated to the change should be recorded, not hidden or falsely counted as passing; do not weaken tests to make a build green.

## Branch lifecycle

- A branch represents a coherent reviewable initiative, not each task/commit/checkpoint. Reuse the existing task branch when possible; check existing branches and worktrees before creating another.
- Parallel read-only review normally needs no branch. A new worktree/branch requires an actual independent review or isolation need, a distinct owner, known base and expected retirement criteria; it never implies extra database, fixture, deployment or merge permission.
- **After each confirmed PR merge, review that PR's original feature branch for safe deletion eligibility;** after a temporary/superseded unmerged PR completes its evidentiary purpose, separately assess authorized PR closure while retaining its historic source branch unless a distinct explicit lossless deletion authorization exists. Before any ref deletion, independently reconcile PR status, exact merged/superseded content (including squash equivalence), branch-only commits, other open/draft PR dependencies, active writer claims and all local dirty/untracked/ignored worktrees, runtime/DB owners and #229 recovery evidence. An unverified condition is **KEEP/BLOCKED**, not implicit deletion permission. No mass/force cleanup.
- Never push directly to `main`, force-push, deploy or change repository settings without separate explicit approval. PR merge follows the documented independent-review gate in #208 rather than a separate per-PR Product Owner approval.

### Current PR/branch closeout — unmerged source preservation and safe merged-branch custody

- **Keep the PR audit trail.** GitHub pull-request records, discussions, reviews and links are evidence: do **not** try to erase them. A temporary test-only/CI-only PR explicitly marked NEVER MERGE, or a proven obsolete/superseded open/draft PR, is **closed without merge**, once all unique tests/patches, consumer decisions, original SHA, CI and security/recovery evidence have been retained and any dependent active work has been acknowledged. Do not close a still-needed diagnostic PR just to reduce counts.
- **Only after an actual successful merge**, the original feature branch of that merged PR may be considered for safe remote deletion once merged=true, actual merge SHA/main reachability, exact original tip, source/patch equivalence (squash does not preserve commit ancestry), unique branch-only work, linked PRs/consumers, current writer claims, real author/maintainer permission, recovery and local worktrees have all been checked. Closing an unmerged retired PR does not authorize its branch deletion. Never delete protected/main, the source of another open PR, a still-active experiment or a branch with unpreserved unique evidence; never force-delete. If safe deletion cannot be proven, retain it explicitly as KEEP/BLOCKED.
- The Denetçi Subagent **may recommend** PR closure/branch retirement but **never performs** them. Only the Lead Agent or authorized maintainer executes each confirmed safe step and verifies its GitHub result. Existing #229 forbids blind local directory, volume, database, restore or other destructive cleanup.

### Current risk-based worktree, resource and agent handoff safeguards

The binding, evidence-based lifecycle decision is [Issue #216](https://github.com/DenizOner/DogruAdres/issues/216#issuecomment-6325812774), based on actual [Issue #229](https://github.com/DenizOner/DogruAdres/issues/229) incidents. **One mutable integration worktree is the default, NOT an unconditional maximum of one branch/worktree.** Open another only for a demonstrably independent PR, hotfix, separately isolated test/migration or blocked dependency that cannot safely run in the current tree. Do not create worktrees for each command, SHA or checkpoint. Read-only review and CI can run in parallel.

**One writer per worktree and one mutating owner per task database.** Concurrent subagents must not share `service.ts`, migrations/snapshots, `bun.lock`, tracked generated declarations, Docker volumes, ports, or mutable credentials. If code or resources overlap, serialize writes or make one agent read-only. A new branch/worktree/resource never grants its own approval for fixtures, migrations, destructive changes or main merge.

Before first mutation or new task-owned worktree, verify the *actual* filesystem root, Git common-dir, branch, upstream and exact SHA; `git worktree list --porcelain -z`; dirty/index/untracked/ignored state; task-specific PID/port, Docker labels and **real Mounts/volume**, DB identity, private evidence and owner. Never infer target from folder names. Preserve original bytes and SHA of local dirty/generated files; no force/reset/clean/stash-pop to "fix" mismatches.

At completion, close clean, reproducible worktrees individually with `git worktree remove <exact path>` *without force* only after checking every unpushed commit, tracked/untracked/ignored file, local-only evidence, active consumer and Docker/DB owner. Dirty worktrees, unknown backups, database volumes and shared Git roots remain KEEP. **Only actually merged PRs' original source branches may be considered for authorized deletion after verified final-HEAD merge/content preservation;** if a condition is unknown, record KEEP/BLOCKED with the precise owner and missing proof, rather than silently abandoning or deleting the branch. Remote branch removal never deletes or authorizes cleanup of local worktrees, backups or protected data.

## GitHub-centered decision, task, evidence and migration workflow

GitHub is the single canonical collaboration platform, with **separate responsibilities**:

- **Discussions:** exploration, competing proposals and unresolved questions where authenticated support exists. Neither closing nor an answered badge grants approval; verify publication before reporting it.
- **Decision Issues (`[DEC DA-*]` / `[DEC ADR-*]`):** approved business/architecture decisions, exact scope, Product Owner/date provenance, status and supersession. Proposed/open/deferred parameters are **not** approved.
- **Work/QA Issues:** authorized work boundaries, dependencies, affected user journeys, negative/security criteria, actual tests, blocked items and results; **PRs** carry and review code changes. Completion of one research/test checkpoint does not close dependent work or prove runtime acceptance.
- **Projects:** optional triage/status overview, never authorization. **AGENTS.md:** concise enduring agent-execution rules, not a historical log or a second product requirements database.

**Ownership:** The Product Owner decides business/security/architecture policies and action-specific permissions. The Lead Agent and Subagents implement and verify approved work directly using available local and GitHub tools. Agent executable task instructions are English; Product Owner-facing explanations and Issues are Turkish. A work Issue, label, assignment or broad approval never grants new implementation, source-write, database or deployment authority; PR merge is available only with the verified independent-review gate of #208.

**Status and evidence:** Distinguish APPROVED / PROPOSED / OPEN / DEFERRED / SUPERSEDED decisions; SOURCE VERIFIED / TEST EXECUTED PASSED or FAILED / AGENT-REPORTED / NOT TESTED / BLOCKED execution; and individually accepted functionality. Never infer the next state from the previous one. Search existing Issue/PR records before opening duplicates; store new conclusions once in their canonical record.

## Canonical security, Mercur integration and upgrade guardrails

The following is the **current agent-executable policy** for security, framework integration and upgrades. For historical background, see canonical decision issues [#144](https://github.com/DenizOner/DogruAdres/issues/144), [#143](https://github.com/DenizOner/DogruAdres/issues/143), and [#145](https://github.com/DenizOner/DogruAdres/issues/145).

### Mandatory security and Organization access rules

- Never commit real credentials, API secrets, environment values or local `.env` files. Prevent secrets, invitation plaintext, payment details and private personal information from entering logs, audits, issues, commits or external outputs. Synthetic test credentials require explicit authorized scope.
- Authentication is **not** authorization. Fail closed when actor, explicit unique actor→Person mapping, active Organization membership, permission/policy, server-derived Organization/resource scope or resolver is missing or ambiguous. Email similarity alone never merges Persons or grants Organization access. Request-time access checks apply to every protected route and future background jobs, searches, files, exports and integrations.
- Keep Person, Organization, Seller, Store, Mercur Member and branch ownership separate. No implicit platform-admin access to private Org resources. Restrict platform Organization provisioning and protected initial Owner assignments to an authenticated Medusa `user` actor through the approved route; a separate finer-grained platform role must not be assumed implemented. Do not demote or revoke the last active protected Owner via ordinary membership changes.
- Invitation controls in the existing Foundation checkpoint: seven-day expiry, single-use and revocable, hash-only token persistence; require an authenticated recipient and already verified matching Medusa email identity. No client-asserted email verification or privileges. Never create or presume email-delivery or global-login verification providers without approval.
- Keep canonical domain mutation, local module-owned audit and outbox **atomic per owner module**; ADR-0006 supersedes earlier assumptions that every domain writes to one physically shared Access audit table. Read-side unified Audit Index is a separately registered derived projection with current authorization recheck; no eventual-consistency delay permits unauthorized disclosure.
- Enforce seller/offer ownership isolation, price integrity, authorized FX/TRY publication, settled payment and payout rules. Accounting and payout operations, external integrations, file uploads, destructive operations, database ownership changes and security architecture changes require their existing explicit approval gates. Audit security-sensitive mutations without leaking tokens or secrets.
- Prior passing tests are scoped evidence only. New routes, revocation edge cases, concurrent mutation, compensation, crash recovery, files, search and payout paths are **NOT** proven by Foundation route checks. Report each untested boundary distinctly and fail closed.

### Mercur extension and upgrade workflow

- Read installed Mercur `node_modules/@mercurjs/docs/llms.txt`, relevant version-matched `content/**/*.mdx`, source/generated types and official release information before technical changes. Never infer a Mercur/Medusa contract solely from training memory.
- Use official extension APIs first, then project-owned modules/providers/workflows/subscribers/adapters/links. No upstream patches, forks, private internals or installed dependency edits; document any verified gap for a new explicit architecture decision rather than treating an older escalation menu as permission.
- Keep domain↔framework translation in project-owned adapters. Respect independent physical modules under ADR-0005; module-owned atomic audit + transactional outbox and separately projected index under ADR-0006; coherent runtime authorization evidence under ADR-0007.
- Reassess temporary compatibility adjustments against the actually installed Mercur version on **every** upgrade; do not promote an old workaround to a permanent exception.
- For a Mercur upgrade: create an isolated review branch; identify a stable target; inspect official release notes, breaking changes and migrations; update related Mercur dependencies coherently; read new bundled docs; compare scaffold, AGENTS guidance, APIs/types/workflows/SDK; evaluate each temporary deviation; run focused builds/contracts/integration/security checks; verify staging before production; document any new approval in canonical GitHub decision Issues. Do not combine upgrade work with unrelated features or assume staging/deployment permission.

### Architecture decision records

Record a material architecture, dependency, security/privacy, payment, schema/data ownership or Mercur integration decision in a **canonical decision Issue** with an explicit PROPOSED / ACCEPTED / SUPERSEDED / DEPRECATED state and provenance. Cover context, the exact decision, considered alternatives, consequences, trade-offs, Mercur upgrade impact and necessary follow-up. Only Product Owner approval changes policy; the status of an implementation or QA Issue is never interchangeable with architecture approval. Small formatting changes or bounded routine refactors do not require their own ADR. Existing ADR-0004 is SUPERSEDED by ADR-0005; no physical domain co-location exception remains approved.

### Planning, verification and approval artifacts

Require a reviewable GitHub work Issue for a new domain module, cross-cutting workflow, auth/security change, payment/payout design, schema/ownership migration, major multi-app UI, framework upgrade or architectural boundary change. Trivial scoped edits need not receive a full implementation plan. Do not author redundant implementation-plan files under `docs/`.

For significant work, its **Issue** must identify objective, user-visible outcome, explicitly authorized scope and non-goals, existing architecture, proposed design and official extension point, affected files/components, data/migration/security/upgrade impact, risks and open decisions, bounded implementation steps, test/negative acceptance criteria, rollback plan, evidence links and Product Owner approval state. Record completion and independent QA evidence in the Issue; review actual code changes via PR. No work item, GitHub assignment or Issue creation itself grants authorization.

## Canonical approved product decisions and architecture decisions

GitHub Issues hold the complete canonical requirements and decision records. Use the exact DA-* decision ID to find its corresponding `[DEC DA-...]` issue. [Requirements baseline, approval provenance, cross-domain invariants and open/deferred registers](https://github.com/DenizOner/DogruAdres/issues/141) hold the other authoritative global clauses. A closed APPROVED record registers an existing approved decision, **not** tested/implemented code. PROPOSED, OPEN and DEFERRED entries remain unresolved.

Accepted architectural decision Issues: [ADR-0001](https://github.com/DenizOner/DogruAdres/issues/29), [ADR-0002](https://github.com/DenizOner/DogruAdres/issues/30), [ADR-0003](https://github.com/DenizOner/DogruAdres/issues/31), [ADR-0005](https://github.com/DenizOner/DogruAdres/issues/33), [ADR-0006](https://github.com/DenizOner/DogruAdres/issues/34), and [ADR-0007](https://github.com/DenizOner/DogruAdres/issues/35). [ADR-0004](https://github.com/DenizOner/DogruAdres/issues/32) is **SUPERSEDED** by ADR-0005 and must never be treated as current authorization.

When sources conflict, apply the [authority / precedence model](#authority--precedence-model), check the exact approval and supersession scope, and distinguish historical evidence from current permissions. Never silently treat an archived proposal as binding or close implementation/QA work because its decision record is complete.

## DoğruAdres engineering principles — authoritative text

This repository is a Mercur marketplace baseline with a DoğruAdres product/domain layer layered on top. Mercur is the platform. DoğruAdres is the project-owned domain logic and product behavior.

### 1. Extension-first development

Use Mercur's public extension points before inventing custom workarounds.

First reuse built-in supported functionality; then use official extension points and the smallest project-owned adapter/module/workflow. Any upstream contribution, compatibility patch or fork remains exceptional and needs separate approval; no dependency-core edit is authorized by this list. See the [reuse-before-build gate](#mandatory-challenge-and-reuse-before-build-gate).

### 2. Domain ownership

DoğruAdres owns domain concepts such as vehicle, make, model, generation, engine, fitment, OE/OEM references, automotive taxonomy, catalog enrichment, and automotive-specific search or filter semantics.

These are domain concerns. They are not Mercur's marketplace primitives and must remain logically separated from framework internals.

### 3. Upgradeability is an acceptance criterion

Mercur must remain upgradeable. Do not treat Mercur internals as a project dependency or a place to patch casually.

If an implementation requires a private or internal Mercur detail, stop and re-evaluate the integration boundary.

### 4. No permanent workaround disguised as architecture

Project-local development infrastructure, such as `compose.dev.yml`, is infrastructure rather than a framework compatibility workaround or Mercur defect. It may still be reviewed during upgrades when local development requirements change, but it is not a temporary compatibility patch.

Temporary compatibility adjustments must be labeled, sourced and re-evaluated at each relevant Mercur upgrade. Check the current dependency and configuration state before assuming the historical Redis or root dependency exceptions still apply.

### 5. Product and architecture choices require approval

The agent system does not independently decide product behavior, business rules, architecture boundaries, dependency strategy, security boundaries, payment policy, or destructive data behavior.

Stop the **affected** action when it needs a missing approval, present a supported recommendation, and continue independent work within existing authorization.

### 6. Minimal dependency policy

Prefer the minimum dependency surface needed to solve the problem.

- no unnecessary new frameworks
- no broad dependency churn for minor work
- no major dependency without explicit approval
- no hidden workaround packages that normalize a design problem into a dependency

### 7. Resource hygiene

This project is developed on a modest Windows laptop.

- use Docker only when required
- stop **only positively identified, exclusively task-owned and safe-to-stop** containers/processes after the work checkpoint; preserve unknown/shared/protected resources under #229. Never assume container stop grants volume deletion or database cleanup
- prefer targeted builds and targeted tests over broad monorepo tasks
- avoid duplicate runtimes or unnecessary background services
- keep local development lightweight without sacrificing correctness

### 8. Git and safety principles

- preserve the Mercur baseline tag and important baseline references
- do not commit secrets or local env files
- do not overwrite user-owned uncommitted changes
- no destructive reset/clean/revert without explicit approval when data may be lost
- no force-push without explicit approval
- keep Mercur upgrade work isolated from unrelated feature work
- keep commits logically scoped

### 9. Testing principles

Testing is required at the right layer, not by blanket rule.

Apply risk-appropriate testing at the relevant layer, including as applicable:

- unit/domain tests
- adapter/contract tests
- integration tests
- workflow tests
- E2E tests
- security regression tests

**Evidence boundaries and execution choice:** Unit tests verify isolated rules (sometimes using mocks); smoke tests establish only application startup and basic reachability. Neither alone proves a real authorized transaction or persisted result. Where a Mercur/Medusa integration assumption is unverified, prioritize the smallest **authorized test of the actual platform runtime**—module initialization, API/middleware, workflow/provider, database writes and side effects as relevant—before relying on isolated assertions. Here, *native* describes the real execution path of an integration/contract test, not an additional mandatory test layer. Select and sequence tests by changed behavior, risk and valid prior evidence; do not mechanically demand every layer or introduce test infrastructure without demonstrated need. See the [approved testing clarification for M0](https://github.com/DenizOner/DogruAdres/issues/147#issuecomment-6464818515).

The project should focus on high-value rules such as seller isolation, offer ownership, price integrity, order behavior, commission boundaries, payment/payout boundaries, and automotive fitment correctness.

The active M0/Vehicle acceptance and evidence requirements in §§12–13 remain binding. This paragraph is a layer-selection guide, not a separate test strategy or a reason to postpone existing required checks.

### 10. Roles and decision rights

These responsibilities are mandatory and do not expand an operation's authorized scope. Existing approval gates, authority precedence and accepted ADRs remain in force.

- **Role definitions:** Refer to the authoritative **[Roles and Architecture](#roles-and-architecture)** section at the top of this document for the detailed responsibilities of the **Product Owner**, **Ana / Lider Mühendis Ajan (Lead Agent)**, and **Alt Ajanlar (Specialized Subagents: Bağımsız Denetçi, Uzman Geliştirici, Araştırmacı, Test/QA)**.
- **Decision boundary:** The Product Owner exclusively decides business goals, scope, and budget. Agents execute approved work and must never require the owner to design technical solutions that the agent should prepare.

#### Required problem report

Every actionable problem report must include: (1) problem and evidence; (2) impact or risk; (3) recommended solution; (4) rationale and significant tradeoffs; (5) meaningful alternatives; (6) proposed next action and responsible role; and (7) whether explicit Product Owner authorization is required. Recommend safe technical resolutions rather than asking a nontechnical owner to solve them. At a genuine approval boundary, stop the affected change and present this decision package; continue independently authorized work where possible.

Proposed requirements and archived research do not become binding automatically. Documentation authorization does not authorize application implementation. Accepted ADRs remain authoritative only within their approved scope.

#### Design system and Stitch MCP design strategy (Product Owner approval, 2026-11-22)

**Binding Product Owner decision (22 November 2026; [#242](https://github.com/DenizOner/DogruAdres/issues/242) / [#371](https://github.com/DenizOner/DogruAdres/issues/371)):** The authoritative UI design strategy for DoğruAdres is the **Mercur/Medusa-first, Stitch-supplement** model. All design work must follow the priority order below; design consistency across all surfaces is a mandatory quality gate.

1. **Mercur/Medusa built-in components first.** Before creating any UI element, verify what `@mercurjs/admin`, `@mercurjs/vendor`, `@medusajs/ui` and the installed Medusa storefront already provide. Use, configure or extend existing components through official documented props, tokens and extension points; do not rebuild them from scratch.
2. **Revise and adapt existing components for DoğruAdres context.** When a built-in component satisfies the structural need but requires visual or content adjustments (labels, locale, WCAG-compliant contrast, RTL layout, responsive breakpoints), apply the minimum DoğruAdres-specific overrides through supported theming/token APIs. Do not duplicate or shadow upstream components.
3. **Stitch MCP for verified gaps only.** When a user journey, screen state, or UI element has *no* adequate built-in equivalent and a gap is confirmed from installed package inspection, design the missing element using **Stitch MCP** (`projects/7913908371982548216`) with an WCAG 2.2 AA-conformant brief (keyboard, focus, contrast, RTL, responsive, reduced motion). Before generating a new screen, check whether an existing Stitch screen in the project already covers it.
4. **Design consistency is mandatory.** All surfaces (kişisel çalışma alanı SPA, Admin panel extensions, Vendor panel extensions, Storefront pages) must share the same type scale, colour tokens, spacing units, border-radius, component vocabulary and interaction patterns. A new Stitch-generated element must be validated against existing approved screens before implementation.
5. **Stitch designs require Product Owner approval before implementation.** A generated or revised Stitch screen is a **design proposal**, not an implementation permit. Present the screen in the relevant Issue/PR; do not write production code until explicit approval is recorded. A prior Stitch generation in the project is not evidence of approval unless Product Owner sign-off is recorded in a canonical GitHub Issue or comment.
6. **No paid tools.** Stitch MCP free access is confirmed available (`projects/7913908371982548216`). Do not use paid Stitch tiers, Figma paid features, or any other paid design tooling. If Stitch MCP becomes unavailable or returns an error, record `STITCH BLOCKED` in the Issue and proceed with safe code-only review; do not fabricate designs or claim them generated.

[DESIGN.md](DESIGN.md) is **SUPERSEDED** as a standalone design baseline by this approved strategy. Its content is preserved as historical evidence; treat this `AGENTS.md` section as the current authoritative design policy. Any conflict between DESIGN.md and this section is resolved in favor of this section.

### 11. Product scope and dependency boundaries

DoğruAdres is the product and development target. Mercur, Medusa, Redis and PostgreSQL are dependencies. Explicitly approved DoğruAdres requirements take priority; proposals remain proposals. Surface a framework constraint instead of silently changing product behavior.

- Never modify Mercur or Medusa upstream source, including installed dependency source. Use official APIs, modules and supported extension points. Historical escalation options are not standing permission to patch or fork dependencies.
- Investigate dependency defects only in proportion to their material impact on DoğruAdres. Search existing upstream GitHub issues before proposing new dependency work. If unreported, open a sanitized issue only within the task's authorization and available permissions; never publish secrets or project-private evidence.
- Continue independent authorized product work. Stop only the affected unsafe operation when necessary, report evidence and a recommended resolution, and never expand implementation scope without Product Owner approval.
- Use risk-based, proportionate verification. Reuse valid evidence and distinguish a dependency checkpoint from functional, security, financial and deployment acceptance.
- Keep downloaded third-party source trees, installed dependencies, binaries, build output, database contents and secrets out of Git. Preserve project-authored source and permitted source assets, documentation and governance.
- Reproduce the project through versioned manifests, lockfiles, project-owned migrations, safe configuration templates and documentation. Store private backups outside the repository; never commit real environment credentials.

This policy follows the latest explicit Product Owner scope instruction. It preserves accepted product decisions and ADR history, grants no implementation or database permission, and does not authorize remote publication.

## Active delivery and authorization policies (ADR-0007, #206, #147)

## Binding Vehicle authorization Policy A

Authority: Product Owner Architecture Consolidation R0; see ADR-0007. **L is the MVCC snapshot acquisition point of the final Foundation-owned coherent authorization SELECT, after the required Organization-scoped Vehicle lock/read and before the first Vehicle mutation.** For a successfully validated READ COMMITTED statement on the authoritative primary, revocation committed before L must be observed and deny access. Revocation committed after L may overlap the already-authorized operation and does not retroactively cancel it. This is snapshot-based ordering, not commit-time fencing.

Each operation requires a fresh final decision. Cached decisions, the Q2 non-atomic observer, a prior request, workflow retry/replay or a serialized attribution object cannot substitute. The decision must coherently validate exactly one actor mapping, enabled Person, active Organization, exactly one active membership and the current action/role; no platform-operator bypass. Authoritative actor, Person and role attribution must come from this same decision.

The trusted application/workflow sequence is: verified authentication → Vehicle-owned scoped lock/read → fresh Foundation coherent decision at L → resource-dependent evaluation → Vehicle mutation plus one canonical Vehicle audit and one durable outbox in one Vehicle transaction → commit/rollback → asynchronous derived Index delivery. Do not disclose resource-dependent missing/no-op/validation results before final authorization. No Foundation manager enters Vehicle; no Vehicle manager/context enters Foundation. No cross-module shared transaction or hidden module callback dependency.

The existing Vehicle mutation gate remains closed until real framework, persistence and security tests pass independent review. Query caching, primary routing, ambient context separation, statement isolation, cancellation and request/replay boundaries require explicit evidence. Fail closed on uncertainty. Preserve existing Organization isolation, actor validation, role restrictions and source audit attribution. Never accept an HTTP-supplied authorization decision, manager or role as authority.

## 12. Binding invariant-first delivery and evidence standards

These permanent rules apply to Foundation, Vehicle, Audit Index and future modules under the Product Owner's Architecture Consolidation R0 decision (recorded in ADR-0007):

1. Identify the approved business invariant and authoritative sources, including actual approval provenance.
2. Verify the exact installed framework extension mechanism before relying on it.
3. Implement the smallest end-to-end working contract within the authorized checkpoint.
4. Execute focused tests at the earliest meaningful boundary; source-only completion is not runtime acceptance.
5. Stop the affected behavior if it cannot be verified; do not add layers over an unproven assumption.
6. Immediately investigate confirmed defects and repair them through an explicitly bounded change; report additional scope rather than hiding or indefinitely deferring a defect.
7. Reuse verified evidence with its version, target and limitations; never generalize it beyond what was tested.
8. Eliminate redundant temporary paths after the replacement works and cleanup is independently reviewed; preserve historical evidence until then.
9. Verify source, framework runtime, persistence, concurrency and security boundaries independently.
10. Before crossing a major architecture or security gate, obtain the **applicable explicit Product Owner authorization** and **genuinely independent #208 Denetçi Subagent source/security review**, plus separately authorized real-runtime/browser acceptance when required. An implementing agent is not its own independent acceptor; implementation/publication is not self-acceptance.

Every acceptance claim uses one of: **SOURCE VERIFIED**, **TEST EXECUTED AND PASSED**, **TEST EXECUTED AND FAILED**, **NOT TESTED**, **ENVIRONMENT BLOCKED**, **ARCHITECTURE BLOCKED**. Record commands, exit codes, executed test counts and meaningful failures. A type-check or mock assertion cannot be called successful PostgreSQL, module initialization, rollback or concurrency verification. Bootstrap failures execute zero assertions unless evidence shows otherwise. No test assertion may be weakened to manufacture success.

Preserve independent physical modules, module-owned canonical audit/outbox atomicity and the derived Audit Index. Authorization Policy A is binding; its implementation remains gated by real verification. Governance approval does not expand a checkpoint's resource, source or publication permissions.

## Zero-tolerance for detected errors and warnings (Product Owner directive, 2026-11-29)

Every error, warning, compiler diagnostic, TypeScript type error, ESLint/lint violation, security finding, test failure, or reviewer finding detected during any agent task MUST be remediated before the task is considered complete. No error or warning — regardless of category, severity label, or perceived scope relevance — may be dismissed, deferred, downgraded, or labeled "non-blocking" to allow forward progress.

- **Warnings are errors.** A compiler warning, lint warning, type warning, or test warning carries the same mandatory fix obligation as a hard error. The agent may not distinguish between "blocking" and "non-blocking" findings to justify deferral.
- **Out-of-scope findings must be tracked.** If a detected error or warning is genuinely outside the authorized task scope (e.g., a pre-existing upstream Mercur/Medusa known issue classified under [Known-baseline classification](#known-baseline-classification)), it must be explicitly reported to the Product Owner, classified, and tracked in a dedicated GitHub Issue — it may never be silently ignored, suppressed, or left without a recorded disposition.
- **Fix-or-track is the only valid disposition.** The two permitted outcomes for any detected finding are: (1) **fixed within the current task**, or (2) **tracked in a GitHub Issue** with classification and owner. A finding with no recorded disposition is an open blocker.

## 12A. Permanent evidence-first and anti-repetition delivery discipline

**Authority:** accepted [#217 retrospective](https://github.com/DenizOner/DogruAdres/issues/217#issuecomment-6299069205). Applies to every authorized developer, Lead Agent, and Subagent; it does not relax security/approval constraints.

1. **Start with the decisive unknown:** state the approved user outcome/invariant, current framework/auth/security uncertainty, smallest decisive real end-to-end or contract check, expected pass/fail evidence, and fallback. Prove dangerous integration assumptions before implementing broad new layers.
2. **Reuse known proof:** consult only relevant current Issues, ADRs, exact framework version/checkout, accepted PoCs and test baselines. A previously proven bootstrap/generated-route rule is not a fresh discovery; PoC feasibility is not production acceptance.
3. **Bound investigations:** continue only while new evidence could alter architecture, safety or acceptance. When probing cannot prove a behavior, record UNKNOWN/BLOCKED and choose a more decisive approach; no recursive logging/hook/monkeypatch exploration without a demonstrated need.
4. **Batch authorized steps intelligently:** group non-destructive, task-owned work within one scope; stop at a *real* security, code-write, schema, shared-data, cleanup, deploy or merge boundary. Do not seek multiple approvals for what was already approved, and do not infer new permission from adjacent work.
5. **Demonstrate vertical value early:** for M0, prove login, canonical Person, authorized Organization context, true server-side enforcement, logout/revocation, native-bypass negatives and ultimately real UI/browser flows in the approved sequence. Compilation, route enumeration or mocks do not prove those outcomes.
6. **Do the work within your own tools:** The Lead Agent directly handles available source/evidence/test actions locally. Delegate to Subagents for isolated tasks, deep research, or independent testing. No redundant ceremonies for already actionable work.
7. **Protect actual security gates:** Mercur remains the engine and accepted Person/Organization/Option A boundaries remain. For changing native bearer replay, PlatformStaffGrant, ingress and token-transport findings consult the **current exact-SHA** status in [#217](https://github.com/DenizOner/DogruAdres/issues/217) and active PR. No CORS/private-ingress claim substitutes for real revocation; maintain blocked status where runtime proof is missing.
8. **Hand off efficiently:** self-contained English task command with accepted behavior, relevant invariants, exact target root/branch/HEAD (or safe preflight), authorized file/data scope, relevant installed-doc paths, smallest acceptance/negative checks, stopping conditions and expected concise evidence.

**Report evidence precisely:** distinguish SOURCE VERIFIED, AGENT-REPORTED, independently reproduced HTTP/SQL/browser results, SECURITY FAILED, NOT TESTED and BLOCKED. Only actual commands, exit codes, test counts and exact target prove execution. Keep detailed case evidence in its canonical Issue/PR, not here. No BFF/core implementation, database mutation, risky cleanup or merge authority is implied.

**Independent source-review guardrails (in addition to [#208](https://github.com/DenizOner/DogruAdres/issues/208)):**

1. **READ-ONLY source and runtime:** Use authorized local/GitHub reads. Do not edit source, run git fetch/checkout/pull on mutating trees, run mutating builds or tests, create files, branches, worktrees or DB writes. The separate Denetçi Subagent outputs sanitized facts only. If source access requires mutation, report review **BLOCKED**.
2. **Verify complete relevant source coverage:** Bind the review to exact base/HEAD SHAs, the changed-file list and the **entire diff**, including paginated/truncated tails. For an alleged policy removal or changed requirement, inspect the full affected sections in both versions and search the complete proposed document for surviving equivalent safeguards. If material portions are inaccessible, state precisely what was inspected and mark their acceptance **BLOCKED**. Do not exhaustively inspect unrelated code.
3. **Prove each material finding safely:** Cite the exact current file/section/lines and conflicting approved decision or baseline text **when this does not expose an exploitable vulnerability, secret, private record or detailed attack path publicly**. For sensitive security flaws, use the private channel in `.github/SECURITY.md` and leave only a minimal non-exploitable public blocker/status pointer. State actual risk, severity, smallest correction, observation versus inference, test gaps and independent reviewer provenance. Do not fabricate results or issue `PASS` on unexamined material; #208 merge authority stays separate.

## 12B. Local resource custody and exact-target preflight (P0 workspace discipline)

**Authority:** [P0 custody/recovery #229](https://github.com/DenizOner/DogruAdres/issues/229) as refined by the **later** [risk-based parallel workspace decision #216](https://github.com/DenizOner/DogruAdres/issues/216#issuecomment-6325812774). Default to an existing authorized workspace; isolation, accurate evidence, data preservation and separate permissions remain mandatory.

1. **Verify the real target before mutation.** For code operations check canonical absolute path, Git root/common-dir, branch, upstream/remote, full HEAD and dirty/index/untracked state. Before HTTP/browser/DB/migration work also verify the service PID/port, running checkout, database/container and real mounted volume. Only inspect resources relevant to the operation; documentation-only work does not require an artificial Docker survey. If anything conflicts, **STOP / WRONG TARGET**—never repair by guessing or silently switching branches.
2. **Justify new resources.** Reuse existing branches/worktrees and capacity. New branch, linked worktree, container, database/volume or port needs a concrete review/isolation benefit, explicit authorized scope, named owner and expiry/retirement plan.
3. **Enforce true parallel isolation.** One writing Agent per mutable worktree; one mutating owner per task database. Parallel mutating tasks need disjoint code ownership, no concurrent writes to shared generated/types, migrations, lockfiles or Git metadata, and separate task DB/volume/PID/ports. In conflict, serialize or make one reviewer read-only; never treat a common `.git` directory as physically independent.
4. **Maintain private task tracking** per active mutable task with realpath, Git common-dir/HEAD/upstream, purpose, expected end, dirty/untracked/ignored scope, ports/PIDs, Docker Mounts/volume/database, secrets/fixtures classification and evidence/backup locations. Put no real secrets in GitHub. Recheck changed or high-risk boundaries, not every unchanged observation.
5. **Preserve unknown and unique data.** Dirty files, ignored files, stashes, unique commits, archives, active process bindings, unknown Docker volumes, unreliable backup/restore evidence and user-owned data remain **KEEP** until individually verified. A clean `git status` or SQL dump existence does not prove recoverability. Database volume deletion requires separately authorized, verified backup **and restoration**.
6. **Retire resources individually, never broadly.** Classify KEEP / REVIEW / SAFE CANDIDATE first. For fully verified clean inactive linked worktrees, use normal exact-path `git worktree remove` without force and record actual outcome; then separately review branch deletion. Never automate removal of main checkout, independent clone, shared Git metadata, unique evidence or Docker volumes. No broad `git clean`, hard reset, wildcard recursive deletion, `docker volume/system prune`, or `compose down -v`.
7. **A failed removal is NOT success.** Check actual exit status/stderr and residual filesystem/Git entries; pause the cleanup batch on locked files, path, ownership or metadata mismatches. Reconcile actual root/worktree counts and disk bytes; don't retry with force/prune or infer removal from a smaller listing. Use [#229](https://github.com/DenizOner/DogruAdres/issues/229) for incident-specific Windows repair rules and unresolved recovery.
8. **Return only task-owned resources** safely after accepted checkpoints; track remaining KEEP items and disposal eligibility. An unexpected checkout, API port, anon 401, SQL count or screenshot cannot prove acceptance against another exact PR SHA. Keep the #229 unresolved data-loss/recovery risk visible, rather than declaring the disk cleanup fully safe.

These are operational precautions, **not** new permission to create fixtures, migrate data, delete storage, approve a PR or merge.

## 13. Complete approved modules in acceptance order; independent browser evidence

**Binding delivery order:** Identity / User / Organization (M0) first; Vehicle only after the required M0 acceptance, then approved next priorities. Deliver each module **fully functional across backend and frontend** in the approved **module acceptance sequence**, not disconnected batches. This is an **acceptance-order rule, not a ban on parallel engineering**: the Lead Agent may assign disjoint, already-approved, resource-independent development, tests and foundational dependencies to Subagents while earlier modules remain incomplete, but neither an assignment nor parallel work permits accepting or releasing a later module ahead of its mandatory prerequisite. Source-only checkpoints are not finished product; separate foundational dependencies may progress only within their approved module scope. A PAUSED dependency is a reason to assess **already-approved disjoint work**, not to invent a later-module launch or bypass M0 acceptance.

**Completion gate:** all applicable APPROVED functionality must work with real persistence, auth/authorization, HTTP/workflows, UI interactions, local atomic audit/outbox and related integrations, with necessary focused unit/integration/security/concurrency checks. A meaningful vertical browser-capable flow must be proved early, not postponed behind unverified backend layers. The full applicable requirement/role/UI/negative-case/browser/persistence matrix must have **real executed evidence, independently evaluated where required, and the current #208 independent Denetçi Subagent source/security review** before **MODULE COMPLETE**; any separately required Product Owner/module acceptance remains a distinct authorization. An unimplemented or untested approved journey remains open; never silently drop or relabel it as deferred.

**Independent E2E ownership:** The Lead Agent (or designated Worker Subagent) implements and repairs approved work directly. Where the approved user journey requires **independent real-browser acceptance**, a **separately tasked Test & Verification Subagent** (or authorized testing runner) performs the browser interactions on an **approved isolated test resource**: authenticates synthetic users of each role, performs interactions, validates success and denial/empty/error states, refresh/reopen and backend persisted outcomes; verifies Organization isolation and revocation. Screenshots, mocks, static rendering, HTTP-only checks and invented browser outcomes are **not** browser acceptance. Real API/DB/security/concurrency evidence is still required at its own boundary. This test executor is **not the read-only Denetçi Subagent**: Denetçi checks source and recorded test evidence without modifying code/DB/branches or claiming to have executed the browser journey. A separate browser-testing session or new environment is **not auto-created or auto-authorized** by this paragraph; #229 ownership/permission and zero-cost controls apply. Without an available, actually authorized independent browser environment, mark the independent browser acceptance **NOT TESTED / ENVIRONMENT BLOCKED**, never PASS.

Keep small reviewable checkpoints and fix confirmed in-scope defects promptly. Respect separate physical modules, Policy A, atomic source-local audit/outbox and fail-closed authorization. M0 approval is **not blanket permission** for unrelated UI features, public Vehicle CRUD, framework/core changes, shared/production data changes or deployment; UI work expressly approved for a bounded M0 checkpoint remains permissible within that approval. Major security/architecture transition and final completion require independent review and actual Product Owner authorization where specified.

<!-- BEGIN:turborepo-agent-rules -->

# This is NOT the Turborepo you know

Turborepo configuration, task behavior, and CLI commands can vary between installed versions and may differ from your training data. Resolve the `turbo` package from this file's directory or relevant workspace; in monorepos, it may not be visible from the repository root. For example, run `node -p "require.resolve('turbo/package.json')"` from a workspace that depends on `turbo`.

Read `docs/README.md` inside that installed package first, then read the relevant pages from its `docs/` directory before changing Turborepo configuration or commands. Heed deprecation notices. These bundled docs match the installed package version and are available without network access.

This block is written and re-added by `turbo` before repository-scoped commands when an AI agent is detected. In the Turborepo source repository, its template is defined in `crates/turborepo-cli/src/cli/agent_guidance.rs`. Removing the managed block while updates are enabled means a later qualifying invocation will add it again. Set `"agentGuidance": false` in the root `turbo.json` or `turbo.jsonc` to opt out; this does not remove an existing block. Keep the block committed with your work to avoid an uncommitted change on the next agent invocation.
<!-- END:turborepo-agent-rules -->
