// #761 GAP-03 — behavioral fail-closed locks for the PG backup/restore
// smoke script. These tests exercise the real guard function and the real
// script process: refusal must happen before any PostgreSQL command, the
// restore database name must be run-owned and unique, and no connection
// fallback may exist. Positive end-to-end execution (real pg_dump /
// pg_restore against PG16.15) runs in CI on the ready-PR path where the
// disposable service contract is actually present.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const scriptPath = new URL('../../packages/api/scripts/foundation-pg-backup-restore-proof.mjs', import.meta.url);
const scriptFsPath = fileURLToPath(scriptPath);
const { assertDisposableCiContext, EXPECTED_SENTINEL } = await import(scriptPath.href);

const VALID_ENV = {
  PG_MFA_TEST_SENTINEL: EXPECTED_SENTINEL,
  PG_MFA_TEST_URL: 'postgres://mfa_test:ci-disposable-only-not-a-real-secret@127.0.0.1:5432/mfa_ci_ephemeral',
  GITHUB_ACTIONS: 'true',
  GITHUB_EVENT_NAME: 'pull_request',
  GITHUB_REPOSITORY: 'DenizOner/DogruAdres',
  GITHUB_HEAD_REF: 'feat/foundation-complete-01',
  GITHUB_RUN_ID: '12345678901',
  GITHUB_RUN_ATTEMPT: '2',
};

const refused = (env) =>
  assert.throws(() => assertDisposableCiContext(env), /REFUSED:/, 'guard must refuse');

test('GAP-03: complete disposable-CI context passes with a run-owned restore name', () => {
  const first = assertDisposableCiContext({ ...VALID_ENV });
  const second = assertDisposableCiContext({ ...VALID_ENV });
  assert.match(first.restoreDb, /^mfa_restore_proof_\d+_2_[0-9a-f]{8}$/);
  assert.notEqual(first.restoreDb, 'mfa_restore_proof', 'fixed restore name must never be used');
  assert.notEqual(first.restoreDb, second.restoreDb, 'restore name must be unique per invocation');
  assert.equal(first.parsed.hostname, '127.0.0.1');
  assert.equal(first.parsed.pathname, '/mfa_ci_ephemeral');
});

test('GAP-03: missing or wrong sentinel refuses', () => {
  refused({ ...VALID_ENV, PG_MFA_TEST_SENTINEL: undefined });
  refused({ ...VALID_ENV, PG_MFA_TEST_SENTINEL: 'something-else' });
});

test('GAP-03: missing URL refuses (no default-connection fallback)', () => {
  refused({ ...VALID_ENV, PG_MFA_TEST_URL: undefined });
  refused({ ...VALID_ENV, PG_MFA_TEST_URL: '' });
});

test('GAP-03: non-CI or non-PR context refuses', () => {
  refused({ ...VALID_ENV, GITHUB_ACTIONS: undefined });
  refused({ ...VALID_ENV, GITHUB_EVENT_NAME: 'push' });
  refused({ ...VALID_ENV, GITHUB_EVENT_NAME: 'workflow_dispatch' });
  refused({ ...VALID_ENV, GITHUB_REPOSITORY: 'someone/fork' });
  refused({ ...VALID_ENV, GITHUB_HEAD_REF: undefined });
  refused({ ...VALID_ENV, GITHUB_RUN_ID: 'not-numeric' });
});

test('GAP-03: off-contract connection target refuses', () => {
  const url = (over) => `postgres://${over.user}@${over.host}:${over.port}/${over.db}`;
  refused({ ...VALID_ENV, PG_MFA_TEST_URL: url({ user: 'mfa_test:x', host: 'db.example.com', port: '5432', db: 'mfa_ci_ephemeral' }) });
  refused({ ...VALID_ENV, PG_MFA_TEST_URL: url({ user: 'mfa_test:x', host: '127.0.0.1', port: '6432', db: 'mfa_ci_ephemeral' }) });
  refused({ ...VALID_ENV, PG_MFA_TEST_URL: url({ user: 'other:x', host: '127.0.0.1', port: '5432', db: 'mfa_ci_ephemeral' }) });
  refused({ ...VALID_ENV, PG_MFA_TEST_URL: url({ user: 'mfa_test:x', host: '127.0.0.1', port: '5432', db: 'production' }) });
  refused({ ...VALID_ENV, PG_MFA_TEST_URL: 'postgres://mfa_test@127.0.0.1:5432/mfa_ci_ephemeral' });
  refused({ ...VALID_ENV, PG_MFA_TEST_URL: 'http://mfa_test:x@127.0.0.1:5432/mfa_ci_ephemeral' });
  refused({ ...VALID_ENV, PG_MFA_TEST_URL: 'not a url' });
});

test('GAP-03: script process refuses before any PostgreSQL work when context is absent', () => {
  const bare = spawnSync(process.execPath, [scriptFsPath], {
    encoding: 'utf8',
    env: { PATH: process.env.PATH || '' },
  });
  assert.notEqual(bare.status, 0, 'script must exit non-zero without CI context');
  assert.match(bare.stderr, /REFUSED:/);
  assert.doesNotMatch(bare.stdout, /seeded_rows=|BACKUP_RESTORE_PROOF PASS/);
});

test('GAP-03: script process refuses a non-PR event even with valid connection env', () => {
  const res = spawnSync(process.execPath, [scriptFsPath], {
    encoding: 'utf8',
    env: { PATH: process.env.PATH || '', ...VALID_ENV, GITHUB_EVENT_NAME: 'push' },
  });
  assert.notEqual(res.status, 0);
  assert.match(res.stderr, /REFUSED:/);
  assert.doesNotMatch(res.stdout, /seeded_rows=|BACKUP_RESTORE_PROOF PASS/);
});

test('GAP-03: script embeds no connection-string fallback literal', () => {
  const src = readFileSync(scriptPath, 'utf8');
  assert.doesNotMatch(src, /postgres:\/\/mfa_test:/, 'hard-coded credential/URL fallback must not exist');
  assert.doesNotMatch(src, /DROP DATABASE IF EXISTS mfa_restore_proof;/, 'fixed-name DROP must not exist');
});
