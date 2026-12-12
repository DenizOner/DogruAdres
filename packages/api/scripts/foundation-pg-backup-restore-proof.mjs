// #761 P-14: executed backup/restore proof against the disposable PG16
// service of the MFA job. Runs pg_dump of a seeded table, restores into a
// fresh database, and verified row-count equality. Disposable CI only —
// synthetic data, task-owned database, no production data involved.
import { execFileSync } from 'node:child_process';

const base = process.env.PG_MFA_TEST_URL || 'postgres://mfa_test:ci-disposable-only-not-a-real-secret@127.0.0.1:5432/mfa_ci_ephemeral';
const parsed = new URL(base);
const restoreDb = 'mfa_restore_proof';
const env = { ...process.env, PGPASSWORD: parsed.password };

function psql(db, sql) {
  return execFileSync('psql', ['-h', parsed.hostname, '-p', parsed.port || '5432', '-U', parsed.username, '-d', db, '-v', 'ON_ERROR_STOP=1', '-t', '-A', '-c', sql], { encoding: 'utf8', env });
}

// Seed a probe table in the source DB.
psql(parsed.pathname.slice(1), `CREATE TABLE IF NOT EXISTS foundation_backup_probe (id int primary key, note text);
INSERT INTO foundation_backup_probe VALUES (1,'alpha'),(2,'beta'),(3,'gamma') ON CONFLICT (id) DO NOTHING;`);
const before = Number(psql(parsed.pathname.slice(1), 'SELECT count(*) FROM foundation_backup_probe;').trim());
if (before !== 3) throw new Error(`seed count ${before} != 3`);
console.log(`BACKUP_PROOF seeded_rows=${before}`);

// Dump (custom format) and restore into a fresh database.
execFileSync('pg_dump', ['-h', parsed.hostname, '-p', parsed.port || '5432', '-U', parsed.username, '-Fc', '-f', 'foundation-backup.dump', '-t', 'foundation_backup_probe', parsed.pathname.slice(1)], { stdio: 'inherit', env });
psql('postgres', `DROP DATABASE IF EXISTS ${restoreDb};`);
psql('postgres', `CREATE DATABASE ${restoreDb};`);
execFileSync('pg_restore', ['-h', parsed.hostname, '-p', parsed.port || '5432', '-U', parsed.username, '-d', restoreDb, '--no-owner', 'foundation-backup.dump'], { stdio: 'inherit', env });
const after = Number(psql(restoreDb, 'SELECT count(*) FROM foundation_backup_probe;').trim());
const notes = psql(restoreDb, "SELECT string_agg(note, ',' ORDER BY id) FROM foundation_backup_probe;").trim();
if (after !== before || notes !== 'alpha,beta,gamma') {
  throw new Error(`RESTORED mismatch rows=${after} notes=${notes}`);
}
console.log(`RESTORED rows=${after} notes=${notes}`);
console.log('BACKUP_RESTORE_PROOF PASS');
