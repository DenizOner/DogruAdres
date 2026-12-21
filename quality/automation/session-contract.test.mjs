import assert from "node:assert"
import { test } from "node:test"
import {
  validateSessionIndependence,
  parseReviewerId,
  validateWriterSessionIds,
  sessionIndependenceFailureReasons,
} from "./session-contract.mjs"

test("session contract: same denizoner account + distinct execution identity tokens => PASS", () => {
  assert.equal(validateSessionIndependence("session-A", "session-B").valid, true)
  assert.equal(validateSessionIndependence("session-A,session-C", "session-B").valid, true)
  assert.deepEqual(validateSessionIndependence("session-A,session-C", "session-B").writers, ["session-A", "session-C"])
  assert.equal(validateSessionIndependence("session-A", "session-B").reviewer, "session-B")
  assert.deepEqual(validateSessionIndependence("session-A", "session-B").reasons, [])
})
test("session contract: same human/model/agent + distinct execution identities => PASS", () => {
  assert.equal(validateSessionIndependence("writer-session-A", "reviewer-session-B").valid, true)
  assert.deepEqual(validateSessionIndependence("writer-session-A", "reviewer-session-B").reasons, [])
})
test("session contract: task-issued execution tokens are valid when distinct", () => {
  assert.equal(validateSessionIndependence("task-exec-writer-7f6a", "task-exec-reviewer-9b2d").valid, true)
  assert.equal(validateSessionIndependence("task-exec-writer-7f6a", "task-exec-writer-7f6a").valid, false)
})
test("session contract: a legacy owner-attested writer-set token is valid against a distinct reviewer", () => {
  assert.equal(validateSessionIndependence("owner-attested-writer-set-pr839-20261221", "reviewer-native-c16c").valid, true)
  assert.equal(validateSessionIndependence("owner-attested-writer-set-pr839-20261221", "owner-attested-writer-set-pr839-20261221").valid, false)
})
test("session contract: retrospective owner-attested aliases remain distinct opaque tokens", () => {
  assert.equal(validateSessionIndependence("owner-attested-writer-pr839-a1", "reviewer-native-c16c").valid, true)
  assert.equal(validateSessionIndependence("owner-attested-writer-pr839-a1", "owner-attested-writer-pr839-a1").valid, false)
})
test("session contract: same session ID writer and reviewer => BLOCKED", () => {
  assert.equal(validateSessionIndependence("session-A", "session-A").valid, false)
  assert.ok(validateSessionIndependence("session-A", "session-A").reasons.includes("REVIEWER_IS_WRITER"))
  assert.equal(validateSessionIndependence("session-A,session-B", "session-B").valid, false)
  assert.ok(validateSessionIndependence("session-A,session-B", "session-B").reasons.includes("REVIEWER_IS_WRITER"))
})
test("session contract: reviewer field with same ID + date suffix => BLOCKED (identity field must be opaque)", () => {
  assert.equal(validateSessionIndependence("session-A", "session-A — 16.12.2026").valid, false)
  assert.ok(validateSessionIndependence("session-A", "session-A — 16.12.2026").reasons.includes("MALFORMED_REVIEWER_SESSION"))
  assert.equal(validateSessionIndependence("session-A", "session-A | execution-reference").valid, false)
  assert.ok(validateSessionIndependence("session-A", "session-A | execution-reference").reasons.includes("MALFORMED_REVIEWER_SESSION"))
})
test("session contract: reviewer field with same ID + execution URL => BLOCKED", () => {
  assert.equal(validateSessionIndependence("session-A", "session-A https://example.com/exec").valid, false)
  assert.ok(validateSessionIndependence("session-A", "session-A https://example.com/exec").reasons.includes("MALFORMED_REVIEWER_SESSION"))
})
test("session contract: reviewer field with two IDs => BLOCKED", () => {
  assert.equal(validateSessionIndependence("session-A", "session-B,session-C").valid, false)
  assert.ok(validateSessionIndependence("session-A", "session-B,session-C").reasons.includes("MALFORMED_REVIEWER_SESSION"))
})
test("session contract: reviewer description placed in separate provenance field is valid", () => {
  // reviewer_session_id is opaque; reviewer_provenance carries date/execution ref separately.
  assert.equal(validateSessionIndependence("session-A", "session-B").valid, true)
  assert.equal(parseReviewerId("session-B").id, "session-B")
  assert.deepEqual(parseReviewerId("session-B").reasons, [])
})
test("session contract: empty writer list => BLOCKED", () => {
  assert.equal(validateSessionIndependence("", "session-B").valid, false)
  assert.ok(validateSessionIndependence("", "session-B").reasons.includes("EMPTY_WRITER_SESSIONS"))
  assert.equal(validateSessionIndependence("session-A", "").valid, false)
  assert.ok(validateSessionIndependence("session-A", "").reasons.includes("EMPTY_REVIEWER_SESSION"))
  assert.equal(validateSessionIndependence("", "").valid, false)
})
test("session contract: duplicate writer session ID => BLOCKED", () => {
  assert.equal(validateSessionIndependence("session-A,session-A", "session-B").valid, false)
  assert.ok(validateSessionIndependence("session-A,session-A", "session-B").reasons.includes("DUPLICATE_WRITER_SESSION"))
})
test("session contract: blank elements in writer list => BLOCKED", () => {
  // Double comma, leading comma, trailing comma, and space-only elements are malformed.
  for (const bad of ["session-A,,session-B", "session-A, ,session-B", ",session-A,session-B", "session-A,session-B,", " ,session-A", "session-A, "]) {
    assert.equal(validateSessionIndependence(bad, "session-C").valid, false, `expected BLOCKED for '${bad}'`)
    assert.ok(validateSessionIndependence(bad, "session-C").reasons.includes("MALFORMED_WRITER_SESSION"), `expected MALFORMED_WRITER_SESSION for '${bad}'`)
  }
})
test("session contract: semicolon delimiter is not accepted => BLOCKED", () => {
  assert.equal(validateSessionIndependence("session-A;session-B", "session-C").valid, false)
  assert.ok(validateSessionIndependence("session-A;session-B", "session-C").reasons.includes("MALFORMED_WRITER_SESSION"))
})
test("session contract: placeholder IDs (UNVERIFIED / UNKNOWN / BLOCKED) => BLOCKED", () => {
  for (const token of ["UNVERIFIED", "UNKNOWN", "BLOCKED", "unverified"]) {
    assert.equal(validateSessionIndependence(token, "session-B").valid, false)
    assert.ok(validateSessionIndependence(token, "session-B").reasons.includes("BLOCKED_WRITER_SESSION_TOKEN"))
    assert.equal(validateSessionIndependence("session-A", token).valid, false)
    assert.ok(validateSessionIndependence("session-A", token).reasons.includes("BLOCKED_REVIEWER_SESSION_TOKEN"))
  }
})
test("session contract: missing / null session fields => BLOCKED", () => {
  assert.equal(validateSessionIndependence(undefined, "session-B").valid, false)
  assert.equal(validateSessionIndependence("session-A", undefined).valid, false)
  assert.equal(validateSessionIndependence(null, null).valid, false)
})
test("session contract: reviewer identifier via parseReviewerId rejects free text", () => {
  assert.equal(parseReviewerId("session-B").id, "session-B")
  assert.equal(parseReviewerId("").id, null)
  assert.equal(parseReviewerId("session-A — date").id, null)
  assert.equal(parseReviewerId("UNVERIFIED").id, null)
  assert.equal(parseReviewerId("session-A,session-B").id, null)
})
test("session contract: validateSessionIndependence aggregates failure reasons", () => {
  const r = sessionIndependenceFailureReasons("session-A", "session-A")
  assert.ok(Array.isArray(r) && r.includes("REVIEWER_IS_WRITER"))
  const empty = sessionIndependenceFailureReasons("", "")
  assert.ok(empty.includes("EMPTY_WRITER_SESSIONS") || empty.includes("EMPTY_REVIEWER_SESSION"))
})
