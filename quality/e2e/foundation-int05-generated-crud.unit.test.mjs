// #761 INT-05 backstop (strengthened 2026-12-12, DA-FOUNDATION-COMPLETE-01;
// entity surface auto-derived from MedusaService registrations 2026-12-13).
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

// Generated-mutation entity surface DERIVED at test runtime from the five
// INT-05 modules' MedusaService registrations (Category-B improvement from
// parent GAP round-2, 2026-12-13): parse each service.ts registration keys,
// pluralize the final PascalCase segment, and cross-check that every
// generated suffix actually called inside the owning services is covered
// (loud fail on parser/pluralizer drift). The five-module list below stays
// the explicit review checkpoint; entities within them are never hand-synced.
const INT05_MODULES = [
  'dogruadres-vehicle',
  'dogruadres-rehber',
  'dogruadres-quote',
  'dogruadres-inventory',
  'dogruadres-catalog-merge',
];

function registrationKeys(serviceSource) {
  const start = serviceSource.indexOf('MedusaService({');
  assert.ok(start >= 0, 'MedusaService registration not found');
  let depth = 0;
  let end = -1;
  for (let i = start + 'MedusaService('.length; i < serviceSource.length; i++) {
    const ch = serviceSource[i];
    if (ch === '{') depth++;
    else if (ch === '}') { depth--; if (depth === 0) { end = i; break; } }
  }
  assert.ok(end > start, 'MedusaService registration block unterminated');
  const inner = serviceSource.slice(start + 'MedusaService({'.length, end);
  return inner.split(',').map((s) => s.trim()).filter(Boolean)
    .map((token) => token.split(':')[0].trim())
    .filter((k) => /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(k));
}

// Irregular plurals whose Medusa generated names a naive suffix rule would
// miss (Category-B residual from parent GAP round-2, hardened 2026-12-13).
// Keys are lowercase singular final segments; lookup is case-insensitive on
// the segment and preserves the segment's initial capitalization.
const IRREGULAR_PLURALS = new Map([
  ['quiz', 'quizzes'],
  ['status', 'statuses'],
  ['address', 'addresses'],
  ['business', 'businesses'],
]);

function pluralizeWord(w) {
  const irregular = IRREGULAR_PLURALS.get(w.toLowerCase());
  if (irregular) return w[0] === w[0].toUpperCase() ? irregular[0].toUpperCase() + irregular.slice(1) : irregular;
  if (/(?:ss|x|ch|sh)$/i.test(w)) return w + 'es';
  if (/z$/i.test(w)) return /(?:zz)$/i.test(w) ? w + 'es' : w + 'zes';
  if (/s$/i.test(w)) return w;
  if (/[^aeiou]y$/i.test(w)) return w.slice(0, -1) + 'ies';
  return w + 's';
}

function pluralizeEntity(key) {
  const words = key.match(/[A-Z][a-z0-9]*/g) || [key];
  return [...words.slice(0, -1), pluralizeWord(words[words.length - 1])].join('');
}

const GENERATED_ENTITIES = (() => {
  const derived = new Set();
  const called = new Set();
  for (const mod of INT05_MODULES) {
    const src = read(`../../packages/api/src/modules/${mod}/service.ts`);
    for (const key of registrationKeys(src)) derived.add(pluralizeEntity(key));
    // Generated calls enter through this.* ; custom methods declared in the
    // same class (e.g. this.createQuote) are not generated surface.
    const declared = new Set(
      [...src.matchAll(/^\s+(?:public\s+|private\s+|protected\s+)?(?:async\s+|\*\s*)?([A-Za-z_$][\w$]*)\s*\(/gm)].map((m) => m[1])
    );
    for (const m of src.matchAll(/this\.((?:create|update|delete|softDelete)[A-Z][A-Za-z0-9]*)\(/g)) {
      if (!declared.has(m[1])) called.add(m[1].replace(/^(?:create|update|delete|softDelete)/, ''));
    }
  }
  assert.ok(derived.size >= 20, `derived entity surface suspiciously small: ${derived.size}`);
  for (const primary of ['Vehicles', 'OrgContacts', 'Quotes', 'InternalInventoryItems', 'CanonicalProductMappings']) {
    assert.ok(derived.has(primary), `derived entity surface missing primary ${primary}`);
  }
  for (const suffix of called) {
    assert.ok(derived.has(suffix), `derived entity surface missing called generated suffix ${suffix}`);
  }
  return [...derived].sort();
})();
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

test('INT-05 derivation: pluralizer irregulars and edge cases stay loud', () => {
  const cases = {
    Status: 'Statuses',
    Address: 'Addresses',
    Business: 'Businesses',
    Quiz: 'Quizzes',
    Settings: 'Settings',
    Category: 'Categories',
    Box: 'Boxes',
    Buzz: 'Buzzes',
    Church: 'Churches',
    Day: 'Days',
    OrgContact: 'OrgContacts',
    QuoteOrgSettings: 'QuoteOrgSettings',
    VehicleAuditOutbox: 'VehicleAuditOutboxes',
  };
  for (const [singular, expected] of Object.entries(cases)) {
    assert.equal(pluralizeEntity(singular), expected, `${singular} must pluralize to ${expected}`);
  }
});

test('INT-05: internal generated calls carry organization scope (vehicle sample)', () => {
  const svc = read('../../packages/api/src/modules/dogruadres-vehicle/service.ts');
  assert.match(svc, /createVehicles\(\{ \.\.\.values!, organization_id: organizationId \}/,
    'vehicle create forces organization_id');
  assert.match(svc, /createVehicleAuditEvents\(\{ module: VEHICLE_SOURCE, organization_id: organizationId/,
    'vehicle audit writes carry organization_id');
});
