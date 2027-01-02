import { test, reportTestContext } from '../testing/node-test.mjs'
import assert from 'node:assert/strict'
import { readFileSync, existsSync, readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { gap3Fields, fields2 } from './review-gate.mjs'

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const read = p => readFileSync(join(root, p), 'utf8')

test('ASVS findings use one canonical follow-up record without duplicate issues', () => {
  const asvs = read('.agents/skills/owasp-asvs-5-auditor/SKILL.md')
  const review = read('.agents/skills/independent-pr-review/SKILL.md')

  assert.ok(asvs.includes('tek bir kanonik takip kaydı'))
  assert.ok(asvs.includes('Bulgu bu PR içinde giderilecekse'))
  assert.ok(asvs.includes('mükerrer Issue oluşturma'))
  assert.ok(asvs.includes('hedef tarihi'))
  assert.ok(asvs.includes('INCONCLUSIVE'))
  assert.ok(asvs.includes('Category B — non-blocking recommendations'))
  assert.ok(review.includes('Category B — non-blocking recommendations'))
  assert.ok(!asvs.includes('Her FAIL veya INCONCLUSIVE bulgu, bloke edici olup olmadığına bakılmaksızın, bir GitHub Issue\'a bağlanmalı'))
})


test('AGENTS.md has one current execution model and no pending-transition claim', () => {
  const agents = read('AGENTS.md')
  assert.ok(!agents.includes('Interim transition rule'), 'interim paragraph must be gone')
  assert.ok(!/pending explicit Product Owner approval/i.test(agents), 'no pending-approval claim')
  assert.ok(!/not yet effective/i.test(agents), 'no not-yet-effective claim')
  assert.ok(agents.includes('Task Lead (first receiving agent)'))
  assert.ok(agents.includes('No separate Coordinator role or MERGE GO step exists'))
  assert.ok(!/PR-READY-07/.test(agents), 'Codex gate must remain removed')
  assert.ok(!/CODEX-FALLBACK-EXCEPTION-v1/.test(agents))
  assert.ok(!/Coordinator has issued/i.test(agents))
})

test('AGENTS.md current-only invariant and historical-phrase ban hold', () => {
  const agents = read('AGENTS.md')
  assert.ok(agents.includes('Current-only documentation invariant'))
  assert.ok(agents.includes('Tracked operational documentation must contain only current effective policies'))
  for (const phrase of ['For historical background', 'Historical escalation options are not standing permission'])
    assert.ok(!agents.includes(phrase), phrase + ' must be gone')
})

test('deleted historical documents stay deleted and unreferenced', () => {
  for (const p of ['DESIGN.md', 'docs/ajan-sohbet-baslangic-komutu.md',
    'docs/ci-token-smoke-evidence-466.md'])
    assert.equal(existsSync(join(root, p)), false, p + ' must not exist')
  const agents = read('AGENTS.md')
  assert.ok(!agents.includes('DESIGN.md](DESIGN.md)'))
})

test('OSV per-advisory evaluation record for the current lockfile remains present', () => {
  // GAP-5 finding GAP-R14-RECORD-DELETED: the record describes the current
  // bun.lock (28 findings) and is required evidence, not historical prose.
  assert.equal(existsSync(join(root, 'quality/security/osv-evaluation.md')), true,
    'quality/security/osv-evaluation.md must exist for the current lockfile')
})

test('PR handoff uses event-driven quality gates with no manual assessment dispatch', t => {
  reportTestContext(t, {
    initialState:{ contract:'event-driven PR handoff documentation', workflowDispatchRequired:false },
    inputData:{ files:['.agents/skills/github-task-handoff/SKILL.md','.agents/skills/independent-pr-review/SKILL.md','.agents/skills/task-completion-audit/SKILL.md'] },
    intermediateGateResults:[
      { gate:'trusted-event-triggers', expected:['pull_request_target','issue_comment','workflow_run'], actual:'documented', status:'PASS' },
      { gate:'bootstrap-request', expected:['review','gap'], actual:'documented', status:'PASS' }
    ],
    expected:{ manualDispatchInstructions:0, assessmentJsonInstructions:0, exactBootstrapKeyCommands:2 },
    actual:{ status:'RUNNING' }
  })
  const handoff = read('.agents/skills/github-task-handoff/SKILL.md')
  assert.ok(handoff.includes('PR Quality Orchestrator'))
  assert.ok(handoff.includes('pull_request_target'))
  assert.ok(handoff.includes('workflow_run'))
  assert.ok(handoff.includes('issue_comment'))
  assert.ok(handoff.includes('PR_FEEDBACK_GATE_CONTEXT'))
  assert.ok(handoff.includes('no manual gate dispatch'))
  assert.doesNotMatch(handoff, /Actions → PR Feedback Preflight → Run workflow/)
  assert.doesNotMatch(handoff, /paste the complete assessment JSON into/)
  assert.ok(handoff.includes('bootstrap PR #955 only'))
  assert.ok(handoff.includes('PR-description handoff'))
  assert.ok(handoff.includes('bootstrap-request 955 review'))
  assert.ok(handoff.includes('bootstrap-request 955 gap'))
  assert.ok(read('.agents/skills/independent-pr-review/SKILL.md').includes('bootstrap-request 955 review'))
  assert.ok(read('.agents/skills/task-completion-audit/SKILL.md').includes('bootstrap-request 955 gap'))
})

test('PR review, GAP, and learning instructions share one paired evidence capture command', () => {
  const review = read('.agents/skills/independent-pr-review/SKILL.md')
  const gap = read('.agents/skills/task-completion-audit/SKILL.md')
  const handoff = read('.agents/skills/github-task-handoff/SKILL.md')
  assert.ok(review.includes('review-gate.mjs snapshot-pair <PR>'))
  assert.ok(review.includes('`.inventory`'))
  assert.ok(gap.includes('.snapshot.learningCheckpointVersion'))
  assert.ok(gap.includes('review-gate.mjs snapshot-pair'))
  assert.ok(handoff.includes('.snapshot.evidenceVersion'))
  assert.ok(handoff.includes('.inventory'))
  assert.ok(handoff.includes('do not repeat the same live evidence capture'))
})

test('planner and acceptance contract suites have one PR-time owner', () => {
  const foundation = read('.github/workflows/identity-organization-foundation.yml')
  const hygiene = read('.github/workflows/ci-workflow-and-secret-hygiene.yml')
  const suites = 'quality/ci/ci-impact-plan.test.mjs quality/ci/docs-only-classifier.test.mjs quality/ci/acceptance-gate.test.mjs'
  assert.ok(foundation.includes(suites),
    'Foundation static must retain the canonical PR-time planner and acceptance tests')
  const plannerStepAt = hygiene.indexOf('      - name: CI impact planner contract tests')
  const plannerStepEnd = hygiene.indexOf('\n      - name:', plannerStepAt + 1)
  const plannerStep = hygiene.slice(plannerStepAt, plannerStepEnd)
  assert.match(plannerStep, /if: github\.event_name != 'pull_request'/,
    'the duplicate planner suite must remain limited to manual/scheduled runs')
  assert.ok(plannerStep.includes(suites))
  const setupNodeAt = hygiene.indexOf('      - name: Setup Node for scheduled/manual planner contracts')
  assert.ok(setupNodeAt >= 0)
  assert.match(hygiene.slice(setupNodeAt, plannerStepAt), /if: github\.event_name != 'pull_request'/)
})

test('Foundation owns shared automation tests while Governance runs only the remaining PR suites', () => {
  const foundation = read('.github/workflows/identity-organization-foundation.yml')
  const governance = read('.github/workflows/governance-automation.yml')
  const foundationStepAt = foundation.indexOf('name: Review lifecycle, learning and PR quality orchestration tests')
  const foundationStepEnd = foundation.indexOf('\n      - name:', foundationStepAt + 1)
  const foundationStep = foundation.slice(foundationStepAt, foundationStepEnd)
  const shared = [
    'quality/automation/review-gate.test.mjs',
    'quality/automation/documentation-consistency.test.mjs',
    'quality/automation/session-contract.test.mjs',
    'quality/automation/task-completion-gate.test.mjs',
    'quality/automation/repo-pulse.test.mjs',
  ]
  for (const path of shared) {
    assert.ok(foundationStep.includes(path), 'Foundation must run ' + path + ' on every PR')
    assert.ok(governance.includes(path), 'the broader Governance inventory must know about ' + path)
  }
  assert.ok(governance.includes('if [[ "$GITHUB_EVENT_NAME" == "pull_request" ]]'))
  assert.ok(governance.includes('test_files+=("$path")'))
  assert.ok(governance.includes('node --test "${test_files[@]}"'))
  assert.ok(governance.includes('node --test quality/automation/*.test.mjs quality/governance/*.test.mjs'),
    'manual/scheduled runs must retain the complete automation suite')
})

test('GAP skill documents the bound format', () => {
  const skill = read('.agents/skills/task-completion-audit/SKILL.md')
  assert.ok(skill.includes('TASK-GAP-AUDIT'))
  assert.ok(skill.includes('feedbackVersion'))
  assert.ok(skill.includes('ciEvidenceFingerprint'))
  assert.ok(skill.includes('learning_checkpoint:'))
  assert.ok(skill.includes('learning_checkpoint_version:'))
})

test('GAP v3 skill example carries only explicit session-ID fields (no flat writers/reviewer)', () => {
  const skill = read('.agents/skills/task-completion-audit/SKILL.md')
  const reviewSkill = read('.agents/skills/independent-pr-review/SKILL.md')
  // v3 skill JSON example uses camelCase session fields.
  assert.ok(skill.includes('writerSessionIds'), 'v3 skill: writerSessionIds present')
  assert.ok(skill.includes('reviewerSessionId'), 'v3 skill: reviewerSessionId present')
  assert.ok(skill.includes('reviewerProvenance'), 'v3 skill: reviewerProvenance present')
  // Metin raporu örneği (independent-pr-review) uses opaque session-ID fields only.
  assert.ok(reviewSkill.includes('writer_session_ids:'), 'review skill: writer_session_ids present')
  assert.ok(reviewSkill.includes('reviewer_session_id:'), 'review skill: reviewer_session_id present')
  assert.ok(reviewSkill.includes('reviewer_provenance:'), 'review skill: reviewer_provenance present')
  // Flat legacy fields must not appear as v2/v3 report fields.
  assert.ok(!reviewSkill.includes('\n   - `writers:`'), 'review skill v2 must not carry flat writers:')
  assert.ok(!reviewSkill.includes('\n   - `reviewer:`'), 'review skill v2 must not carry flat reviewer:')
})

test('GAP v3 skill fields match gap3Fields field-by-field', () => {
  const skill = read('.agents/skills/task-completion-audit/SKILL.md')
  for (const field of gap3Fields) {
    assert.ok(skill.includes(field + ':'), 'v3 skill example must document field: ' + field)
  }
})

test('Review v2 skill fields match fields2 field-by-field', () => {
  const skill = read('.agents/skills/independent-pr-review/SKILL.md')
  for (const field of fields2) {
    assert.ok(skill.includes(field + ':'), 'review v2 skill must document field: ' + field)
  }
})

test('report schemas are consistent across AGENTS.md, skills, PR template and gate', () => {
  const agents = read('AGENTS.md')
  const pr = read('.github/pull_request_template.md')
  const reviewSkill = read('.agents/skills/independent-pr-review/SKILL.md')
  const gapSkill = read('.agents/skills/task-completion-audit/SKILL.md')
  // New reviews and merge-authorizing receipts use v3 consistently.
  assert.ok(agents.includes('Use the exact `REVIEW-PROVENANCE-v3` format'))
  assert.ok(agents.includes('Return `REVIEW-PROVENANCE-v3`'))
  assert.ok(!agents.includes('REVIEW-PROVENANCE-v2'),
    'AGENTS.md must not instruct new reviews to emit historical v2 reports')
  assert.ok(pr.includes('REVIEW-PROVENANCE-v3'))
  assert.ok(reviewSkill.includes('starting with the literal header `REVIEW-PROVENANCE-v3`'))
  assert.ok(reviewSkill.includes('first physical line must be exactly `REVIEW-PROVENANCE-v3`'))
  assert.ok(gapSkill.includes('TASK-GAP-AUDIT'))
  // The parser keeps v2 only for historical receipt compatibility.
  const gate = read('quality/automation/review-gate.mjs')
  assert.ok(gate.includes('parseReviewV2'))
  assert.ok(gate.includes("const report3Like = c => typeof c.body === 'string' && /^REVIEW-PROVENANCE-v3"))
  assert.ok(gate.includes('parseGapReportV3'))
  assert.ok(gate.includes('parseReview'))
  assert.ok(gate.includes('parseGapReportV2'))
})

test('GAP skill separates PR GAP from parent GAP and mandates the decision ledger', () => {
  const skill = read('.agents/skills/task-completion-audit/SKILL.md')
  assert.ok(skill.includes('Five non-substitutable verification layers'))
  assert.ok(skill.includes('never substitute'))
  assert.ok(skill.includes('Decision and Source Ledger'))
  assert.ok(skill.includes('scope.decisionLedger'))
  assert.ok(skill.includes('Unresolved decision conflict'))
  assert.ok(skill.includes('kind":"parent-task"') || skill.includes('kind: "parent-task"'))
  assert.ok(skill.includes('Parent Task Completion Receipt'))
  assert.ok(skill.includes('browser-executed'))
  assert.ok(skill.includes('postgres-executed'))
  assert.ok(skill.includes('proofKinds'))
  assert.ok(skill.includes('semanticGuarantee'))
  assert.ok(skill.includes('scenarioRows'))
  // F3: reconciliation schema in SKILL.md matches task-completion-gate.mjs
  for (const token of [
    'priorReportId',
    'priorSchema',
    'priorReportSha256',
    'findingId',
    'fingerprint',
    'relatedRequirementId',
    'relatedCriterionId',
    'resolutionEvidence',
    'VALID_HISTORICAL_ZERO_FINDINGS',
    'UNREADABLE_OR_UNRECONCILABLE_LEGACY_REPORT',
  ]) {
    assert.ok(skill.includes(token), 'SKILL.md reconciliation docs must include: ' + token)
  }
  assert.ok(!skill.includes('reconciles: [{id,sha256,evidence:[...]}]'), 'legacy flat reconciles shorthand must not remain')
})

test('technical debt standard keeps separated axes and bounded acceptance', () => {
  const debt = read('docs/engineering/technical-debt-and-risk-management.md')
  assert.ok(debt.includes('ZERO UNMANAGED DEBT'))
  assert.ok(debt.includes('CRITICAL'))
  assert.ok(debt.includes('ACCEPTED_RISK'))
  assert.ok(debt.includes('90 days') || debt.includes('90 gün') || /90/.test(debt))
  assert.ok(/Product Owner/.test(debt))
})

test('reuse skills remain present and singular', () => {
  assert.ok(read('.agents/skills/task-approach-challenge/SKILL.md').length > 500)
  assert.ok(read('.agents/skills/mercur-medusa-reuse-check/SKILL.md').length > 500)
})

function operationalDocs() {
  const files = ['AGENTS.md', 'README.md',
    'docs/engineering/technical-debt-and-risk-management.md',
    'quality/automation/review-gate.mjs']
  for (const entry of readdirSync(join(root, '.agents', 'skills'), { withFileTypes: true }))
    if (entry.isDirectory()) files.push(join('.agents/skills', entry.name, 'SKILL.md'))
  return files.filter(f => existsSync(join(root, f)))
}

test('exactly one current Task Lead accountability model; no obsolete role models', () => {
  const agents = read('AGENTS.md')
  assert.equal(agents.split('**Task Lead (first receiving agent):**').length - 1, 1,
    'single Task Lead definition')
  assert.ok(agents.includes('a helper never replaces the Task Lead as overall accountable owner'))
  assert.ok(agents.includes('No permanent named roster or standing specialist positions exist'))
  assert.ok(agents.includes('No separate Coordinator role or MERGE GO step exists'))
  assert.ok(agents.includes('Optional feedback only, never a required approval or merge gate'))
  const banned = ['Lead Agent + Subagents', 'Lead Full-Stack', 'Ana / Lider Mühendis Ajan',
    'Lider Ajan', 'One User Outcome, One Accountable Execution', 'designated Worker Subagent',
    'Worker Subagent', 'Specialized Subagents:', 'Alt Ajanlar (Specialized Subagents)',
    'Uzman Geliştirici Alt Ajan', 'Araştırmacı Alt Ajan', 'Test ve Doğrulama Alt Ajanı',
    'Lead Agent', 'Effective November 2026', '29 October 2026', 'Product Owner clarification',
    'legacy multi-chat', 'manual copy-paste handoffs', '#211']
  for (const rel of operationalDocs()) {
    const text = read(rel)
    for (const phrase of banned)
      assert.ok(!text.includes(phrase), rel + ' must not contain obsolete model text: ' + phrase)
    assert.ok(!/Coordinator (?:has|must|issues?) (?:approved|issued)/i.test(text), rel + ' Coordinator gate')
    assert.ok(!/MERGE GO (?:approval )?(?:is )?(?:required|granted)/i.test(text), rel + ' MERGE GO gate')
  }
})

test('force-push rule requires explicit Product Owner exception and forbids force-push to main', () => {
  const agents = read('AGENTS.md')
  assert.ok(agents.includes('Force-push (including `--force-with-lease`) is forbidden by default.'))
  assert.ok(agents.includes('Never force-push to `main`.'))
  assert.ok(agents.includes('explicit Product Owner request and exceptional authorization'))
  for (const rel of operationalDocs()) {
    const text = read(rel)
    assert.ok(!/force-push without explicit approval/i.test(text), rel)
    assert.ok(!/no force-push without/i.test(text), rel)
    assert.ok(!/Force-push to any branch is forbidden, without exception/i.test(text), rel)
  }
})

test('current-only wording: no dated policy narratives in operative headings or gate comments', () => {
  const agents = read('AGENTS.md')
  for (const phrase of ['(Product Owner approval, 2026-', '(Product Owner directive, 2026-',
    '22 November 2026', '10 Kasım 2026', '29 October 2026'])
    assert.ok(!agents.includes(phrase), phrase)
  const gate = read('quality/automation/review-gate.mjs')
  assert.ok(gate.includes('Compatibility contract'))
  for (const phrase of ['#735', 'initial implementation Draft PR', 'sentinel used before'])
    assert.ok(!gate.includes(phrase), phrase)
  const debt = read('docs/engineering/technical-debt-and-risk-management.md')
  assert.ok(!debt.includes('Historical debt volume is never presented as zero'))
  assert.ok(debt.includes('reported from current canonical records'))
})

test('AGENTS relative internal links resolve to existing files', () => {
  const agents = read('AGENTS.md')
  const links = [...agents.matchAll(/\]\(([^)\s]+)\)/g)].map(m => m[1])
    .filter(u => !u.startsWith('http') && !u.startsWith('#') && !u.startsWith('mailto:'))
  assert.ok(links.length > 5, 'expected internal links to check')
  for (const link of links) {
    const target = link.split('#')[0]
    if (!target) continue
    assert.ok(existsSync(join(root, target)), 'unresolved internal link: ' + link)
  }
})

test('TASK-GAP-AUDIT is the single current merge report standard', () => {
  const agents = read('AGENTS.md')
  assert.ok(!agents.includes('TASK-GAP-AUDIT-v1'), 'AGENTS.md must not instruct v1 GAP reports')
  assert.ok(agents.split('TASK-GAP-AUDIT').length - 1 >= 2,
    'AGENTS.md merge gate and PR-GAP-01 must both require TASK-GAP-AUDIT')
  for (const rel of operationalDocs().filter(f => f.endsWith('.md'))) {
    const text = read(rel)
    assert.ok(!text.includes('TASK-GAP-AUDIT-v1'), rel + ' operative v1 GAP instruction')
  }
  assert.ok(read('.agents/skills/task-completion-audit/SKILL.md').includes('TASK-GAP-AUDIT'))
  assert.ok(read('.agents/skills/independent-pr-review/SKILL.md').includes('TASK-GAP-AUDIT'))
  assert.ok(read('quality/automation/review-gate.mjs').includes('TASK-GAP-AUDIT'))
})

test('current-only residuals: no dangling escalation ref, retrospective attribution or standing-role wording', () => {
  const agents = read('AGENTS.md')
  for (const phrase of ['the historical escalation list below', '#217 retrospective',
    'historical Redis or root dependency exceptions'])
    assert.ok(!agents.includes(phrase), phrase)
  assert.ok(agents.includes('No standing Redis or root dependency exception applies'))
  for (const rel of operationalDocs().filter(f => f.endsWith('.md'))) {
    const text = read(rel)
    assert.ok(!text.includes('Denetçi Subagent'), rel + ' standing-role wording')
    assert.ok(!text.includes('Test & Verification Subagent'), rel + ' standing-role wording')
  }
})

test('active technical evidence and single debt standard preserved; no history archive created', () => {
  assert.equal(existsSync(join(root, 'quality/security/osv-evaluation.md')), true)
  assert.equal(existsSync(join(root, 'docs/engineering/technical-debt-and-risk-management.md')), true)
  const engineering = readdirSync(join(root, 'docs/engineering'))
  const debtFiles = engineering.filter(f => /debt|borç/i.test(f))
  assert.deepEqual(debtFiles, ['technical-debt-and-risk-management.md'])
  assert.ok(!engineering.some(f => /history|archive|gecmis|geçmiş/i.test(f)), 'no history archive in docs/engineering')
  assert.ok(!readdirSync(root).some(f => /history|archive/i.test(f) && f.endsWith('.md')), 'no root history archive')
})
