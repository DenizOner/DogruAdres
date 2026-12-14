// Only the fixed failure-only B06 diagnostic grammar may bypass the B22 log tail.
const PREFIX = 'B06 organization-select diagnostic: '
const KEYS = ['documentVisible','workspaceVisible','listPresent','listVisible','buttonsPresent','matchingButton','matchingVisible']
const EXACT = new RegExp('^'+PREFIX+'[{]'+KEYS.map(k=>'"'+k+'":(?:true|false)').join(',')+'[}]$')
export function splitB06Diagnostic(value) {
  let diagnostic = ''
  const remainder = []
  for (const line of String(value ?? '').split(/\r?\n/)) {
    if (!line.includes(PREFIX)) { remainder.push(line); continue }
    if (line === PREFIX+'unavailable' || EXACT.test(line)) diagnostic = line
  }
  return { diagnostic, remainder: remainder.join('\n') }
}
