#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { appendRecord } from './diagnostics.cjs';

const TEST_PATH = /(?:^|\/)(?:__tests__\/.*|tests?\/.*|[^/]*\.(?:test|spec)\.[cm]?[jt]sx?|test_[^/]+\.py|[^/]+_test\.py)$/i;
export function isTestPath(path) {
  return TEST_PATH.test(path);
}
function addedLines(diff) {
  return String(diff).split('\n').filter(line => line.startsWith('+') && !line.startsWith('+++')).map(line => line.slice(1));
}
function countAddedTestCases(diff, path) {
  const lines = addedLines(diff);
  if (/\.py$/i.test(path)) return lines.filter(line => /^\s*def\s+test_/.test(line)).length;
  return lines.filter(line => /^\s*(?:test|it)\s*(?:\.\w+)?\s*\(/.test(line)).length;
}
function countAddedContexts(diff) {
  return addedLines(diff).filter(line => /\b(?:reportTestContext|report_test_context)\s*\(/.test(line)).length;
}
export function validateTestSource(path, source, diff = null) {
  const effectiveDiff = diff || String(source).split('\n').map(line => '+' + line).join('\n');
  const issues = [];
  const addedTests = countAddedTestCases(effectiveDiff, path);
  const addedContexts = countAddedContexts(effectiveDiff);
  if (addedTests > addedContexts) {
    issues.push({
      code: 'DA_TEST_CONTEXT_MISSING',
      path,
      addedTestCases: addedTests,
      addedContextCalls: addedContexts,
      message: 'Every newly added test case must call reportTestContext()/report_test_context() with initial state and scenario input data.'
    });
  }

  if (/\.py$/i.test(path)) {
    if (!/report_test_context/.test(source) || !/diagnostic_unittest_main|DiagnosticTextTestRunner/.test(source)) {
      issues.push({
        code: 'DA_TEST_DIAGNOSTIC_ADAPTER_MISSING',
        path,
        message: 'Python tests must call report_test_context() and use diagnostic_unittest_main().'
      });
    }
    return issues;
  }

  const apiJest = path.startsWith('packages/api/src/');
  const bunTest = path.startsWith('apps/');
  const nodeTest = /(?:quality\/|packages\/api\/integration-tests\/|packages\/api\/scripts\/)/.test(path);
  if (apiJest && !/quality\/testing\/jest-test\.mjs|reportTestContext/.test(source)) {
    issues.push({ code: 'DA_TEST_DIAGNOSTIC_ADAPTER_MISSING', path, message: 'API Jest tests must use quality/testing/jest-test.mjs.' });
  } else if (bunTest && !/quality\/testing\/bun-test\.mjs|reportTestContext/.test(source)) {
    issues.push({ code: 'DA_TEST_DIAGNOSTIC_ADAPTER_MISSING', path, message: 'Application Bun tests must use quality/testing/bun-test.mjs.' });
  } else if (nodeTest && !/node-test\.mjs|createDiagnosticTest/.test(source)) {
    issues.push({ code: 'DA_TEST_DIAGNOSTIC_ADAPTER_MISSING', path, message: 'Node tests must use the shared testing/node-test.mjs adapter.' });
  } else if (!apiJest && !bunTest && !nodeTest && !/reportTestContext|report_test_context|createDiagnosticTest/.test(source)) {
    issues.push({ code: 'DA_TEST_DIAGNOSTIC_ADAPTER_MISSING', path, message: 'New tests must explicitly use a diagnostic adapter.' });
  }
  return issues;
}
function git(args) {
  return execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
}
function addedTestCode(diff) {
  return /^\+[^+].*\b(?:test|it)\s*(?:\.\w+)?\s*\(/m.test(diff)
    || /^\+[^+].*\bdef\s+test_/m.test(diff)
    || /^\+[^+].*\bclass\s+\w*Test\w*/m.test(diff)
    || /^\+[^+].*report_test_context|^\+[^+].*reportTestContext/m.test(diff);
}
export function inspectChangedTests(base, head) {
  const statusOutput = git(['diff', '--name-status', '-z', base + '...' + head]).split('\0').filter(Boolean);
  const entries = [];
  for (let index = 0; index < statusOutput.length;) {
    const status = statusOutput[index++];
    if (status.startsWith('R') || status.startsWith('C')) {
      index++;
      entries.push({ status, path: statusOutput[index++] });
    } else {
      entries.push({ status, path: statusOutput[index++] });
    }
  }
  const checked = [], findings = [];
  for (const entry of entries) {
    if (!isTestPath(entry.path)) continue;
    const diff = git(['diff', '--unified=0', base + '...' + head, '--', entry.path]);
    if (!addedTestCode(diff) && !entry.status.startsWith('A')) continue;
    let source;
    try {
      source = git(['show', head + ':' + entry.path]);
    } catch {
      findings.push({ code: 'DA_TEST_SOURCE_UNAVAILABLE', path: entry.path, message: 'Could not read test source from exact PR HEAD.' });
      continue;
    }
    checked.push(entry.path);
    findings.push(...validateTestSource(entry.path, source, diff));
  }
  return { checked, findings };
}
const [base, head] = process.argv.slice(2);
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (!base || !head || !/^[a-f0-9]{40}$/i.test(base) || !/^[a-f0-9]{40}$/i.test(head)) {
    process.stderr.write('Usage: node quality/testing/check-test-diagnostics.mjs <base-sha> <head-sha>\n');
    process.exit(2);
  }
  try {
    for (const sha of [base, head]) {
      try { git(['cat-file', '-e', sha + '^{commit}']); }
      catch { git(['fetch', '--no-tags', 'origin', sha]); }
    }
    const result = inspectChangedTests(base, head);
    appendRecord('TEST_DIAGNOSTIC_CONTRACT', {
      baseSha: base, headSha: head, checkedTestFiles: result.checked,
      checkedCount: result.checked.length, findings: result.findings,
      expected: { findings: 0 }, actual: { findings: result.findings.length },
      status: result.findings.length ? 'FAIL' : 'PASS'
    });
    process.stdout.write(JSON.stringify({
      schema: 'da-test-diagnostic-contract-v1',
      base, head, checked: result.checked, findings: result.findings
    }, null, 2) + '\n');
    if (result.findings.length) process.exitCode = 1;
  } catch (error) {
    appendRecord('TEST_DIAGNOSTIC_CONTRACT_ERROR', {
      baseSha: base, headSha: head, status: 'ERROR',
      error: { name: error.name, message: error.message, stack: error.stack }
    });
    process.stderr.write('Test diagnostic contract could not be verified: ' + error.message + '\n');
    process.exitCode = 1;
  }
}
