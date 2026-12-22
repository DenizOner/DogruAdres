import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { validateSessionIndependence } from './session-contract.mjs'

const REPO = 'DenizOner/DogruAdres'
const FORMAT = 'TASK-COMPLETION-PROVENANCE-v2'
// Tarihsel kayıt olarak okunabilen, ancak yeni v2 PASS yetkisini vermeyen eski şema.
const LEGACY_FORMAT = 'TASK-COMPLETION-PROVENANCE-v1'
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
const NEGATIVE_STATUSES = new Set(['PARTIAL', 'MISSING', 'INCORRECT', 'UNVERIFIED', 'BLOCKED', 'FAILED', 'FAIL', 'CHANGES REQUIRED'])
const ALLOWED_ROW_STATUSES = new Set(['COMPLETE', 'AUTHORIZED EXCLUSION', ...NEGATIVE_STATUSES])
const ALLOWED_CRITERION_STATUSES = new Set(['VERIFIED', 'AUTHORIZED EXCLUSION', ...NEGATIVE_STATUSES])
const GENERIC_RESOLUTION_RE = /^(?:fixed|düzeltildi|resolved|done|ok|verified|closed|addressed|completed|tamamlandı|çözüldü|pass|passed|n\/a)\.?$/i
const SOURCE_OR_CHANGE_REF_RE = /(?:(?:packages|apps|quality|\.github|\.agents|docs|src)\/[^\s,;]+|[A-Za-z0-9_.-]+\.(?:mjs|cjs|js|ts|tsx|py|md|yml|yaml|json)(?::\d+(?:-\d+)?)?|#L\d+|\bcommit\s+[a-f0-9]{7,40}\b|\bPR\s*#\d+\b)/i
const VERIFICATION_REF_RE = /(?:\.test\.[a-z]+|\bnode\s+--test\b|\bbun\s+test\b|\bjest\b|\bpytest\b|\bvitest\b|\bplaywright\b|actions\/runs\/\d+|\bcheck-run\b|\b(?:exit\s*0|PASS)\b|regression\s+test)/i
function isSubstantiveResolutionEvidence(items) {
  if (!evidence(items)) return false
  if (items.some(item => GENERIC_RESOLUTION_RE.test(item.trim()))) return false
  const joined = items.map(x => x.trim()).join(' ')
  if (joined.length < 12) return false
  return SOURCE_OR_CHANGE_REF_RE.test(joined) && VERIFICATION_REF_RE.test(joined)
}

function validateHistoricalScope(histScope, expectedTask, label) {
  if (!histScope || typeof histScope !== 'object' || Array.isArray(histScope) ||
      histScope.schema !== 'TASK-SCOPE-v1' || histScope.task !== expectedTask) {
    throw Error('UNREADABLE_OR_UNRECONCILABLE_LEGACY_REPORT: Invalid or mismatched historical scope for prior report: ' + label)
  }
  if (!Array.isArray(histScope.sources) || histScope.sources.length === 0) {
    throw Error('UNREADABLE_OR_UNRECONCILABLE_LEGACY_REPORT: Missing historical scope sources for prior report: ' + label)
  }
  const histSources = new Map()
  for (const s of histScope.sources) {
    if (!s || typeof s !== 'object' || !text(s.id) || histSources.has(s.id) ||
        !sourceKinds.includes(s.kind) || !text(s.reference) || !text(s.revision) || !hash(s.sha256)) {
      throw Error('UNREADABLE_OR_UNRECONCILABLE_LEGACY_REPORT: Invalid historical scope source for prior report: ' + label)
    }
    histSources.set(s.id, s)
  }
  if (!Array.isArray(histScope.requirements) || histScope.requirements.length === 0) {
    throw Error('UNREADABLE_OR_UNRECONCILABLE_LEGACY_REPORT: Empty historical scope requirements for prior report: ' + label)
  }
  const histReqMap = new Map()
  for (const hr of histScope.requirements) {
    if (!hr || typeof hr !== 'object' || !text(hr.id) || histReqMap.has(hr.id)) {
      throw Error('UNREADABLE_OR_UNRECONCILABLE_LEGACY_REPORT: Invalid historical scope requirement for prior report: ' + label)
    }
    if (!['required', 'excluded'].includes(hr.disposition)) {
      throw Error(`UNREADABLE_OR_UNRECONCILABLE_LEGACY_REPORT: Invalid historical requirement disposition '${String(hr.disposition)}' for ${hr.id} in prior report: ${label}`)
    }
    if (!Array.isArray(hr.sources) || hr.sources.length === 0 || new Set(hr.sources).size !== hr.sources.length ||
        !hr.sources.every(id => histSources.has(id))) {
      throw Error(`UNREADABLE_OR_UNRECONCILABLE_LEGACY_REPORT: Invalid historical requirement sources for ${hr.id} in prior report: ${label}`)
    }
    if (hr.disposition === 'excluded') {
      if (!text(hr.exclusion?.reason) || !hr.sources.includes(hr.exclusion?.source) ||
          !authorizationKinds.includes(histSources.get(hr.exclusion?.source)?.kind) ||
          !Array.isArray(hr.criteria) || hr.criteria.length > 0) {
        throw Error(`UNREADABLE_OR_UNRECONCILABLE_LEGACY_REPORT: Invalid historical exclusion authority for ${hr.id} in prior report: ${label}`)
      }
    } else {
      if (hr.exclusion || !Array.isArray(hr.criteria) || hr.criteria.length === 0) {
        throw Error(`UNREADABLE_OR_UNRECONCILABLE_LEGACY_REPORT: Invalid historical criteria for required requirement ${hr.id} in prior report: ${label}`)
      }
      const histCritIds = new Set()
      let applicable = 0
      for (const hc of hr.criteria) {
        if (!hc || typeof hc !== 'object' || !text(hc.id) || histCritIds.has(hc.id) || !text(hc.description)) {
          throw Error(`UNREADABLE_OR_UNRECONCILABLE_LEGACY_REPORT: Invalid historical criterion for ${hr.id} in prior report: ${label}`)
        }
        histCritIds.add(hc.id)
        if (hc.disposition !== undefined && !['required', 'excluded'].includes(hc.disposition)) {
          throw Error(`UNREADABLE_OR_UNRECONCILABLE_LEGACY_REPORT: Invalid historical criterion disposition '${String(hc.disposition)}' for ${hr.id}/${hc.id} in prior report: ${label}`)
        }
        if (hc.disposition === 'excluded') {
          if (!text(hc.exclusion?.reason) || !hr.sources.includes(hc.exclusion?.source) ||
              !authorizationKinds.includes(histSources.get(hc.exclusion?.source)?.kind) ||
              hc.proof != null) {
            throw Error(`UNREADABLE_OR_UNRECONCILABLE_LEGACY_REPORT: Invalid historical criterion exclusion authority for ${hr.id}/${hc.id} in prior report: ${label}`)
          }
        } else {
          applicable++
          if (hc.exclusion || !proofKinds.includes(hc.proof)) {
            throw Error(`UNREADABLE_OR_UNRECONCILABLE_LEGACY_REPORT: Invalid historical criterion proof for ${hr.id}/${hc.id} in prior report: ${label}`)
          }
          if (hc.proofKinds !== undefined && (!Array.isArray(hc.proofKinds) || hc.proofKinds.length === 0 ||
              new Set(hc.proofKinds).size !== hc.proofKinds.length ||
              !hc.proofKinds.every(k => proofKinds.includes(k)) || !hc.proofKinds.includes(hc.proof))) {
            throw Error(`UNREADABLE_OR_UNRECONCILABLE_LEGACY_REPORT: Invalid historical criterion proofKinds for ${hr.id}/${hc.id} in prior report: ${label}`)
          }
        }
      }
      if (applicable === 0) {
        throw Error(`UNREADABLE_OR_UNRECONCILABLE_LEGACY_REPORT: No applicable historical criterion for ${hr.id} in prior report: ${label}`)
      }
    }
    histReqMap.set(hr.id, hr)
  }
  return { histReqMap }
}

export function extractPriorReportFindings(old, priorEntry, historicalScope = null) {
  const label = priorEntry?.id ?? old?.reportId ?? 'unknown'
  if (!old || typeof old !== 'object' || Array.isArray(old)) {
    throw Error('UNREADABLE_OR_UNRECONCILABLE_LEGACY_REPORT: Invalid prior report object: ' + label)
  }
  if ((old.schema !== FORMAT && old.schema !== LEGACY_FORMAT) || !text(old.task) || !text(old.reportId) ||
      !['PASS', 'CHANGES REQUIRED', 'BLOCKED'].includes(old.verdict)) {
    throw Error('UNREADABLE_OR_UNRECONCILABLE_LEGACY_REPORT: Unsupported or invalid prior report header: ' + label)
  }
  if (!Array.isArray(old.rows)) {
    throw Error('UNREADABLE_OR_UNRECONCILABLE_LEGACY_REPORT: Missing rows in prior report: ' + label)
  }
  if (old.findings !== undefined && !Array.isArray(old.findings)) {
    throw Error('UNREADABLE_OR_UNRECONCILABLE_LEGACY_REPORT: Non-array findings in prior report: ' + label)
  }

  const priorReportSha256 = priorEntry?.sha256 ?? null
  const findings = []
  const seenIds = new Set()

  const addFinding = ({ sourceType, explicitId, requirementId = null, criterionId = null, description, requiredProof = null }) => {
    if (!text(description)) {
      throw Error('UNREADABLE_OR_UNRECONCILABLE_LEGACY_REPORT: Empty finding description in prior report: ' + label)
    }
    const desc = description.trim()
    const findingId = text(explicitId)
      ? explicitId.trim()
      : 'F-' + digest(JSON.stringify({ sourceType, requirementId, criterionId, description: desc })).slice(0, 12)
    if (seenIds.has(findingId)) {
      throw Error('UNREADABLE_OR_UNRECONCILABLE_LEGACY_REPORT: Duplicate findingId ' + findingId + ' in prior report: ' + label)
    }
    seenIds.add(findingId)
    const fingerprint = digest(JSON.stringify({
      priorReportId: old.reportId,
      priorSchema: old.schema,
      priorReportSha256,
      findingId,
      sourceType,
      requirementId,
      criterionId,
      previousVerdict: old.verdict,
      description: desc,
    }))
    findings.push({
      priorReportId: old.reportId,
      priorSchema: old.schema,
      priorReportSha256,
      findingId,
      fingerprint,
      sourceType,
      requirementId,
      criterionId,
      previousVerdict: old.verdict,
      description: desc,
      requiredProof,
    })
  }

  const extractList = (list, sourceType, defaults = {}) => {
    for (const item of list) {
      if (typeof item === 'string') {
        addFinding({ sourceType, ...defaults, description: item })
      } else if (item && typeof item === 'object' && !Array.isArray(item)) {
        const desc = item.description ?? item.message ?? item.finding ?? item.summary
        addFinding({
          sourceType,
          explicitId: item.id,
          requirementId: item.requirementId ?? defaults.requirementId ?? null,
          criterionId: item.criterionId ?? defaults.criterionId ?? null,
          description: desc,
          requiredProof: item.requiredProof ?? item.required_proof ?? null,
        })
      } else {
        throw Error('UNREADABLE_OR_UNRECONCILABLE_LEGACY_REPORT: Malformed finding entry in prior report: ' + label)
      }
    }
  }

  if (Array.isArray(old.findings)) {
    extractList(old.findings, 'top_level_finding')
  }

  if (old.rows.length === 0) {
    throw Error('UNREADABLE_OR_UNRECONCILABLE_LEGACY_REPORT: Empty rows in prior report: ' + label)
  }

  const rowIdsSeen = new Set()
  for (const row of old.rows) {
    if (!row || typeof row !== 'object' || Array.isArray(row) || !text(row.id)) {
      throw Error('UNREADABLE_OR_UNRECONCILABLE_LEGACY_REPORT: Malformed row in prior report: ' + label)
    }
    if (rowIdsSeen.has(row.id)) {
      throw Error('UNREADABLE_OR_UNRECONCILABLE_LEGACY_REPORT: Duplicate row id ' + row.id + ' in prior report: ' + label)
    }
    rowIdsSeen.add(row.id)
    if (typeof row.status !== 'string' || !ALLOWED_ROW_STATUSES.has(row.status)) {
      throw Error(`UNREADABLE_OR_UNRECONCILABLE_LEGACY_REPORT: Invalid or missing row status '${String(row.status)}' for ${row.id} in prior report: ${label}`)
    }
    if (NEGATIVE_STATUSES.has(row.status)) {
      addFinding({
        sourceType: 'row_status',
        requirementId: row.id,
        description: `Requirement ${row.id} status=${row.status}`,
      })
    }
    if (row.findings !== undefined) {
      if (!Array.isArray(row.findings)) {
        throw Error('UNREADABLE_OR_UNRECONCILABLE_LEGACY_REPORT: Non-array row.findings in prior report: ' + label)
      }
      extractList(row.findings, 'row_finding', { requirementId: row.id })
    }
    const allowLegacyNoCriteria = old.verdict !== 'PASS' && old.historyVersion == null && row.criteria === undefined
    if (!allowLegacyNoCriteria) {
      if (!Array.isArray(row.criteria)) {
        throw Error(`UNREADABLE_OR_UNRECONCILABLE_LEGACY_REPORT: Missing prior criterion array for row ${row.id} in prior report: ${label}`)
      }
      const critIdsSeen = new Set()
      for (const c of row.criteria) {
        if (!c || typeof c !== 'object' || Array.isArray(c) || !text(c.id)) {
          throw Error('UNREADABLE_OR_UNRECONCILABLE_LEGACY_REPORT: Malformed criterion in prior report: ' + label)
        }
        if (critIdsSeen.has(c.id)) {
          throw Error(`UNREADABLE_OR_UNRECONCILABLE_LEGACY_REPORT: Duplicate criterion id ${row.id}/${c.id} in prior report: ${label}`)
        }
        critIdsSeen.add(c.id)
        if (typeof c.status !== 'string' || !ALLOWED_CRITERION_STATUSES.has(c.status)) {
          throw Error(`UNREADABLE_OR_UNRECONCILABLE_LEGACY_REPORT: Invalid or missing criterion status '${String(c.status)}' for ${row.id}/${c.id} in prior report: ${label}`)
        }
        if (NEGATIVE_STATUSES.has(c.status)) {
          addFinding({
            sourceType: 'criterion_status',
            requirementId: row.id,
            criterionId: c.id,
            description: `Criterion ${row.id}/${c.id} status=${c.status}`,
          })
        }
        if (c.findings !== undefined) {
          if (!Array.isArray(c.findings)) {
            throw Error('UNREADABLE_OR_UNRECONCILABLE_LEGACY_REPORT: Non-array criterion.findings in prior report: ' + label)
          }
          extractList(c.findings, 'criterion_finding', { requirementId: row.id, criterionId: c.id })
        }
      }
    }
  }

  if (historicalScope !== null) {
    const { histReqMap } = validateHistoricalScope(historicalScope, old.task, label)
    if (old.scopeVersion !== undefined && old.scopeVersion !== version(historicalScope)) {
      throw Error('UNREADABLE_OR_UNRECONCILABLE_LEGACY_REPORT: Historical scopeVersion mismatch for prior report: ' + label)
    }
    const rowMap = new Map(old.rows.map(r => [r.id, r]))
    // For a PASS report, row IDs must match historical scope requirements 1-to-1.
    // For a non-PASS discovery report, all historical scope requirements must be covered (extra discovered rows are allowed).
    for (const hr of histReqMap.values()) {
      if (!rowMap.has(hr.id)) {
        throw Error(`UNREADABLE_OR_UNRECONCILABLE_LEGACY_REPORT: Historical requirement ${hr.id} omitted in prior report: ${label}`)
      }
    }
    if (old.verdict === 'PASS') {
      for (const rowId of rowMap.keys()) {
        if (!histReqMap.has(rowId)) {
          throw Error(`UNREADABLE_OR_UNRECONCILABLE_LEGACY_REPORT: Unexpected row ${rowId} absent from historical scope in prior report: ${label}`)
        }
      }
    }
    for (const hr of histReqMap.values()) {
      const row = rowMap.get(hr.id)
      if (row.sources !== undefined) {
        if (!Array.isArray(hr.sources) || !setEqual(row.sources, hr.sources)) {
          throw Error(`UNREADABLE_OR_UNRECONCILABLE_LEGACY_REPORT: Source mismatch for ${hr.id} in prior report: ${label}`)
        }
      } else if (old.verdict === 'PASS') {
        throw Error(`UNREADABLE_OR_UNRECONCILABLE_LEGACY_REPORT: Missing sources on row ${hr.id} in prior PASS report: ${label}`)
      }
      if (hr.disposition === 'excluded') {
        if (row.status !== 'AUTHORIZED EXCLUSION') {
          throw Error(`UNREADABLE_OR_UNRECONCILABLE_LEGACY_REPORT: Excluded requirement ${hr.id} has non-exclusion status '${row.status}' in prior report: ${label}`)
        }
        if (old.verdict === 'PASS') {
          if (!text(row.authorizationSource) || row.authorizationSource !== hr.exclusion?.source) {
            throw Error(`UNREADABLE_OR_UNRECONCILABLE_LEGACY_REPORT: Missing or wrong exclusion authorizationSource for ${hr.id} in prior PASS report: ${label}`)
          }
          if (!text(row.rationale)) {
            throw Error(`UNREADABLE_OR_UNRECONCILABLE_LEGACY_REPORT: Missing exclusion rationale for ${hr.id} in prior PASS report: ${label}`)
          }
        } else if (row.authorizationSource !== undefined && row.authorizationSource !== hr.exclusion?.source) {
          throw Error(`UNREADABLE_OR_UNRECONCILABLE_LEGACY_REPORT: Wrong exclusion source for ${hr.id} in prior report: ${label}`)
        }
        if (Array.isArray(row.criteria) && row.criteria.length > 0) {
          throw Error(`UNREADABLE_OR_UNRECONCILABLE_LEGACY_REPORT: Excluded requirement ${hr.id} must have empty criteria in prior report: ${label}`)
        }
        continue
      }
      if (row.status === 'AUTHORIZED EXCLUSION') {
        throw Error(`UNREADABLE_OR_UNRECONCILABLE_LEGACY_REPORT: Unauthorized exclusion of required requirement ${hr.id} in prior report: ${label}`)
      }
      const histCriteria = Array.isArray(hr.criteria) ? hr.criteria : []
      const allowLegacyNoCriteria = old.verdict !== 'PASS' && old.historyVersion == null && row.criteria === undefined
      if (!allowLegacyNoCriteria) {
        const critMap = new Map(row.criteria.map(c => [c.id, c]))
        const histCritIds = histCriteria.map(c => c.id)
        if (!setEqual([...critMap.keys()], histCritIds)) {
          throw Error(`UNREADABLE_OR_UNRECONCILABLE_LEGACY_REPORT: Criterion coverage mismatch for ${hr.id} in prior report: ${label}`)
        }
        for (const hc of histCriteria) {
          const c = critMap.get(hc.id)
          if (hc.disposition === 'excluded') {
            if (c.status !== 'AUTHORIZED EXCLUSION') {
              throw Error(`UNREADABLE_OR_UNRECONCILABLE_LEGACY_REPORT: Excluded criterion ${hr.id}/${hc.id} has non-exclusion status '${c.status}' in prior report: ${label}`)
            }
            if (old.verdict === 'PASS') {
              if (!text(c.authorizationSource) || c.authorizationSource !== hc.exclusion?.source) {
                throw Error(`UNREADABLE_OR_UNRECONCILABLE_LEGACY_REPORT: Missing or wrong criterion exclusion authorizationSource for ${hr.id}/${hc.id} in prior PASS report: ${label}`)
              }
              if (!text(c.rationale)) {
                throw Error(`UNREADABLE_OR_UNRECONCILABLE_LEGACY_REPORT: Missing criterion exclusion rationale for ${hr.id}/${hc.id} in prior PASS report: ${label}`)
              }
            } else if (c.authorizationSource !== undefined && c.authorizationSource !== hc.exclusion?.source) {
              throw Error(`UNREADABLE_OR_UNRECONCILABLE_LEGACY_REPORT: Wrong criterion exclusion source for ${hr.id}/${hc.id} in prior report: ${label}`)
            }
          } else {
            if (c.status === 'AUTHORIZED EXCLUSION') {
              throw Error(`UNREADABLE_OR_UNRECONCILABLE_LEGACY_REPORT: Unauthorized exclusion of required criterion ${hr.id}/${hc.id} in prior report: ${label}`)
            }
            if (old.verdict === 'PASS' && c.status === 'VERIFIED') {
              if (!text(c.proof)) {
                throw Error(`UNREADABLE_OR_UNRECONCILABLE_LEGACY_REPORT: Missing proof for verified criterion ${hr.id}/${hc.id} in prior PASS report: ${label}`)
              }
              const proofOk = hc.proofKinds !== undefined ? hc.proofKinds.includes(c.proof) : c.proof === hc.proof
              if (!proofOk) {
                throw Error(`UNREADABLE_OR_UNRECONCILABLE_LEGACY_REPORT: Proof mismatch for ${hr.id}/${hc.id} in prior PASS report: ${label}`)
              }
            }
          }
        }
      }
    }
  }

  const reqProof = old.required_proof ?? old.requiredProof
  if (reqProof !== undefined) {
    if (reqProof === 'INCOMPLETE') {
      addFinding({ sourceType: 'required_proof', description: 'Prior report required_proof=INCOMPLETE' })
    } else if (Array.isArray(reqProof)) {
      extractList(reqProof, 'required_proof')
    } else if (reqProof !== 'VERIFIED') {
      throw Error('UNREADABLE_OR_UNRECONCILABLE_LEGACY_REPORT: Unrecognized required_proof in prior report: ' + label)
    }
  }

  for (const riskField of ['risks', 'openRisks']) {
    if (old[riskField] !== undefined) {
      if (!Array.isArray(old[riskField])) {
        throw Error('UNREADABLE_OR_UNRECONCILABLE_LEGACY_REPORT: Non-array ' + riskField + ' in prior report: ' + label)
      }
      extractList(old[riskField], 'open_risk')
    }
  }

  if (old.verdict !== 'PASS' && findings.length === 0) {
    throw Error('UNREADABLE_OR_UNRECONCILABLE_LEGACY_REPORT: Non-PASS prior report has zero identifiable findings: ' + label)
  }

  return {
    status: findings.length === 0 ? 'VALID_HISTORICAL_ZERO_FINDINGS' : 'HAS_FINDINGS',
    priorReportId: old.reportId,
    priorSchema: old.schema,
    priorReportSha256,
    findings,
  }
}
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
const proofKinds = ['source','executed','independent-executed','postgres-executed','browser-executed']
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

// The anchor must be obtained independently from the existing canonical task record.
// A hash supplied by the same writer is not an immutable or authenticated history.
function readHistory(scope, history, read) {
  const bytes = checkedFile({ ...history, id: 'task history' }, read)
  const h = JSON.parse(bytes)
  need(h?.schema === 'TASK-HISTORY-v1' && h.task === scope.task, 'Wrong task history')
  const scopes = index(h.scopes,'historical scope')
  need(scopes.size > 0, 'Missing initial scope history')
  const reports = index(h.reports,'historical report')
  const prior = index(scope.priorReports,'prior report')
  need(setEqual([...reports.keys()],[...prior.keys()]), 'Prior report inventory differs from anchored history')
  for (const p of prior.values()) {
    need(p.sha256 === reports.get(p.id).sha256, 'Prior report version differs from anchored history: ' + p.id)
    checkedFile(reports.get(p.id),read)
  }
  const versions = new Set()
  const scopeByVersion = new Map()
  const currentSources = index(scope.sources,'current source')
  const currentRequirements = index(scope.requirements,'current requirement')
  const currentDeliveries = index(scope.deliveries,'current delivery')
  const authorityAdded = (a, old, now) => text(a?.reason) && now.sources.includes(a.source) &&
    !old.sources.includes(a.source) && authorizationKinds.includes(currentSources.get(a.source)?.kind)
  const newAuthority = (old,now) => now.sources.some(id =>
    !old.sources.includes(id) && authorizationKinds.includes(currentSources.get(id)?.kind))
  let latest
  for (const entry of scopes.values()) {
    const old = JSON.parse(checkedFile(entry,read))
    const v = version(old)
    need(old?.schema === 'TASK-SCOPE-v1' && old.task === scope.task, 'Invalid historical scope')
    versions.add(v); scopeByVersion.set(v, old); latest = v
    for (const src of index(old.sources,'historical source').values()) {
      const cur = currentSources.get(src.id)
      need(cur && ['kind','reference','revision','sha256'].every(k => cur[k] === src[k]),
        'Historical source omitted or overwritten: ' + src.id)
    }
    // Preserve previously recorded writer identities whenever the current scope
    // has an identity inventory. Missing current metadata is informational, but
    // it must not permit dropping identities that are still represented in scope.
    if (Array.isArray(scope.writers) && scope.writers.length > 0)
      need(evidence(old.writers) && old.writers.every(w => scope.writers.includes(w)), 'Historical writer omitted')
    for (const d of index(old.deliveries,'historical delivery').values())
      need(currentDeliveries.get(d.id)?.description === d.description, 'Historical delivery omitted or redefined: ' + d.id)
    // Ledger/scenario continuity: ids declared in any anchored revision must
    // survive (status may become SUPERSEDED). Skipped when the historical
    // revision predates these fields (controlled migration compatibility).
    if (old.decisionLedger !== undefined) {
      need(Array.isArray(old.decisionLedger), 'Invalid historical decision ledger')
      const currentById = new Map((scope.decisionLedger ?? []).map(x => [x.id, x]))
      for (const e of old.decisionLedger) {
        need(currentById.has(e.id), 'Historical decision ledger entry omitted: ' + e.id)
        need(currentById.get(e.id).decision === e.decision && currentById.get(e.id).sourceId === e.sourceId &&
          currentById.get(e.id).date === e.date,
          'Historical decision ledger entry redefined: ' + e.id)
      }
    }
    if (old.scenarios !== undefined) {
      need(Array.isArray(old.scenarios), 'Invalid historical scenarios')
      const currentById = new Map((scope.scenarios ?? []).map(x => [x.id, x]))
      for (const s of old.scenarios) {
        need(currentById.has(s.id), 'Historical scenario omitted: ' + s.id)
        need(currentById.get(s.id).requirementId === s.requirementId &&
          currentById.get(s.id).criterionId === s.criterionId,
          'Historical scenario reassigned: ' + s.id)
      }
    }
    for (const p of index(old.priorReports,'historical prior report').values())
      need(prior.get(p.id)?.sha256 === p.sha256, 'Historical prior report omitted or rewritten: ' + p.id)
    for (const r of index(old.requirements,'historical requirement').values()) {
      const cur = currentRequirements.get(r.id)
      need(cur && cur.description === r.description && r.sources.every(id => cur.sources.includes(id)),
        'Historical requirement omitted or redefined: ' + r.id)
      if (r.disposition === 'required' && cur.disposition === 'excluded') {
        need(authorityAdded(cur.exclusion,r,cur), 'Requirement exclusion lacks additional authority: ' + r.id)
        continue
      }
      if (r.disposition === 'excluded' && cur.disposition === 'excluded') {
        if (cur.exclusion?.source !== r.exclusion?.source || cur.exclusion?.reason !== r.exclusion?.reason) {
          need(authorityAdded(cur.exclusion,r,cur), 'Requirement exclusion change lacks additional authority: ' + r.id)
        }
        continue
      }
      if (r.disposition === 'excluded' && cur.disposition === 'required')
        need(newAuthority(r,cur), 'Requirement reactivation lacks additional authority: ' + r.id)
      const criteria = index(cur.criteria,'current criterion')
      for (const c of index(r.criteria,'historical criterion').values()) {
        const now = criteria.get(c.id)
        need(now && now.description === c.description, 'Historical criterion omitted or redefined: ' + r.id + '/' + c.id)
        if (c.disposition !== 'excluded' && now.disposition === 'excluded')
          need(authorityAdded(now.exclusion,r,cur), 'Criterion exclusion lacks additional authority: ' + r.id + '/' + c.id)
        else if (c.disposition === 'excluded' && now.disposition === 'excluded') {
          if (now.exclusion?.source !== c.exclusion?.source || now.exclusion?.reason !== c.exclusion?.reason) {
            need(authorityAdded(now.exclusion,r,cur), 'Criterion exclusion change lacks additional authority: ' + r.id + '/' + c.id)
          }
        }
        else if (c.disposition === 'excluded' && now.disposition !== 'excluded')
          need(newAuthority(r,cur), 'Criterion reactivation lacks additional authority: ' + r.id + '/' + c.id)
        else if (c.disposition !== 'excluded') {
          need(now.proof === c.proof, 'Historical criterion proof changed: ' + r.id + '/' + c.id)
          if (c.proofKinds !== undefined)
            need(setEqual(now.proofKinds ?? [], c.proofKinds),
              'Historical criterion proofKinds changed: ' + r.id + '/' + c.id)
        }
      }
    }
  }
  need(latest === version(scope), 'Current scope is not the latest anchored scope')
  for (const p of prior.values()) {
    const old = JSON.parse(checkedFile(p,read))
    need(versions.has(old.scopeVersion), 'Prior report scope is absent from anchored history: ' + p.id)
    extractPriorReportFindings(old, p, scopeByVersion.get(old.scopeVersion))
  }
  return { historyVersion: history.sha256, scopeByVersion }
}

export function taskSnapshot(scope, { read = readFileSync, target = readIntegratedTarget, history } = {}) {
  need(scope?.schema === 'TASK-SCOPE-v1' && text(scope.task) && text(scope.outcome) &&
    text(scope.ref) && scope.ref.startsWith('refs/heads/'), 'Invalid parent task scope')
  // Writer execution IDs are optional provenance, not an acceptance prerequisite.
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
          // Evidence-type matching (controlled migration): a criterion may
          // restrict acceptable proof types (e.g. browser-executed for real
          // user journeys). The declared canonical proof must be a member.
          if (c.proofKinds !== undefined) {
            need(Array.isArray(c.proofKinds) && c.proofKinds.length > 0 &&
              new Set(c.proofKinds).size === c.proofKinds.length &&
              c.proofKinds.every(k => proofKinds.includes(k)) && c.proofKinds.includes(c.proof),
              'Invalid criterion proofKinds allow-list: ' + c.id)
          }
        }
      }
      need(applicable > 0, 'No applicable acceptance criterion: ' + r.id)
    } else {
      need(criteria.size === 0 && exclusion(r.exclusion,r.sources), 'Missing explicit exclusion authority: ' + r.id)
    }
  }
  need(required > 0, 'No required outcome')
  // Decision and Source Ledger (mandatory for parent completion): every
  // governing product decision is recorded with authority and provenance.
  // An unresolved same-level conflict blocks snapshot/check; the agent must
  // not silently choose between two equally authoritative decisions.
  const ledger = index(scope.decisionLedger,'decision ledger entry')
  need(ledger.size > 0, 'Missing Decision and Source Ledger')
  const ledgerStatuses = ['APPROVED','REJECTED','PENDING','SUPERSEDED']
  for (const e of ledger.values()) {
    const dateParts = typeof e.date === 'string' ? e.date.split('-').map(Number) : []
    const dateObj = dateParts.length === 3 ? new Date(Date.UTC(dateParts[0], dateParts[1] - 1, dateParts[2])) : null
    need(text(e.decision) && sources.has(e.sourceId) && text(e.date) && /^\d{4}-\d{2}-\d{2}$/.test(e.date) &&
      dateObj !== null && dateObj.getUTCFullYear() === dateParts[0] &&
      dateObj.getUTCMonth() === dateParts[1] - 1 && dateObj.getUTCDate() === dateParts[2] &&
      ledgerStatuses.includes(e.status),
      'Invalid decision ledger entry: ' + e.id)
    if (e.supersedes !== undefined)
      need(Array.isArray(e.supersedes) && e.supersedes.every(id => ledger.has(id) && id !== e.id),
        'Invalid supersedes reference: ' + e.id)
    if (e.conflictsWith !== undefined)
      need(Array.isArray(e.conflictsWith) && e.conflictsWith.every(id => ledger.has(id) && id !== e.id),
        'Invalid conflict reference: ' + e.id)
    if (e.affectedRequirements !== undefined)
      need(Array.isArray(e.affectedRequirements) && e.affectedRequirements.every(id => requirements.has(id)),
        'Ledger entry references unknown requirement: ' + e.id)
    if (e.governing === true)
      need(e.status === 'APPROVED' && authorizationKinds.includes(sources.get(e.sourceId)?.kind),
        'Governing decision lacks authorization-kind source: ' + e.id)
  }
  // A circular supersedes graph has no precedence order: reject cycles.
  const visitState = new Map()
  const visit = id => {
    need(visitState.get(id) !== 1, 'Circular decision supersedes chain: ' + id)
    if (visitState.get(id) === 2) return
    visitState.set(id, 1)
    for (const next of (ledger.get(id).supersedes ?? [])) visit(next)
    visitState.set(id, 2)
  }
  for (const id of ledger.keys()) visit(id)
  for (const e of ledger.values()) {
    for (const otherId of (e.conflictsWith ?? [])) {
      const other = ledger.get(otherId)
      if (other.status === 'APPROVED' && e.status === 'APPROVED' && e.governing !== true && other.governing !== true)
        need(false, 'Unresolved decision conflict: ' + e.id + ' vs ' + otherId)
      // A governing entry older than its APPROVED conflict must explicitly
      // supersede it; date order alone cannot silently resurrect old text.
      if (e.governing === true && other.status === 'APPROVED' && e.date < other.date &&
        !(e.supersedes ?? []).includes(otherId))
        need(false, 'Governing decision predates conflict without superseding it: ' + e.id + ' vs ' + otherId)
      if (other.governing === true && e.status === 'APPROVED' && other.date < e.date &&
        !(other.supersedes ?? []).includes(e.id))
        need(false, 'Governing decision predates conflict without superseding it: ' + otherId + ' vs ' + e.id)
    }
  }
  // Scenario individuation + scope integrity (mandatory declaration): every
  // current scope must explicitly declare its named end-to-end scenarios or
  // state, with a reasoned reference to existing sources, that none apply.
  // An absent/empty scenarios field without that declaration fails closed,
  // so a task whose sources name scenarios cannot silently omit them.
  // (Metadata check only: the gate cannot semantically discover scenarios
  // in source text; the independent reviewer verifies the declaration.)
  const declaredScenarios = Array.isArray(scope.scenarios) && scope.scenarios.length > 0
  if (scope.scenarioDeclaration !== undefined) {
    const d = scope.scenarioDeclaration
    need(d?.status === 'none-applicable' && text(d.reason) && evidence(d.sourceIds) &&
      d.sourceIds.every(id => sources.has(id)),
      'Invalid scenario none-applicable declaration')
    need(!declaredScenarios,
      'Ambiguous scenario declaration: scenarios and none-applicable both declared')
  }
  need(declaredScenarios || scope.scenarioDeclaration !== undefined,
    'Missing scenario declaration: declare scenarios or an explicit none-applicable declaration with reason and sourceIds')
  if (scope.scenarios !== undefined) {
    need(Array.isArray(scope.scenarios), 'Invalid scenarios inventory')
    const scenarios = index(scope.scenarios,'scenario')
    for (const s of scenarios.values()) {
      need(requirements.has(s.requirementId) && requirements.get(s.requirementId).disposition === 'required',
        'Scenario references unknown or excluded requirement: ' + s.id)
      if (s.criterionId !== undefined)
        need(requirements.get(s.requirementId).criteria.some(c => c.id === s.criterionId),
          'Scenario references unknown criterion: ' + s.id)
    }
  }
  const deliveries = index(scope.deliveries,'delivery')
  for (const d of deliveries.values()) need(text(d.description), 'Invalid delivery obligation')
  const artifacts = index(scope.artifacts,'artifact')
  for (const a of artifacts.values()) checkedFile(a,read)
  const prior = index(scope.priorReports,'prior report')
  for (const p of prior.values()) {
    const old = JSON.parse(checkedFile(p,read))
    // Tarihsel v1 raporları salt-okunur olarak okunur; yeni v2 PASS yetkisini
    // tek başlarına vermezler (checkTask şemasıyla ayrı denetlenir).
    need((old.schema === FORMAT || old.schema === LEGACY_FORMAT) && old.task === scope.task && old.reportId === p.id &&
      ['PASS','CHANGES REQUIRED','BLOCKED'].includes(old.verdict), 'Wrong prior report: ' + p.id)
    extractPriorReportFindings(old, p)
    const rows = index(old.rows,'prior requirement')
    // Do not lose previously discovered obligations on a new scope revision.
    for (const row of rows.values()) {
      need(requirements.has(row.id), 'Prior requirement omitted: ' + row.id)
      const current = requirements.get(row.id)
      if (current.disposition === 'required') {
        const legacyNonPassNoCriteria = old.verdict !== 'PASS' && old.historyVersion == null && row.criteria === undefined
        if (!legacyNonPassNoCriteria) {
          for (const c of index(row.criteria,'prior criterion').values()) {
            const now = current.criteria.find(x => x.id === c.id)
            need(now, 'Prior criterion omitted: ' + row.id + '/' + c.id)
            if (c.status === 'VERIFIED' && proofKinds.includes(c.proof) && now.disposition !== 'excluded')
              need(now.proof === c.proof || (now.proofKinds ?? []).includes(c.proof),
                'Prior verified proof changed: ' + row.id + '/' + c.id)
          }
        }
      }
    }
  }
  const { historyVersion, scopeByVersion } = readHistory(scope,history,read)
  const integrated = target(scope.ref)
  need(integrated?.repository === REPO && integrated.ref === scope.ref && sha(integrated.head) && sha(integrated.tree), 'Invalid integrated target')
  return { task:scope.task, scopeVersion:version(scope), historyVersion, target:integrated, _scopeByVersion: scopeByVersion }
}

// This validates observable consistency, not semantic coverage, authorization, or genuine independent reasoning.
export function checkTask(scope, report, closure, options = {}) {
  const current = taskSnapshot(scope,options)
  const scopeByVersion = current._scopeByVersion
  delete current._scopeByVersion
  const identity = x => x?.task === current.task && x.scopeVersion === current.scopeVersion && x.historyVersion === current.historyVersion && equal(x.target,current.target)
  need(report?.schema === FORMAT && text(report.reportId) && identity(report), 'Stale or wrong task audit')
  // A per-PR GAP report (TASK-GAP-AUDIT-v2) is evidence for that PR only; it
  // can never authorize parent-task completion. The parent receipt must
  // explicitly declare its kind.
  need(report.kind === 'parent-task', 'Parent Task Completion Receipt required; PR GAP reports cannot substitute')
  need(report.verdict === 'PASS' && Array.isArray(report.findings) && report.findings.length === 0, 'Unresolved GAP findings or non-PASS audit')
  const rec = r => text(r?.decision) && text(r?.evidence) && text(r?.optionalBenefit) && text(r?.scenario) && text(r?.whyCurrentAcceptable) && text(r?.alternative) && Array.isArray(r?.tradeOffs) && r.tradeOffs.every(text) && (r.status === undefined || ['VERIFIED', 'UNVERIFIED'].includes(r.status))
  need(report.engineeringRecommendations === undefined || (Array.isArray(report.engineeringRecommendations) && report.engineeringRecommendations.every(rec)), 'Invalid engineering recommendations')
  const ws = report.writerSessionIds
  const wsOk = Array.isArray(ws) && ws.length > 0 && new Set(ws).size === ws.length &&
    ws.every(w => typeof w === 'string' && /^[^\s,;]+$/.test(w) && !/^(?:UNVERIFIED|UNKNOWN|BLOCKED)$/i.test(w))
  const reviewerId = text(report.reviewerSessionId) ? report.reviewerSessionId.trim() : ''
  const sessionCheck = validateSessionIndependence(wsOk ? ws.join(',') : '', reviewerId)
  // Treat only valid opaque execution tokens as positive identity evidence.
  // Placeholders and malformed/free-text values remain UNVERIFIED, not collisions.
  const isOpaqueExecutionId = value => typeof value === 'string' &&
    /^[^\\s,;]+$/.test(value) && !/^(?:UNVERIFIED|UNKNOWN|BLOCKED)$/i.test(value)
  const knownWriterIds = [
    ...(Array.isArray(scope.writers) ? scope.writers : []),
    ...(Array.isArray(ws) ? ws : [])
  ].filter(isOpaqueExecutionId)
  const confirmedSameExecution = isOpaqueExecutionId(reviewerId) && knownWriterIds.includes(reviewerId)
  need(!confirmedSameExecution && report.independence !== 'NOT_INDEPENDENT',
    'Reviewer execution is known to match a writer execution')
  need(report.readOnly === true, 'Parent auditor must remain strictly read-only')
  const writerSetKnown = evidence(scope.writers) && Array.isArray(scope.writers) &&
    new Set(scope.writers).size === scope.writers.length
  const provenanceComplete = text(report.reviewerProvenance) &&
    !/\b(?:UNVERIFIED|UNKNOWN|BLOCKED)\b/i.test(report.reviewerProvenance)
  const identityVerified = report.independence === 'VERIFIED' && writerSetKnown && wsOk &&
    text(reviewerId) && Array.isArray(scope.writers) && setEqual(ws, scope.writers) &&
    sessionCheck.valid && provenanceComplete
  const independenceStatus = identityVerified ? 'VERIFIED' : 'UNVERIFIED'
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
        // When a proofKinds allow-list is declared it governs acceptable
        // evidence types (the canonical c.proof is one member); otherwise
        // the report proof must equal the declared criterion proof exactly.
        const proofOk = c.proofKinds !== undefined ? c.proofKinds.includes(proof.proof) : proof.proof === c.proof
        need(proof.status === 'VERIFIED' && proofOk && evidence(proof.evidence),
          'Missing required proof: ' + r.id + '/' + c.id)
      }
    }
  }
  const prior = index(scope.priorReports,'prior report')
  const normalizedReconciles = Array.isArray(report.reconciles)
    ? report.reconciles.map(x => ({ ...x, id: x?.id ?? x?.priorReportId }))
    : report.reconciles
  const reconciled = index(normalizedReconciles,'prior reconciliation')
  need(!prior.has(report.reportId) && setEqual([...reconciled.keys()],[...prior.keys()]), 'Missing prior-report reconciliation')
  for (const p of prior.values()) {
    const r = reconciled.get(p.id)
    const rSha = r.priorReportSha256 ?? r.sha256
    need(rSha === p.sha256 && (r.sha256 === undefined || r.sha256 === p.sha256), 'Stale or missing reconciliation: ' + p.id)
    const old = JSON.parse(checkedFile(p, options.read ?? readFileSync))
    if (r.priorSchema !== undefined) {
      need(r.priorSchema === old.schema, 'Prior schema mismatch in reconciliation: ' + p.id)
    }
    const inv = extractPriorReportFindings(old, p, scopeByVersion?.get(old.scopeVersion) ?? null)
    if (inv.findings.length === 0) {
      need(evidence(r.evidence), 'Missing reconciliation evidence for zero-finding prior report: ' + p.id)
    } else {
      need(Array.isArray(r.findings) && r.findings.length > 0,
        'Per-finding reconciliation required for prior report: ' + p.id)
      const byFindingId = new Map()
      for (const rf of r.findings) {
        need(text(rf?.findingId) && !byFindingId.has(rf.findingId),
          'Invalid or duplicate findingId in reconciliation for ' + p.id)
        byFindingId.set(rf.findingId, rf)
      }
      need(setEqual([...byFindingId.keys()], inv.findings.map(f => f.findingId)),
        'Reconciliation findingId set mismatch for ' + p.id)
      for (const expected of inv.findings) {
        const rf = byFindingId.get(expected.findingId)
        need(rf.status === 'RESOLVED',
          'Unresolved prior finding ' + expected.findingId + ' in ' + p.id)
        need(hash(rf.fingerprint),
          'Missing or invalid finding fingerprint for ' + expected.findingId + ' in ' + p.id)
        need(rf.fingerprint === expected.fingerprint,
          'Finding fingerprint mismatch for ' + expected.findingId + ' in ' + p.id)
        need(isSubstantiveResolutionEvidence(rf.resolutionEvidence),
          'Generic or missing verifiable resolutionEvidence for ' + expected.findingId + ' in ' + p.id)
        if (expected.requirementId !== null) {
          need(text(rf.relatedRequirementId),
            'Missing relatedRequirementId for finding ' + expected.findingId + ' in ' + p.id)
          need(rf.relatedRequirementId === expected.requirementId,
            'Unrelated requirement evidence for finding ' + expected.findingId + ' in ' + p.id)
        }
        if (expected.criterionId !== null) {
          need(text(rf.relatedCriterionId),
            'Missing relatedCriterionId for finding ' + expected.findingId + ' in ' + p.id)
          need(rf.relatedCriterionId === expected.criterionId,
            'Unrelated criterion evidence for finding ' + expected.findingId + ' in ' + p.id)
        }
      }
    }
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
  if (Array.isArray(scope.scenarios) && scope.scenarios.length > 0) {
    const scenarioRows = index(report.scenarioRows,'scenario evidence')
    need(setEqual([...scenarioRows.keys()],scope.scenarios.map(s => s.id)),
      'Incomplete or unexpected scenario coverage')
    for (const s of scope.scenarios) {
      const row = scenarioRows.get(s.id)
      need(row.status === 'VERIFIED' && evidence(row.evidence), 'Unverified scenario: ' + s.id)
    }
  } else {
    need(scope.scenarioDeclaration?.status === 'none-applicable',
      'Missing scenario declaration: declare scenarios or an explicit none-applicable declaration')
    need(report.scenarioRows === undefined ||
      (Array.isArray(report.scenarioRows) && report.scenarioRows.length === 0),
      'Unexpected scenario evidence for none-applicable task')
  }
  need(equal(current,(() => { const s = taskSnapshot(scope,options); delete s._scopeByVersion; return s })()), 'Task evidence changed during check')
  const requiredRows = [...requirements.values()].filter(r => r.disposition === 'required')
  const criteria = requiredRows.flatMap(r => r.criteria)
  return { ...current, reportId:report.reportId, reportVersion:version(report), closureVersion:version(closure), result:'TASK COMPLETION METADATA VERIFIED',
    independence: independenceStatus,
    independenceNote: independenceStatus === 'UNVERIFIED'
      ? 'Writer/reviewer execution separation could not be verified; this is an informational annotation only.'
      : '',
    receiptKind:'parent-task', metadataOnly:true, semanticGuarantee:false,
    required:requiredRows.length, verified:requiredRows.length, excluded:requirements.size-requiredRows.length,
    requiredCriteria:criteria.filter(c => c.disposition !== 'excluded').length,
    verifiedCriteria:criteria.filter(c => c.disposition !== 'excluded').length,
    excludedCriteria:criteria.filter(c => c.disposition === 'excluded').length,
    reconciledReports:prior.size, verifiedDeliveries:deliveries.size }
}
export const reportVersion = version

function main() {
  const [command, scopeFile, historyFile, anchor, reportFile, closureFile, ...extra] = process.argv.slice(2)
  need(scopeFile && historyFile && hash(anchor) && !extra.length &&
    ((command === 'snapshot' && !reportFile && !closureFile) || (command === 'check' && reportFile && closureFile)),
    'Usage: task-completion-gate.mjs snapshot <scope.json> <history.json> <independently-verified-history-sha256> | check <scope.json> <history.json> <independently-verified-history-sha256> <report.json> <closure.json>')
  const options = {history:{file:historyFile,sha256:anchor}}
  const load = f => JSON.parse(readFileSync(f,'utf8'))
  const scope = load(scopeFile)
  if (command === 'snapshot') {
    const snap = taskSnapshot(scope,options)
    need(equal(snap,taskSnapshot(load(scopeFile),options)), 'Task scope changed during snapshot')
    console.log(JSON.stringify(snap))
    return
  }
  const report = load(reportFile), closure = load(closureFile)
  const result = checkTask(scope,report,closure,options)
  need(equal(scope,load(scopeFile)) && equal(report,load(reportFile)) && equal(closure,load(closureFile)),
    'Task records changed during check')
  console.log(JSON.stringify(result))
  console.log('Metadata only (metadataOnly:true, semanticGuarantee:false): this verifies receipt structure, identity binding and evidence references. It does NOT prove product behavior, UI quality, reviewer correctness or authorization truth; independently verify semantic completeness, live source records, actual reviewer separation, independent history anchor custody and all applicable acceptance gates.')
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { main() } catch (error) { console.error('BLOCKED: ' + error.message); process.exitCode = 1 }
}
