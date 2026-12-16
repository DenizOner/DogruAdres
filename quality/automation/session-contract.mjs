// Canonical session-independence contract for DoğruAdres PR review, GAP and
// parent-task completion gates.
//
// transport_account (the shared GitHub credential, e.g. denizoner) is transport
// only and is NEVER the writer/reviewer distinction. Independence is
// established by distinct real session IDs:
//
//   - Same account + different real session => PASS
//   - Same human / model / agent + different real session => PASS
//   - Same session as writer and reviewer => BLOCKED
//
// A report field missing, empty, duplicated, malformed, or holding a blocked
// token (UNVERIFIED / UNKNOWN / BLOCKED) is BLOCKED.
//
// A session ID is an opaque token: it carries identity only. Dates, URLs,
// execution descriptions, GitHub logins, model/agent/role names and free text
// must never be placed in a session-ID field; they belong in separate
// provenance fields (e.g. reviewer_provenance / reviewerProvenance).

const BLOCKED_TOKEN = /^(?:UNVERIFIED|UNKNOWN|BLOCKED)$/i
// Opaque session ID: one non-empty token with no whitespace or list separators.
const OPAQUE_ID = /^[^\s,;]+$/

export function parseSessionIds(writersRaw) {
  return String(writersRaw ?? '')
    .split(/[,;]\s*/)
    .map((s) => s.trim())
    .filter(Boolean)
}

export function validateWriterSessionIds(writersRaw) {
  const writers = parseSessionIds(writersRaw)
  const reasons = []
  if (writers.length === 0) reasons.push('EMPTY_WRITER_SESSIONS')
  if (new Set(writers).size !== writers.length) reasons.push('DUPLICATE_WRITER_SESSION')
  for (const w of writers) {
    if (BLOCKED_TOKEN.test(w)) reasons.push('BLOCKED_WRITER_SESSION_TOKEN')
    if (!OPAQUE_ID.test(w)) reasons.push('MALFORMED_WRITER_SESSION')
  }
  return { writers, reasons }
}

export function parseReviewerId(reviewerRaw) {
  const v = String(reviewerRaw ?? '').trim()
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
