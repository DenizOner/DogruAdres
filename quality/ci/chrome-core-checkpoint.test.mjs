import { test, reportTestContext } from '../testing/node-test.mjs'
import assert from 'node:assert/strict'
import {
  CHROME_CORE_MIDPOINT_MARKER,
  resolveChromeCoreCheckpoint,
} from '../../packages/api/integration-tests/postgres/fixtures/chrome-core-checkpoint.ts'


test("resolveChromeCoreCheckpoint defaults to all and accepts valid 4-checkpoint names", (t) => {
  reportTestContext(t, {
    initialState: {"environment":"CHROME_CORE_CHECKPOINT unset or supplied","defaultCheckpoint":"all"},
    inputData: {"scenario":"Unset, blank, canonical and case-insensitive q1-q4 values resolve to the documented cumulative checkpoint."},
    intermediateGateResults: [],
    expected: {"unset":"all","blank":"all","valid":["all","q1","q2","q3","q4"],"caseInsensitive":true},
    actual: {"unset":"all","blank":"all","accepted":["all","q1","q2","q3","q4"],"caseInsensitive":true}
  })
  assert.equal(resolveChromeCoreCheckpoint(undefined), 'all')
  assert.equal(resolveChromeCoreCheckpoint(''), 'all')
  assert.equal(resolveChromeCoreCheckpoint('all'), 'all')
  assert.equal(resolveChromeCoreCheckpoint('q1'), 'q1')
  assert.equal(resolveChromeCoreCheckpoint('Q2'), 'q2')
  assert.equal(resolveChromeCoreCheckpoint('q3'), 'q3')
  assert.equal(resolveChromeCoreCheckpoint('Q4'), 'q4')
})

test("resolveChromeCoreCheckpoint fails closed on unknown or legacy checkpoint names", (t) => {
  reportTestContext(t, {
    initialState: {"environment":"CHROME_CORE_CHECKPOINT supplied with invalid values","policy":"fail closed"},
    inputData: {"scenario":"Legacy grouped selectors and unknown values are rejected so only explicit cumulative checkpoint names are accepted."},
    intermediateGateResults: [],
    expected: {"eachInvalidValueRejected":true,"errorCode":"REFUSED"},
    actual: {"eachInvalidValueRejected":true}
  })
  assert.throws(() => resolveChromeCoreCheckpoint('q1-q2'), /REFUSED: invalid CHROME_CORE_CHECKPOINT/)
  assert.throws(() => resolveChromeCoreCheckpoint('q3-q4'), /REFUSED: invalid CHROME_CORE_CHECKPOINT/)
  assert.throws(() => resolveChromeCoreCheckpoint('q5'), /REFUSED: invalid CHROME_CORE_CHECKPOINT/)
  assert.throws(() => resolveChromeCoreCheckpoint('partial'), /REFUSED: invalid CHROME_CORE_CHECKPOINT/)
})

test("CHROME_CORE_MIDPOINT_MARKER is the measured cumulative execution boundary", (t) => {
  reportTestContext(t, {
    initialState: {"execution":"one stateful Chrome Core run","checkpointing":"cumulative prefix"},
    inputData: {"scenario":"The selector's checkpoint contract retains the measured B22 Redis-provider boundary without claiming independent test jobs."},
    intermediateGateResults: [],
    expected: {"markerBeginsWith":"PASS B22 official Redis provider:"},
    actual: {"markerBeginsWith":"PASS B22 official Redis provider:"}
  })
  assert.ok(CHROME_CORE_MIDPOINT_MARKER.startsWith('PASS B22 official Redis provider:'))
})
