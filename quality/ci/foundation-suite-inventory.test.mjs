import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import { reportTestContext } from '../testing/node-test.mjs'

const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const workflowPath = resolve(repositoryRoot, '.github/workflows/identity-organization-foundation.yml')
const suiteRunnerPath = resolve(repositoryRoot, 'quality/ci/run-foundation-static-suites.sh')
const workflow = readFileSync(workflowPath, 'utf8')
const suiteRunner = readFileSync(suiteRunnerPath, 'utf8')

function extractTestPaths(source) {
  const expression = /(?:\.\.\/)*(?:quality|packages\/api|integration-tests)\/[A-Za-z0-9_./()-]+\.(?:test|spec)\.[cm]?[jt]sx?/g
  return [...source.matchAll(expression)].map(match => match[0])
}

function normalizePath(value, workingDirectory = repositoryRoot) {
  return resolve(workingDirectory, value)
}

test('Foundation quality contracts and API regressions own disjoint test files', (t) => {
  const qualityStart = workflow.indexOf('  static-quality-contracts:')
  const qualityEnd = workflow.indexOf('\n  static-app-build:', qualityStart)
  assert.ok(qualityStart >= 0 && qualityEnd > qualityStart, 'static quality job boundaries must remain discoverable')
  const qualityJob = workflow.slice(qualityStart, qualityEnd)

  const apiStart = suiteRunner.indexOf('  api-regressions)')
  const apiEnd = suiteRunner.indexOf('  api-typecheck)', apiStart)
  assert.ok(apiStart >= 0 && apiEnd > apiStart, 'API regression suite boundaries must remain discoverable')
  const apiSuite = suiteRunner.slice(apiStart, apiEnd)

  const qualityFiles = new Set(extractTestPaths(qualityJob).map(path => normalizePath(path)))
  const apiOccurrences = extractTestPaths(apiSuite).map(path => {
    const fromApiPackage = path.startsWith('integration-tests/') || path.startsWith('../../')
    return normalizePath(path, fromApiPackage ? resolve(repositoryRoot, 'packages/api') : repositoryRoot)
  })
  const apiFiles = new Set(apiOccurrences)

  const repeatedApiFiles = apiOccurrences.filter((path, index) => apiOccurrences.indexOf(path) !== index)
  const overlaps = [...apiFiles].filter(path => qualityFiles.has(path))
  const acceptanceTestOccurrences = [...workflow.matchAll(/quality\/ci\/acceptance-gate\.test\.mjs/g)].length

  const nativeMfaStepStart = workflow.indexOf('      - name: Foundation native Medusa module / ORM transaction on disposable PG16')
  const nativeMfaStepEnd = workflow.indexOf('\n      - name:', nativeMfaStepStart + 1)
  const nativeMfaStep = nativeMfaStepStart >= 0 && nativeMfaStepEnd > nativeMfaStepStart
    ? workflow.slice(nativeMfaStepStart, nativeMfaStepEnd)
    : ''
  const nativeMfaExpectedCommand = 'run: node "$GITHUB_WORKSPACE/quality/testing/runner.mjs" -- bun run jest --runInBand --runTestsByPath src/modules/dogruadres-access/__tests__/foundation-native.integration.spec.ts --forceExit'

  reportTestContext(t, {
    initialState: { repositoryRoot, workflowPath, suiteRunnerPath },
    inputData: {
      staticQualityTestFiles:qualityFiles.size,
      apiRegressionTestInvocations:apiOccurrences.length,
      apiRegressionUniqueFiles:apiFiles.size
    },
    intermediateGateResults:[],
    expected: {
      repeatedApiFiles:0,
      crossJobOverlaps:0,
      acceptanceGateTestOccurrences:1,
      finalAggregateGateExecutesRealCli:true,
      nativeMfaUsesDirectJestEntrypoint:true,
      nativeMfaEnablesNodeVmModules:true,
      nativeMfaAvoidsBrokenPackageScriptForwarding:true
    },
    actual: {
      repeatedApiFiles:repeatedApiFiles.length,
      crossJobOverlaps:overlaps.length,
      acceptanceGateTestOccurrences:acceptanceTestOccurrences,
      finalAggregateGateExecutesRealCli:workflow.includes('node "$GITHUB_WORKSPACE/quality/testing/runner.mjs" -- node quality/ci/acceptance-gate.mjs'),
      nativeMfaUsesDirectJestEntrypoint:nativeMfaStep.includes(nativeMfaExpectedCommand),
      nativeMfaEnablesNodeVmModules:/NODE_OPTIONS:\s*--experimental-vm-modules/.test(nativeMfaStep),
      nativeMfaAvoidsBrokenPackageScriptForwarding:!nativeMfaStep.includes('bun run test:integration:modules')
    }
  })

  assert.deepEqual(repeatedApiFiles, [], 'the API regression suite must not execute the same test file more than once')
  assert.deepEqual(overlaps, [], 'the static quality job and API regression suite must have disjoint test-file ownership')
  assert.ok(qualityFiles.has(resolve(repositoryRoot, 'quality/ci/acceptance-gate.test.mjs')),
    'the acceptance-gate contract must retain one authoritative owner in static quality contracts')
  assert.ok(!apiFiles.has(resolve(repositoryRoot, 'quality/ci/acceptance-gate.test.mjs')),
    'the API regression job must not repeat the static acceptance-gate contract')
  assert.equal([...workflow.matchAll(/quality\/ci\/acceptance-gate\.test\.mjs/g)].length, 1,
    'the entire Foundation workflow must have one authoritative acceptance-gate test invocation')
  assert.ok(workflow.includes('node "$GITHUB_WORKSPACE/quality/testing/runner.mjs" -- node quality/ci/acceptance-gate.mjs'),
    'the final aggregate job must still execute the real acceptance gate using live producer evidence')
  assert.ok(workflow.includes('metrics.tests === null || metrics.tests < 1 || metrics.pass < 1'),
    'an empty or all-skipped quality test group must fail closed')
  assert.ok(nativeMfaStep.includes(nativeMfaExpectedCommand),
    'the isolated PostgreSQL 16 native Medusa suite must invoke Jest directly through Bun, not forward args through the package script')
  assert.match(nativeMfaStep, /NODE_OPTIONS:\s*--experimental-vm-modules/,
    'the direct Jest invocation must retain the package script Node VM modules runtime setting')
  assert.ok(!nativeMfaStep.includes('bun run test:integration:modules'),
    'the native Medusa suite must not regress to the Bun package-script argument-forwarding path')
  assert.equal(apiOccurrences.filter(path => path === resolve(repositoryRoot, 'quality/e2e/foundation-proof.unit.test.mjs')).length, 1,
    'foundation-proof must run only once in the API regression suite')
})
