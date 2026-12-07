---
name: platform-reuse-assessment
description: Verifies whether DoğruAdres, installed Mercur or Medusa already provides a requested capability before custom design or implementation. Use before proposing new features, modules or architectural components.
---

# Platform Reuse Assessment

## Purpose and authority

This skill implements the root \`AGENTS.md\` reuse-before-build rule. It verifies the need and the supported integration path; it is not product approval, architecture authorization or permission to implement. A user request establishes a desired outcome, not proof that a proposed custom solution is necessary.

Respect the current Product Owner decisions, approved task scope, zero-cost policy, security boundaries and prohibition on editing Mercur/Medusa upstream internals.

## Assessment workflow

1. **Define the real outcome.** Restate the approved user problem, affected actor and user journey, required behavior, constraints and acceptance evidence. Separate the user's desired result from any proposed implementation.
2. **Inspect the existing project.** Search the narrow relevant DoğruAdres module, APIs, workflows, links, subscribers, providers, adapters, UI, configuration, generated types and tests. Include consumers/producers and negative/error paths where they affect the capability. Do not perform an indiscriminate monorepo inventory.
3. **Resolve installed versions first.** Establish actual installed Mercur and Medusa package versions from the relevant workspace. Start with the installed \`node_modules/@mercurjs/docs/llms.txt\`, then read only relevant version-matched \`content/**/*.mdx\` pages. For Medusa-specific contracts, use documentation matching the installed version. Consult upstream documentation/source/release notes only when installed evidence is insufficient. Never infer availability or an API contract from memory alone.
4. **Inspect supported integration points.** Verify real exported APIs, module registration, workflows/hooks, providers, links, subscribers, SDK/dashboard components, auth/authorization behavior, configuration and generated types. Distinguish documented availability from actual project integration and security suitability.
5. **Test the smallest decisive assumption when needed.** Prefer existing source/tests or the smallest authorized contract/runtime check that could change the design decision. Do not create a new environment, database, branch, paid service, dependency, workflow or test harness without demonstrated need and the applicable approval.
6. **Compare alternatives.** Evaluate: (a) use the existing feature, (b) configure it, (c) extend through a documented public extension point, or (d) add the smallest project-owned adapter/module only for a proven gap. Do not patch upstream source, depend on private internals or recreate platform primitives.
7. **Classify every conclusion:**
   - \`AVAILABLE\`: the capability exists and meets the verified requirement and security boundary.
   - \`REQUIRES CONFIGURATION/EXTENSION\`: supported functionality exists but needs bounded approved integration.
   - \`GAP CONFIRMED\`: relevant installed docs, source/types and project implementation establish a real unmet approved requirement.
   - \`UNVERIFIED\`: required source, version, permission, runtime or evidence is inaccessible or inconclusive.
8. **Recommend the least custom option.** Explain the evidence, exact supported extension point, expected impact, compatibility/upgrade effects, security risks, cost, tests and meaningful alternatives. For a confirmed gap, identify which product/architecture decision or implementation permission is still required.
9. **Record once.** Put the concise conclusion and evidence links in the existing canonical Issue/PR. Do not create a duplicate research Issue or implementation plan unless a distinct deliverable is authorized.

## Required evidence and stop conditions

- Cite actual package versions, installed documentation paths, source files/types, current tests and relevant runtime evidence.
- A failed search is not proof of absence. Missing installed documentation, inaccessible source, contradictory docs/runtime or an unexecuted decisive integration assumption means \`UNVERIFIED\`, not \`GAP CONFIRMED\`.
- A mock, scaffold snippet, old version's API or a successful compile alone does not prove runtime support or authorization.
- If the only proposed route requires an unsupported/private API, upstream modification, paid service, unapproved external dependency, security bypass or scope expansion, stop that route and report the blocker plus safe alternatives.
- Continue unrelated already-authorized work. A reuse assessment does not authorize the new capability, data migration, architecture decision, deployment or merge.
