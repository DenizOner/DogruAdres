#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import diagnostics from './diagnostics.cjs';
const { appendRecord } = diagnostics;

const TEST_PATH = /(?:^|\/)(?:__tests__\/.*|tests?\/.*|[^/]*\.(?:test|spec)\.[cm]?[jt]sx?|test_[^/]+\.py|[^/]+_test\.py)$/i;
export function isTestPath(path) { return TEST_PATH.test(path); }

// Mask literals and comments while preserving offsets and line breaks.
// A documentation sample or fixture string can therefore never count as a
// real reportTestContext() call.
function regexCanStart(chars, index) {
  let previous = index - 1;
  while (previous >= 0 && /\s/.test(chars[previous])) previous--;
  if (previous < 0) return true;
  if ("=(:,[!&|?;{}>".includes(chars[previous])) return true;
  const prefix = chars.slice(Math.max(0, previous - 24), previous + 1).join('');
  return /\b(?:return|throw|case|delete|void|typeof|instanceof|in|of|yield|await)\s*$/.test(prefix);
}

function maskNonCode(source) {
  const chars = String(source).split('');
  let state = 'code', quote = '';
  for (let i = 0; i < chars.length; i++) {
    const c = chars[i], next = chars[i + 1];
    if (state === 'code') {
      if (c === '/' && next === '/') { chars[i] = chars[i + 1] = ' '; i++; state = 'line'; }
      else if (c === '/' && next === '*') { chars[i] = chars[i + 1] = ' '; i++; state = 'block'; }
      else if (c === '/' && regexCanStart(chars, i)) { chars[i] = ' '; state = 'regex'; }
      else if (c === '"' || c === "'" || c.charCodeAt(0) === 96) { quote = c; chars[i] = ' '; state = 'string'; }
    } else if (state === 'line') {
      if (c === '\n') state = 'code'; else chars[i] = ' ';
    } else if (state === 'block') {
      if (c === '*' && next === '/') { chars[i] = chars[i + 1] = ' '; i++; state = 'code'; }
      else if (c !== '\n') chars[i] = ' ';
    } else if (state === 'string') {
      if (c === '\\') {
        chars[i] = ' ';
        if (next !== undefined && next !== '\n') chars[++i] = ' ';
      } else if (c === quote) {
        chars[i] = ' '; state = 'code';
      } else if (c !== '\n') chars[i] = ' ';
    } else if (state === 'regex' || state === 'regex-class') {
      if (c === '\\') {
        chars[i] = ' ';
        if (next !== undefined && next !== '\n') chars[++i] = ' ';
      } else if (state === 'regex' && c === '[') {
        chars[i] = ' '; state = 'regex-class';
      } else if (state === 'regex-class' && c === ']') {
        chars[i] = ' '; state = 'regex';
      } else if (state === 'regex' && c === '/') {
        chars[i] = ' '; state = 'code';
      } else if (c !== '\n') {
        chars[i] = ' ';
      } else {
        state = 'code';
      }
    }
  }
  return chars.join('');
}

function findMatching(masked, openIndex, openChar, closeChar) {
  let depth = 0;
  for (let i = openIndex; i < masked.length; i++) {
    if (masked[i] === openChar) depth++;
    else if (masked[i] === closeChar) {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function findCallbackBody(masked, callOpen, callClose) {
  let depth = 0, callbackStart = -1;
  for (let i = callOpen + 1; i < callClose; i++) {
    const c = masked[i];
    if (c === '(' || c === '[' || c === '{') depth++;
    else if (c === ')' || c === ']' || c === '}') depth--;
    else if (c === ',' && depth === 0) { callbackStart = i + 1; break; }
  }
  if (callbackStart < 0) return null;
  const callbackText = masked.slice(callbackStart, callClose);
  const arrow = callbackText.indexOf('=>');
  let bodyOpen = -1;
  if (arrow >= 0) {
    const afterArrow = callbackStart + arrow + 2;
    for (let i = afterArrow; i < callClose; i++) {
      if (masked[i] === '{') { bodyOpen = i; break; }
      if (masked[i] === ',' || masked[i] === ';') break;
    }
  } else {
    const functionAt = callbackText.indexOf('function');
    if (functionAt >= 0) bodyOpen = masked.indexOf('{', callbackStart + functionAt);
  }
  if (bodyOpen < 0 || bodyOpen >= callClose) return null;
  const bodyClose = findMatching(masked, bodyOpen, '{', '}');
  return bodyClose < 0 ? null : { start: bodyOpen, end: bodyClose };
}

function addedLineNumbers(diff) {
  const lines = String(diff).split('\n');
  const added = new Set();
  let newLine = null;
  let sawHunk = false;

  for (const line of lines) {
    if (line.startsWith('@@')) {
      const match = /\+(\d+)(?:,(\d+))?/.exec(line);
      if (match) {
        newLine = Number(match[1]);
        sawHunk = true;
      }
      continue;
    }
    if (line.startsWith('+++') || line.startsWith('---')) continue;
    if (line.startsWith('+')) {
      if (newLine !== null) added.add(newLine++);
    } else if (line.startsWith(' ')) {
      if (newLine !== null) newLine++;
    }
  }

  // Unit tests call validateTestSource() with a synthetic all-added diff.
  // Support that form too, while real git diffs always use hunk line numbers.
  if (!sawHunk) {
    let lineNumber = 0;
    for (const line of lines) {
      if (line.startsWith('+') && !line.startsWith('+++')) added.add(++lineNumber);
      else if (!line.startsWith('-')) lineNumber++;
    }
  }
  return added;
}

function sourceLineAt(source, offset) {
  return String(source).slice(0, offset).split(/\r?\n/).length;
}

function splitTopLevelSegments(masked, start, end) {
  const segments = [];
  let segmentStart = start;
  let depth = 0;
  for (let index = start; index < end; index++) {
    const character = masked[index];
    if (character === '(' || character === '[' || character === '{') depth++;
    else if (character === ')' || character === ']' || character === '}') depth--;
    else if (character === ',' && depth === 0) {
      segments.push(masked.slice(segmentStart, index).trim());
      segmentStart = index + 1;
    }
  }
  if (segmentStart < end) segments.push(masked.slice(segmentStart, end).trim());
  return segments;
}

function objectLiteralKeys(masked, openIndex, closeIndex) {
  const keys = new Set();
  for (const segment of splitTopLevelSegments(masked, openIndex + 1, closeIndex)) {
    // A property must start the segment. This excludes an identifier used as
    // another property's value (for example actual: expected) from being
    // counted as a shorthand expected property.
    const property = segment.match(/^([A-Za-z_$][\w$]*)\s*(?::|$)/);
    if (property) keys.add(property[1]);
  }
  return keys;
}

function reportTestContextArgumentKeys(masked, bodyStart, bodyEnd) {
  const keys = new Set();
  const callPattern = /\breportTestContext\s*\(/g;
  callPattern.lastIndex = bodyStart;
  for (const match of masked.slice(0, bodyEnd).matchAll(callPattern)) {
    if (match.index < bodyStart) continue;
    const open = masked.indexOf('(', match.index);
    const close = findMatching(masked, open, '(', ')');
    if (close < 0 || close > bodyEnd) continue;
    const args = splitTopLevelSegments(masked, open + 1, close);
    const details = args[1];
    if (!details || details[0] !== '{') continue;
    const detailsOpen = open + 1 + masked.slice(open + 1, close).indexOf(details);
    const detailsClose = findMatching(masked, detailsOpen, '{', '}');
    if (detailsClose < 0 || detailsClose > close) continue;
    for (const key of objectLiteralKeys(masked, detailsOpen, detailsClose)) keys.add(key);
  }
  return keys;
}

function findDiagnosticContextHelpers(masked) {
  const helpers = new Set();
  const pattern = /\bfunction\s+([A-Za-z_$][\w$]*)\s*\(/g;
  for (const match of masked.matchAll(pattern)) {
    const name = match[1];
    const open = masked.indexOf('(', match.index);
    const close = findMatching(masked, open, '(', ')');
    if (close < 0) continue;
    const bodyOpen = masked.indexOf('{', close + 1);
    if (bodyOpen < 0) continue;
    const bodyClose = findMatching(masked, bodyOpen, '{', '}');
    if (bodyClose < 0) continue;

    const keys = reportTestContextArgumentKeys(masked, bodyOpen + 1, bodyClose);
    const completeContext = keys.has('initialState') &&
      keys.has('inputData') &&
      (keys.has('intermediateGateResults') || keys.has('gateResults')) &&
      keys.has('expected') &&
      keys.has('actual');
    if (completeContext) helpers.add(name);
  }
  return helpers;
}

export function extractJsTestBlocks(source) {
  const masked = maskNonCode(source);
  const contextHelpers = findDiagnosticContextHelpers(masked);
    const pattern = /(?<![\w$.])(?:(?:t|ctx|context|testContext)\.)?(?:test|it)(?:\.[A-Za-z_$][\w$]*)*\s*\(/g;
  const blocks = [];
  for (const match of masked.matchAll(pattern)) {
    const open = masked.indexOf('(', match.index);
    const close = findMatching(masked, open, '(', ')');
    if (close < 0) continue;
    // Object/class methods such as { test(name, callback) { ... } } are
    // helper declarations, not test registrations. Real test() API calls
    // close with a semicolon, comma, or enclosing expression, not a method body.
    let afterCall = close + 1;
    while (afterCall < masked.length && /\s/.test(masked[afterCall])) afterCall++;
    if (masked[afterCall] === '{') continue;
    const rawCall = source.slice(match.index, close + 1);
        const titleMatch = rawCall.match(/^\s*(?:(?:t|ctx|context|testContext)\.)?(?:test|it)(?:\.[A-Za-z_$][\w$]*)*\s*\(\s*(['"])(.*?)\1/s);
    const body = findCallbackBody(masked, open, close);
    const bodyText = body ? masked.slice(body.start, body.end) : '';
    const isParameterized = /\.(?:each|for)\s*\(/.test(masked.slice(match.index, open + 1));
    const helperName = [...bodyText.matchAll(/(?<![\w$.])([A-Za-z_$][\w$]*)\s*\(/g)]
      .map(call => call[1])
      .find(name => contextHelpers.has(name));
    const hasContextHelper = Boolean(helperName);
    blocks.push({
      title: titleMatch?.[2] ?? null,
      line: sourceLineAt(source, match.index),
      hasCallback: Boolean(body),
      isParameterized,
      hasContext: hasContextHelper || /\breportTestContext\s*\(/.test(bodyText),
      hasContextHelper: helperName ?? null,
      hasInitialState: hasContextHelper || /\binitialState\s*:/.test(bodyText),
      hasInputData: hasContextHelper || /\binputData\s*:/.test(bodyText),
      hasGateResults: hasContextHelper || /\b(?:intermediateGateResults|gateResults)\s*:/.test(bodyText),
      hasExpected: hasContextHelper || /\bexpected\s*:/.test(bodyText),
      hasActual: hasContextHelper || /\bactual\s*:/.test(bodyText)
    });
    // Continue through parent callbacks so nested t.test() calls are inventoried.
  }
  return blocks;
}

function isParameterizedRegistration(masked, sourceLine) {
  const pattern = /\b(?:test|it)\s*\.\s*(?:each|for)\s*\(/g;
  for (const match of masked.matchAll(pattern)) {
    if (sourceLineAt(masked, match.index) === sourceLine) return true;
  }
  return false;
}

function maskPythonNonCode(source) {
  const chars = String(source).split('');
  let state = 'code', quote = '', triple = false;
  for (let index = 0; index < chars.length; index++) {
    const character = chars[index], next = chars[index + 1], third = chars[index + 2];
    if (state === 'code') {
      if (character === '#') {
        chars[index] = ' ';
        state = 'comment';
      } else if (character === '"' || character === "'") {
        quote = character;
        triple = next === quote && third === quote;
        chars[index] = ' ';
        if (triple) {
          chars[index + 1] = chars[index + 2] = ' ';
          index += 2;
        }
        state = 'string';
      }
    } else if (state === 'comment') {
      if (character === '\n') state = 'code';
      else chars[index] = ' ';
    } else if (state === 'string') {
      if (character === '\\') {
        chars[index] = ' ';
        if (next !== undefined && next !== '\n') chars[++index] = ' ';
      } else if (character === quote && (!triple || (next === quote && third === quote))) {
        chars[index] = ' ';
        if (triple) {
          chars[index + 1] = chars[index + 2] = ' ';
          index += 2;
        }
        state = 'code';
        triple = false;
      } else if (character !== '\n') {
        chars[index] = ' ';
      }
    }
  }
  return chars.join('');
}

export function pythonMethods(source) {
  const originalLines = String(source).split(/\r?\n/);
  // Python test-looking definitions inside triple-quoted source fixtures or
  // comments are examples, not executable unittest methods.
  const maskedLines = maskPythonNonCode(source).split(/\r?\n/);
  const methods = [];
  for (let index = 0; index < maskedLines.length; index++) {
    const match = maskedLines[index].match(/^(\s*)def\s+(test_[A-Za-z0-9_]+)\s*\(/);
    if (!match) continue;
    const indent = match[1].length;
    let end = index + 1;
    while (end < maskedLines.length) {
      const line = maskedLines[end];
      if (line.trim() && line.match(/^\s*/)[0].length <= indent) break;
      end++;
    }
    const body = maskedLines.slice(index, end).join('\n');
    methods.push({
      name: match[2],
      line: index + 1,
      sourceLine: originalLines[index],
      hasContext: /report_test_context\s*\(/.test(body),
      hasInitialState: /initial_state\s*=/.test(body),
      hasInputData: /input_data\s*=/.test(body),
      hasGateResults: /gate_results\s*=/.test(body),
      hasExpected: /expected\s*=/.test(body),
      hasActual: /actual\s*=/.test(body)
    });
  }
  return methods;
}

function addedPythonMethods(diff, source = null) {
  if (typeof source === 'string') {
    const addedLines = addedLineNumbers(diff);
    return pythonMethods(source)
      .filter(method => addedLines.has(method.line))
      .map(method => method.name);
  }
  return String(diff).split('\n')
    .filter(line => line.startsWith('+') && !line.startsWith('+++'))
    .map(line => line.slice(1).match(/^\s*def\s+(test_[A-Za-z0-9_]+)\s*\(/)?.[1])
    .filter(Boolean);
}

function readModuleLiteral(source, offset) {
  let index = offset;
  while (index < source.length && /\s/.test(source[index])) index++;
  const quote = source[index];
  if (quote !== '"' && quote !== "'") return null;
  let value = '';
  for (index++; index < source.length; index++) {
    const character = source[index];
    if (character === '\\') {
      index++;
      if (index >= source.length) return null;
      value += source[index];
    } else if (character === quote) {
      return { value, end: index + 1 };
    } else {
      value += character;
    }
  }
  return null;
}

function findImportFromKeyword(masked, start) {
  let braces = 0, brackets = 0, parentheses = 0;
  const limit = Math.min(masked.length, start + 500);
  for (let index = start; index < limit; index++) {
    const character = masked[index];
    if (character === '{') braces++;
    else if (character === '}') braces = Math.max(0, braces - 1);
    else if (character === '[') brackets++;
    else if (character === ']') brackets = Math.max(0, brackets - 1);
    else if (character === '(') parentheses++;
    else if (character === ')') parentheses = Math.max(0, parentheses - 1);
    else if (character === ';' && braces === 0 && brackets === 0 && parentheses === 0) break;
    if (braces === 0 && brackets === 0 && parentheses === 0 &&
        masked.startsWith('from', index) &&
        !/[\w$]/.test(masked[index - 1] || '') &&
        !/[\w$]/.test(masked[index + 4] || '')) return index + 4;
  }
  return -1;
}

function executableModuleSpecifiers(source) {
  const original = String(source);
  const masked = maskNonCode(original);
  const modules = [];
  for (const match of masked.matchAll(/\bimport\s*(?!\()/g)) {
    let cursor = match.index + match[0].length;
    while (cursor < original.length && /\s/.test(original[cursor])) cursor++;
    let literal = readModuleLiteral(original, cursor);
    if (!literal) {
      const fromEnd = findImportFromKeyword(masked, cursor);
      if (fromEnd < 0) continue;
      literal = readModuleLiteral(original, fromEnd);
    }
    if (literal?.value && !modules.includes(literal.value)) modules.push(literal.value);
  }
  for (const match of masked.matchAll(/\brequire\s*\(/g)) {
    const literal = readModuleLiteral(original, match.index + match[0].length);
    if (literal?.value && !modules.includes(literal.value)) modules.push(literal.value);
  }
  return modules;
}

function hasExecutableDefaultImport(source, moduleName) {
  const original = String(source);
  const masked = maskNonCode(original);
  const pattern = /\bimport\s+([A-Za-z_$][\w$]*)[\s\S]{0,400}?\bfrom\b/g;
  for (const match of masked.matchAll(pattern)) {
    const literal = readModuleLiteral(original, match.index + match[0].length);
    if (literal?.value === moduleName) return true;
  }
  return false;
}

export function validateTestSource(path, source, diff = null) {
  const effectiveDiff = diff ?? String(source).split('\n').map(line => '+' + line).join('\n');
  const issues = [];
  const isPython = /\.py$/i.test(path);
  const addedCases = isPython ? addedPythonMethods(effectiveDiff, source) : [];

  if (isPython) {
    const methods = pythonMethods(source);
    for (const name of addedCases) {
      const method = methods.find(item => item.name === name);
      if (!method || !method.hasContext || !method.hasInitialState || !method.hasInputData || !method.hasGateResults || !method.hasExpected || !method.hasActual) {
        issues.push({
          code: 'DA_TEST_CONTEXT_MISSING', path, testName: name,
          message: 'Every new Python unittest method must declare report_test_context(self, initial_state, input_data, gate_results, expected and actual) inside that method.'
        });
      }
    }
    if (addedCases.length && (!/report_test_context/.test(source) || !/diagnostic_unittest_main|DiagnosticTextTestRunner/.test(source))) {
      issues.push({
        code: 'DA_TEST_DIAGNOSTIC_ADAPTER_MISSING', path,
        message: 'Python tests must use report_test_context() and the shared DiagnosticTextTestRunner.'
      });
    }
    return issues;
  }

  const maskedSource = maskNonCode(source);
  const blocks = extractJsTestBlocks(source);
  const addedLines = addedLineNumbers(effectiveDiff);
  const addedBlocks = blocks.filter(block => addedLines.has(block.line));
  const hasAddedCases = addedBlocks.length > 0;
  // createDiagnosticTest() emits a context record for every callback; paired
  // createDiagnosticAssert() emits expected/actual GATE_RESULT records for
  // assertions. This explicit adapter contract is sufficient where legacy
  // suites have many individual cases (for example review-gate.test.mjs).
  const hasAutomaticTestAndAssertionDiagnostics =
    /\bcreateDiagnosticTest\s*\(/.test(maskedSource) && /\bcreateDiagnosticAssert\s*\(/.test(maskedSource);

  for (const block of addedBlocks) {
    if (block.isParameterized) {
      issues.push({
        code: 'DA_TEST_PARAMETERIZED_CONTEXT_UNVERIFIED',
        path,
        testName: block.title,
        line: block.line,
        message: 'New test.each()/it.each() or test.for()/it.for() registrations are not accepted until every generated scenario has a separately verifiable diagnostic context. Register one explicit test() case per scenario.'
      });
      continue;
    }

    if (!block.title || !block.hasCallback) {
      issues.push({
        code: 'DA_TEST_DECLARATION_UNVERIFIABLE',
        path,
        line: block.line,
        message: 'Every new JavaScript test must have a literal title and an inline callback so the contract can verify its diagnostic context.'
      });
      continue;
    }

    if (!hasAutomaticTestAndAssertionDiagnostics && (!block.hasContext || !block.hasInitialState || !block.hasInputData || !block.hasGateResults || !block.hasExpected || !block.hasActual)) {
      issues.push({
        code: 'DA_TEST_CONTEXT_MISSING',
        path,
        testName: block.title,
        line: block.line,
        message: 'Every new JavaScript test callback must declare initialState, inputData, gateResults/intermediateGateResults, expected and actual inside its own reportTestContext(t, ...).'
      });
    }
  }

  const apiJest = path.startsWith('packages/api/src/');
  const modules = executableModuleSpecifiers(source);
  const usesVitest = modules.includes('vitest') || modules.some(value => /(?:^|\/)vitest-test\.mjs$/i.test(value));
  const usesBun = modules.includes('bun:test') || modules.some(value => /(?:^|\/)bun-test\.mjs$/i.test(value)) || /\.bun\.test\./i.test(path);
  const usesNode = modules.includes('node:test');
  const usesSharedVitestAdapter = modules.some(value => /(?:^|\/)vitest-test\.mjs$/i.test(value));
  const usesSharedBunAdapter = modules.some(value => /(?:^|\/)bun-test\.mjs$/i.test(value));
  const usesSharedNodeAdapter = modules.some(value => /(?:^|\/)node-test\.mjs$/i.test(value)) || /\bcreateDiagnosticTest\s*\(/.test(maskedSource);
  const nodeTest = usesNode || usesSharedNodeAdapter || /(?:quality\/|packages\/api\/integration-tests\/|packages\/api\/scripts\/)/.test(path);
  if (hasAddedCases) {
    // Resolve the framework once, then validate exactly that framework's
    // adapter. A satisfied adapter must not fall through into the Node branch
    // just because its file also lives below quality/.
    if (apiJest) {
      // Jest lifecycle and matchers are globally instrumented by the API
      // Jest setup/reporter configured in packages/api/jest.config.js.
    } else if (usesVitest) {
      if (!usesSharedVitestAdapter) {
        issues.push({ code: 'DA_TEST_DIAGNOSTIC_ADAPTER_MISSING', path, message: 'New Vitest tests must use quality/testing/vitest-test.mjs.' });
      }
    } else if (usesBun) {
      if (!usesSharedBunAdapter) {
        issues.push({ code: 'DA_TEST_DIAGNOSTIC_ADAPTER_MISSING', path, message: 'New Bun tests must use quality/testing/bun-test.mjs.' });
      }
    } else if (nodeTest) {
      if (!usesSharedNodeAdapter) {
        issues.push({ code: 'DA_TEST_DIAGNOSTIC_ADAPTER_MISSING', path, message: 'New Node tests must use the shared testing/node-test.mjs adapter.' });
      }
    } else {
      issues.push({ code: 'DA_TEST_DIAGNOSTIC_ADAPTER_MISSING', path, message: 'New tests must use a framework-specific diagnostics adapter.' });
    }
  }
  return issues;
}

function git(args) {
  return execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
}
function addedTestCode(diff) {
  return /^\+[^+].*(?<![\w$.])(?:(?:t|ctx|context|testContext)\.)?(?:test|it)(?:\.[A-Za-z_$][\w$]*)*\s*\(/m.test(String(diff)) ||
    addedPythonMethods(diff).length > 0 ||
    /^\+[^+].*\bclass\s+\w*Test\w*/m.test(diff);
}
export function inspectChangedTests(base, head) {
  const raw = git(['diff', '--name-status', '-z', base + '...' + head]).split('\0').filter(Boolean);
  const entries = [];
  for (let index = 0; index < raw.length;) {
    const status = raw[index++];
    if (status.startsWith('R') || status.startsWith('C')) { index++; entries.push({ status, path: raw[index++] }); }
    else entries.push({ status, path: raw[index++] });
  }
  const checked = [], findings = [];
  for (const entry of entries) {
    if (!isTestPath(entry.path)) continue;
    const diff = git(['diff', '--unified=0', base + '...' + head, '--', entry.path]);
    if (!addedTestCode(diff) && !entry.status.startsWith('A')) continue;
    let source;
    try { source = git(['show', head + ':' + entry.path]); }
    catch {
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
