import test from 'node:test'
import assert from 'node:assert/strict'
import {
  CHROME_CORE_MIDPOINT_MARKER,
  resolveChromeCoreShard,
} from '../../packages/api/integration-tests/postgres/fixtures/chrome-core-shard.ts'

test('resolveChromeCoreShard defaults to all and accepts valid 4-shard names', () => {
  assert.equal(resolveChromeCoreShard(undefined), 'all')
  assert.equal(resolveChromeCoreShard(''), 'all')
  assert.equal(resolveChromeCoreShard('all'), 'all')
  assert.equal(resolveChromeCoreShard('q1'), 'q1')
  assert.equal(resolveChromeCoreShard('Q2'), 'q2')
  assert.equal(resolveChromeCoreShard('q3'), 'q3')
  assert.equal(resolveChromeCoreShard('Q4'), 'q4')
})

test('resolveChromeCoreShard fails closed on unknown or legacy shard names', () => {
  assert.throws(() => resolveChromeCoreShard('q1-q2'), /REFUSED: invalid CHROME_CORE_SHARD/)
  assert.throws(() => resolveChromeCoreShard('q3-q4'), /REFUSED: invalid CHROME_CORE_SHARD/)
  assert.throws(() => resolveChromeCoreShard('q5'), /REFUSED: invalid CHROME_CORE_SHARD/)
  assert.throws(() => resolveChromeCoreShard('partial'), /REFUSED: invalid CHROME_CORE_SHARD/)
})

test('CHROME_CORE_MIDPOINT_MARKER is the measured 50% Redis provider boundary', () => {
  assert.ok(CHROME_CORE_MIDPOINT_MARKER.startsWith('PASS B22 official Redis provider:'))
})
