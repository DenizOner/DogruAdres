// #761 P-14 / GAP-03: executed backup/restore SMOKE proof against the
// disposable PG16 service of the MFA job. Scope, honestly named: a
// synthetic 3-row probe table (foundation_backup_probe) is seeded,
// pg_dump'ed (custom format) and restored into a fresh run-owned database;
// restored row/content equality is verified. This proves the basic
// pg_dump/pg_restore cycle against PG16. It does NOT prove a complete
// Foundation database restore (all tables, migrations, relations) — no
// such claim is made here.
//
// FAIL-CLOSED guards (GAP-03): this script refuses to run — before any
// PostgreSQL command — unless every check in assertDisposableCiContext
// passes: exact disposable-CI sentinel, exact loopback service contract
// (host/port/user/database of the workflow's postgres:16.15 service),
// GitHub Actions pull_request context for this repository, and a numeric
// run id. There is NO default-connection fallback. The restore database
// name is generated per run (run id + attempt + random suffix), is never
// a fixed name, is never dropped before creation, and is dropped in
// cleanup only when this process created it. The dump file lives in a
// per-run temporary directory that is removed afterwards.
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

export const EXPECTED_SENTINEL = 'mfa-pg16-disposable-ci-v1';
const EXPECTED_HOST = '127.0.0.1';
const EXPECTED_PORT = '5432';
const EXPECTED_USER = 'mfa_test';
const EXPECTED_DB = 'mfa_ci_ephemeral';
const EXPECTED_REPO = 'denizoner/dogruadres';

function refuse(reason) {
  throw new Error(`REFUSED: ${reason}`);
}

// Pure guard: validates the full disposable-CI contract from env alone and
// returns the parsed connection plus the run-owned restore database name.
// Throws (REFUSED) on any mismatch; never echoes secrets or the full URL.
export function assertDisposableCiContext(env) {
  const base = env.PG_MFA_TEST_URL;
  if (!base) refuse('PG_MFA_TEST_URL is not set; no default connection fallback exists');
  if (env.PG_MFA_TEST_SENTINEL !== EXPECTED_SENTINEL) {
    refuse('PG_MFA_TEST_SENTINEL does not match the disposable-CI sentinel contract');
  }
  if (env.GITHUB_ACTIONS !== 'true') refuse('GITHUB_ACTIONS is not true; disposable-CI context unproven');
  if (env.GITHUB_EVENT_NAME !== 'pull_request') refuse('GITHUB_EVENT_NAME is not pull_request');
  if ((env.GITHUB_REPOSITORY || '').toLowerCase() !== EXPECTED_REPO) {
    refuse('GITHUB_REPOSITORY does not match this repository');
  }
  if (!env.GITHUB_HEAD_REF) refuse('GITHUB_HEAD_REF is missing; PR context unproven');
  if (!/^\d+$/.test(env.GITHUB_RUN_ID || '')) refuse('GITHUB_RUN_ID is missing or non-numeric');
  const attempt = /^\d+$/.test(env.GITHUB_RUN_ATTEMPT || '') ? env.GITHUB_RUN_ATTEMPT : '1';

  let parsed;
  try {
    parsed = new URL(base);
  } catch {
    refuse('PG_MFA_TEST_URL is not a valid URL');
  }
  if (parsed.protocol !== 'postgres:' && parsed.protocol !== 'postgresql:') {
    refuse('PG_MFA_TEST_URL scheme is not postgres');
  }
  if (parsed.hostname !== EXPECTED_HOST) refuse('PG_MFA_TEST_URL host is not the loopback CI service');
  if (parsed.port !== EXPECTED_PORT) refuse('PG_MFA_TEST_URL port is not the disposable CI service port');
  if (parsed.username !== EXPECTED_USER) refuse('PG_MFA_TEST_URL user is not the disposable CI service user');
  if (parsed.pathname !== `/${EXPECTED_DB}`) refuse('PG_MFA_TEST_URL database is not the disposable CI database');
  if (!parsed.password) refuse('PG_MFA_TEST_URL carries no credential for the disposable CI service');

  const restoreDb = `mfa_restore_proof_${env.GITHUB_RUN_ID}_${attempt}_${randomBytes(4).toString('hex')}`;
  if (!/^[a-z][a-z0-9_]*$/.test(restoreDb) || restoreDb.length > 63) {
    refuse('generated restore database name failed identifier validation');
  }
  return { parsed, restoreDb };
}

function main() {
  const { parsed, restoreDb } = assertDisposableCiContext(process.env);
  const sourceDb = parsed.pathname.slice(1);
  const env = { ...process.env, PGPASSWORD: parsed.password };
  const workDir = mkdtempSync(join(tmpdir(), 'da-p14-backup-'));
  const dumpPath = join(workDir, 'foundation-backup.dump');
  let createdRestoreDb = false;

  function psql(db, sql) {
    return execFileSync('psql', ['-h', parsed.hostname, '-p', parsed.port || '5432', '-U', parsed.username, '-d', db, '-v', 'ON_ERROR_STOP=1', '-t', '-A', '-c', sql], { encoding: 'utf8', env });
  }

  try {
    console.log(`BACKUP_PROOF guards=disposable-ci-verified restoreDb=${restoreDb}`);

    // Seed a probe table in the disposable source DB.
    psql(sourceDb, `CREATE TABLE IF NOT EXISTS foundation_backup_probe (id int primary key, note text);
INSERT INTO foundation_backup_probe VALUES (1,'alpha'),(2,'beta'),(3,'gamma') ON CONFLICT (id) DO NOTHING;`);
    const before = Number(psql(sourceDb, 'SELECT count(*) FROM foundation_backup_probe;').trim());
    if (before !== 3) throw new Error(`seed count ${before} != 3`);
    console.log(`BACKUP_PROOF seeded_rows=${before}`);

    // Dump (custom format) and restore into the fresh run-owned database.
    // No DROP DATABASE precedes creation: CREATE fails closed on collision.
    execFileSync('pg_dump', ['-h', parsed.hostname, '-p', parsed.port || '5432', '-U', parsed.username, '-Fc', '-f', dumpPath, '-t', 'foundation_backup_probe', sourceDb], { stdio: 'inherit', env });
    psql('postgres', `CREATE DATABASE "${restoreDb}";`);
    createdRestoreDb = true;
    execFileSync('pg_restore', ['-h', parsed.hostname, '-p', parsed.port || '5432', '-U', parsed.username, '-d', restoreDb, '--no-owner', dumpPath], { stdio: 'inherit', env });
    const after = Number(psql(restoreDb, 'SELECT count(*) FROM foundation_backup_probe;').trim());
    const notes = psql(restoreDb, "SELECT string_agg(note, ',' ORDER BY id) FROM foundation_backup_probe;").trim();
    if (after !== before || notes !== 'alpha,beta,gamma') {
      throw new Error(`RESTORED mismatch rows=${after} notes=${notes}`);
    }
    console.log(`RESTORED rows=${after} notes=${notes}`);
    console.log('BACKUP_RESTORE_PROOF PASS');
  } finally {
    // Cleanup touches only the restore database this process created
    // (unique generated name, identifier-validated above) and only the
    // per-run temporary directory. Failure here never masks the outcome.
    if (createdRestoreDb) {
      try {
        psql('postgres', `DROP DATABASE IF EXISTS "${restoreDb}";`);
      } catch {
        console.error('BACKUP_PROOF cleanup: restore database drop failed; name was run-owned and unique');
      }
    }
    try {
      rmSync(workDir, { recursive: true, force: true });
    } catch {
      console.error('BACKUP_PROOF cleanup: temporary directory removal failed');
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
