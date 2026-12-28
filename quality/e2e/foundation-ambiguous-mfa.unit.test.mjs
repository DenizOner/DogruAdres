// #761 — fail-first locks for GAP-FND-614 (ambiguous MFA handling) and
// GAP-FND-INT-01 (catalog-merge audit relay). SOURCE-ONLY: proves the write
// fences, reconciliation re-reads, and the full 6-source relay wiring exist.
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { test } from '../testing/node-test.mjs';

const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');
const apiClient = read('../../packages/api/src/workspaces/shared/runtime/api-client.ts');
const lifecycle = read('../../packages/api/src/workspaces/shared/runtime/lifecycle.ts');
const login = read('../../apps/storefront/src/app/[locale]/(auth)/login/LoginClient.tsx');
const relayWf = read('../../packages/api/src/workflows/dogruadres-audit-relay/index.ts');
const relayCore = read('../../packages/api/src/workflows/dogruadres-audit-relay/relay.ts');
const job = read('../../packages/api/src/jobs/dogruadres-audit-relay.ts');
const envelope = read('../../packages/api/src/modules/dogruadres-audit-index/envelope.ts');
const indexSvc = read('../../packages/api/src/modules/dogruadres-audit-index/service.ts');
const catalogSvc = read('../../packages/api/src/modules/dogruadres-catalog-merge/service.ts');

test('api-client fences MFA + invitation writes as uncertain on malformed bodies', () => {
  assert.match(apiClient, /mfaWrite/, 'MFA mutating paths must be in the write set');
  assert.match(apiClient, /invitationWrite/, 'invitation accept must be in the write set');
  assert.match(apiClient, /e\.uncertain=true/, 'malformed write bodies must raise uncertain');
});

test('api-client classifies every Job Board mutation endpoint as a write', () => {
  assert.match(apiClient, /const jobBoardWrite=options\.method==='POST'/);
  assert.match(apiClient, /path==='\/personal\/job-profile'/);
  assert.match(apiClient, /path==='\/organization\/jobs'/);
  assert.match(apiClient, /path==='\/platform\/jobs'/);
  assert.ok(apiClient.includes('dajob_[A-Za-z0-9_-]{1,80}$/.test(path)'));
  assert.match(apiClient, /jobBoardWrite\|\|mfaWrite/);
});

// #761/GAP-FND-614-1 (Denetçi F1): the fence must match the BARE relative
// paths real callers pass ('mfa','mfa/enroll','challenge','session'), not
// only '/personal/...' prefixed forms. Executed behaviorally.
test('api-client fence matches bare caller paths (behavioral)', () => {
  const start = apiClient.indexOf('const mfaWrite=');
  assert.ok(start >= 0, 'mfaWrite definition missing');
  const end = apiClient.indexOf(';', start);
  const expr = apiClient.slice(start + 'const mfaWrite='.length, end);
  assert.ok(expr.length > 0, 'mfaWrite expression empty');
  const evalWrite = new Function('path', 'options',
    `const barePath=(path.startsWith('/')?path.slice(1):path).split('?')[0]; return (${expr});`);
  for (const p of ['mfa','mfa/enroll','mfa/manage','challenge','session','session?x=1'])
    assert.equal(evalWrite(p, {method:'POST'}), true, `bare write path must fence: ${p}`);
  assert.equal(evalWrite('organizations', {method:'GET'}), false, 'GET must not fence');
  assert.equal(evalWrite('mfa', {method:'GET'}), false, 'GET mfa must not fence');
});

test('workspace re-reads server state after reset and refuses unshaped start bodies', () => {
  assert.match(lifecycle, /data\.reset[\s\S]{0,600}refreshMfa\(\)/,
    'reset must refreshMfa before returning');
  assert.match(lifecycle, /data\.setup_required!==true/,
    'start/resume without setup_required must not offer verify');
  assert.match(lifecycle, /!saved\.personal&&!saved\.platform/,
    'policy save requires a shaped body');
  assert.match(lifecycle, /for\(const fid of \['mfa-enrollment','challenge'\]\)/,
    'conceal must reset enroll/challenge forms outside #workspace');
});

test('storefront never completes MFA on a bare 200', () => {
  assert.match(login, /challengeBody\.csrf_token/, 'challenge completion requires csrf_token shape');
  assert.match(login, /verifyBody\?\.verified !== true/, 'enroll verify requires verified flag');
  assert.match(login, /response\.status >= 500/, '5xx must not be mislabeled as wrong code');
});

test('catalog-merge audit relay is fully wired (GAP-FND-INT-01)', () => {
  assert.match(envelope, /CATALOG_MERGE_AUDIT_SOURCE/, 'envelope source constant');
  assert.match(envelope, /projectCatalogMergeAuditEvent/, 'catalog projector');
  assert.match(indexSvc, /inspectCatalogMergeAuditEvent/, 'index inspect port');
  assert.match(indexSvc, /indexCatalogMergeAuditEvent/, 'index write port');
  for (const m of ['claimCatalogMergeAuditOutbox', 'readClaimedCatalogMergeAudit',
    'acknowledgeCatalogMergeAudit', 'deferCatalogMergeAudit', 'quarantineCatalogMergeAudit'])
    assert.match(catalogSvc, new RegExp(m), `catalog service missing ${m}`);
  assert.match(relayCore, /relayOneCatalogMergeAudit/, 'relay core port');
  assert.match(relayWf, /relayCatalogMergeAuditWorkflow/, 'relay workflow');
  assert.match(job, /runCatalogMergeAuditRelayBatch/, 'job drains catalog source');
});

test('catalog envelopes written by the service match the index schema', () => {
  const writes = [...catalogSvc.matchAll(/envelope:\s*\{([\s\S]*?)\},\s*\n\s*status: "pending"/g)];
  assert.equal(writes.length, 2, 'merge + unmerge envelope writes');
  for (const [, body] of writes) {
    assert.match(body, /organization_id: "platform"/);
    assert.match(body, /role_context: "platform_staff"/);
    assert.match(body, /resource: "canonical_product_mapping"/);
  }
});

test('core workflow inventory and feature-owned workflows remain merge-order independent', () => {
  const workflowDir = new URL('../../.github/workflows/', import.meta.url);
  const files = readdirSync(workflowDir).filter((file) => file.endsWith('.yml'));
  const optional = [
    { workflow: 'isolated-release-contract.yml', source: '../../quality/ci/isolated-release-layout.mjs' },
    { workflow: 'redis-acl-template-integration.yml', source: '../../infra/redis/users.acl.template' },
    { workflow: 'medusa-redis-event-bus-integration.yml', source: '../../packages/api/src/infrastructure/config/event-bus-config.ts' },
  ];
  const presentFeatures = optional.filter(({ source }) => existsSync(new URL(source, import.meta.url)));
  // The core inventory now includes the three dedicated Oracle operations
  // workflows. Keep them explicit so new scheduled entry points cannot silently
  // disappear while the directory count still happens to match.
  const oracleWorkflows = [
    'scheduled-deploy-oracle.yml',
    'oracle-scheduled-health-check.yml',
    'oracle-resource-monitor.yml',
  ];
  assert.equal(
    files.length,
    16 + presentFeatures.length,
    `workflow inventory drift: ${files.join(',')}`
  );
  for (const workflow of oracleWorkflows) {
    assert.ok(files.includes(workflow), `Oracle operations workflow missing: ${workflow}`);
  }
  for (const { workflow } of presentFeatures) {
    assert.ok(files.includes(workflow), `feature source exists but workflow is missing: ${workflow}`);
  }
  assert.ok(files.includes('coverage-main-baseline.yml'), 'trusted main baseline workflow missing');
  assert.ok(files.includes('pr-feedback-preflight.yml'), 'remote PR review-gate workflow missing');
  assert.ok(files.includes('pr-quality-orchestrator.yml'), 'event-driven PR quality orchestrator missing');
});
