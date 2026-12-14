// #761 dilim 3 — FAIL-FIRST locks for #614-5 (enroll exit + status re-read)
// and INT-05 (generated CRUD backstop inventory). SOURCE-ONLY shapes; ready
// CI token-privacy/B22 suites execute the UI handlers.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');
const enrollRoute = read('../../packages/api/src/api/personal/mfa/enroll/route.ts');
const security = read('../../packages/api/src/infrastructure/http/security.ts');
const authHtml = read('../../packages/api/src/workspaces/features/identity/auth-html.ts');
const lifecycle = read('../../packages/api/src/workspaces/shared/runtime/lifecycle.ts');
const login = read('../../apps/storefront/src/app/[locale]/(auth)/login/LoginClient.tsx');

test('enroll GET status endpoint exists and is ingress-allowlisted', () => {
  assert.match(enrollRoute, /export const GET=/, 'enroll route must export GET');
  assert.match(enrollRoute, /personalEnrollmentSession/, 'GET must resolve enroll session');
  assert.match(enrollRoute, /readNativeMfaSummary/, 'GET must read native summary');
  assert.match(security, /\/personal\/mfa\/enroll"[^)]*GET|GET[^)]*\/personal\/mfa\/enroll/,
    'ingress must allow GET /personal/mfa/enroll');
});

test('enroll GET never exposes factor ids or secrets', () => {
  const get = enrollRoute.slice(enrollRoute.indexOf('export const GET='));
  const body = get.slice(0, get.indexOf('export const POST='));
  assert.doesNotMatch(body, /res\.json\(\{[^}]*(_id|secret|otpauth)/,
    'GET response body must not carry ids/secrets');
  assert.match(body, /state/, 'GET returns factor state summary only');
});

test('workspace enrollment has a safe exit control', () => {
  assert.match(authHtml, /id="mfa-enroll-exit"|Kurulumdan çık/, 'enroll section needs exit control');
  assert.match(lifecycle, /mfa-enroll-exit/, 'lifecycle must wire exit control');
  assert.match(lifecycle, /mfa-enroll-exit[\s\S]{0,600}session.*DELETE|DELETE.*session|logout/,
    'exit must end the enroll session (re-login reconcile)');
});

test('storefront enrollment has a safe exit control', () => {
  assert.match(login, /Kurulumdan çık|enroll.*exit|exit.*enroll/i, 'storefront enroll needs exit');
  assert.match(login, /setEnrollSeed\(""\)/, 'exit must clear secret state');
});
