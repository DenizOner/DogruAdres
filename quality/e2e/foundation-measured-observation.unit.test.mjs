// #761 / GAP-FND-687-686 — fail-first locks: MFA 12-state driver must MEASURE
// observations (HTTP body + DB rows), never copy expected case values or emit
// unconditional `true` acceptance booleans; store-ui must prove exact
// DB==API==DOM Store-set equality, not `includes` membership.
// SOURCE-ONLY locks over the real files. A passing run is NOT native MFA
// acceptance; it proves the driver/contract can no longer fabricate evidence.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import test from 'node:test';

const driver = readFileSync(new URL(
  '../../packages/api/integration-tests/postgres/mfa-12-state-native.accept.ts',
  import.meta.url), 'utf8');
const fixturesDir = new URL(
  '../../packages/api/integration-tests/postgres/fixtures/',
  import.meta.url);
const storeUi = [
  readFileSync(new URL('../../packages/api/integration-tests/postgres/store-ui.exec.ts', import.meta.url), 'utf8'),
  ...readdirSync(fixturesDir)
    .filter(name => name.endsWith('.ts'))
    .sort()
    .map(name => readFileSync(new URL(name, fixturesDir), 'utf8')),
].join('\n');

test('serverState is derived from the live GET body/DB rows, not copied from the expected case', () => {
  assert.doesNotMatch(driver, /mode:\s*entry\.platformMode/,
    'serverState.mode must not copy expected platformMode');
  assert.doesNotMatch(driver, /userEnabled:\s*entry\.userEnabled/,
    'serverState.userEnabled must not copy expected userEnabled');
  assert.doesNotMatch(driver, /nativeFactorEnabled:\s*entry\.nativeEnabled/,
    'serverState.nativeFactorEnabled must not copy expected nativeEnabled');
  assert.match(driver, /native_factor_state|nativeFactorState/,
    'driver must read the native factor state from the server response');
});

test('no unconditional acceptance booleans remain in dbState/serverState', () => {
  for (const literal of [
    'strongSessionScopeVerified: true',
    'auditOutboxAtomicityVerified: true',
    'nativeIdentityMatchesSession: true',
    'personAndActorBound: true',
  ]) assert.ok(!driver.includes(literal), `fabricated literal still present: ${literal}`);
});

test('cross-person proof has no tautological OR branch', () => {
  const line = driver.split('\n').find(l => l.includes('crossPersonRowsUnchanged'));
  assert.ok(line, 'crossPersonRowsUnchanged missing');
  assert.ok(!line.includes('||'), 'crossPersonRowsUnchanged must be a measurement, not a disjunction');
  assert.match(driver, /personBSnapshot|before.*[Bb]ytes|snapshotPersonB/,
    'driver must snapshot Person B rows before/after');
});

test('policyAndPreferencePersisted checks BOTH mode and preference rows', () => {
  const block = driver.slice(driver.indexOf('policyAndPreferencePersisted'));
  assert.ok(block.length > 0, 'policyAndPreferencePersisted missing');
  assert.match(block.slice(0, 400), /prefRow\.rows\[0\]\?\.user_enabled/,
    'preference row must participate in the persistence boolean');
});

test('negatives use real prerequisites: authenticated Owner write attempt and measured replay', () => {
  assert.doesNotMatch(driver, /noStore:\s*true,\s*\n\s*domainWriteDelta/,
    'replayedOtp must not fabricate noStore:true without a request');
  const ownerProbe = driver.slice(driver.indexOf('ownerCookies: Record'));
  assert.match(ownerProbe.slice(0, 500), /ownerCookies\["da_session"\]/,
    'ownerPlatformWrite must present a real authenticated session, not anonymous cookies');
});

test('store-ui proves exact Store-set equality (DB-derived), not includes-only', () => {
  assert.doesNotMatch(storeUi, /memberScope\.stores\.includes\(ownerStoreId\)/,
    'includes-only membership proof must be replaced by exact set equality');
  assert.match(storeUi, /allowedStoreIds/,
    'allowed Store set must be derived independently (DB) in store-ui');
  assert.match(storeUi, /deepEqual\([\s\S]{0,200}memberScope\.stores[\s\S]{0,200}allowedStoreIds|deepEqual\([\s\S]{0,200}allowedStoreIds[\s\S]{0,200}memberScope\.stores/,
    'API Store set must be deep-equal compared to the DB-derived allowed set');
});
