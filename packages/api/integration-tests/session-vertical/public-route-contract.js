/* eslint-disable @typescript-eslint/no-require-imports -- This standalone contract script intentionally runs as CommonJS inside the API package. */
const { readdirSync, readFileSync } = require('node:fs')
const { join, relative, sep } = require('node:path')
const { parseSync } = require('@swc/core')

const methods = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS']
const apiRoot = join(__dirname, '../../src/api')
const scoped = /^\/(personal|organization|platform)(?:\/|$)/
// Dynamic parameter domains, independent of the ingress allowlists.
// Declarations can precede a route; absent routes must remain denied.
const domains = {
  '/organization/[slug]': '',
  '/organization/contacts/[id]': 'dacnt_',
  '/organization/contacts/[id]/detail': 'dacnt_',
  '/organization/inventory/[id]/adjust': 'daii_',
  '/organization/inventory/[id]/transfer-to-offer': 'daii_',
  '/platform/catalog-merges/[id]/unmerge': 'dacpm_',
  '/personal/jobs/[id]': 'dajob_',
}
const privateRoutes = {} // Explicit approved private route -> reason.

function ast(file) {
  return parseSync(readFileSync(file, 'utf8'), { syntax: 'typescript', decorators: true })
}
function handlers(file) {
  const names = new Set()
  for (const item of ast(file).body) {
    if (item.type === 'ExportAllDeclaration') throw Error('Explicit handler exports required: ' + file)
    if (item.type === 'ExportDeclaration') {
      const decl = item.declaration
      if (decl.type === 'VariableDeclaration')
        for (const entry of decl.declarations) if (entry.id.type === 'Identifier') names.add(entry.id.value)
      if (decl.type === 'FunctionDeclaration') names.add(decl.identifier.value)
    }
    if (item.type === 'ExportNamedDeclaration')
      for (const spec of item.specifiers) if (spec.type === 'ExportSpecifier') names.add((spec.exported ?? spec.orig).value)
  }
  const result = methods.filter(m => names.has(m))
  if (!result.length) throw Error('No explicit HTTP handlers: ' + file)
  return result
}
function specimens(template) {
  if (!template.includes('[')) return { allowed: [template], denied: [] }
  if (template.includes('[slug]')) {
    if (template !== '/organization/[slug]') throw Error('Declare approved dynamic parameter domain: ' + template)
    const at = value => template.replace('[slug]', value)
    return { allowed: [at('atlas-lojistik'), at('abc'), at('daorg_test123')],
      denied: [at('a'), at('ab'), at('a_b'), at('a.b'), at('a@b'), at('a:b'), at('a+b'), at('a'.repeat(61))] }
  }
  const prefix = domains[template]
  if (!prefix || template.split('[id]').length !== 2) throw Error('Declare approved dynamic parameter domain: ' + template)
  const at = value => template.replace('[id]', value)
  return { allowed: [at(prefix + 'a'), at(prefix + 'aZ0_-'), at(prefix + 'a'.repeat(80))],
    denied: [at('wrong_id'), at('x' + prefix + 'a'), at(prefix), at(prefix + 'a'.repeat(81)),
      at(prefix + 'a.b'), at(prefix + 'a@b'), at(prefix + 'a:b'), at(prefix + 'a+b')] }
}
function ingressCandidates(file, functionName, specimens) {
  const fn = ast(file).body.map(n => n.type === 'ExportDeclaration' ? n.declaration : n)
    .find(n => n.type === 'FunctionDeclaration' && n.identifier?.value === functionName)
  if (!fn) throw Error('Cannot inspect ingress surface: ' + functionName)
  const paths = new Set()
  function walk(n) {
    if (!n || typeof n !== 'object') return
    if (n.type === 'StringLiteral' && scoped.test(n.value)) paths.add(n.value)
    if (n.type === 'RegExpLiteral') {
      const source = n.pattern
      if (/personal|organization|platform/.test(source)) {
        const regex = new RegExp(source, n.flags)
        const matches = specimens.filter(path => regex.test(path))
        if (!matches.length) throw Error('No route specimen for scoped ingress pattern: ' + source)
        matches.forEach(path => paths.add(path))
      }
    }
    for (const v of Object.values(n)) if (Array.isArray(v)) v.forEach(walk); else if (typeof v === 'object') walk(v)
  }
  walk(fn)
  return paths
}

function publicRouteContracts(layer) {
  if (!['public', 'native'].includes(layer)) throw Error('Choose ingress layer')
  const contracts = new Map()
  function add(path, expected) {
    if (contracts.has(path) && JSON.stringify(contracts.get(path)) !== JSON.stringify(expected)) throw Error('Ambiguous route contract: ' + path)
    contracts.set(path, expected)
  }
  const discovered = new Set()
  function walk(dir) {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === '__tests__') continue
      const file = join(dir, entry.name)
      if (entry.isDirectory()) walk(file)
      else if (entry.name === 'route.ts') {
        const template = '/' + relative(apiRoot, dir).split(sep).join('/')
        discovered.add(template)
        const expected = privateRoutes[template] ? [] : handlers(file)
        const examples = specimens(template)
        examples.allowed.forEach(path => add(path, expected))
        examples.denied.forEach(path => add(path, []))
      }
    }
  }
  for (const scope of ['personal', 'organization', 'platform']) walk(join(apiRoot, scope))
  if (!contracts.size || Object.keys(privateRoutes).some(key => !discovered.has(key))) throw Error('Incomplete route inventory')
  for (const template of Object.keys(domains)) {
    if (!discovered.has(template)) {
      const examples = specimens(template)
      for (const path of [...examples.allowed, ...examples.denied]) add(path, [])
    }
  }
  const file = layer === 'public' ? join(__dirname, '../../scripts/personal-frontdoor.mjs') : join(apiRoot, '../infrastructure/http/security.ts')
  const fn = layer === 'public' ? 'allowedPublicRequest' : 'nativeIngress'
  for (const path of ingressCandidates(file, fn, [...contracts.keys()]))
    if (!contracts.has(path)) add(path, [])
  for (const path of [...contracts.keys()]) {
    if (layer === 'public' && !contracts.has(path + '/')) add(path + '/', [])
    if (!contracts.has(path + '/__contract_unknown__')) add(path + '/__contract_unknown__', [])
  }
  for (const scope of ['personal', 'organization', 'platform']) add('/' + scope + '/__contract_unknown__', [])
  return [...contracts].map(([path, methods]) => ({ path, methods })).sort((a, b) => a.path.localeCompare(b.path))
}
// Representative normalization boundaries, not an exhaustive proof of regex equivalence.
function normalizationContracts(layer, routes = publicRouteContracts(layer)) {
  const byPath = new Map(routes.map(x => [x.path, x.methods]))
  const samples = ['/personal','/organization/vehicles','/platform',
    ...Object.keys(domains).map(template => specimens(template).allowed[0])]
  return samples.flatMap(path => {
    const allowed = byPath.get(path) ?? []
    const encoded = /dacnt_|dacpm_|daii_/.test(path) ? path.replace(/dacnt_|dacpm_|daii_/, p => '%64' + p.slice(1)) :
      '/%' + path.charCodeAt(1).toString(16) + path.slice(2)
    const variants = [
      [path.toUpperCase(), allowed, 401],
      [path + '/', allowed, 401],
      [path.replace(/^\/([^/]+)\//, '/$1//'), allowed, 400],
      [encoded, allowed, 400],
      [path + '%2F__contract_unknown__', [], 400],
      [path + '%ZZ', [], 400, 400]
    ]
    return variants.filter(([p]) => p !== path).map(([p, nativeMethods, publicDenied, nativeDenied = 401]) => ({
      path:p, methods:layer === 'native' ? nativeMethods : [],
      deniedStatus:layer === 'native' ? nativeDenied : publicDenied
    }))
  })
}
module.exports = { methods, publicRouteContracts, specimens, normalizationContracts }
