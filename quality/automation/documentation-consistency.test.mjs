import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const read = p => readFileSync(join(root, p), 'utf8')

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

test('GAP skill documents the bound v2 format', () => {
  const skill = read('.agents/skills/task-completion-audit/SKILL.md')
  assert.ok(skill.includes('TASK-GAP-AUDIT-v2'))
  assert.ok(skill.includes('feedbackVersion'))
  assert.ok(skill.includes('ciEvidenceFingerprint'))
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
