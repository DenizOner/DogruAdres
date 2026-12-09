---
name: task-approach-challenge
description: Mandatory proportionate pre-task engineering assessment for every independently assigned DoğruAdres task. Separates the approved user outcome from a proposed solution, inspects existing capabilities, compares meaningful alternatives, and conditionally invokes mercur-medusa-reuse-check for framework-facing work.
---

# Task Approach Challenge (Görev Yaklaşımı Ön Değerlendirmesi)

Challenge every task; do not redesign every task. This skill is the universal pre-task entry point. It assesses *how* an approved outcome should be implemented; it never redefines the approved outcome, Product Owner decisions or scope, and it grants no implementation, architecture, dependency, migration or deployment approval. Root `AGENTS.md` controls policy.

## 1. When to apply

- At the beginning of every independently assigned user task, before choosing an implementation architecture, delegating implementation, or drafting a plan that assumes a particular solution.
- On resumption when approved scope, material assumptions or technical approach have changed, or when no applicable assessment exists or can be shown.
- Internal subtasks inherit the parent assessment; do not rerun a complete assessment per subtask. Inheritance stays valid only while outcome, approved scope and material technical assumptions are unchanged; reassess only the affected portion when they change.
- Read-only research, analysis, explanation or command-writing tasks with no implementation choice: apply only §2 and §4 proportionately and record `NOT APPLICABLE — NO IMPLEMENTATION CHOICE` (§7). Do not manufacture an architectural assessment. If an answer asserts a framework capability, §5 applies to that claim. If an analysis recommends an implementation approach, assess that recommendation at the depth its impact warrants.

## 2. Separate outcome from solution

State the actual user outcome (and actor/legal principal where relevant), the problem, affected users/resources, governing approved decisions, explicit exclusions, and observable success evidence. A user-proposed technical method is a hypothesis to verify, not proof of necessity. Never silently redefine an approved requirement or Product Owner decision.

## 3. Proportional depth

Justify the chosen level briefly; the highest applicable risk wins. A small diff does not lower a high-risk task's level, and a small task must not trigger exhaustive research.

| Level | Task type | Depth |
|---|---|---|
| N/A | Read-only research, analysis, explanation, command-writing; no implementation choice (§1) | Lightweight not-applicable outcome; §§2+4 only |
| T0 | Documentation, formatting, trivial nonfunctional changes | Minimal preflight |
| T1 | Localized bug fix, small test change | Light |
| T2 | Existing-module behavior, integration, moderate feature | Standard |
| T3 | New module, architecture change, migration, substantial capability | Deep |
| T4 | Identity, authentication/authorization, tenant isolation, security boundary, payment, other high-impact areas | Very deep |

## 4. Inspect existing capabilities first

Inspect targeted relevant source — modules, services, workflows, APIs, adapters, utilities, shared components, tests and established patterns — and their producers/consumers where they determine the contract. Look for existing functionality that already satisfies the outcome. For N/A tasks, inspect only the sources the answer depends on and state evidence limits. Do not infer absence from a failed search; mark inaccessible or inconclusive evidence `UNVERIFIED`.

## 5. Conditional framework reuse investigation

Whenever the task involves Mercur/Medusa capabilities, framework-facing functionality, custom modules, extension points or dependency decisions — including an N/A task whose answer asserts such a capability — invoke [mercur-medusa-reuse-check](../mercur-medusa-reuse-check/SKILL.md) and follow it for installed versions, version-matched documentation, installed sources/types, supported public extension points and its `AVAILABLE` / `REQUIRES CONFIGURATION/EXTENSION` / `GAP CONFIRMED` / `UNVERIFIED` classifications. Do not duplicate its procedure here. Do not run framework-specific research for unrelated documentation, UI or test work where it cannot materially improve the answer. Reuse prior evidence only when its exact source version and applicability remain valid.

## 6. Compare meaningful alternatives only

Skip this section for N/A tasks. Evaluate in this order: (1) existing functionality satisfies the requirement unmodified; (2) reuse or configure an existing implementation; (3) a supported extension point satisfies it; (4) a small modification to an existing project-owned component suffices; (5) a new project-owned component is genuinely necessary. Compare only real alternatives on correctness/completeness, security/authorization, tenant and Organization isolation, maintainability, complexity, performance/scalability, failure behavior and recoverability, dependency compatibility, upgrade/migration impact, testability/observability, operational cost, and long-term ownership. Do not manufacture alternatives, and do not require new implementation merely to show alternatives were considered.

## 7. Record one concise conclusion

Record the assessment once in the existing task handoff or canonical Issue/PR; do not create a separate report, Issue, tracking system or CI workflow for it.

- Classification: `EXISTING SOLUTION SUFFICIENT` | `REUSE OR CONFIGURATION PREFERRED` | `EXTENSION PREFERRED` | `NEW IMPLEMENTATION JUSTIFIED` | `UNVERIFIED` | `PRODUCT OWNER DECISION REQUIRED` | `NOT APPLICABLE — NO IMPLEMENTATION CHOICE`
- For implementation tasks: actual user outcome; selected approach; why it is proportionate; the most meaningful rejected alternative if one exists; material risks and trade-offs; unresolved evidence or authorization blockers.
- For N/A tasks: the question answered, sources inspected, evidence limits, and any claim routed to §5 — nothing else.

An assessment is evidence, not approval. `PRODUCT OWNER DECISION REQUIRED` or an unresolved material blocker stops only the affected approach or scope; continue independently authorized work.
