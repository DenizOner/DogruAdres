import test from 'node:test'
import assert from 'node:assert/strict'
import {
  CHROME_CORE_MIDPOINT_MARKER,
  resolveChromeCoreCheckpoint,
} from '../../packages/api/integration-tests/postgres/fixtures/chrome-core-checkpoint.ts'

test('resolveChromeCoreCheckpoint defaults to all and accepts valid 4-checkpoint names', () => {
  assert.equal(resolveChromeCoreCheckpoint(undefined), 'all')
  assert.equal(resolveChromeCoreCheckpoint(''), 'all')
  assert.equal(resolveChromeCoreCheckpoint('all'), 'all')
  assert.equal(resolveChromeCoreCheckpoint('q1'), 'q1')
  assert.equal(resolveChromeCoreCheckpoint('Q2'), 'q2')
  assert.equal(resolveChromeCoreCheckpoint('q3'), 'q3')
  assert.equal(resolveChromeCoreCheckpoint('Q4'), 'q4')
})

test('resolveChromeCoreCheckpoint fails closed on unknown or legacy checkpoint names', () => {
  assert.throws(() => resolveChromeCoreCheckpoint('q1-q2'), /REFUSED: invalid CHROME_CORE_CHECKPOINT/)
  assert.throws(() => resolveChromeCoreCheckpoint('q3-q4'), /REFUSED: invalid CHROME_CORE_CHECKPOINT/)
  assert.throws(() => resolveChromeCoreCheckpoint('q5'), /REFUSED: invalid CHROME_CORE_CHECKPOINT/)
  assert.throws(() => resolveChromeCoreCheckpoint('partial'), /REFUSED: invalid CHROME_CORE_CHECKPOINT/)
})

test('CHROME_CORE_MIDPOINT_MARKER is the measured 50% Redis provider boundary', () => {
  assert.ok(CHROME_CORE_MIDPOINT_MARKER.startsWith('PASS B22 official Redis provider:'))
})
