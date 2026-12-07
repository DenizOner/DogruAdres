---
name: mercur-medusa-reuse-check
description: Verifies installed Mercur and Medusa capabilities, version-matched documentation and extension points before proposing DoğruAdres framework-facing functionality, custom modules or dependency changes.
---

# Verify Before Building (Yeniden Kullanım Ön Kontrolü)

## Purpose and authority

Apply the root \`AGENTS.md\` mandatory reuse-before-build gate and the relevant approved \`[DEC DA-*]\`, ADRs and task Issues. DoğruAdres is the product layer; Mercur and Medusa are upstream dependencies and must never be modified directly. This skill verifies need and supported integration; it does not grant product, architecture, implementation, dependency, deployment or merge approval.

A user request establishes the desired outcome, not proof that the proposed implementation is necessary or that a framework capability is missing. Separate the outcome from the requested technical solution.

In the **Lead Agent + Subagents** architecture, the Lead Agent may perform this bounded assessment or delegate read-only source/documentation investigation to an Araştırmacı Alt Ajanı. Mutating runtime tests, if genuinely necessary, require the existing approved test scope, isolated resource ownership and QA executor; they are not part of a read-only research delegation.

## Investigation protocol

1. **Specify the approved user outcome.** Identify the actor, legal Organization/Store context, protected resources, user journey, required behavior, non-goals and smallest observable positive/negative acceptance proof. Do not invent missing business or security requirements.
2. **Inspect relevant DoğruAdres sources first.** Check the narrow affected module, APIs, workflows, links, subscribers, providers, adapters, UI, configuration, generated types, package manifests and existing tests as applicable. Follow consumers/producers and negative/error paths where they determine the contract. Avoid indiscriminate monorepo dumps.
3. **Resolve actual installed versions.** Establish the Mercur/Medusa versions from the relevant workspace and lockfile. Do not rely on the repository's historical version, a different workspace or training memory.
4. **Read installed Mercur documentation first.**
   - Start with \`node_modules/@mercurjs/docs/llms.txt\`.
   - Read only relevant version-matched \`node_modules/@mercurjs/docs/content/**/*.mdx\` pages.
   - Consult official Medusa documentation matching the installed version for core Medusa contracts.
   - Inspect relevant installed source and generated types when documentation alone is insufficient.
   - If required installed docs or sources cannot be accessed, record \`UNVERIFIED\`; never invent an API or infer absence from a failed search.
5. **Verify supported integration points.** Inspect actual exports, module registration, public APIs, workflows/hooks, providers, links, subscribers, SDK/dashboard components, auth/authorization behavior, configuration, extension examples and generated types. Confirm that a documented feature is enabled and appropriate for DoğruAdres's tenancy, authority, privacy and data-ownership boundaries.
6. **Compare the least-custom alternatives.** Evaluate in this order:
   - Use an existing project/platform capability directly.
   - Configure an existing supported capability.
   - Extend through a documented public API or extension point.
   - Add the smallest project-owned adapter/module only when a real approved requirement remains unmet.
   - Never depend on private internals, patch/fork upstream core or recreate identity, commerce, marketplace or other platform primitives to avoid proper integration.
7. **Test the smallest decisive assumption only when necessary.** Prefer existing source/tests and exact installed framework evidence. If a runtime check is needed, define the expected positive/negative result, exact package/source target, authorized environment and resource owner first. Do not create a branch, database, container, fixture, workflow, dependency or test harness without demonstrated need and applicable authorization. A mock or successful compile alone does not prove real integration behavior.
8. **Classify the conclusion precisely:**
   - \`AVAILABLE\`: the existing capability satisfies the verified requirement and security boundary.
   - \`REQUIRES CONFIGURATION/EXTENSION\`: a supported capability exists but needs bounded configuration or a documented extension.
   - \`GAP CONFIRMED\`: installed docs, relevant source/types and current project implementation collectively establish an unmet approved requirement.
   - \`UNVERIFIED\`: required version, source, permission, runtime or evidence is inaccessible, contradictory or inconclusive.
9. **Recommend and record once.** Explain the evidence, least-custom option, exact supported extension point, compatibility/upgrade effects, security risks, cost, tests and meaningful alternatives. Record a concise conclusion in the existing canonical Issue/PR; do not create a duplicate research Issue or a parallel implementation-plan document.

## Evidence and stop conditions

- Cite actual installed package versions, documentation paths, source files/types, relevant tests and exact runtime evidence.
- A failed search, missing generated type, stale documentation or inaccessible dependency is not proof of absence. Use \`UNVERIFIED\` until the decisive evidence exists.
- The fact that Mercur/Medusa could theoretically support a feature does not prove it is enabled, configured or safe for the required tenant/actor boundary.
- If the only route requires an unsupported/private API, upstream modification, paid service, unapproved external dependency, security bypass or scope expansion, stop that route and report the blocker with safe alternatives.
- Continue unrelated already-authorized work. A reuse assessment is not approval to implement a new capability, change architecture, migrate data, modify dependencies, deploy or merge.
