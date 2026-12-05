import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

const REPO = 'DenizOner/DogruAdres'
const FORMAT = 'TASK-COMPLETION-PROVENANCE-v1'
const text = v => typeof v === 'string' && v.trim().length > 0
const sha = v => typeof v === 'string' && /^[a-f0-9]{40}$/.test(v)
const hash = v => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v)
const digest = v => createHash('sha256').update(v).digest('hex')
const version = v => digest(JSON.stringify(v))
const equal = (a,b) => version(a) === version(b)
const need = (ok, message) => { if (!ok) throw Error(message) }
const setEqual = (a,b) => Array.isArray(a) && a.length === b.length &&
  new Set(a).size === a.length && b.every(x => a.includes(x))
const evidence = v => Array.isArray(v) && v.length > 0 && v.every(text)
function index(records, label) {
  need(Array.isArray(records), 'Missing ' + label)
  const result = new Map()
  for (const r of records) {
    need(text(r?.id) && !result.has(r.id), 'Invalid or duplicate ' + label + ' identity')
    result.set(r.id,r)
  }
  return result
}
function checkedFile(r, read) {
  need(text(r?.file) && hash(r.sha256), 'Missing versioned input file')
  const bytes = read(r.file)
  need(digest(bytes) === r.sha256, 'Input file changed: ' + r.id)
  return bytes
}
const sourceKinds = ['assignment','amendment','issue','discussion','decision','adr','acceptance']
const proofKinds = ['source','executed','independent-executed']
const authorizationKinds = ['assignment','amendment','decision','adr']

// Local git is read-only; the live ref is checked without fetching or switching worktrees.
export function readIntegratedTarget(ref, run = args => execFileSync('git', args,
  { encoding:'utf8', maxBuffer:8 * 1024 * 1024 })) {
  need(text(ref) && ref.startsWith('refs/heads/'), 'Expected authorized branch ref')
  const git = (...args) => run(['--no-optional-locks', ...args]).trim()
  git('check-ref-format', ref)
  const origin = git('remote','get-url','origin')
  need(/^(?:https:\/\/github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)DenizOner\/DogruAdres(?:\.git)?$/i.test(origin),
    'Wrong repository origin')
  need(git('status','--porcelain=v1','--untracked-files=all','--ignore-submodules=none') === '', 'Integrated checkout is dirty')
  const head = git('rev-parse','--verify','HEAD^{commit}')
  const tree = git('rev-parse','--verify','HEAD^{tree}')
  const remote = git('ls-remote','--exit-code',origin,ref).split('\n')
  need(sha(head) && sha(tree) && remote.length === 1 && remote[0] === head + '\t' + ref,
    'Integrated checkout does not match live authorized ref')
  return { repository: REPO, ref, head, tree }
}

export function taskSnapshot(scope, { read = readFileSync, target = readIntegratedTarget } = {}) {
  need(scope?.schema === 'TASK-SCOPE-v1' && text(scope.task) && text(scope.outcome) &&
    text(scope.ref) && scope.ref.startsWith('refs/heads/'), 'Invalid parent task scope')
  need(evidence(scope.writers) && new Set(scope.writers).size === scope.writers.length &&
    !scope.writers.some(x => /\b(?:UNVERIFIED|UNKNOWN|BLOCKED)\b/i.test(x)), 'Missing accountable writer identities')
  const sources = index(scope.sources,'source')
  need([...sources.values()].some(r => r.kind === 'assignment'), 'Missing original assignment')
  for (const r of sources.values()) {
    need(sourceKinds.includes(r.kind) && text(r.reference) && text(r.revision), 'Invalid source record: ' + r.id)
    checkedFile(r,read)
  }
  const requirements = index(scope.requirements,'requirement')
  need(requirements.size > 0, 'Empty requirement inventory')
  function exclusion(a, sourceIds) {
    return text(a?.reason) && sourceIds.includes(a.source) &&
      authorizationKinds.includes(sources.get(a.source)?.kind)
  }
  let required = 0
  for (const r of requirements.values()) {
    need(text(r.description) && evidence(r.sources) && new Set(r.sources).size === r.sources.length &&
      r.sources.every(id => sources.has(id)), 'Missing requirement source: ' + r.id)
    need(['required','excluded'].includes(r.disposition), 'Unknown requirement disposition: ' + r.id)
    const criteria = index(r.criteria,'acceptance criterion for ' + r.id)
    if (r.disposition === 'required') {
      required++
      need(criteria.size > 0 && !r.exclusion, 'Missing required acceptance criteria: ' + r.id)
      let applicable = 0
      for (const c of criteria.values()) {
        need(text(c.description), 'Invalid acceptance criterion: ' + c.id)
        if (c.disposition === 'excluded') {
          need(exclusion(c.exclusion,r.sources) && c.proof == null, 'Missing criterion exclusion authority: ' + c.id)
        } else {
          applicable++
          need((c.disposition == null || c.disposition === 'required') && proofKinds.includes(c.proof) && !c.exclusion,
            'Invalid acceptance criterion: ' + c.id)
        }
      }
      need(applicable > 0, 'No applicable acceptance criterion: ' + r.id)
    } else {
      need(criteria.size === 0 && exclusion(r.exclusion,r.sources), 'Missing explicit exclusion authority: ' + r.id)
    }
  }
  need(required > 0, 'No required outcome')
  const deliveries = index(scope.deliveries,'delivery')
  for (const d of deliveries.values()) need(text(d.description), 'Invalid delivery obligation')
  const artifacts = index(scope.artifacts,'artifact')
  for (const a of artifacts.values()) checkedFile(a,read)
  const prior = index(scope.priorReports,'prior report')
  for (const p of prior.values()) {
    const old = JSON.parse(checkedFile(p,read))
    need(old.schema === FORMAT && old.task === scope.task && old.reportId === p.id &&
      ['PASS','CHANGES REQUIRED','BLOCKED'].includes(old.verdict), 'Wrong prior report: ' + p.id)
    const rows = index(old.rows,'prior requirement')
    // Do not lose previously discovered obligations on a new scope revision.
    for (const row of rows.values()) {
      need(requirements.has(row.id), 'Prior requirement omitted: ' + row.id)
      const current = requirements.get(row.id)
      if (current.disposition === 'required') {
        for (const c of index(row.criteria,'prior criterion').values())
          need(current.criteria.some(x => x.id === c.id), 'Prior criterion omitted: ' + row.id + '/' + c.id)
      }
    }
  }
  const integrated = target(scope.ref)
  need(integrated?.repository === REPO && integrated.ref === scope.ref && sha(integrated.head) && sha(integrated.tree), 'Invalid integrated target')
  return { task:scope.task, scopeVersion:version(scope), target:integrated }
}

// This validates observable consistency, not semantic coverage, authorization, or genuine independent reasoning.
export function checkTask(scope, report, closure, options = {}) {
  const current = taskSnapshot(scope,options)
  const identity = x => x?.task === current.task && x.scopeVersion === current.scopeVersion && equal(x.target,current.target)
  need(report?.schema === FORMAT && text(report.reportId) && identity(report), 'Stale or wrong task audit')
  need(report.verdict === 'PASS' && Array.isArray(report.findings) && report.findings.length === 0, 'Unresolved GAP findings or non-PASS audit')
  need(text(report.reviewer) && setEqual(report.writers,scope.writers) && !report.writers.includes(report.reviewer) &&
    report.independence === 'VERIFIED' && report.readOnly === true && text(report.provenance) &&
    ![report.reviewer,...report.writers,report.provenance].some(x => /\b(?:UNVERIFIED|UNKNOWN|BLOCKED)\b/i.test(x)),
    'Missing independent reviewer provenance')
  const sources = index(scope.sources,'source')
  need(setEqual(report.sources,[...sources.keys()]), 'Incomplete authoritative source coverage')
  const rows = index(report.rows,'audited requirement')
  const requirements = index(scope.requirements,'requirement')
  need(setEqual([...rows.keys()],[...requirements.keys()]), 'Incomplete or unexpected requirement coverage')
  for (const r of requirements.values()) {
    const row = rows.get(r.id)
    need(setEqual(row.sources,r.sources), 'Requirement source coverage changed: ' + r.id)
    const criteria = index(row.criteria,'audited criterion for ' + r.id)
    if (r.disposition === 'excluded') {
      need(row.status === 'AUTHORIZED EXCLUSION' && row.authorizationSource === r.exclusion.source &&
        text(row.rationale) && criteria.size === 0, 'Unverified exclusion: ' + r.id)
      continue
    }
    need(row.status === 'COMPLETE' && evidence(row.implementation), 'Incomplete implementation: ' + r.id)
    need(setEqual([...criteria.keys()],r.criteria.map(c => c.id)), 'Incomplete acceptance coverage: ' + r.id)
    for (const c of r.criteria) {
      const proof = criteria.get(c.id)
      if (c.disposition === 'excluded') {
        need(proof.status === 'AUTHORIZED EXCLUSION' && proof.authorizationSource === c.exclusion.source &&
          text(proof.rationale), 'Unverified criterion exclusion: ' + r.id + '/' + c.id)
      } else {
        need(proof.status === 'VERIFIED' && proof.proof === c.proof && evidence(proof.evidence),
          'Missing required proof: ' + r.id + '/' + c.id)
      }
    }
  }
  const prior = index(scope.priorReports,'prior report')
  const reconciled = index(report.reconciles,'prior reconciliation')
  need(!prior.has(report.reportId) && setEqual([...reconciled.keys()],[...prior.keys()]), 'Missing prior-report reconciliation')
  for (const p of prior.values()) {
    const r = reconciled.get(p.id)
    need(r.sha256 === p.sha256 && evidence(r.evidence), 'Stale or missing reconciliation: ' + p.id)
  }
  need(identity(closure) && closure.reportVersion === version(report) &&
    closure.learning?.status === 'COMPLETE' && evidence(closure.learning.evidence), 'Missing current learning/closure evidence')
  const deliveries = index(scope.deliveries,'delivery')
  const delivered = index(closure.deliveries,'delivery evidence')
  need(setEqual([...delivered.keys()],[...deliveries.keys()]), 'Missing delivery obligations')
  for (const d of deliveries.values()) {
    const proof = delivered.get(d.id)
    need(proof.status === 'VERIFIED' && evidence(proof.evidence), 'Unverified delivery obligation: ' + d.id)
  }
  need(equal(current,taskSnapshot(scope,options)), 'Task evidence changed during check')
  return { ...current, reportVersion:version(report), result:'TASK COMPLETION METADATA VERIFIED',
    required: [...requirements.values()].filter(r => r.disposition === 'required').length }
}
export const reportVersion = version

function main() {
  const [command, scopeFile, reportFile, closureFile, ...extra] = process.argv.slice(2)
  need(scopeFile && !extra.length &&
    ((command === 'snapshot' && !reportFile && !closureFile) || (command === 'check' && reportFile && closureFile)),
    'Usage: task-completion-gate.mjs snapshot <scope.json> | check <scope.json> <report.json> <closure.json>')
  const load = f => JSON.parse(readFileSync(f,'utf8'))
  const scope = load(scopeFile)
  if (command === 'snapshot') {
    const snap = taskSnapshot(scope)
    need(equal(snap,taskSnapshot(load(scopeFile))), 'Task scope changed during snapshot')
    console.log(JSON.stringify(snap))
    return
  }
  const report = load(reportFile), closure = load(closureFile)
  const result = checkTask(scope,report,closure)
  need(equal(scope,load(scopeFile)) && equal(report,load(reportFile)) && equal(closure,load(closureFile)),
    'Task records changed during check')
  console.log(JSON.stringify(result))
  console.log('Metadata only; independently verify semantic completeness, live source records, actual reviewer separation and all applicable acceptance gates.')
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { main() } catch (error) { console.error('BLOCKED: ' + error.message); process.exitCode = 1 }
}
