// #761 dilim 2 — FAIL-FIRST locks for #764 GAP packet (INT-03/04/06/08)
// and remaining #614 sub-findings (4,5,7,9). SOURCE-ONLY: a pass proves the
// code shapes are present; ready CI proves runtime behavior.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');
const vehicle = read('../../packages/api/src/modules/dogruadres-vehicle/service.ts');
const quote = read('../../packages/api/src/modules/dogruadres-quote/service.ts');
const quoteRoute = read('../../packages/api/src/api/organization/quotes/route.ts');
const inventory = read('../../packages/api/src/modules/dogruadres-inventory/service.ts');
const inventoryRoute = read('../../packages/api/src/api/organization/inventory/[id]/transfer-to-offer/route.ts');
const delivery = read('../../packages/api/src/modules/dogruadres-audit-index/delivery-policy.ts');
const enrollRoute = read('../../packages/api/src/api/personal/mfa/enroll/route.ts');
const lifecycle = read('../../packages/api/src/workspaces/shared/runtime/lifecycle.ts');
const invitations = read('../../packages/api/src/workspaces/features/invitations/script.ts');

function fnBody(src, name) {
  // Anchor on the method DEFINITION, not the first textual mention:
  // imports/comments mentioning the name (e.g. approveQuoteSchema)
  // must not shift the window, and unrelated insertions between the
  // import and the definition must not push authorizeMutation_ out
  // of the 3500-char fence window (PR #801 escape, closed here).
  const def = src.indexOf(`async ${name}(`);
  const i = def >= 0 ? def : src.indexOf(name);
  assert.ok(i >= 0, `missing ${name}`);
  return src.slice(i, i + 3500);
}

test('INT-03 vehicle: preAuth runs before lock/read (no 404/validation disclosure)', () => {
  const body = fnBody(vehicle, 'mutateVehicle_');
  const pre = body.indexOf('preAuth');
  const lock = body.indexOf('FOR UPDATE');
  assert.ok(pre >= 0 && lock >= 0 && pre < lock,
    'vehicle preAuth must precede the FOR UPDATE lock');
  assert.match(body, /assertVehicleActor_\(preAuth/);
});

test('INT-03 quote: every mutation authorizes before NOT_FOUND disclosure', () => {
  for (const name of ['updateQuoteVersion', 'approveQuote', 'transitionStatus', 'recordSend', 'deleteQuote']) {
    const body = fnBody(quote, name);
    const auth = body.indexOf('authorizeMutation_');
    const nf = body.indexOf('QUOTE_NOT_FOUND');
    assert.ok(auth >= 0, `${name} missing authorize`);
    assert.ok(nf < 0 || auth < nf, `${name}: authorize must precede NOT_FOUND`);
  }
});

test('INT-04 inventory compensate re-authorizes fresh actor after lock', () => {
  const body = fnBody(inventory, 'compensateOfferTransfer');
  assert.match(body, /authorizeMutation_/, 'compensate must call a fresh adapter check');
  assert.match(body, /assertActorValid\(freshActor/, 'compensate must assert fresh actor, not stale captured');
});

test('INT-04 completeOfferTransfer requires an actor', () => {
  const body = fnBody(inventory, 'completeOfferTransfer');
  assert.match(body, /actor: VerifiedInventoryMutation/, 'completeOfferTransfer must take a typed actor');
  assert.match(body, /assertActorValid\(actor, organizationId\)/, 'complete must assert the actor');
});

test('INT-06 quote display names filter active memberships and surface errors', () => {
  assert.match(quoteRoute, /m\.deleted_at IS NULL AND m\.revoked_at IS NULL|revoked_at IS NULL/,
    'display-names SQL must exclude revoked memberships');
  assert.doesNotMatch(quoteRoute, /catch\{\}/, 'display-names must not silently swallow errors');
});

test('INT-08 domain relays defer with exponential backoff from delivery policy', () => {
  assert.match(delivery, /retryDelaySeconds/, 'delivery policy exports retry delay');
  for (const mod of ['dogruadres-vehicle', 'dogruadres-rehber', 'dogruadres-inventory', 'dogruadres-quote']) {
    const svc = read(`../../packages/api/src/modules/${mod}/service.ts`);
    assert.doesNotMatch(svc, /interval '30 seconds'/, `${mod} must not hard-code fixed defer`);
    assert.match(svc, /retryDelaySeconds/, `${mod} must use policy retryDelaySeconds`);
  }
});

test('#614-4 concurrent MFA start surfaces 409 instead of unhandled throw', () => {
  assert.match(enrollRoute, /findResumablePendingTotpId[\s\S]{0,300}409|MULTIPLE_PENDING/,
    'enroll resume/reset must map multi-pending to a shaped 409');
});

test('#614-7 recovery indeterminate re-enables on successful refresh', () => {
  assert.match(lifecycle, /recovery|INDETERMINATE/,
    'lifecycle must handle recovery indeterminate explicitly');
  const mfaScript = read('../../packages/api/src/workspaces/features/mfa/script.ts');
  assert.match(mfaScript, /el\('mfa-recovery'\)\.disabled=false/,
    'successful refreshMfa must re-enable recovery');
});

test('#614-9 invitation accept fences uncertain without hiding the card', () => {
  assert.match(invitations, /uncertain/, 'invitation accept must fence uncertain');
});
