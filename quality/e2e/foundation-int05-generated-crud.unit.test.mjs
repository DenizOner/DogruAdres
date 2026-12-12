// #761 INT-05 backstop (strengthened 2026-12-12, DA-FOUNDATION-COMPLETE-01).
//
// Design decision (preserved): Medusa generated CRUD is the internal
// persistence primitive of every custom mutation (createVehicles etc. are
// called inside adapter-guarded flows with organization_id forced). Closing
// the generated methods themselves would break the custom flows.
//
// Honest scope of THIS file: source-shape backstop only. It locks the
// complete generated-mutation surface against direct calls from ingress
// layers (api routes/helpers, workflows, jobs, subscribers, scripts) and
// locks the closed authorization seams. Behavioral proof (forged plain
// actor objects refused, fresh adapter decisions, foreign-org denial)
// lives in the module unit specs (service.unit.spec.ts /
// authorize-seam.unit.spec.ts) and the real PG16/HTTP/Chrome suites;
// those are the acceptance evidence, this file is the tripwire.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';

const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');
const toDir = (rel) => new URL(rel, import.meta.url).pathname.replace(/^\/([A-Z]:)/, '$1');

// Complete generated-mutation entity surface of the five INT-05 modules
// (MedusaService registrations). Keep in sync with each service.ts base.
const GENERATED_ENTITIES = [
  // dogruadres-vehicle
  'Vehicles', 'VehicleAuditEvents', 'VehicleAuditOutboxes', 'VehicleContactLinks', 'VehicleOrderAssignments',
  // dogruadres-rehber
  'OrgContacts', 'OrgContactAuditEvents', 'OrgContactAuditOutboxes', 'OrgContactRelationships', 'OrgContactChannels', 'OrgContactMerges',
  // dogruadres-quote
  'Quotes', 'QuoteVersions', 'QuoteOrgSettings', 'QuoteAuditEvents', 'QuoteAuditOutboxes', 'QuoteSends', 'QuoteIdempotencies',
  // dogruadres-inventory
  'InternalInventoryItems', 'InternalInventoryLedgers', 'InventoryAuditEvents', 'InventoryAuditOutboxes',
  // dogruadres-catalog-merge
  'CanonicalProductMappings', 'CatalogMergeAuditEvents', 'CatalogMergeAuditOutboxes',
];
const GENERATED_MUTATIONS =
  new RegExp(`\\.(?:create|update|delete|softDelete)(?:${GENERATED_ENTITIES.join('|')})\\(`);

function walk(dir, accept) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) {
      if (name === '__tests__') continue;
      out.push(...walk(p, accept));
    } else if (accept(name)) out.push(p);
  }
  return out;
}

const isTsSource = (name) => name.endsWith('.ts') && !name.includes('.spec.') && !name.includes('.test.');

test('INT-05: no ingress layer calls a generated mutation directly', () => {
  const scanRoots = [
    '../../packages/api/src/api/',
    '../../packages/api/src/workflows/',
    '../../packages/api/src/jobs/',
    '../../packages/api/src/subscribers/',
  ];
  let scanned = 0;
  let routeCount = 0;
  for (const rel of scanRoots) {
    for (const file of walk(toDir(rel), isTsSource)) {
      scanned += 1;
      if (file.endsWith('route.ts') && rel.includes('src/api/')) routeCount += 1;
      const src = readFileSync(file, 'utf8');
      assert.doesNotMatch(src, GENERATED_MUTATIONS,
        `${file} must use adapter-guarded custom mutations, not generated CRUD`);
    }
  }
  for (const file of walk(toDir('../../packages/api/scripts/'), (n) => n.endsWith('.mjs') || n.endsWith('.ts'))) {
    scanned += 1;
    const src = readFileSync(file, 'utf8');
    assert.doesNotMatch(src, GENERATED_MUTATIONS,
      `${file} must not call generated CRUD; scripts use custom mutations or raw SQL only`);
  }
  assert.ok(routeCount > 40, `route inventory too small: ${routeCount}`);
  assert.ok(scanned > 40, `ingress scan inventory too small: ${scanned}`);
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

test('INT-05: authorization seams accept fresh adapter functions only (no plain actor fallback)', () => {
  for (const mod of ['dogruadres-vehicle', 'dogruadres-rehber', 'dogruadres-quote', 'dogruadres-inventory']) {
    const svc = read(`../../packages/api/src/modules/${mod}/service.ts`);
    assert.doesNotMatch(svc, /mutationActor/,
      `${mod} must not contain a plain-object mutationActor authority fallback`);
    assert.match(svc, /typeof adapter !== "function"/,
      `${mod} must require a function adapter at the authorization seam`);
  }
  const catalog = read('../../packages/api/src/modules/dogruadres-catalog-merge/service.ts');
  assert.doesNotMatch(catalog, /PlatformMergeActor \|/,
    'catalog-merge must not accept plain-object staff authorizers');
  assert.match(catalog, /typeof authorizer !== "function"/,
    'catalog-merge must require a function staff adapter');
});

test('INT-05: internal generated calls carry organization scope (vehicle sample)', () => {
  const svc = read('../../packages/api/src/modules/dogruadres-vehicle/service.ts');
  assert.match(svc, /createVehicles\(\{ \.\.\.values!, organization_id: organizationId \}/,
    'vehicle create forces organization_id');
  assert.match(svc, /createVehicleAuditEvents\(\{ module: VEHICLE_SOURCE, organization_id: organizationId/,
    'vehicle audit writes carry organization_id');
});
