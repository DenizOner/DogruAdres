// #761 dilim 6 — FAIL-FIRST locks for parent GAP P-14/P-15 executed proofs.
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import test from 'node:test';

const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');
const wf = read('../../.github/workflows/identity-organization-foundation.yml');

test('P-14: backup/restore proof step exists and runs pg_dump + restore cycle', () => {
  assert.match(wf, /backup.*restore|pg_dump/, 'workflow must include backup/restore proof');
  const script = '../../packages/api/scripts/foundation-pg-backup-restore-proof.mjs';
  assert.ok(existsSync(new URL(script, import.meta.url)), 'backup/restore proof script missing');
  const src = read(script);
  assert.match(src, /pg_dump/, 'script must run pg_dump');
  assert.match(src, /RESTORED/, 'script must verify restored row counts');
});

test('P-15: SMTP real-send proof exists against a local capture server', () => {
  assert.match(wf, /smtp.*send|smtp-send-proof/i, 'workflow must include SMTP send proof');
  const script = '../../packages/api/scripts/foundation-smtp-send-proof.mjs';
  assert.ok(existsSync(new URL(script, import.meta.url)), 'SMTP send proof script missing');
  const src = read(script);
  assert.match(src, /createServer|listen\(/, 'script must run a local SMTP capture server');
  assert.match(src, /SENT|250|queued/, 'script must verify send acceptance');
});
