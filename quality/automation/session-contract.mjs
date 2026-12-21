// Canonical session-independence contract for DoğruAdres PR review, GAP and
// parent-task completion gates.
//
// transport_account (the shared GitHub credential, e.g. denizoner) is transport
// only and is NEVER the writer/reviewer distinction. Independence is
// represented by distinct execution identity tokens. A token may be:
//   - a native opaque provider session ID (preferred);
//   - a unique task-issued opaque execution ID minted before the invocation;
//   - for legacy runs only, an owner-attested retrospective token when the
//     Product Owner explicitly confirms separate writer/reviewer executions;
//     one set-level token may represent a legacy writer set that cannot be
//     reliably enumerated, provided that attestation is disclosed.
//
// The report provenance must identify the source of every token. This helper
// validates syntax and distinctness only; it cannot authenticate provider IDs,
// task issuance, or owner attestations. The independent-review procedure and
// report provenance remain responsible for that evidence.
//
//   - Same account + distinct execution identity tokens => PASS
//   - Same human / model / agent + distinct execution tokens => PASS
//   - Same execution token as writer and reviewer => BLOCKED
//
// A report field missing, empty, duplicated, malformed, or holding a blocked
// token (UNVERIFIED / UNKNOWN / BLOCKED) is BLOCKED.
//
// An execution identity token is a single opaque value. Dates, URLs, provider/
// platform descriptions, GitHub logins, model/agent/role names and free text
// belong in separate provenance fields (e.g. reviewer_provenance).

const BLOCKED_TOKEN = /^(?:UNVERIFIED|UNKNOWN|BLOCKED)$/i
// Opaque execution identity token: one non-empty value with no whitespace or list separators.
const OPAQUE_ID = /^[^\s,;]+$/
// A writer list: comma-separated opaque IDs, no leading/trailing/double commas,
// no blank elements.
const WRITER_LIST = /^[^\s,;]+(?:,[^\s,;]+)*$/

export function parseSessionIds(writersRaw) {
  if (typeof writersRaw !== 'string' || writersRaw.length === 0) return { writers: null, reasons: ['EMPTY_WRITER_SESSIONS'] }
  const trimmed = writersRaw.trim()
  if (!WRITER_LIST.test(trimmed)) return { writers: null, reasons: ['MALFORMED_WRITER_SESSION'] }
  const writers = trimmed.split(',').map((s) => s.trim())
  return { writers, reasons: [] }
}

export function validateWriterSessionIds(writersRaw) {
  const parsed = parseSessionIds(writersRaw)
  if (parsed.writers === null) return { writers: [], reasons: parsed.reasons }
  const writers = parsed.writers
  const reasons = [...parsed.reasons]
  if (writers.length === 0) reasons.push('EMPTY_WRITER_SESSIONS')
  if (new Set(writers).size !== writers.length) reasons.push('DUPLICATE_WRITER_SESSION')
  for (const w of writers) {
    if (BLOCKED_TOKEN.test(w)) reasons.push('BLOCKED_WRITER_SESSION_TOKEN')
    if (!OPAQUE_ID.test(w)) reasons.push('MALFORMED_WRITER_SESSION')
  }
  return { writers, reasons }
}

export function parseReviewerId(reviewerRaw) {
  const v = typeof reviewerRaw === 'string' ? reviewerRaw.trim() : ''
  const reasons = []
  if (!v) return { id: null, reasons: ['EMPTY_REVIEWER_SESSION'] }
  if (BLOCKED_TOKEN.test(v)) return { id: null, reasons: ['BLOCKED_REVIEWER_SESSION_TOKEN'] }
  if (!OPAQUE_ID.test(v)) return { id: null, reasons: ['MALFORMED_REVIEWER_SESSION'] }
  return { id: v, reasons: [] }
}

export function validateSessionIndependence(writersRaw, reviewerRaw) {
  const { writers, reasons: wReasons } = validateWriterSessionIds(writersRaw)
  const reviewer = parseReviewerId(reviewerRaw)
  const reasons = [...wReasons, ...reviewer.reasons]
  if (reviewer.id && writers.includes(reviewer.id)) reasons.push('REVIEWER_IS_WRITER')
  return {
    valid: reasons.length === 0,
    writers,
    reviewer: reviewer.id,
    reasons,
  }
}

export function sessionIndependenceFailureReasons(writersRaw, reviewerRaw) {
  return validateSessionIndependence(writersRaw, reviewerRaw).reasons
}
