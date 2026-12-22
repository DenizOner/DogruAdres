---
name: agents-md-maintenance
description: Proposes, edits and independently validates evidence-based improvements to the root AGENTS.md only. Use whenever a change to AGENTS.md is considered.
---

# AGENTS.md Maintenance

## Scope and standard

This skill exclusively governs evidence-based refinement of the repository's root `AGENTS.md`. It does not authorize or govern changes to unrelated files, product behavior, ADRs, repository settings or account-wide GitHub configuration. Follow the official [AGENTS.md standard](https://agents.md/) and use ordinary CommonMark/GitHub Flavored Markdown. The root file establishes binding repository-wide rules; nested AGENTS.md files may narrow local instructions but may not override parent security or authority invariants.

The purpose is to make instructions more accurate, safe, useful and concise. Improvements may add a necessary rule, correct an inaccurate rule, merge duplicates, remove obsolete rules, simplify wording or improve a verification instruction. Never preserve obsolete material merely as history.

## 1. Learn from evidence

At confirmed findings and material task closure, analyze actual source, test, CI, independent-review and Product Owner feedback. Consider escaped defects, omissions, repeated mechanisms, missing proof, contradictory instructions and friction. Separate observed cause from hypothesis, false positive and unverified report.

Search existing root instructions and proposal records by failure mechanism and violated invariant, including pending, approved, rejected and implemented proposals. Reuse the canonical proposal when appropriate. A one-off event handled correctly does not require a new rule. No eligible improvement is a valid result; missing analysis is not.

Keep metrics and detailed learning evidence in their natural Issue/PR/CI records. Do not create a second learning archive or copy metrics/transcripts into AGENTS.md.

## 2. Form a complete proposal

Analysis and proposal preparation are autonomous Task Lead work: examine evidence, formulate the exact proposed change, and record it in the existing canonical Issue/PR record. A previously approved governance process or broad delivery delegation authorizes analysis only; it does not authorize a newly discovered AGENTS.md content change. Every new proposal must be presented to the Product Owner in the six-part format below and receive explicit approval of that exact proposal before any AGENTS.md branch, worktree, commit or PR is created. After that exact proposal is approved, do not ask again for the same scope; record the approval provenance in the canonical task/PR record.

Every new proposal must be presented with exactly these six elements:

1. **Tespit edilen sorun:** The specific enduring friction, failure, ambiguity or inefficiency.
2. **Somut kanıt:** The source, task, commit, CI run, test or review evidence that supports the diagnosis.
3. **Önerilen çözüm:** The exact proposed instruction change, including whether to add, correct, merge, simplify or remove wording.
4. **Etkilenecek kurallar:** The exact AGENTS.md sections/rules and any directly dependent instruction that needs reconciliation.
5. **Beklenen fayda:** The expected improvement in agent correctness, safety, efficiency or maintainability and how it can be observed.
6. **Riskler ve yan etkiler:** Potential authority, security, workflow, discoverability or regression risks and mitigations.

Deduplicate by mechanism and invariant. Do not resubmit a rejected proposal without substantial new empirical evidence. Do not split one coherent change into artificial proposals; separate independent changes when they have different risks or approval boundaries.

## 3. Approval boundary before implementation

- **Exact proposal approved:** once the Product Owner has explicitly approved the six-part proposal itself, implement only that approved wording and scope; record the approval provenance and do not request duplicate approval for the same proposal.
- **Unapproved or newly discovered proposal:** do not create a branch, worktree, commit, PR, stage or push any AGENTS.md change before explicit Product Owner approval of that exact proposal. Approval of the maintenance process, autonomous delivery, or a different proposal is not blanket approval for future content changes.
- Approval is limited to the proposal and scope actually presented. If an unexpected requirement or additional change is discovered, stop that expansion and request a new decision before including it.
- Rejected or unapproved proposals must not be introduced indirectly through another skill, template, workflow or neighboring document.
- Record the approval provenance in the existing canonical task/PR record; do not create a parallel approval archive.

## 4. Implement the smallest coherent approved change

After approval:

1. Re-read the current root file and relevant parent/nested instructions; verify the exact base revision and working-tree/branch identity.
2. Restrict the diff to the approved AGENTS.md scope. No unrelated source, configuration, skill or repository setting changes.
3. Preserve all active authority, security, zero-cost, privacy, resource-custody, independent-review and delivery invariants.
4. Keep AGENTS.md concise and actionable. Move detailed reusable procedures into an already existing appropriate skill or a separately approved new skill; keep only the binding rule and a short relative link in AGENTS.md.
5. Remove obsolete or redundant text rather than appending another historical layer. Do not turn AGENTS.md into a requirements database, change log, test transcript or incident archive.
6. Validate standard Markdown, links, hierarchy, precedence, nested-scope effects and exact diff before creating the review record.

Do not rewrite the whole file to make an editorial change. Minimize unrelated line churn.

## 5. Independent review and evidence

Every AGENTS.md PR requires a genuinely separate, STRICT READ-ONLY independent read-only reviewer. The reviewer must not have authored or modified the proposed diff. The author cannot self-review or manufacture the reviewer receipt.

The independent reviewer checks:

1. **Scope fidelity:** exact conformance to the approved proposal.
2. **Standard compliance:** ordinary CommonMark/GFM and the official AGENTS.md guidance.
3. **Rule consistency:** no conflict with root, inherited or nested governance.
4. **Authority/security:** no weakening of approvals, permissions, security, privacy, cost or resource-custody boundaries.
5. **Clarity:** concise, unambiguous and actionable instructions.
6. **Document discipline:** no historical bloat, duplicate rulebooks or procedure archive.
7. **Regression:** all relevant existing invariants and prior gains remain.
8. **Stage readiness:** verify only the gates applicable at the review stage; independent PASS precedes ready, and final CI/pre-flight checks remain at their existing later stage.

Return evidence-backed PASS, CHANGES REQUIRED or BLOCKED on the exact HEAD/base. If independence, complete source coverage or proof is missing, the verdict cannot be PASS. Never relax review standards to obtain a passing result.

The ordinary repository PR merge gate and any applicable learning checkpoint remain authoritative. This skill does not add a separate merge phase or grant merge permission.
