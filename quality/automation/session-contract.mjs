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
// A report field missing, empty, duplicated, or holding a blocked token
// (UNVERIFIED / UNKNOWN / BLOCKED) is BLOCKED.

const BLOCKED_TOKEN = /^(?:UNVERIFIED|UNKNOWN|BLOCKED)$/i

export function parseSessionIds(writersRaw) {
  return String(writersRaw ?? '')
    .split(/[,;]\s*/)
    .map((s) => s.trim())
    .filter(Boolean)
}

export function validateSessionIndependence(writersRaw, reviewerRaw) {
  const writers = parseSessionIds(writersRaw)
  const reviewer = String(reviewerRaw ?? '').trim()
  const reasons = []

  if (writers.length === 0) reasons.push('EMPTY_WRITER_SESSIONS')
  if (new Set(writers).size !== writers.length) reasons.push('DUPLICATE_WRITER_SESSION')
  if (writers.some((w) => BLOCKED_TOKEN.test(w))) reasons.push('BLOCKED_WRITER_SESSION_TOKEN')
  if (!reviewer) reasons.push('EMPTY_REVIEWER_SESSION')
  else if (BLOCKED_TOKEN.test(reviewer)) reasons.push('BLOCKED_REVIEWER_SESSION_TOKEN')
  if (reviewer && writers.includes(reviewer)) reasons.push('REVIEWER_IS_WRITER')

  return {
    valid: reasons.length === 0,
    writers,
    reviewer,
    reasons,
  }
}

export function sessionIndependenceFailureReasons(writersRaw, reviewerRaw) {
  return validateSessionIndependence(writersRaw, reviewerRaw).reasons
}
