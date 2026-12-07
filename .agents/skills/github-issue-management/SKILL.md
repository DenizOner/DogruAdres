---
name: github-issue-management
description: Creates, classifies, relates and verifies DoğruAdres GitHub Issues using complete, evidence-backed metadata. Use whenever creating or materially updating a work, bug, decision or acceptance Issue.
---

# GitHub Issue Management

## Authority and safety

Follow the root \`AGENTS.md\`, the current Product Owner decisions and this repository's approved task scope. This skill is an operational procedure, not product approval or execution authorization.

- GitHub Issues are public in this repository. Never publish credentials, tokens, environment values, private personal data, payment details, or exploitable security details. Use the private reporting path in \`.github/SECURITY.md\` for sensitive security findings; public Issues may contain only a sanitized blocker and safe acceptance criteria.
- A new Issue, its Type, label, assignment, priority, Project status or parent relationship does **not** authorize implementation, architecture changes, database writes, merge, production access or deployment.
- Respect the zero-cost policy. Use the existing authenticated GitHub CLI/connector and free repository features. Do not introduce paid services, new infrastructure, new workflow jobs or dependencies just to create Issues.
- Never run this procedure as the read-only Independent Reviewer. Reviewers may identify a missing record but must not create or modify it.
- Do not expose private review receipts, internal prompts, secret-bearing logs or user-owned environment details in public Issue bodies.

## 1. Discover and select the canonical record

Before creating an Issue:

1. Search open and closed repository Issues, relevant PRs, Discussions and canonical decision/ADR records using the key concepts, synonyms, stable IDs and affected user journey.
2. Read promising candidates, not just titles. Compare outcome, scope, acceptance criteria, lifecycle and supersession.
3. Reuse the correct canonical record when the requested work is already represented. Update that record only within the user's authorization; do not create a second Issue merely because its body or metadata is incomplete.
4. Create a child Issue only for an independently actionable, reviewable slice with a distinct owner or acceptance boundary. Link it as a sub-issue to the true parent. Use blocked-by/blocking relationships only for actual dependency constraints; do not model simple sequencing as a hard dependency.
5. Choose the correct record class:
   - **Decision:** a business, product, security, financial or architecture choice that genuinely requires Product Owner approval. Use \`karar.yml\`; clearly mark PROPOSED/OPEN/DEFERRED, list safe options and do not describe a proposal as accepted.
   - **Work / technical task:** an authorized deliverable with scope, owner, dependencies and verifiable acceptance. Use \`gorev.yml\`.
   - **Bug / quality defect:** an observed incorrect behavior or verified defect with reproduction evidence and expected behavior. Use \`hata.yml\`.
   - **Independent functional acceptance:** a separately authorized functional acceptance task not already covered by the canonical parent/PR workflow. Use \`kabul.yml\`. Routine PR source review belongs to the PR and \`independent-pr-review\`, not a new acceptance Issue.
6. If no duplicate or suitable parent exists, create the minimum canonical Issue that preserves the whole authorized outcome. Do not create speculative umbrella/child trees or split a coherent vertical slice into ceremonial micro-Issues.

## 2. Prepare a complete, type-appropriate Issue body

New Issue titles and Product Owner-facing bodies must be Turkish. Use exact technical identifiers, source links, file paths, SHA values and command names without translating them. Agent-executable task instructions remain English.

For any Issue, the title must identify one concrete outcome. The body must make the following applicable items explicit:

- Purpose and user-visible/business outcome.
- Authoritative user request, approved decision/ADR and relevant existing Issue/PR links.
- Current verified state and important uncertainty; distinguish SOURCE VERIFIED, EXECUTED AND PASSED/FAILED, AGENT-REPORTED, NOT TESTED and BLOCKED.
- Authorized scope, explicit non-goals and permission boundaries.
- Dependencies, affected modules, consumers/producers and user journeys.
- Positive acceptance criteria and meaningful negative/security/authorization criteria.
- Required evidence: source revision, test type, runtime/environment, CI or browser evidence, and exact target where applicable.
- Risks, data/migration/rollback and recovery constraints, and genuine open Product Owner decisions.
- Accountable role/owner and the next action.

For a significant technical task, also cover relevant architecture and supported extension point, affected paths/components, compatibility/upgrade impact, bounded implementation steps and test/rollback plan. Do not force irrelevant headings (for example, a migration plan for a copy-only documentation task). Keep the body actionable and self-contained, not a copied historical transcript.

For a bug, distinguish observed behavior from inference, record the affected version/revision and safe reproduction steps, expected result and impact. The form's P0–P3 selection is a **proposed priority**, not a proven severity or an automatic issue-field value. Never publish exploit steps or sensitive payloads.

For a decision, include context, verified evidence, alternatives (including reuse of existing platform capabilities), recommendation, trade-offs, affected decisions and the exact Product Owner choice required. Only an explicit, attributable Product Owner approval changes PROPOSED to ACCEPTED.

For acceptance, state the independent executor, source version, isolated authorized environment, positive/negative journeys, persistence and authorization boundaries, evidence links, limitations and exact acceptance claim. Do not turn CI success or a code merge into product acceptance.

## 3. Resolve GitHub metadata before creation

Discover the live repository configuration instead of relying on memory or assumed defaults. At minimum inspect all repository labels and open milestones; inspect enabled Project workflows/fields only when a relevant Project exists.

### Issue Type

- Issue Types belong to the repository owner's account (or organization) and can affect multiple repositories. For a personal account, first verify that \`gh api user --jq .login\` exactly matches the repository owner, then inspect the authenticated user's available types with \`gh api user/issue-types --paginate\`. For an organization-owned repository, use the corresponding organization Issue Types endpoint. If the authenticated principal cannot be verified as the owner, mark the inventory UNVERIFIED.
- Select an exact existing enabled Type (for example, Bug, Task or Feature only when it actually exists). Do not invent a name, assume that a Type exists, or create/update/delete a personal/organization Issue Type under this repository-only task.
- Creating or changing an account/organization-wide Type requires separate explicit Product Owner approval and the required Issue Types write permission. A 403/404 or unavailable scope means NOT VERIFIED, not an empty Type inventory.
- The Issue Form \`type:\` default is only a convenience. Confirm that it matches an enabled owner-level Type; the form or API may not apply a value that is unavailable or unauthorized.

### Labels

- Labels are repository-scoped. Read the complete current label list before choosing or creating any.
- Use labels for dimensions that Type does not express: primarily one stable \`area:<domain>\` label (for example, \`area:identity\`, \`area:organization\`, \`area:vehicle\`, \`area:catalog\`, \`area:orders\`, \`area:finance\`, \`area:admin\`, \`area:vendor\`, \`area:storefront\`, \`area:ci\` or \`area:security\`). Create only labels with demonstrated reuse value; do not seed every possible area or create one-off labels.
- Preserve existing labels and their historical/search compatibility. Existing \`bug\`, \`enhancement\`, \`documentation\` and \`question\` labels remain usable; do not add a duplicate label that merely repeats Type unless an existing automation/query requires the legacy label.
- Existing P0–P3 labels represent **priority**, not defect severity. When no configured Priority Issue Field is available, use at most one of these labels, and only after evaluating impact and urgency. Do not use P0–P3 as general area/type tags.
- Repository-label names, descriptions and colors must be consistent. Keep descriptions at or below GitHub's 100-character limit. The target P-label definitions are:
  - \`P0\`: \`Critical: immediate action for data loss, critical security exposure or core service outage.\` — color \`b60205\`.
  - \`P1\`: \`High: blocks a major user journey or an important approved delivery.\` — color \`d93f0b\`.
  - \`P2\`: \`Normal: bounded impact; schedule in the regular delivery queue.\` — color \`fbca04\`.
  - \`P3\`: \`Low: minor improvement or low-impact issue; no urgent path is blocked.\` — color \`0e8a16\`.
- If a reusable repository label is missing, the Agent may create it with a concise description and deliberate color after proving it is not a synonym/duplicate. Use \`gh label create <name> --description "..." --color RRGGBB\`; update an existing P0–P3 description/color only after checking current use and keeping its meaning. Never rename/delete bulk labels or silently migrate existing Issues.
- After a repository-label change, re-list labels and confirm exact name, color and description before applying it. If the available execution surface cannot write repository labels, report the unapplied catalog change clearly; do not claim the label was created or updated.

### Priority Issue Field

- Inspect the current owner-level Issue Fields inventory with \`gh api user/issue-fields --paginate\` for a personal account, or its organization equivalent. Issue Field definitions/options are shared owner-level configuration; do not create, alter or delete them under this repo-scoped task.
- If an existing visible single-select field semantically represents Priority, set its exact configured option on each new Issue and verify the read-back. Do not assume its option names match P0–P3.
- If no suitable field exists or access is unavailable, use the repository's existing P0–P3 label fallback. Do not set both a Priority field and a P0–P3 label for the same Issue; this prevents conflicting sources of truth.
- A proposed priority from a form/author is input for triage, not a final value. If impact/urgency cannot be evidenced, leave priority unassigned and report it as unresolved rather than guessing.

### Assignee, Status, Milestone and Project

- Evaluate assignee for every actionable Work/Bug/Acceptance Issue. Assign only a verified, available GitHub login that has accepted/owns the work or is explicitly designated. The repository owner is not automatically the implementer. Do not assign an unknown or inactive person to satisfy a field.
- Preserve the repository's actual initial Status behavior (currently API read-back has shown \`Backlog\`). Do not invent Project status options or report Backlog as a successful write when GitHub applied a default. Change status only through an existing authorized Project/field mechanism and verify the resulting state.
- Assign a milestone only when an existing open milestone genuinely contains the work and its timeframe/scope is correct. Never create a milestone merely to fill a blank field.
- Add an Issue to an existing Project only when the Project is relevant and the user/account has permission. Project access may require an additional \`project\` authorization scope; do not silently change token scopes or create a new Project.

### Parent and dependency relations

- Set a parent only when there is a real, independently actionable child/parent structure and the parent is the canonical owner of the outcome.
- Set \`blocked-by\` only when another Issue's completion is a genuine prerequisite; use \`blocking\` when this Issue prevents another from proceeding. Do not create circular, speculative or merely chronological dependency links.
- Prefer supported \`gh issue create\` flags (\`--parent\`, \`--blocked-by\`, \`--blocking\`) and verify the actual links. If a parent or dependency is cross-repository, confirm supported permissions and relationship constraints before writing.

## 4. Create, then verify the actual GitHub record

1. Create the Issue with all metadata the live GitHub permissions support in one operation where possible. Prefer \`gh issue create\` with the appropriate \`--type\`, \`--label\`, \`--assignee\`, \`--milestone\`, \`--project\`, \`--parent\`, \`--blocked-by\` and \`--blocking\` options, or the current REST API. Set custom Issue Field values through the Issue Field Values API only when a matching existing field/option is confirmed.
2. Immediately read the created Issue again. Verify title, body, Type, labels, assignees, milestone, initial status, Project item/fields, Priority value, parent and dependencies. Use \`gh issue view <number> --json ...\` and the relevant REST read endpoints; compare actual returned values, not command intent.
3. GitHub create APIs can silently drop Type, labels, assignees, milestones or Issue Field values when permissions/configuration do not support them. Treat a missing value as a failed metadata outcome, not a successful creation.
4. If a supported metadata value was omitted, update the same Issue (never create a duplicate) and read it back again. If the required permission or owner-level configuration is missing, leave the Issue intact, report precisely what is UNVERIFIED/BLOCKED and state the smallest authorized next step.
5. Record the canonical Issue URL and number in its parent/task/PR record. Update a parent task checklist only with actual links and verified status; never close a parent merely because all child Issues have been created.
6. Report completed metadata separately from intentionally inapplicable, unknown or blocked fields. A truthful partial metadata result is better than fabricated completeness.

## 5. Definition of a complete Issue

An Issue is ready for handoff only when:

- It is the correct non-duplicate canonical record.
- Its title and body capture the authorized, type-appropriate task and verifiable positive/negative acceptance criteria.
- The correct enabled Type is set where supported.
- A meaningful repository label is applied when an accurate existing or justified reusable label is available. Never invent an inaccurate one-off label to satisfy a checklist; report the classification gap and propose a reusable label when justified. Type is not redundantly copied into a label unless legacy compatibility requires it.
- Priority is set in exactly one supported source (configured Issue Field or P0–P3 fallback) when evidence is sufficient.
- Assignee, initial Status, Milestone, Project, parent and dependencies have each been evaluated; actual values are verified and legitimate omissions are explained.
- No hidden, sensitive or exploit-enabling material is published.
- The Issue has been read back after the final metadata update.

An incomplete metadata read-back is not a complete Issue. Do not claim success on the basis of a successful HTTP status alone.
