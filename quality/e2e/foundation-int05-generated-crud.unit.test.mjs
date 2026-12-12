// #761 dilim 5 — FAIL-FIRST lock for GAP-FND-INT-05 (generated CRUD backstop).
//
// Design decision (verified at HEAD): Medusa generated CRUD is the internal
// persistence primitive of every custom mutation (createVehicles etc. are
// called inside adapter-guarded flows with organization_id forced). Closing
// the generated methods themselves would break the custom flows. The
// enforceable backstop is at the ROUTE/ingress layer: no route may call a
// generated mutation directly, and every internal generated call must carry
// an explicit organization scope or id filter.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';

const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');

function walk(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...walk(p));
    else if (name === 'route.ts') out.push(p);
  }
  return out;
}

const GENERATED_MUTATIONS = /\.(createVehicles|updateVehicles|deleteVehicles|createOrgContacts|updateOrgContacts|deleteOrgContacts|createQuotes|updateQuotes|deleteQuotes|createQuoteVersions|updateQuoteVersions|deleteQuoteVersions|createInternalInventoryItems|updateInternalInventoryItems|deleteInternalInventoryItems|createInternalInventoryLedgers|updateInternalInventoryLedgers|deleteInternalInventoryLedgers|createCanonicalProductMappings|updateCanonicalProductMappings|deleteCanonicalProductMappings)\(/;

test('INT-05: no route calls a generated mutation directly', () => {
  const apiDir = new URL('../../packages/api/src/api/', import.meta.url).pathname.replace(/^\/([A-Z]:)/, '$1');
  const routes = walk(apiDir);
  assert.ok(routes.length > 40, `route inventory too small: ${routes.length}`);
  for (const file of routes) {
    const src = readFileSync(file, 'utf8');
    assert.doesNotMatch(src, GENERATED_MUTATIONS,
      `${file} must use adapter-guarded custom mutations, not generated CRUD`);
  }
});

test('INT-05: custom adapter-guarded mutations remain the entrypoints', () => {
  for (const [mod, custom] of [
    ['dogruadres-vehicle', 'createVehicle'],
    ['dogruadres-rehber', 'createContact'],
    ['dogruadres-quote', 'createQuote'],
    ['dogruadres-inventory', 'createItem'],
    ['dogruadres-catalog-merge', 'mergeProducts'],
  ]) {
    const svc = read(`../../packages/api/src/modules/${mod}/service.ts`);
    assert.match(svc, new RegExp(`async ${custom}\\b`), `${mod} custom ${custom} must exist`);
    assert.match(svc, /GENERATED_CRUD|generated CRUD/i,
      `${mod} must document the generated-CRUD boundary`);
  }
});

test('INT-05: internal generated calls carry organization scope (vehicle sample)', () => {
  const svc = read('../../packages/api/src/modules/dogruadres-vehicle/service.ts');
  assert.match(svc, /createVehicles\(\{ \.\.\.values!, organization_id: organizationId \}/,
    'vehicle create forces organization_id');
  assert.match(svc, /createVehicleAuditEvents\(\{ module: VEHICLE_SOURCE, organization_id: organizationId/,
    'vehicle audit writes carry organization_id');
});
