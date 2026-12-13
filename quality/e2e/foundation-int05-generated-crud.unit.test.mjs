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

// Faithful port of the pluralization Medusa actually uses for generated
// method names (verified against installed framework 2.22.3 sources:
// @medusajs/utils dist/modules-sdk/medusa-service.js
// buildMethodNamesFromModel applies common.pluralize (dist/common/
// plurailze.js) = npm pluralize@8.0.0 default export to the whole
// registration key). Rules/irregulars/uncountables below are copied from
// pluralize@8.0.0 (pluralize.js) semantics: irregular whole-word maps first,
// then rules in reverse registration order, with the same case restoration.
// Re-port when the framework's pluralize major version changes; the
// called-suffix cross-check below fails loudly on any drift for entities
// actually called inside their owning services.
const PLURAL_IRREGULAR_PAIRS = [
  ['I', 'we'], ['me', 'us'], ['he', 'they'], ['she', 'they'], ['them', 'them'],
  ['myself', 'ourselves'], ['yourself', 'yourselves'], ['itself', 'themselves'],
  ['herself', 'themselves'], ['himself', 'themselves'], ['themself', 'themselves'],
  ['is', 'are'], ['was', 'were'], ['has', 'have'], ['this', 'these'], ['that', 'those'],
  ['echo', 'echoes'], ['dingo', 'dingoes'], ['volcano', 'volcanoes'], ['tornado', 'tornadoes'], ['torpedo', 'torpedoes'],
  ['genus', 'genera'], ['viscus', 'viscera'],
  ['stigma', 'stigmata'], ['stoma', 'stomata'], ['dogma', 'dogmata'], ['lemma', 'lemmata'], ['schema', 'schemata'], ['anathema', 'anathemata'],
  ['ox', 'oxen'], ['axe', 'axes'], ['die', 'dice'], ['yes', 'yeses'], ['foot', 'feet'], ['eave', 'eaves'],
  ['goose', 'geese'], ['tooth', 'teeth'], ['quiz', 'quizzes'], ['human', 'humans'], ['proof', 'proofs'],
  ['carve', 'carves'], ['valve', 'valves'], ['looey', 'looies'], ['thief', 'thieves'], ['groove', 'grooves'],
  ['pickaxe', 'pickaxes'], ['passerby', 'passersby'],
];
const IRREGULAR_SINGLES = new Map(PLURAL_IRREGULAR_PAIRS.map(([s, p]) => [s.toLowerCase(), p.toLowerCase()]));
const IRREGULAR_PLURALS_KEEP = new Set(PLURAL_IRREGULAR_PAIRS.map(([, p]) => p.toLowerCase()));
const PLURAL_RULES = [
  [/s?$/i, 's'],
  [/[^\u0000-\u007F]$/i, '$0'],
  [/([^aeiou]ese)$/i, '$1'],
  [/(ax|test)is$/i, '$1es'],
  [/(alias|[^aou]us|t[lm]as|gas|ris)$/i, '$1es'],
  [/(e[mn]u)s?$/i, '$1s'],
  [/([^l]ias|[aeiou]las|[ejzr]as|[iu]am)$/i, '$1'],
  [/(alumn|syllab|vir|radi|nucle|fung|cact|stimul|termin|bacill|foc|uter|loc|strat)(?:us|i)$/i, '$1i'],
  [/(alumn|alg|vertebr)(?:a|ae)$/i, '$1ae'],
  [/(seraph|cherub)(?:im)?$/i, '$1im'],
  [/(her|at|gr)o$/i, '$1oes'],
  [/(agend|addend|millenni|dat|extrem|bacteri|desiderat|strat|candelabr|errat|ov|symposi|curricul|automat|quor)(?:a|um)$/i, '$1a'],
  [/(apheli|hyperbat|periheli|asyndet|noumen|phenomen|criteri|organ|prolegomen|hedr|automat)(?:a|on)$/i, '$1a'],
  [/sis$/i, 'ses'],
  [/(?:(kni|wi|li)fe|(ar|l|ea|eo|oa|hoo)f)$/i, '$1$2ves'],
  [/([^aeiouy]|qu)y$/i, '$1ies'],
  [/([^ch][ieo][ln])ey$/i, '$1ies'],
  [/(x|ch|ss|sh|zz)$/i, '$1es'],
  [/(matr|cod|mur|sil|vert|ind|append)(?:ix|ex)$/i, '$1ices'],
  [/\b((?:tit)?m|l)(?:ice|ouse)$/i, '$1ice'],
  [/(pe)(?:rson|ople)$/i, '$1ople'],
  [/(child)(?:ren)?$/i, '$1ren'],
  [/eaux$/i, '$0'],
  [/m[ae]n$/i, 'men'],
  [/^thou$/i, 'you'],
  // Uncountable regex rules appended after main rules (addUncountableRule).
  [/pok[eé]mon$/i, '$0'],
  [/[^aeiou]ese$/i, '$0'],
  [/deer$/i, '$0'],
  [/fish$/i, '$0'],
  [/measles$/i, '$0'],
  [/o[iu]s$/i, '$0'],
  [/pox$/i, '$0'],
  [/sheep$/i, '$0'],
];
const PLURAL_UNCOUNTABLE_WORDS = new Set(
  ('adulthood advice agenda aid aircraft alcohol ammo analytics anime athletics audio bison blood bream buffalo butter carp cash chassis chess clothing cod commerce cooperation corps debris diabetes digestion elk energy equipment excretion expertise firmware flounder fun gallows garbage graffiti hardware headquarters health herpes highjinks homework housework info information jeans justice kudos labour literature machinery mackerel mail manga media mews moose music mud news only personnel pike plankton pliers police pollution premises rain research rice salmon scissors series sewage shambles shrimp software species staff swine tennis traffic transportation trout tuna wealth welfare whiting wildebeest wildlife you').split(' ')
);

function pluralRestoreCase(word, token) {
  if (!word) return token;
  if (word === token) return token;
  if (word === word.toLowerCase()) return token.toLowerCase();
  if (word === word.toUpperCase()) return token.toUpperCase();
  if (word[0] === word[0].toUpperCase()) return token.charAt(0).toUpperCase() + token.substr(1).toLowerCase();
  return token.toLowerCase();
}

function pluralApplyRule(word, rule) {
  return word.replace(rule[0], function (match, ...rest) {
    const args = [match, ...rest];
    const result = rule[1].replace(/\$(\d{1,2})/g, (_, n) => args[Number(n)] || '');
    if (match === '') return pluralRestoreCase(word[rest[rest.length - 2] - 1], result);
    return pluralRestoreCase(match, result);
  });
}

function pluralizeWord(word) {
  const token = word.toLowerCase();
  if (IRREGULAR_PLURALS_KEEP.has(token)) return pluralRestoreCase(word, token);
  if (IRREGULAR_SINGLES.has(token)) return pluralRestoreCase(word, IRREGULAR_SINGLES.get(token));
  if (!token.length || PLURAL_UNCOUNTABLE_WORDS.has(token)) return word;
  for (let i = PLURAL_RULES.length - 1; i >= 0; i--) {
    if (PLURAL_RULES[i][0].test(word)) return pluralApplyRule(word, PLURAL_RULES[i]);
  }
  return word;
}

function pluralizeEntity(key) {
  const plural = pluralizeWord(key);
  return plural.charAt(0).toUpperCase() + plural.slice(1);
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
    // Framework truth (pluralize@8.0.0 via MedusaService): no z-doubling rule.
    Waltz: 'Waltzs',
    Topaz: 'Topazs',
    Person: 'People',
    Child: 'Children',
    Index: 'Indices',
    Matrix: 'Matrices',
    Datum: 'Data',
    Virus: 'Viri',
    Octopus: 'Octopuses',
    Cactus: 'Cacti',
    Syllabus: 'Syllabi',
    Focus: 'Foci',
    Analysis: 'Analyses',
    Axe: 'Axes',
    Foot: 'Feet',
    Goose: 'Geese',
    Thief: 'Thieves',
    AuditThief: 'AuditThiefs',
    Staff: 'Staff',
    Species: 'Species',
    Hero: 'Heroes',
    Media: 'Media',
    Rice: 'Rice',
    Info: 'Info',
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
