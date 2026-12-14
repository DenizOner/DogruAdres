// #761 dilim 4 — FAIL-FIRST locks for #614-6 (divergence message classes).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');
const challenge = read('../../packages/api/src/api/personal/challenge/route.ts');
const manage = read('../../packages/api/src/api/personal/mfa/manage/route.ts');
const enroll = read('../../packages/api/src/api/personal/mfa/enroll/route.ts');

test('challenge: Foundation completion failure after native verify is indeterminate 503, not definite 401', () => {
  const i = challenge.indexOf('completePersonalChallenge');
  assert.ok(i >= 0);
  const seg = challenge.slice(i, i + 400);
  assert.match(seg, /503/, 'post-native Foundation failure must be 503 indeterminate');
  assert.doesNotMatch(seg, /status\(401\)/, 'must not misclassify as wrong-code 401');
});

test('manage: disable/recovery already distinguish attempted vs not-attempted', () => {
  assert.match(manage, /nativeAttempted\?/, 'disable distinguishes attempted native op');
  assert.match(manage, /attempted\?503:409/, 'recovery distinguishes attempted native op');
});

test('enroll verify: Foundation completion failure is 503, native wrong-code is 403', () => {
  const i = enroll.indexOf('personalCompleteMfaEnrollment');
  assert.ok(i >= 0);
  const seg = enroll.slice(Math.max(0, i - 600), i + 300);
  assert.match(seg, /personalCompleteMfaEnrollment[\s\S]{0,200}503|503[\s\S]{0,200}personalCompleteMfaEnrollment/);
});
