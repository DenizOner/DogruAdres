const { readdirSync, readFileSync } = require('node:fs')
const { join, relative, sep } = require('node:path')
const { parseSync } = require('@swc/core')

const methods = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS']
// Only approved private routes or dynamic path examples need an explicit override.
const overrides = {}

function handlers(file) {
  const ast = parseSync(readFileSync(file, 'utf8'), { syntax: 'typescript', decorators: true })
  const names = new Set()
  for (const item of ast.body) {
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

function publicRouteContracts() {
  const root = join(__dirname, '../../src/api')
  const contracts = []
  const used = new Set()
  function walk(dir) {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === '__tests__') continue
      const path = join(dir, entry.name)
      if (entry.isDirectory()) walk(path)
      else if (entry.name === 'route.ts') {
        const template = '/' + relative(root, dir).split(sep).join('/')
        const override = overrides[template]
        if (override) used.add(template)
        if (template.includes('[') && !override?.sample) throw Error('Provide approved dynamic route example: ' + template)
        if (override?.private && !override.reason) throw Error('Private route requires approved reason: ' + template)
        const sample = override?.sample ?? template
        const parts = sample.split('/'), pattern = template.split('/')
        if (parts.length !== pattern.length || !pattern.every((p, i) => p.startsWith('[') ? /^[a-zA-Z0-9_-]+$/.test(parts[i]) : parts[i] === p))
          throw Error('Invalid route example: ' + template)
        contracts.push({ path: sample, methods: override?.private ? [] : handlers(path) })
      }
    }
  }
  for (const scope of ['personal', 'organization', 'platform']) walk(join(root, scope))
  if (!contracts.length || Object.keys(overrides).some(key => !used.has(key)) ||
      new Set(contracts.map(c => c.path)).size !== contracts.length) throw Error('Incomplete or duplicate route contract')
  return contracts.sort((a, b) => a.path.localeCompare(b.path))
}
module.exports = { methods, publicRouteContracts }
