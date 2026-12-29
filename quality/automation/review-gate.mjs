  const feedbackVersion = sourceInventory.feedbackVersion
  const sourceByKey = new Map(sourceInventory.items.map(item => [item.key, item]))
  const receiptCandidates = [
    ...(gapEvidence?.passes ?? []),
    ...(reviewEvidence?.passes ?? [])
  ].sort((a, b) => Date.parse(b.c.updated_at) - Date.parse(a.c.updated_at))
  for (const item of items) {
    const sourceItem = sourceByKey.get(item.key)
    if (!sourceItem || item.automaticDisposition) continue
    const matches = receiptCandidates.map(({ r }) =>
      r.feedbackDispositions?.find(x => x.key === sourceItem.key && x.version === sourceItem.version)
    ).filter(Boolean)
    if (!matches.length) continue
    const signatures = new Set(matches.map(x => JSON.stringify([
      x.status, x.evidence, x.issue ?? null, x.owner ?? null
    ])))
    // Conflicting independent dispositions require manual reconciliation; never
    // choose one merely because its report happened to arrive last.
    if (signatures.size !== 1) continue
    const chosen = matches[0]
    if (item.adverse && chosen.status === 'informational') continue
    item.automaticDisposition = {
      status: chosen.status, evidence: chosen.evidence,
      ...(chosen.issue === undefined ? {} : { issue: chosen.issue }),
      ...(chosen.owner === undefined ? {} : { owner: chosen.owner })
    }
  }

  // Task-bound malformed/legacy receipts are excluded from source feedback to
  // keep their originating task key stable. They remain immutable audit records
  // and can only be closed by a later exact-stage PASS with exact comment
  // version in both resolves and receipt_version.
  const receiptRecords = [
    ...(s.comments ?? []).map(c => ({ key:'conversation:' + c.id, c })),
    ...(s.submitted ?? []).map(c => ({ key:'submitted:' + c.id, c:{ ...c, updated_at:timestamp(c) } }))
  ]
  const receiptStates = [
    { stage:'review', state:reviewEvidence },
    { stage:'gap', state:gapEvidence }
  ]
  for (const item of items) {
    if (item.automaticDisposition || sourceByKey.has(item.key)) continue
    const record = receiptRecords.find(x => x.key === item.key)
    if (!record) continue
    const stage = reportLike(record.c) ? 'review' : gapLike(record.c) ? 'gap' : null
    if (!stage || !taskBoundAuditReply(record.c, s, stage)) continue
    const receiptVersion = version(record.c)
    const state = receiptStates.find(x => x.stage === stage)?.state
    if (!state?.diagnostics?.valid) continue
    const matches = state.passes.filter(({ c:pass, r }) =>
      time(timestamp(record.c)) && Date.parse(pass.updated_at) > Date.parse(timestamp(record.c)) &&
      resolveVersions(r.resolves).includes(receiptVersion))
      .map(({ r }) => r.feedbackDispositions?.find(entry =>
        entry.key === item.key && entry.receipt_version === receiptVersion))
      .filter(entry => entry && entry.status !== 'awaiting-independent-confirmation')
    if (!matches.length) continue
    const signatures = new Set(matches.map(x => JSON.stringify([
      x.status, x.evidence, x.issue ?? null, x.owner ?? null
    ])))
    if (signatures.size !== 1) continue
    const chosen = matches[0]
    if (item.adverse && chosen.status === 'informational') continue
    item.automaticDisposition = {
      status:chosen.status, evidence:chosen.evidence,
      ...(chosen.issue === undefined ? {} : { issue:chosen.issue }),
      ...(chosen.owner === undefined ? {} : { owner:chosen.owner })
    }
  }
  return { ...identity, feedbackVersion, items }
}

export function evaluateStage(s, stage, assessment) {
  if (!['pre-review', 'pre-ready', 'pre-ci', 'check'].includes(stage)) throw Error('Unknown delivery stage')
  const inventory = feedbackInventory(s)
  const failures = []
  const fail = (ok, id) => { if (!ok) failures.push(id) }
  const a = assessment
  const mode = a?.mode
  fail(a?.pr === inventory.pr && a?.head === inventory.head && a?.base === inventory.base &&
    a?.main === inventory.main && a?.feedbackVersion === inventory.feedbackVersion, 'PR-FEEDBACK-IDENTITY')
  fail(mode === 'normal' || (stage === 'pre-review' && mode === 'reconcile'), 'PR-FEEDBACK-MODE')
  const entries = Array.isArray(a?.dispositions) ? a.dispositions : []
  const byKey = new Map()
  for (const entry of entries) {
    if (!entry || !nonempty(entry.key) || byKey.has(entry.key)) failures.push('PR-FEEDBACK-DUPLICATE-OR-INVALID')
    else byKey.set(entry.key, entry)
  }
  const itemKeys = new Set(inventory.items.map(item => item.key))
  fail(entries.every(entry => itemKeys.has(entry.key)), 'PR-FEEDBACK-UNKNOWN-ITEM')
  const requiredItems = inventory.items.filter(item => !item.automaticDisposition)
  // Automatically reconciled audit receipts remain in the inventory and its
  // fingerprint, but do not require a second human disposition entry.
  fail(requiredItems.every(item => byKey.has(item.key)), 'PR-FEEDBACK-COVERAGE')
  let awaiting = 0
  const allowed = ['informational', 'fixed', 'not-a-defect', 'tracked-out-of-scope', 'awaiting-independent-confirmation']
  const reconciliation = stage === 'pre-review' && mode === 'reconcile'
  for (const item of inventory.items) {
    const entry = byKey.get(item.key)
    if (item.automaticDisposition) {
      // Explicitly supplied entries for auto-derived receipts are optional,
      // but cannot override the derived status, evidence, or item version.
      if (entry) {
        fail(entry.version === item.version,
          'PR-FEEDBACK-OPEN-OR-UNVERIFIED:' + item.key)
        fail(entry.status === item.automaticDisposition.status &&
          entry.evidence === item.automaticDisposition.evidence &&
          (item.automaticDisposition.issue === undefined || entry.issue === item.automaticDisposition.issue) &&
          (item.automaticDisposition.owner === undefined || entry.owner === item.automaticDisposition.owner),
          'PR-FEEDBACK-OPEN-OR-UNVERIFIED:' + item.key)
      }
      continue
    }
    const waiting = entry?.status === 'awaiting-independent-confirmation'
    if (waiting) awaiting++
    fail(!!entry && entry.version === item.version && allowed.includes(entry.status) &&
      nonempty(entry.evidence) && entry.evidence.length <= 1200 &&
      (!item.adverse || entry.status !== 'informational') &&
      (entry.status !== 'tracked-out-of-scope' ||
        (Number.isSafeInteger(entry.issue) && entry.issue > 0 && nonempty(entry.owner))) &&
      (!waiting || reconciliation) &&
      (!item.active || (waiting && reconciliation && ['UNRESOLVED', 'CHANGES_REQUESTED'].includes(item.state))),
    'PR-FEEDBACK-OPEN-OR-UNVERIFIED:' + item.key)
  }
  if (reconciliation) fail(awaiting > 0, 'PR-FEEDBACK-RECONCILIATION-EMPTY')
  const required = stage === 'pre-review' ? ['PR-READY-01', 'PR-READY-02', 'PR-READY-05', 'PR-READY-06'] :
    stage === 'pre-ready' ? ['PR-READY-01', 'PR-READY-02', 'PR-READY-03', 'PR-READY-05', 'PR-READY-06'] : null
  const stageEvidence = evaluate(s, {
    requireLearning: stage === 'check',
    requireReview: stage !== 'pre-review',
    requireGap: stage === 'check'
  })
  for (const id of stageEvidence.failures) {
    if (required && !required.includes(id)) continue
    if (stage === 'pre-ci' && id === 'PR-GAP-01') continue
    if (reconciliation && ['PR-READY-01', 'PR-READY-02'].includes(id)) continue
    failures.push(id)
  }
  if (stage === 'pre-ready') fail(s.draft === true, 'PR-FEEDBACK-READY-REQUIRES-DRAFT')
  return { failures, mode: reconciliation ? 'reconcile' : 'normal', pr: inventory.pr,
    head: inventory.head, base: inventory.base, main: inventory.main, feedbackVersion: inventory.feedbackVersion }
}

export function makeRecord(s, input, phase) {
  if (!validInput(input) || !['interim', 'final', 'observation'].includes(phase)) throw Error('Invalid learning input')
  const context = analysisContext(s)
  if (input.head !== context.head || input.base !== context.base || input.evidenceVersion !== context.evidenceVersion)
    throw Error('Analyzed evidence changed; refresh snapshot and repeat learning analysis')
  if (!Array.isArray(input.reviewReceiptVersions) ||
      JSON.stringify(input.reviewReceiptVersions) !== JSON.stringify(context.reviewReceiptVersions))
    throw Error('Analyzed evidence changed (review receipt versions differ); refresh snapshot and repeat learning analysis')
  if (phase === 'final') {
    // Final learning precedes GAP; the independent GAP report binds the exact checkpoint digest.
    const failures = evaluate(s, { requireLearning: false, requireGap: false }).failures
    // Draft is an operational visibility state, not an audit prerequisite.
    // The orchestrator only marks the PR ready after the final GAP PASS.
    const blockingFailures = failures.filter(id => id !== 'PR-READY-04')
    const settled = ciSettled(s.ci)
    if (blockingFailures.length || !settled) {
      const diagnostics = {
        blockingFailures,
        review: reviewStateResult(s).diagnostics,
        ciSettled: settled
      }
      throw Error('Final checkpoint requires completed review gates (except final GAP) and settled CI: ' +
        JSON.stringify(diagnostics))
    }
  }
  if (phase === 'observation' && s.state !== 'MERGED') throw Error('Post-merge observation requires merged PR')
  if (phase === 'interim' && s.state !== 'OPEN') throw Error('Interim checkpoint requires open PR')
  return { schema: input.schema, phase, ...context,
    reviewReceiptVersions: phase === 'final' ? reviewState(s) : [],
    outcome: input.outcome, dedupChecked: true, disposition: input.disposition,
    summary: input.summary, search: input.search,
    ...(input.outcome === 'no-material-learning' ? { rationale: input.rationale } : {
      observation: input.observation, causeStatus: input.causeStatus, cause: input.cause,
      controlGap: input.controlGap, action: input.action, prevention: input.prevention,
      verificationStatus: input.verificationStatus, verification: input.verification
    }),
    ...(input.disposition === 'no-proposal' ? {} : { mechanism: input.mechanism, proposal: input.proposal }) }
}
const GH_NETWORK_CODES = new Set([
  'ECONNREFUSED', 'ETIMEDOUT', 'ENOTFOUND', 'ENETUNREACH',
  'EHOSTUNREACH', 'EPIPE', 'ECONNRESET', 'EAI_AGAIN',
])

function sanitizeGhStderr(text) {
  return String(text ?? '')
    .replace(/\b(gh[pousr]_[A-Za-z0-9_]+|github_pat_[A-Za-z0-9_]+)\b/g, '[REDACTED]')
    .replace(/(Authorization:\s*Bearer\s+)[^\s]+/gi, '$1[REDACTED]')
    .replace(/(token=)[^\s&]+/gi, '$1[REDACTED]')
    .slice(0, 500)
}

export function normalizeGhCliError(err) {
  const processExitCode = Number.isInteger(err?.status) ? err.status : null
  const signal = typeof err?.signal === 'string' ? err.signal : null
  const rawCode = typeof err?.code === 'string' ? err.code : null
  const stderrText = Buffer.isBuffer(err?.stderr)
    ? err.stderr.toString('utf8')
    : (typeof err?.stderr === 'string' ? err.stderr : '')
  const stdoutText = Buffer.isBuffer(err?.stdout)
    ? err.stdout.toString('utf8')
    : (typeof err?.stdout === 'string' ? err.stdout : '')

  let httpStatus = Number.isInteger(err?.httpStatus) && err.httpStatus >= 100 && err.httpStatus <= 599
    ? err.httpStatus : null
  if (httpStatus === null && stdoutText.trim().startsWith('{')) {
    try {
      const parsed = JSON.parse(stdoutText)
      const s = Number(parsed?.status)
      if (Number.isInteger(s) && s >= 100 && s <= 599) httpStatus = s
    } catch { /* ignore non-JSON stdout */ }
  }
  if (httpStatus === null) {
    const src = stderrText + '\n' + String(err?.message ?? '')
    const m = src.match(/\(HTTP\s+([1-5]\d{2})\)|\bHTTP\s+([1-5]\d{2})\b|\bhttp\s+status\s*[:=]?\s*([1-5]\d{2})\b/i)
    if (m) httpStatus = Number(m[1] ?? m[2] ?? m[3])
  }

  const upperCode = rawCode ? rawCode.toUpperCase() : null
  const networkCode = upperCode && GH_NETWORK_CODES.has(upperCode) ? upperCode : null
  const sanitizedStderr = sanitizeGhStderr(stderrText)
  const summary = sanitizedStderr.trim() || String(err?.message ?? 'gh CLI failed')
  const normErr = new Error(summary)
  normErr.name = 'GhCliError'
  normErr.processExitCode = processExitCode
  normErr.httpStatus = httpStatus
  normErr.networkCode = networkCode
  normErr.code = networkCode ?? (upperCode === 'ENOENT' ? 'ENOENT' : null)
  normErr.signal = signal
  normErr.stderr = sanitizedStderr
  normErr.cause = err
  return normErr
}

export function createGhRunner(execFileSyncImpl = execFileSync) {
  return function runGh(args, input) {
    let raw
    try {
      raw = execFileSyncImpl('gh', args, { encoding: 'utf8', input, maxBuffer: 32 * 1024 * 1024 })
    } catch (err) {
      throw normalizeGhCliError(err)
    }
    try {
      return JSON.parse(raw)
    } catch (err) {
      return (() => { throw Object.assign(new SyntaxError('Malformed JSON from gh CLI'), { cause: err, isMalformedJson: true }) })()
    }
  }
}

const gh = createGhRunner(execFileSync)
function ghBuffer(args) {
  try {
    return execFileSync('gh', args, { maxBuffer: 32 * 1024 * 1024 })
  } catch (err) {
    throw normalizeGhCliError(err)
  }
}
// Minimal read-only ZIP reader for a single-entry planner artifact download.
// Supports stored and deflate entries; anything else fails closed (null).
export function unzipEntryText(buf, entryName) {
  if (!Buffer.isBuffer(buf) || buf.length < 22) return null
  let eocd = -1
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 66000); i--)
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break }
  if (eocd < 0) return null
  const total = buf.readUInt16LE(eocd + 10), dirOffset = buf.readUInt32LE(eocd + 16)
  let off = dirOffset
  for (let n = 0; n < total; n++) {
    if (off + 46 > buf.length || buf.readUInt32LE(off) !== 0x02014b50) return null
    const method = buf.readUInt16LE(off + 10)
    const compSize = buf.readUInt32LE(off + 20), _uncomp = buf.readUInt32LE(off + 24)
    const nameLen = buf.readUInt16LE(off + 28), extraLen = buf.readUInt16LE(off + 30)
    const commentLen = buf.readUInt16LE(off + 32), localOff = buf.readUInt32LE(off + 42)
    const name = buf.toString('utf8', off + 46, off + 46 + nameLen)
    if (name === entryName || name.endsWith('/' + entryName)) {
      if (compSize > 1024 * 1024 || localOff + 30 > buf.length ||
          buf.readUInt32LE(localOff) !== 0x04034b50) return null
      const dataStart = localOff + 30 + buf.readUInt16LE(localOff + 26) + buf.readUInt16LE(localOff + 28)
      if (dataStart + compSize > buf.length) return null
      const data = buf.subarray(dataStart, dataStart + compSize)
      const out = method === 8 ? inflateRawSync(data) : method === 0 ? Buffer.from(data) : null
      return out ? out.toString('utf8') : null
    }
    off += 46 + nameLen + extraLen + commentLen
  }
  return null
}
// Independent REUSED re-verification: every plan REUSED entry is checked
// against the real Actions run + attempt job list before GAP can settle.
// `apiImpl`/`sleepImpl` are injectable so the bounded, fail-closed retry can be
// exercised directly in tests without hitting GitHub; production passes the
// real `api`/`sleepSync` from `client()`.
export function fetchProofVerifications({ planDoc, apiImpl, sleepImpl, maxAttempts = 3, backoffMs = 400, maxTotalWaitMs = 120000 } = {}) {
  const out = {}
  const root = 'repos/' + REPO
  // Absolute caps: no configuration may exceed four attempts, 30 s per sleep, or 120 s total wait.
  const ma = maxAttempts
  if (typeof ma !== 'number' || !Number.isFinite(ma) || !Number.isInteger(ma) || ma < 1 || ma > 4) throw Error('Invalid maxAttempts')
  const bb = backoffMs
  if (typeof bb !== 'number' || !Number.isFinite(bb) || bb <= 0 || bb > 30000) throw Error('Invalid backoffMs')
  const mtw = maxTotalWaitMs
  if (typeof mtw !== 'number' || !Number.isFinite(mtw) || mtw <= 0 || mtw > 120000) throw Error('Invalid maxTotalWaitMs')
  const sleepSync = typeof sleepImpl === 'function' ? sleepImpl : (ms) => { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms) }
  const isTransientApiError = (err, depth = 0, seen = new Set()) => {
    if (!err || typeof err !== 'object' || depth > 6 || seen.has(err)) return false
    seen.add(err)
    const msg = String(err?.message ?? err ?? '').toLowerCase()
    const code = String(err?.networkCode ?? err?.code ?? '').toUpperCase()
    // 1. The outer error's decisive HTTP status takes precedence over any nested
    //    cause. Never mistake a child process exit code (e.g. status=1) for an
    //    HTTP status.
    const status = err?.httpStatus ?? err?.statusCode ?? (err?.response && err.response?.status) ??
      (err?.processExitCode === undefined && Number.isInteger(err?.status) && err.status >= 100 && err.status <= 599 ? err.status : undefined)
    if (Number.isFinite(status)) {
      if (/^(?:408|425|429|500|502|503|504)$/.test(String(status))) return true
      return false
    }
    // 2. Outer real network/timeout code (ENOENT / malformed JSON are never transient).
    if (code === 'ENOENT' || err?.isMalformedJson || err instanceof SyntaxError) return false
    if (GH_NETWORK_CODES.has(code)) return true
    // 3. Outer narrow message fallback: only genuine transport/timeout wording.
    if (/econnrefused|etimedout|enotfound|enetunreach|ehostunreach|epipe|econnreset|socket hang up|connection (refused|reset|timed out)|timed out/.test(msg)) return true
    // 4. Outer has no decisive info: consult nested cause (bounded depth,
    //    cycle-safe so circular references terminate).
    if (err.cause && typeof err.cause === 'object') {
      return isTransientApiError(err.cause, depth + 1, seen)
    }
    return false
  }
  let totalWaited = 0
  const apiWithRetry = (path) => {
    let lastErr
    for (let i = 0; i < ma; i++) {
      try { return apiImpl(path) } catch (err) {
        lastErr = err
        if (!isTransientApiError(err)) throw err
        if (i < ma - 1) {
          if (totalWaited + bb > mtw) throw Object.assign(new Error('Retry wait budget exhausted'), { code: 'RETRY_BUDGET_EXHAUSTED' })
          totalWaited += bb
          sleepSync(bb)
        }
      }
    }
    throw lastErr
  }
  for (const job of Object.values(planDoc?.jobs ?? {})) {
    if (job?.decision !== 'REUSED' || !nonempty(job.context)) continue
    const context = job.context
    try {
      const runId = Number(job.proofRunId)
      const run = apiWithRetry(root + '/actions/runs/' + runId)
      const found = [], seenIds = new Set()
      let complete = false, duplicate = false
      for (let page = 1; page <= 10; page++) {
        const batch = apiWithRetry(root + '/actions/runs/' + runId + '/attempts/' + job.proofAttempt +
          '/jobs?per_page=100&page=' + page)
        if (!Array.isArray(batch?.jobs) || !Number.isSafeInteger(batch.total_count)) break
        for (const j of batch.jobs) {
          if (seenIds.has(j.id)) duplicate = true
          seenIds.add(j.id); found.push(j)
        }
        if (found.length >= batch.total_count) { complete = found.length === batch.total_count && !duplicate; break }
        if (!batch.jobs.length) break
      }
      const matches = found.filter(j => j.name === job.proofJobName)
      const target = matches.length === 1 ? matches[0] : null
      const checkMatch = target && typeof target.check_run_url === 'string'
        ? target.check_run_url.match(/\/check-runs\/(\d+)$/) : null
      const verified = complete && !!target && run?.id === runId &&
        run.workflow_id === FOUNDATION_WORKFLOW_ID && run.path === FOUNDATION_WORKFLOW_PATH &&
        run.name === FOUNDATION_WORKFLOW_NAME && run.event === 'pull_request' &&
        run.run_attempt === job.proofAttempt && run.status === 'completed' &&
        run.conclusion === 'success' && run.repository?.full_name === REPO &&
        run.head_sha === job.proofHeadSha &&
        target.id === job.proofJobId && target.run_id === runId &&
        target.run_attempt === job.proofAttempt && target.status === 'completed' &&
        target.conclusion === 'success' && target.head_sha === job.proofHeadSha &&
        target.workflow_name === FOUNDATION_WORKFLOW_NAME &&
        !!checkMatch && Number(checkMatch[1]) === job.proofCheckRunId
      out[context] = { verified, runId: run?.id ?? null, attempt: run?.run_attempt ?? null,
        workflowId: run?.workflow_id ?? null, workflowPath: run?.path ?? null,
        headSha: run?.head_sha ?? null,
        jobId: target?.id ?? null, jobName: target?.name ?? null,
        checkRunId: checkMatch ? Number(checkMatch[1]) : null,
        status: target?.status ?? null, conclusion: target?.conclusion ?? null }
    } catch { out[context] = { verified: false } }
  }
  return out
}
export function client(run = gh, runBuffer = ghBuffer) {
  const api = path => run(['api', path])
  function unique(items, key, label) {
    const keys = items.map(key)
    if (new Set(keys).size !== keys.length) throw Error('Duplicate paginated ' + label)
    return items
  }
  const pages = (path, field) => {
    const result = run(['api', '--paginate', '--slurp', path])
    if (!Array.isArray(result) || !result.length) throw Error('Invalid paginated response')
    const arrays = field ? result.map(page => page[field]) : result
    if (!arrays.every(Array.isArray)) throw Error('Invalid paginated response')
    const items = arrays.flat()
    if (field && result.some(page => page.total_count !== items.length)) throw Error('Incomplete ' + field)
    return unique(items, x => x.id == null ? digest(x) : (x.event ?? '') + ':' + x.id, path)
  }
  function connection(pr, name, fields) {
    const query = 'query($owner:String!,$repo:String!,$pr:Int!,$endCursor:String){repository(owner:$owner,name:$repo){pullRequest(number:$pr){' +
      name + '(first:100,after:$endCursor){nodes{' + fields + '} pageInfo{hasNextPage endCursor}}}}}'
    const result = run(['api', 'graphql', '--paginate', '--slurp', '-f', 'query=' + query, '-f', 'owner=DenizOner', '-f', 'repo=DogruAdres', '-F', 'pr=' + pr])
    if (!Array.isArray(result) || !result.length || result.some(x => x.errors)) throw Error('Incomplete ' + name)
    const data = result.map(x => x.data.repository.pullRequest[name])
    if (data.some((x, i) => !Array.isArray(x.nodes) || x.pageInfo.hasNextPage !== (i < data.length - 1) ||
        (i < data.length - 1 && (!x.nodes.length || !nonempty(x.pageInfo.endCursor))))) throw Error('Incomplete pagination: ' + name)
    unique(data.map(x => x.pageInfo.endCursor).filter(nonempty), x => x, name + ' cursor')
    const nodes = data.flatMap(x => x.nodes)
    if (nodes.some(x => !nonempty(x.id))) throw Error('Missing node ID: ' + name)
    return unique(nodes, x => x.id, name + ' node')
  }
  function read(pr, { includeCi = true } = {}) {
    const p = run(['pr', 'view', String(pr), '--repo', REPO, '--json',
      'headRefOid,baseRefOid,baseRefName,isDraft,mergeable,state,reviewDecision,body,author,createdAt'])
    if (!sha(p.headRefOid) || !sha(p.baseRefOid)) throw Error('Invalid PR revisions')
    const root = 'repos/' + REPO
    const main = api(root + '/branches/main').commit.sha
    const comparison = api(root + '/compare/' + p.baseRefOid + '...' + p.headRefOid)
    let mainDeltaFiles = []
    if (p.baseRefOid !== main || comparison.behind_by > 0) {
      const deltaBase = comparison.behind_by > 0 ? comparison.merge_base_commit?.sha : p.baseRefOid
      if (!sha(deltaBase)) {
        mainDeltaFiles = null
      } else {
        const mainComparison = api(root + '/compare/' + deltaBase + '...' + main)
        if (mainComparison.merge_base_commit?.sha === deltaBase &&
            Array.isArray(mainComparison.files) &&
            mainComparison.files.length < 300) {
          mainDeltaFiles = mainComparison.files.flatMap(f =>
            [f?.filename, f?.previous_filename].filter(x => typeof x === 'string' && x.length > 0))
        } else {
          mainDeltaFiles = null
        }
      }
    }
    // Use REST issue comments for the stable user.type + author_association
    // trust contract; gh pr view above is intentionally limited to PR metadata.
    const comments = pages(root + '/issues/' + pr + '/comments?per_page=100')
    const timeline = pages(root + '/issues/' + pr + '/timeline?per_page=100')
    const inline = pages(root + '/pulls/' + pr + '/comments?per_page=100')
    const submitted = pages(root + '/pulls/' + pr + '/reviews?per_page=100')
    const reactions = pages(root + '/issues/' + pr + '/reactions?per_page=100')
    for (const comment of comments.filter(trigger))
      reactions.push(...pages(root + '/issues/comments/' + comment.id + '/reactions?per_page=100'))
    for (const comment of inline.filter(trigger))
      reactions.push(...pages(root + '/pulls/comments/' + comment.id + '/reactions?per_page=100'))
    const threads = connection(pr, 'reviewThreads', 'id isResolved')
    const reviews = connection(pr, 'latestOpinionatedReviews', 'id state submittedAt')
    const prFiles = pages(root + '/pulls/' + pr + '/files?per_page=100')
    let ci = null
    if (includeCi) {
      const byId = (a,b) => a.id - b.id
      const checks = pages(root + '/commits/' + p.headRefOid + '/check-runs?per_page=100&filter=all', 'check_runs')
        .map(x => ({id:x.id, app:x.app?.id, appSlug:x.app?.slug ?? null, name:x.name, status:x.status, conclusion:x.conclusion,
          started:x.started_at, completed:x.completed_at, headSha:x.head_sha ?? null,
          externalId:x.external_id ?? null, checkSuiteId:x.check_suite?.id ?? null,
          detailsUrl:x.details_url ?? null})).sort(byId)
      const runs = pages(root + '/actions/runs?head_sha=' + p.headRefOid + '&event=pull_request&per_page=100', 'workflow_runs')
        .map(x => ({id:x.id, workflow:x.workflow_id, workflowPath:x.path ?? null, workflowName:x.name ?? null,
          event:x.event ?? null, headSha:x.head_sha ?? null, attempt:x.run_attempt, status:x.status,
          conclusion:x.conclusion, updated:x.updated_at})).sort(byId)
      const statuses = pages(root + '/commits/' + p.headRefOid + '/statuses?per_page=100')
        .map(x => ({id:x.id,context:x.context,state:x.state,updated:x.updated_at,
          creatorType:x.creator?.type ?? null, creatorLogin:x.creator?.login ?? null})).sort(byId)
      if ([...checks,...runs,...statuses].some(x => !Number.isSafeInteger(x.id))) throw Error('Invalid CI metadata')
      // Live required contexts from the active branch rulesets (never hardcoded).
      function fetchRequiredContexts() {
        try {
          const sets = api(root + '/rulesets')
          if (!Array.isArray(sets)) return null
          const details = []
          for (const set of sets) {
            if (set.target !== 'branch') continue
            details.push(api(root + '/rulesets/' + set.id))
          }
          return normalizeRequiredStatusChecks(details)
        } catch { return null }
      }
      // Trusted planner artifact for this exact PR (ci-impact-plan-<merge sha>;
      // the workflow names it by github.sha, i.e. the PR merge-tree commit).
      function fetchMergeSha() {
        try {
          const detail = api(root + '/pulls/' + pr)
          return sha(detail?.merge_commit_sha) ? detail.merge_commit_sha : null
        } catch { return null }
      }
      function fetchPlan(mergeSha) {
        if (!mergeSha) return null
        try {
          const name = 'ci-impact-plan-' + mergeSha
          const list = api(root + '/actions/artifacts?name=' + name + '&per_page=100')
          const artifacts = (Array.isArray(list?.artifacts) ? list.artifacts : [])
            .filter(a => a.name === name && a.expired !== true && Number.isSafeInteger(a.id))
            .sort((a, b) => b.id - a.id)
          if (!artifacts.length) return null
          const text = unzipEntryText(runBuffer(['api', root + '/actions/artifacts/' + artifacts[0].id + '/zip']), 'ci-impact-plan.json')
          return text ? JSON.parse(text) : null
        } catch { return null }
      }
      // Independent REUSED re-verification: every plan REUSED entry is checked
      // against the real Actions run + attempt job list before GAP can settle.
      const mergeSha = fetchMergeSha()
      const planDoc = fetchPlan(mergeSha)
      const requiredStatusChecks = fetchRequiredContexts()
      ci = { pr, headSha: p.headRefOid, mergeTreeId: mergeSha,
        requiredContexts: requiredStatusChecks?.contexts ?? null,
        requiredCheckPublishers: requiredStatusChecks?.requiredCheckPublishers ?? null,
        checks, runs, statuses, plan: planDoc, proofVerifications: fetchProofVerifications({ planDoc, apiImpl: api,
          sleepImpl: (ms) => { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms) } }) }
  
    }
    return { pr, head: p.headRefOid, base: p.baseRefOid, main, baseRef: p.baseRefName, state: p.state,
      reviewDecision: p.reviewDecision ?? null,
      draft: p.isDraft, mergeable: p.mergeable, behind: comparison.behind_by, reviews, threads, comments, timeline,
      inline, submitted, reactions, ci, body: p.body, author: p.author?.login, createdAt: p.createdAt, prFiles, mainDeltaFiles }
  }
  function load(pr, { includeCi = true } = {}) {
    // CI is intentionally excluded from stableReadFingerprint(): it can settle
    // while feedback is captured. Read source/feedback first, then fetch CI
    // only when this stage consumes it or a trusted GAP receipt needs its live
    // CI fingerprint to be classified as adverse/current evidence.
    const first = read(pr, { includeCi: false })
    const hasTrustedGapReceipt = [first.comments, first.inline, first.submitted]
      .some(records => records.some(comment => trusted(comment) && gapLike(comment)))
    const second = read(pr, { includeCi: includeCi || hasTrustedGapReceipt })
    if (stableReadFingerprint(first) !== stableReadFingerprint(second))
      throw Error('PR evidence changed during check; retry from a fresh read')
    return second
  }
  function record(pr, input, phase, { orchestrated = false } = {}) {
    const s = load(pr)
    const trustedWorkflowRefs = new Set([
      REPO + '/.github/workflows/pr-feedback-preflight.yml@refs/heads/main',
      REPO + '/.github/workflows/pr-quality-orchestrator.yml@refs/heads/main'
    ])
    let workflowEvent = null
    if (orchestrated && process.env.GITHUB_EVENT_PATH) {
      try { workflowEvent = JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, 'utf8')) }
      catch { workflowEvent = null }
    }
    const trustedOrchestrator = trustedWorkflowRefs.has(process.env.GITHUB_WORKFLOW_REF) &&
      isTrustedLearningOrchestratorContext({
        orchestrated, actions:process.env.GITHUB_ACTIONS,
        repository:process.env.GITHUB_REPOSITORY, ref:process.env.GITHUB_REF,
        workflowRef:process.env.GITHUB_WORKFLOW_REF, eventName:process.env.GITHUB_EVENT_NAME,
        pullRequestNumber:pr, baseRef:s.baseRef, head:s.head, event:workflowEvent
      })
    if (!trustedOrchestrator && s.author !== api('user').login)
      throw Error('Only the accountable PR author or trusted main-branch PR orchestrator may update its learning slot')
    const value = makeRecord(s, input, phase), body = writeSlot(s.body, value)
    if (body === s.body) return 'unchanged'
    // The pre-write comparison uses the same source-only fingerprint as load();
    // fetching CI/artifacts again cannot affect this decision because CI is
    // deliberately excluded from stableReadFingerprint(). The post-write load
    // still rechecks the full evidence and exact checkpoint binding.
    const beforeWrite = read(pr, { includeCi: false })
    if (stableReadFingerprint(s) !== stableReadFingerprint(beforeWrite)) throw Error('PR changed before write')
    // One PR-body slot prevents duplicate creation. Single writer remains mandatory; PATCH is not CAS.
    run(['api', 'repos/' + REPO + '/pulls/' + pr, '--method', 'PATCH', '--input', '-'], JSON.stringify({ body }))
    const after = load(pr)
    if (after.body !== body || evidenceVersion(after) !== value.evidenceVersion ||
        (phase === 'final' && evaluate(after, { requireGap: false }).failures
          .some(id => id !== 'PR-READY-04'))) throw Error('Evidence changed during write')
    return 'updated'
  }
  return { load, record }
}
export function withRecordLock(pr, action, root = tmpdir()) {
  const lock = join(root, 'dogruadres-learning-pr-' + pr + '.lock')
  try { mkdirSync(lock) } catch { throw Error('Learning writer lock unavailable; verify no active writer before removing a stale lock') }
  try { return action() } finally { rmdirSync(lock) }
}
function main() {
  const [command, rawPr, phase, file, ...extra] = process.argv.slice(2), pr = Number(rawPr)
  const stages = ['pre-review', 'pre-ready', 'pre-ci', 'check']
  const reportValidators = ['validate-review-report', 'validate-gap-report', 'validate-learning']
  const validArgs = Number.isSafeInteger(pr) && pr > 0 && extra.length === 0 && (
    (['snapshot', 'snapshot-pair', 'pre-resume'].includes(command) && !phase && !file) ||
    (stages.includes(command) && phase && !file) ||
    (command === 'validate-assessment' && stages.includes(phase) && file) ||
    (reportValidators.includes(command) && phase && !file) ||
    (command === 'record' && ['interim', 'final', 'observation'].includes(phase) && file)
  )
  if (!validArgs)
    throw Error('Usage: review-gate.mjs snapshot <PR> | snapshot-pair <PR> | pre-resume <PR> | <pre-review|pre-ready|pre-ci|check> <PR> <assessment.json> | validate-assessment <PR> <stage> <assessment.json> | validate-review-report <PR> <report.txt> | validate-gap-report <PR> <report.txt> | validate-learning <PR> <learning.json> | record <PR> <interim|final|observation> <JSON file>')
  const c = client()
  if (command === 'record') {
    console.log('Learning checkpoint: ' + withRecordLock(pr, () => c.record(pr, JSON.parse(readFileSync(file, 'utf8')), phase)))
    return
  }
  const needsFullCi = ['snapshot', 'snapshot-pair', 'check', 'validate-gap-report', 'validate-learning'].includes(command) ||
    (command === 'validate-assessment' && phase === 'check')
  const s = c.load(pr, { includeCi: needsFullCi })
  if (command === 'validate-review-report') {
    const result = validateReviewReportBody(s, readFileSync(phase, 'utf8'))
    if (!result.valid) throw Error(result.errors.join(', '))
    console.log(JSON.stringify({ validation: 'PASS', publishable: true,
      mergeGateReady: result.gateReady, type: 'REVIEW-PROVENANCE-v3',
      verdict: result.parsed.verdict, pr, head: s.head, base: s.base,
      reviewFingerprint: result.parsed.reviewFingerprint }))
    return
  }
  if (command === 'validate-gap-report') {
    const result = validateGapReportBody(s, readFileSync(phase, 'utf8'))
    if (!result.valid) throw Error(result.errors.join(', '))
    console.log(JSON.stringify({ validation: 'PASS', publishable: true,
      mergeGateReady: result.gateReady, type: 'TASK-GAP-AUDIT-v4',
      pr, head: s.head, base: s.base, verdict: result.parsed.verdict,
      gapPassAccepted: result.gateReady }))
    return
  }
  if (command === 'validate-learning') {
    const record = makeRecord(s, JSON.parse(readFileSync(phase, 'utf8')), 'final')
    console.log(JSON.stringify({ validation: 'PASS', type: 'da-learning-checkpoint',
      pr, head: record.head, base: record.base, evidenceVersion: record.evidenceVersion }))
    return
  }
  if (command === 'validate-assessment') {
    const result = evaluateStage(s, phase, JSON.parse(readFileSync(file, 'utf8')))
    if (result.failures.length) throw Error(result.failures.join(', '))
    console.log(JSON.stringify({ validation: 'PASS', stage: phase, pr,
      head: result.head, base: result.base, feedbackVersion: result.feedbackVersion }))
    return
  }
  if (command === 'snapshot') {
    console.log(JSON.stringify(snapshotPayload(s)))
    return
  }
  if (command === 'snapshot-pair') {
    console.log(JSON.stringify(snapshotEvidencePair(s)))
    return
  }
  if (command === 'pre-resume') {
    console.log(JSON.stringify(feedbackInventory(s)))
    return
  }
  const result = evaluateStage(s, command, JSON.parse(readFileSync(phase, 'utf8')))
  if (result.failures.length) {
    const details = []
    if (result.failures.includes('PR-READY-03')) {
      details.push('reviewDiagnostics=' + JSON.stringify(reviewStateDiagnostics(s)))
    }
    if (result.failures.includes('PR-GAP-01')) {
      details.push('gapDiagnostics=' + JSON.stringify({
        expectedGapFeedbackVersion: gapFeedbackVersion(s),
        expectedCiEvidenceFingerprint: ciEvidenceFingerprint(s.ci),
        expectedLearningCheckpointVersion: learningCheckpointVersion(s.body) ?? 'NONE',
        gapReportCount: (s.comments || []).filter(c => gapLike(c)).length
      }))
    }
    if (result.failures.includes('PR-READY-08')) {
      let slot = null, slotError = null, expectedEvidenceVersion = null
      try { slot = readSlot(s.body).value } catch (e) { slotError = e.message }
      if (!slotError) {
        try { expectedEvidenceVersion = evidenceVersion(s) } catch (e) { slotError = e.message }
      }
      details.push('learningDiagnostics=' + JSON.stringify({
        expectedEvidenceVersion,
        actualEvidenceVersion: slot?.evidenceVersion ?? null,
        phase: slot?.phase ?? null,
        headMatch: slot?.head === s.head,
        baseMatch: slot?.base === s.base,
        validInput: validInput(slot),
        ciSettled: ciSettled(s.ci),
        hasReports: !!reviewState(s),
        slotError
      }))
    }
    throw Error(result.failures.join(', ') + (details.length ? '; ' + details.join('; ') : ''))
  }
  const { mode, pr: number, head, base, feedbackVersion } = result
  console.log(JSON.stringify({ stage: command, result: mode === 'reconcile' ? 'RECONCILIATION ONLY' : 'GREEN',
    mode, pr: number, head, base, feedbackVersion }))
  if (mode === 'reconcile') console.log('Independent confirmation only; no ready, final CI or merge authorization.')
  else console.log('Stage metadata passed; separately verify applicable source, CI, scope and protections.')
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { main() } catch (error) { console.error('BLOCKED: ' + error.message); process.exitCode = 1 }
}
