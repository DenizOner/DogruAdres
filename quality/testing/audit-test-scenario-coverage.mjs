#!/usr/bin/env node
/**
 * Build a repository-wide scenario-context inventory for every tracked test file.
 *
 * This is deliberately an audit, not a test runner: it reads the exact base/head
 * trees and labels the context source used by each framework. It does not claim
 * that a file has been executed merely because it has an adapter.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import diagnostics from './diagnostics.cjs';
const { appendRecord, sourceScenarioContext, sourceFileScenarioContext } = diagnostics;
import { extractJsTestBlocks, pythonMethods, isTestPath } from './check-test-diagnostics.mjs';
import scenarioTransformer from './scenario-context-transform.cjs';
import nodeImportRewriter from './node-import-rewriter.cjs';
const { instrumentTestSource, maskNonCode, findHookCalls } = scenarioTransformer;
const { rewriteDefaultNodeTestImports } = nodeImportRewriter;

const TEST_FILE = /(?:^|\/)(?:__tests__\/.*|tests?\/.*|[^/]*\.(?:test|spec)\.[cm]?[jt]sx?|test_[^/]+\.py|[^/]+_test\.py)$/i;

function git(args) {
  return execFileSync('git', args, {
    encoding: 'utf8',
    maxBuffer: 32 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe']
  });
}


function pythonSourceContexts(source) {
  const script = fileURLToPath(new URL('./python_source_context.py', import.meta.url));
  const output = execFileSync(process.env.PYTHON || 'python3', [script], {
    input: source,
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
    stdio: ['pipe', 'pipe', 'pipe']
  });
  return JSON.parse(output);
}

function trackedTestPaths(sha) {
  return git(['ls-tree', '-r', '--name-only', sha])
    .split(/\r?\n/)
    .filter(path => path && TEST_FILE.test(path) && isTestPath(path))
    .sort();
}

function changedPathSet(base, head) {
  return new Set(git(['diff', '--name-only', '-z', base + '...' + head])
    .split('\0').filter(Boolean));
}

function sourceAt(sha, path) {
  return git(['show', sha + ':' + path]);
}

function classifyPython(path, source, methods) {
  if (!methods.length) return { adapter: 'unknown-python-test-shape', grade: 'UNVERIFIED' };
  const sharedRunner = /unittest_diagnostics|DiagnosticTextTestRunner|diagnostic_unittest_main/.test(source);
  if (sharedRunner) return { adapter: 'python-unittest-shared-runner', grade: 'FULL_AUTO' };
  // All Python suites in CI are discovered through unittest-runner.py, which
  // uses DiagnosticTextTestRunner and instruments TestCase assertions.
  if (/\b(?:unittest\.)?TestCase\b/.test(source)) {
    return { adapter: 'python-unittest-discovery-runner-and-assertion-adapter', grade: 'FULL_AUTO' };
  }
  if (/pytest|\bdef\s+test_[A-Za-z0-9_]+\s*\(/.test(source)) {
    return { adapter: 'pytest-without-confirmed-diagnostics-plugin', grade: 'UNVERIFIED' };
  }
  return { adapter: 'unclassified-python-tests', grade: 'UNVERIFIED' };
}


// Resolve module specifiers from executable import/require syntax, excluding string/comment fixtures.
export function readModuleLiteral(source, offset) {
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

export function executableModuleSpecifiers(source) {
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

export function hasExecutableDefaultImport(source, moduleName) {
  // Use the exact source rewriter installed by node-preload.mjs. Audit and
  // runtime classification therefore cannot disagree on import syntax.
  if (moduleName !== 'node:test') return false;
  return rewriteDefaultNodeTestImports(String(source), maskNonCode).rewrittenImports > 0;
}

export function classifyJavaScript(path, source, blocks) {
  const modules = executableModuleSpecifiers(source);
  const sourceCode = maskNonCode(source);
  if (modules.some(value => /(?:^|\/)vitest-test\.mjs$/i.test(value))) return { adapter: 'vitest-shared-test-and-matcher-adapters', grade: 'FULL_AUTO' };
  if (modules.some(value => /(?:^|\/)bun-test\.mjs$/i.test(value))) return { adapter: 'bun-shared-test-and-matcher-adapters', grade: 'FULL_AUTO' };
  if (modules.some(value => /(?:^|\/)node-test\.mjs$/i.test(value)) || /\bcreateDiagnosticTest\s*\(/.test(sourceCode)) {
    return { adapter: 'node-shared-test-adapter', grade: 'FULL_AUTO' };
  }
  if (path.startsWith('packages/api/src/') || path.startsWith('packages/api/integration-tests/http/')) return { adapter: 'jest-global-setup-reporter-and-matcher-adapter', grade: 'FULL_AUTO' };
  if (modules.includes('node:test')) return {
    adapter: hasExecutableDefaultImport(source, 'node:test')
      ? 'node-preload-default-import-rewrite-and-assertion-adapter'
      : 'node-preload-test-and-assertion-adapter',
    grade: 'FULL_AUTO'
  };
  if (modules.includes('bun:test')) return { adapter: 'bun-preload-runtime-plugin-and-per-test-matcher-adapter', grade: 'FULL_AUTO' };
  if (modules.includes('vitest')) return { adapter: 'vitest-native-import-without-shared-adapter', grade: 'UNVERIFIED' };
  if (path.startsWith('quality/ast-grep/tests/') && /\.ya?ml$/i.test(path)) return { adapter: 'ast-grep-yaml-fixture-runner', grade: 'FULL_AUTO' };
  if (path === 'quality/security/semgrep-rules.test.tsx') return { adapter: 'semgrep-positive-negative-fixture-runner', grade: 'FULL_AUTO' };
  if ((path.startsWith('packages/api/integration-tests/postgres/') && (/\.pg16\.test\.ts$/i.test(path) || path.endsWith('/vehicle-browser-axe.test.ts'))) &&
      modules.some(value => /^node:assert(?:\/|$)/.test(value) || value === 'assert')) {
    return { adapter: 'bun-standalone-script-context-and-assertion-gates', grade: 'FULL_AUTO' };
  }
  if (path === 'packages/api/integration-tests/session-vertical/audit-timeline.integration.test.ts' &&
      /\bdescribe\s*\(/.test(sourceCode) && /\bit\s*\(/.test(sourceCode)) return { adapter: 'jest-global-setup-reporter-and-matcher-adapter', grade: 'FULL_AUTO' };
  if (/\b(?:describe|test|it)\s*\(/.test(sourceCode) && /\bjest\b/.test(sourceCode)) return { adapter: 'jest-shape-without-confirmed-global-config', grade: 'PARTIAL' };
  if (blocks.length) return { adapter: 'test-registration-without-confirmed-adapter', grade: 'UNVERIFIED' };
  return { adapter: 'unclassified-test-file', grade: 'UNVERIFIED' };
}

/**
 * Preview the exact source transform used by Node, Bun and API Jest.
 *
 * This is a static transformability check, not proof that a test ran. Runtime
 * execution is evidenced separately by TEST_SOURCE_TRANSFORM / testcase JSONL.
 */

export function countDeclaredSetupHookCalls(maskedSource) {
      const pattern = /(?<![\w$.])(?:(?:t|ctx|context|testContext)\.)?(?:beforeEach|beforeAll)\s*\(/g;
  let count = 0;
  for (const match of String(maskedSource).matchAll(pattern)) {
    const open = match.index + match[0].lastIndexOf('(');
    let depth = 0;
    let close = -1;
    for (let index = open; index < maskedSource.length; index++) {
      const char = maskedSource[index];
      if (char === '(') depth++;
      else if (char === ')' && --depth === 0) { close = index; break; }
    }
    if (close < 0) { count++; continue; }
    let next = close + 1;
    while (next < maskedSource.length && /\s/.test(maskedSource[next])) next++;
    // Object/class method declarations have the same name/parameter shape as
    // hook calls but are definitions, not registrations: beforeEach(cb) { ... }.
    if (maskedSource[next] === '{') continue;
    const tail = maskedSource.slice(next, Math.min(maskedSource.length, next + 120));
    if (/^:\s*[\w$.[\]<>|&?, ]+\s*\{/.test(tail)) continue;
    count++;
  }
  return count;
}

export function assessSourceTransformPreview(path, source, registrationCount, classification, adapterContracts = {}) {
  const adapter = String(classification?.adapter || '');
  const standaloneScript = adapter === 'bun-standalone-script-context-and-assertion-gates';
  const count = Math.max(0, Number(registrationCount) || 0) || (standaloneScript ? 1 : 0);
  const modules = executableModuleSpecifiers(source);
  const usesVitest = adapter.includes('vitest') || modules.includes('vitest') || modules.some(value => /(?:^|\/)vitest-test\.mjs$/i.test(value));
  const apiJestPath = path.startsWith('packages/api/');
  const jestExtensionSupported = /\.[jt]s$/i.test(path);
  const pipelineAvailable = !usesVitest && (
    (standaloneScript && adapterContracts.standaloneFixtureCapture === true) ||
    adapter.startsWith('node-shared') ||
    adapter.startsWith('node-preload') ||
    adapter.startsWith('bun-shared') ||
    adapter.startsWith('bun-preload') ||
    (adapter.includes('jest-global') && apiJestPath && jestExtensionSupported)
  );

  // Count all setup registrations from masked executable source, then compare
  // them with hooks for which the transformer can actually find an inline body.
  const masked = maskNonCode(source);
  const declaredSetupHooks = countDeclaredSetupHookCalls(masked);
  const detectedHookCalls = findHookCalls(masked, source);
  const detectedLifecycleHooks = detectedHookCalls.length;
  const detectedSetupHooks = detectedHookCalls.filter(hook =>
    /(?:^|\.)before(?:Each|All)(?:\.|$)/.test(String(hook.name || ''))
  ).length;

  let preview = { changed: false, callbacks: 0, hookCaptures: 0, localCaptures: 0, scriptFixtureCaptures: 0 };
  let transformError = null;
  if (count > 0) {
    try {
      preview = instrumentTestSource(source, path, { standaloneScript });
    } catch (error) {
      transformError = String(error?.message || error).slice(0, 600);
    }
  }
  const previewCallbacks = Math.min(count, Math.max(0, Number(preview.callbacks) || 0));
  const scriptFixturePreviewCovered = standaloneScript &&
    pipelineAvailable && preview.changed && Number(preview.scriptFixtureCaptures || 0) > 0;
  const coveredCallbacks = standaloneScript
    ? (scriptFixturePreviewCovered ? 1 : 0)
    : (pipelineAvailable ? previewCallbacks : 0);
  const unresolvedCallbacks = Math.max(0, count - coveredCallbacks,
    standaloneScript ? (scriptFixturePreviewCovered ? 0 : 1) :
      (count > 0 ? Math.abs(Number(preview.callbacks || 0) - count) : 0));

  // Each detected beforeEach/beforeAll receives at least one fixture snapshot
  // insertion. An unrecognized alias/reference is intentionally left unresolved.
  const runtimeHookCount = Math.max(0, Number(preview.hooks) || 0);
  const hookCapturePoints = pipelineAvailable && detectedLifecycleHooks === runtimeHookCount
    ? Math.min(detectedSetupHooks, Math.max(0, Number(preview.hookCaptures) || 0))
    : 0;
  const unresolvedSetupHooks = Math.max(
    0,
    declaredSetupHooks - hookCapturePoints,
    Math.abs(declaredSetupHooks - detectedSetupHooks),
    Math.abs(detectedLifecycleHooks - runtimeHookCount)
  );
  const callbackPreviewComplete = standaloneScript
    ? scriptFixturePreviewCovered && unresolvedCallbacks === 0
    : unresolvedCallbacks === 0 &&
      (count === 0 || (pipelineAvailable && preview.callbacks === count && preview.changed));
  const setupHookPreviewComplete = unresolvedSetupHooks === 0;
  const reasons = [];
  if (usesVitest) reasons.push('VITEST_SOURCE_TRANSFORM_NOT_CONFIGURED');
  else if (count > 0 && !pipelineAvailable) reasons.push(
    standaloneScript ? 'STANDALONE_SCRIPT_RUNTIME_FIXTURE_CAPTURE_NOT_CONFIRMED' : 'RUNTIME_TRANSFORM_PIPELINE_NOT_CONFIRMED'
  );
  if (transformError) reasons.push('SOURCE_TRANSFORM_ERROR: ' + transformError);
  if (standaloneScript && Number(preview.scriptFixtureCaptures || 0) === 0) {
    reasons.push('STANDALONE_SCRIPT_FIXTURE_CAPTURE_INSERTION_MISSING');
  } else if (!standaloneScript && count > 0 && preview.callbacks !== count) {
    reasons.push('TEST_CALLBACK_TRANSFORM_COUNT_MISMATCH');
  }
  if (declaredSetupHooks !== detectedSetupHooks) reasons.push('SETUP_HOOK_CALLBACK_NOT_INLINE_OR_UNSUPPORTED');
  if (declaredSetupHooks > hookCapturePoints) reasons.push('SETUP_HOOK_CAPTURE_INSERTION_MISSING');

  const status = count === 0 && declaredSetupHooks === 0
    ? 'NOT_APPLICABLE'
    : callbackPreviewComplete && setupHookPreviewComplete
      ? 'PREVIEW_COMPLETE'
      : pipelineAvailable ? 'PREVIEW_PARTIAL' : 'UNSUPPORTED';
  return {
    sourceTransformPreviewStatus: status,
    sourceTransformPipelineAvailable: pipelineAvailable,
    sourceTransformPreviewCases: count,
    sourceTransformPreviewCoveredCases: coveredCallbacks,
    sourceTransformPreviewUnresolvedCases: unresolvedCallbacks,
    sourceTransformPreviewCoveragePercent: count
      ? Number((coveredCallbacks / count * 100).toFixed(1))
      : 100,
    setupHookTransformPreviewCases: declaredSetupHooks,
    setupHookTransformPreviewDetectedCases: detectedSetupHooks,
    setupHookTransformPreviewCapturedCases: hookCapturePoints,
    setupHookTransformPreviewUnresolvedCases: unresolvedSetupHooks,
    setupHookTransformPreviewCoveragePercent: declaredSetupHooks
      ? Number((hookCapturePoints / declaredSetupHooks * 100).toFixed(1))
      : 100,
    plannedLocalBindingCapturePoints: Math.max(0, Number(preview.localCaptures) || 0),
    plannedHookBindingCapturePoints: Math.max(0, Number(preview.hookCaptures) || 0),
    plannedScriptFixtureCapturePoints: Math.max(0, Number(preview.scriptFixtureCaptures) || 0),
    sourceTransformPreviewReasons: reasons
  };
}

export function detectScenarioReportAdapterContractsFromSources({
  javascript,
  python,
  runner,
  bunPreload,
  bunLoader,
  diagnosticCollector
}) {
  const javascriptTerminalReport = javascript.includes('function buildScenarioReport(') &&
    javascript.includes("appendRecord('TEST_SCENARIO_REPORT'") &&
    javascript.includes("event==='RUN_FINISH'");
  const pythonTerminalReport = python.includes('def _build_scenario_report(') &&
    python.includes('_append("TEST_SCENARIO_REPORT"');
  const standaloneTerminalReport = javascriptTerminalReport &&
    runner.includes('DA_TEST_CASE_ID') &&
    runner.includes("d.appendRecord('RUN_FINISH'");
  const javascriptExplicitContext = javascript.includes('reportAutomaticTestContext(testName,{') &&
    javascript.includes("captureSource:'shared-js-adapter-explicit-declaration'") &&
    javascript.includes("declarationMode:'ADAPTER_GENERATED_EXPLICIT'");
  const pythonExplicitContext = python.includes('captureSource": "shared-unittest-adapter-explicit-declaration"') &&
    python.includes('"declarationMode": "ADAPTER_GENERATED_EXPLICIT"') &&
    python.includes('report_test_context(');
  const standaloneExplicitContext = runner.includes('d.reportTestContext(scenarioContext,{') &&
    runner.includes('"declarationMode":"ADAPTER_GENERATED_EXPLICIT"');
  // Runtime aggregation lives in diagnostic-collector.mjs rather than runner.mjs.
  // Validate the real data path across loader -> diagnostics -> collector -> runner.
  const standaloneFixtureCapture = bunPreload.includes("standaloneScript: process.env.DA_TEST_RUNNER === 'bun:script'") &&
    bunLoader.includes('scriptFixtureCapturePoints') &&
    javascript.includes("phase==='SCRIPT_FIXTURE_DECLARATION'") &&
    diagnosticCollector.includes("record.phase === 'SCRIPT_FIXTURE_DECLARATION'") &&
    runner.includes("collectDiagnosticEvidence") &&
    runner.includes('RUN_FIXTURE_CAPTURE_FAIL');
  return {
    javascript: javascriptTerminalReport,
    python: pythonTerminalReport,
    standalone: standaloneTerminalReport,
    javascriptExplicitContext,
    pythonExplicitContext,
    standaloneExplicitContext,
    standaloneFixtureCapture
  };
}

function detectScenarioReportAdapterContracts(head) {
  return detectScenarioReportAdapterContractsFromSources({
    javascript:sourceAt(head, 'quality/testing/diagnostics.cjs'),
    python:sourceAt(head, 'quality/testing/unittest_diagnostics.py'),
    runner:sourceAt(head, 'quality/testing/runner.mjs'),
    bunPreload:sourceAt(head, 'quality/testing/bun-preload.mjs'),
    bunLoader:sourceAt(head, 'quality/testing/bun-plugin-loader.mjs'),
    diagnosticCollector:sourceAt(head, 'quality/testing/diagnostic-collector.mjs')
  });
}

function auditFile(head, path, changed, adapterContracts) {
  let source;
  try {
    source = sourceAt(head, path);
  } catch (error) {
    return {
      path, changedInPr: changed, grade: 'UNVERIFIED',
      adapter: 'source-unavailable',
      error: { name: error.name, message: String(error.message).slice(0, 1000) }
    };
  }

  const explicitContexts = (source.match(/\breportTestContext\s*\(/g) || []).length +
    (source.match(/\breport_test_context\s*\(/g) || []).length;
  const parameterizedRegistrations = (source.match(/\b(?:test|it)\s*\.\s*(?:each|for)\s*\(/g) || []).length;

  if (/\.py$/i.test(path)) {
    // The AST parser is authoritative for executable unittest methods.
    // A line/regex scan also finds "def test_*" text inside triple-quoted
    // source fixtures, which are not executable test registrations.
    const scannedMethods = pythonMethods(source);
    let parsed = { status: 'unavailable', methods: [], reason: 'Python AST inventory did not run.' };
    try {
      parsed = pythonSourceContexts(source);
    } catch (error) {
      parsed = { status: 'runner-error', methods: [], reason: String(error.message || error).slice(0, 800) };
    }
    const astMethods = Array.isArray(parsed.methods) ? parsed.methods : [];
    const methods = parsed.status === 'available'
      ? astMethods.map(astMethod => {
          const scanned = scannedMethods.find(method =>
            method.name === astMethod.name && method.line === astMethod.line
          );
          return {
            ...(scanned || {}),
            name: astMethod.name,
            line: astMethod.line,
            hasAstIdentity: Boolean(astMethod.className || astMethod.name)
          };
        })
      : scannedMethods;
    const classification = classifyPython(path, source, methods);
    const scenarioReportAdapter = adapterContracts.python ? 'python-unittest-terminal-report' : 'missing-python-terminal-report-adapter';
    const completeScenarioReportCases = classification.grade === 'FULL_AUTO' && adapterContracts.python ? methods.length : 0;
    const contexts = methods.map(method =>
      astMethods.find(item => item.name === method.name && item.line === method.line) || null
    );
    const inventoryStatuses = new Set([
      'DECLARATIONS_FOUND',
      'NO_LOCAL_DECLARATIONS_IN_RESOLVED_SCOPES'
    ]);
    const sourceFixtureInventoryCases = contexts.filter(context =>
      context && inventoryStatuses.has(context.fixtureDeclarationInventory?.status)
    ).length;
    const sourceFixtureDeclarationCases = contexts.filter(context =>
      (context?.fixtureDeclarations?.length || 0) > 0
    ).length;
    const sourceLiteralFixtureEvidenceCases = contexts.filter(context =>
      (context?.fixtureStateCapture?.literalFixtureValueCount || 0) > 0
    ).length;
    const safeLiteralInputEvidenceCases = contexts.filter(context =>
      (context?.safeLiteralInputValueCount || 0) > 0
    ).length;
    const safeLiteralInputValueCount = contexts.reduce((sum, context) =>
      sum + (context?.safeLiteralInputValueCount || 0), 0);
    const safeLiteralInputMissingCases = contexts.map((context, index) => ({
      name: methods[index]?.name || null,
      line: methods[index]?.line || null,
      className: context?.className || null,
      inventoryStatus: context?.fixtureDeclarationInventory?.status || 'UNRESOLVED',
      fixtureBindings: (context?.fixtureDeclarations || []).map(item => ({
        name: item.name, scope: item.scope, declarationKind: item.declarationKind,
        kind: item.kind || null
      })).slice(0, 40),
      callNames: (context?.callInputEvidence || []).map(item => item.callee).slice(0, 40),
      parameterizedInputCount: context?.parameterizedInputValueCount || 0
    })).filter((item, index) => !(contexts[index]?.safeLiteralInputValueCount > 0));
    const safeLiteralInputScannedCases = contexts.filter(context =>
      context?.sourceMapping?.matched === true &&
      context?.fixtureDeclarationInventory?.status &&
      ['DECLARATIONS_FOUND', 'NO_LOCAL_DECLARATIONS_IN_RESOLVED_SCOPES'].includes(context.fixtureDeclarationInventory.status)
    ).length;
    const sourceSetupHookFixtureCases = contexts.filter(context =>
      (context?.setupHookFixtureDeclarations?.length || 0) > 0
    ).length;
    const sourceFixtureDeclarationCount = contexts.reduce((sum, context) =>
      sum + (context?.fixtureStateCapture?.fixtureDeclarationCount || 0), 0
    );
    const sourceLiteralFixtureValueCount = contexts.reduce((sum, context) =>
      sum + (context?.fixtureStateCapture?.literalFixtureValueCount || 0), 0
    );
    const sourceContextMatchedCases = contexts.filter(context =>
      context?.sourceMapping?.matched === true &&
      inventoryStatuses.has(context.fixtureDeclarationInventory?.status)
    ).length;
    const sourceContextUnavailableCases = methods.length - sourceContextMatchedCases;
    const sourceContextSupportedCases = sourceContextMatchedCases;
    const declaredInitialStateCases = methods.filter(method => method.hasInitialState).length;
    const sourceExplicitScenarioContexts = methods.filter(method => method.hasContext).length;
    const sourceDeclaredCompleteContextCases = methods.filter(method =>
      method.hasContext && method.hasInitialState && method.hasInputData &&
      method.hasGateResults && method.hasExpected && method.hasActual
    ).length;
    const explicitContextAdapterAvailable = classification.grade === 'FULL_AUTO' && adapterContracts.pythonExplicitContext;
    const adapterDeclaredContextCases = explicitContextAdapterAvailable ? methods.length : 0;
    const explicitScenarioContexts = explicitContextAdapterAvailable ? methods.length : sourceExplicitScenarioContexts;
    const completeDeclaredContextCases = explicitContextAdapterAvailable ? methods.length : sourceDeclaredCompleteContextCases;
    const automaticStructuredContextCases = classification.grade === 'FULL_AUTO' ? methods.length : 0;
    // DiagnosticTextTestResult captures TestCase attributes after setUp and
    // before the test method. A source AST fixture inventory is not itself the
    // evidence; the shared runner's installed runtime hook is.
    const fixtureStateCaptureCases = classification.grade === 'FULL_AUTO' && adapterContracts.python ? methods.length : declaredInitialStateCases;
    const sourceTestBodyEvidenceCases = sourceFixtureInventoryCases;
    const inventoryStatusCounts = {
      declarationsFound: contexts.filter(context => context?.fixtureDeclarationInventory?.status === 'DECLARATIONS_FOUND').length,
      noLocalDeclarations: contexts.filter(context => context?.fixtureDeclarationInventory?.status === 'NO_LOCAL_DECLARATIONS_IN_RESOLVED_SCOPES').length,
      unresolved: methods.length - sourceFixtureInventoryCases
    };
    return {
      path, changedInPr: changed, ...classification,
      testCaseRegistrations: methods.length,
      explicitScenarioContexts,
      completeDeclaredContextCases,
      sourceExplicitScenarioContexts,
      sourceDeclaredCompleteContextCases,
      adapterDeclaredContextCases,
      automaticStructuredContextCases,
      fixtureStateCaptureCases,
      declaredInitialStateCases,
      missingDeclaredContexts: explicitContextAdapterAvailable ? [] : methods.filter(method => !method.hasContext).map(method => method.name),
      missingSourceDeclaredContexts: methods.filter(method => !method.hasContext).map(method => method.name),
      parameterizedRegistrations: 0,
      explicitContextCalls: explicitContexts,
      scenarioContextStrategy: 'python-ast-module-class-setUp-test-method-and-live-TestCase-snapshot',
      sourceContextSupportedCases,
      sourceContextMatchedCases,
      sourceContextPartialCases: 0,
      sourceContextUnavailableCases,
      sourceContextUnmatchedCases: sourceContextUnavailableCases,
      sourceContextStatusCounts: {
        available: sourceContextMatchedCases,
        partial: 0,
        unavailable: sourceContextUnavailableCases
      },
      sourceContextMappings: contexts.map((context, index) => ({
        methodName: methods[index].name,
        sourceLine: methods[index].line,
        className: context?.className || null,
        matched: context?.sourceMapping?.matched === true,
        matchMethod: context?.sourceMapping?.matchMethod || null
      })),
      sourceFixtureInventoryCases,
      sourceFixtureInventoryUnresolvedCases: methods.length - sourceFixtureInventoryCases,
      sourceFixtureInventoryStatusCounts: inventoryStatusCounts,
      sourceFixtureDeclarationCases,
      sourceLiteralFixtureEvidenceCases,
      safeLiteralInputEvidenceCases,
      safeLiteralInputValueCount,
      safeLiteralInputScannedCases,
      safeLiteralInputMissingCases,
      sourceSetupHookFixtureCases,
      sourceTestBodyEvidenceCases,
      sourceFixtureDeclarationCount,
      sourceLiteralFixtureValueCount,
      scenarioReportAdapter,
      completeScenarioReportCases,
      scenarioReportUnresolvedCases: methods.length - completeScenarioReportCases,
      javascriptTestCaseRegistrations: 0,
      assertionInstrumentation: classification.grade === 'FULL_AUTO'
    };
  }

  const blocks = extractJsTestBlocks(source);
  const initialClassification = classifyJavaScript(path, source, blocks);
  const sourceTransformPreview = assessSourceTransformPreview(path, source, blocks.length, initialClassification, adapterContracts);
  const classification = {
    ...initialClassification,
    ...(initialClassification.grade === 'FULL_AUTO' && !['PREVIEW_COMPLETE', 'NOT_APPLICABLE'].includes(sourceTransformPreview.sourceTransformPreviewStatus)
      ? { grade: 'PARTIAL', adapter: initialClassification.adapter + '-source-transform-preview-incomplete' }
      : {})
  };
  const sourceContexts = blocks.map(block => sourceScenarioContext(resolve(path), block.title, block.line));
  const isStandaloneCommand = classification.adapter === 'bun-standalone-script-context-and-assertion-gates';
  const scriptScenarioSupported = isStandaloneCommand;
  const standaloneSourceContext = scriptScenarioSupported
    ? sourceFileScenarioContext(resolve(path), path)
    : null;
  const registrations = blocks.length || (scriptScenarioSupported ? 1 : 0);
  const scenarioReportAdapter = scriptScenarioSupported ? 'standalone-command-terminal-report' : 'javascript-test-terminal-report';
  const reportAdapterAvailable = scriptScenarioSupported ? adapterContracts.standalone : adapterContracts.javascript;
  const completeScenarioReportCases = classification.grade === 'FULL_AUTO' && reportAdapterAvailable ? registrations : 0;
  // File + exact registration line identifies a source testcase. A generated/null
  // title is not evidence of missing fixture context when that line maps exactly.
  const sourceContextMatchFlags = sourceContexts.map((context, index) => {
    const block = blocks[index];
    return context.status === 'available' &&
      context.sourceMapping?.matched === true &&
      context.sourceMapping.registrationLine === block.line &&
      context.registrationLine === block.line;
  });
  const sourceContextMatchedCases = sourceContextMatchFlags.filter(Boolean).length;
  const sourceContextHasLocator = context =>
    Boolean(context.sourceFile) &&
    Number.isInteger(context.sourceMapping?.reportedLine) &&
    context.status !== 'outside-workspace';
  const sourceContextPartialCases = sourceContexts.filter((context, index) =>
    !sourceContextMatchFlags[index] && sourceContextHasLocator(context)
  ).length;
  const sourceContextUnavailableCases = sourceContexts.filter((context, index) =>
    !sourceContextMatchFlags[index] && !sourceContextHasLocator(context)
  ).length;
  const sourceContextSupportedCases = sourceContextMatchedCases + sourceContextPartialCases;
  const inventoryStatuses = new Set([
    'DECLARATIONS_FOUND',
    'NO_LOCAL_DECLARATIONS_IN_RESOLVED_SCOPES'
  ]);
  const standaloneInventory = standaloneSourceContext?.fixtureDeclarationInventory;
  const standaloneInventoryIsResolved = Boolean(
    standaloneInventory && inventoryStatuses.has(standaloneInventory.status)
  );
  const sourceFixtureInventoryCases = sourceContexts.filter(context =>
    inventoryStatuses.has(context.fixtureDeclarationInventory?.status)
  ).length + (standaloneInventoryIsResolved ? 1 : 0);
  const sourceFixtureInventoryUnresolvedCases = Math.max(0, registrations - sourceFixtureInventoryCases);
  const sourceFixtureDeclarationCases = sourceContexts.filter(context =>
    (context.fixtureDeclarations?.length || 0) > 0
  ).length + (standaloneInventoryIsResolved && (standaloneSourceContext.fixtureDeclarations?.length || 0) > 0 ? 1 : 0);
  const sourceLiteralFixtureEvidenceCases = sourceContexts.filter(context =>
    (context.fixtureStateCapture?.literalFixtureValueCount || 0) > 0
  ).length + (standaloneInventoryIsResolved && (standaloneSourceContext.fixtureStateCapture?.literalFixtureValueCount || 0) > 0 ? 1 : 0);
  const safeLiteralInputEvidenceCases = sourceContexts.filter(context =>
    (context.safeLiteralInputValueCount || 0) > 0
  ).length + (standaloneInventoryIsResolved && (standaloneSourceContext.safeLiteralInputValueCount || 0) > 0 ? 1 : 0);
  const safeLiteralInputValueCount = sourceContexts.reduce((sum, context) =>
    sum + (context.safeLiteralInputValueCount || 0), 0
  ) + (standaloneInventoryIsResolved ? (standaloneSourceContext.safeLiteralInputValueCount || 0) : 0);
  const safeLiteralInputMissingCases = sourceContexts.map((context, index) => ({
    name: blocks[index]?.title || blocks[index]?.titleExpression?.display || null,
    line: blocks[index]?.line || null,
    titleDynamic: Boolean(blocks[index]?.titleDynamic),
    inventoryStatus: context.fixtureDeclarationInventory?.status || 'UNRESOLVED',
    fixtureBindings: (context.fixtureDeclarations || []).map(item => ({
      name: item.name, scope: item.scope, declarationKind: item.declarationKind,
      kind: item.kind || null,
      safeLiteralValueCount: (item.safeLiteralValues || []).length,
      safeLiteralKinds: [...new Set((item.safeLiteralValues || []).map(value => value.kind))],
      safeLiteralPaths: (item.safeLiteralValues || []).map(value => value.path).slice(0, 20),
      literalPropertyCount: (item.literalProperties || []).length
    })).slice(0, 80),
    setupHookNames: (context.setupHookDeclarations || []).map(item => item.hook),
    callNames: (context.callInputEvidence || []).map(item => ({
      callee: item.callee,
      argumentCount: item.argumentCount,
      arguments: (item.arguments || []).map(argument => ({
        index: argument.index,
        kind: argument.kind || null,
        identifier: argument.identifier || null,
        safeLiteralValueCount: (argument.safeLiteralValues || []).length,
        safeLiteralKinds: [...new Set((argument.safeLiteralValues || []).map(value => value.kind))],
        safeLiteralPaths: (argument.safeLiteralValues || []).map(value => value.path).slice(0, 15)
      })).slice(0, 12)
    })).slice(0, 50),
    assertionMatchers: (context.testBodyEvidence?.assertionMatchers || []).slice(0, 40),
    parameterizedInputCount: context.parameterizedInputEvidence?.length || 0,
    importedJsonInputCount: context.importedJsonInputEvidence?.length || 0
  })).filter((item, index) => !(sourceContexts[index]?.safeLiteralInputValueCount > 0));
  const safeLiteralInputScannedCases = sourceContextMatchedCases + (scriptScenarioSupported ? 1 : 0);
  const sourceSetupHookFixtureCases = sourceContexts.filter(context =>
    (context.setupHookFixtureDeclarations?.length || 0) > 0
  ).length;
  const sourceTestBodyEvidenceCases = sourceContexts.filter(context =>
    context.testBodyEvidence?.status !== 'unresolved' && context.testBodyEvidence !== null
  ).length + (standaloneInventoryIsResolved ? 1 : 0);
  const sourceFixtureDeclarationCount = sourceContexts.reduce((sum, context) =>
    sum + (context.fixtureStateCapture?.fixtureDeclarationCount || 0), 0
  ) + (standaloneInventoryIsResolved ? (standaloneSourceContext.fixtureStateCapture?.fixtureDeclarationCount || 0) : 0);
  const sourceLiteralFixtureValueCount = sourceContexts.reduce((sum, context) =>
    sum + (context.fixtureStateCapture?.literalFixtureValueCount || 0), 0
  ) + (standaloneInventoryIsResolved ? (standaloneSourceContext.fixtureStateCapture?.literalFixtureValueCount || 0) : 0);
  const sourceFixtureInventoryStatusCounts = {
    declarationsFound: sourceFixtureDeclarationCases,
    noLocalDeclarations: sourceFixtureInventoryCases - sourceFixtureDeclarationCases,
    unresolved: sourceFixtureInventoryUnresolvedCases
  };
  const contextBlocks = blocks.filter(block => block.hasContext);
  const completeDeclaredContextBlocks = blocks.filter(block =>
    block.hasContext && block.hasInitialState && block.hasInputData &&
    block.hasGateResults && block.hasExpected && block.hasActual
  );
  const sourceExplicitScenarioContexts = contextBlocks.length || (scriptScenarioSupported ? Math.min(1, explicitContexts) : 0);
  const sourceDeclaredCompleteContextCases = completeDeclaredContextBlocks.length;
  const explicitContextAdapterAvailable = classification.grade === 'FULL_AUTO' &&
    (scriptScenarioSupported ? adapterContracts.standaloneExplicitContext : adapterContracts.javascriptExplicitContext);
  const adapterDeclaredContextCases = explicitContextAdapterAvailable ? registrations : 0;
  const explicitScenarioContexts = explicitContextAdapterAvailable ? registrations : sourceExplicitScenarioContexts;
  const completeDeclaredContextCases = explicitContextAdapterAvailable ? registrations : sourceDeclaredCompleteContextCases;
  const javascriptTestCaseRegistrations = blocks.length;
  const automaticStructuredContextCases = classification.grade === 'FULL_AUTO' ? registrations : 0;
  const declaredInitialStateCases = blocks.filter(block => block.hasInitialState).length;
  // The shared Node/Bun/Jest source transformer inserts captureScenarioBindings()
  // at every callback entry and after every supported setup hook. Count only
  // registrations whose exact callback transform has been proven complete;
  // source declarations alone are not runtime fixture-capture evidence.
  const runtimeFixtureCaptureReadyCases = sourceTransformPreview.sourceTransformPreviewStatus === 'PREVIEW_COMPLETE'
    ? sourceTransformPreview.sourceTransformPreviewCoveredCases
    : 0;
  const runtimeFixtureCaptureUnresolvedCases = Math.max(0, registrations - runtimeFixtureCaptureReadyCases);
  return {
    path, changedInPr: changed, ...classification,
    testCaseRegistrations: registrations,
    ...sourceTransformPreview,
    explicitScenarioContexts,
    completeDeclaredContextCases,
    sourceExplicitScenarioContexts,
    sourceDeclaredCompleteContextCases,
    adapterDeclaredContextCases,
    automaticStructuredContextCases,
    fixtureStateCaptureCases: runtimeFixtureCaptureReadyCases,
    runtimeFixtureCaptureReadyCases,
    runtimeFixtureCaptureUnresolvedCases,
    declaredInitialStateCases,
    missingDeclaredContexts: explicitContextAdapterAvailable ? [] : blocks.filter(block => !block.hasContext).map(block => ({
      name: block.title, line: block.line
    })),
    missingSourceDeclaredContexts: blocks.filter(block => !block.hasContext).map(block => ({
      name: block.title, line: block.line
    })),
    parameterizedRegistrations,
    explicitContextCalls: explicitContexts,
    scenarioContextStrategy: blocks.length
      ? 'test-source-location-module-suite-setup-hook-and-callback-input-inventory'
      : scriptScenarioSupported
        ? 'standalone-script-source-fixture-and-call-input-inventory'
        : 'no-testcase-source-context',
    sourceContextSupportedCases: sourceContextSupportedCases + (scriptScenarioSupported ? 1 : 0),
    sourceContextMatchedCases: sourceContextMatchedCases + (scriptScenarioSupported ? 1 : 0),
    sourceContextPartialCases,
    sourceContextUnavailableCases,
    sourceContextStatusCounts: {
      available: sourceContexts.filter(context => context.status === 'available').length + (standaloneSourceContext?.status === 'available' ? 1 : 0),
      partial: sourceContexts.filter(context => context.status === 'partial').length,
      unavailable: sourceContexts.filter(context => context.status === 'unavailable').length
    },
    sourceContextUnmatchedCases: sourceContexts.map((context, index) => ({ context, block: blocks[index] }))
      .filter(({ context, block }) => !(context.status === 'available' &&
        context.sourceMapping?.matched === true &&
        context.sourceMapping.registrationLine === block.line &&
        context.registrationLine === block.line))
      .map(({ context, block }) => ({
        scenarioTitle: block.title,
        sourceLine: block.line,
        contextStatus: context.status,
        reportedLine: context.sourceMapping?.reportedLine ?? null,
        resolvedLine: context.registrationLine ?? null,
        matchMethod: context.sourceMapping?.matchMethod ?? null,
        sourceFile: context.sourceFile
      })),
    sourceFixtureInventoryCases,
    sourceFixtureInventoryUnresolvedCases,
    sourceFixtureInventoryStatusCounts,
    sourceFixtureDeclarationCases,
    sourceLiteralFixtureEvidenceCases,
    safeLiteralInputEvidenceCases,
    safeLiteralInputValueCount,
    safeLiteralInputScannedCases,
    safeLiteralInputMissingCases,
    sourceSetupHookFixtureCases,
    javascriptTestCaseRegistrations,
    sourceTestBodyEvidenceCases,
    sourceTestBodyUnmappedCases: Math.max(0, javascriptTestCaseRegistrations - sourceTestBodyEvidenceCases),
    sourceTestBodyEvidenceCoveragePercent: javascriptTestCaseRegistrations
      ? Number((sourceTestBodyEvidenceCases / javascriptTestCaseRegistrations * 100).toFixed(1))
      : 100,
    sourceFixtureDeclarationCount,
    sourceLiteralFixtureValueCount,
    scenarioReportAdapter,
    completeScenarioReportCases,
    scenarioReportUnresolvedCases: registrations - completeScenarioReportCases,
    assertionInstrumentation: classification.grade === 'FULL_AUTO'
  };
}

export function summarize(files, baseCount, changedCount, adapterContracts) {
  const count = grade => files.filter(file => file.grade === grade).length;
  const registrations = files.reduce((sum, file) => sum + (file.testCaseRegistrations || 0), 0);
  const explicitContexts = files.reduce((sum, file) => sum + (file.explicitScenarioContexts || 0), 0);
  const missingContexts = files.reduce((sum, file) => sum + (file.missingDeclaredContexts?.length || 0), 0);
  const contextCoverageDenominator = explicitContexts + missingContexts;
  const automaticStructuredContextCases = files.reduce((sum, file) => sum + (file.automaticStructuredContextCases || 0), 0);
  const completeDeclaredContextCases = files.reduce((sum, file) => sum + (file.completeDeclaredContextCases || 0), 0);
  const sourceExplicitScenarioContexts = files.reduce((sum, file) => sum + (file.sourceExplicitScenarioContexts ?? file.explicitScenarioContexts ?? 0), 0);
  const sourceDeclaredCompleteContextCases = files.reduce((sum, file) => sum + (file.sourceDeclaredCompleteContextCases ?? file.completeDeclaredContextCases ?? 0), 0);
  const sourceMissingExplicitContexts = files.reduce((sum, file) => sum + (file.missingSourceDeclaredContexts?.length ?? file.missingDeclaredContexts?.length ?? 0), 0);
  const adapterDeclaredContextCases = files.reduce((sum, file) => sum + (file.adapterDeclaredContextCases || 0), 0);
  const testRegistrationsMissingCompleteScenarioContext = Math.max(0, registrations - completeDeclaredContextCases);
  const fixtureStateCaptureCases = files.reduce((sum, file) => sum + (file.fixtureStateCaptureCases || 0), 0);
  const sourceOnlyFixtureStateCases = Math.max(0, automaticStructuredContextCases - fixtureStateCaptureCases);
  const sourceContextSupportedCases = files.reduce((sum, file) => sum + (file.sourceContextSupportedCases || 0), 0);
  const sourceContextMatchedCases = files.reduce((sum, file) => sum + (Number.isFinite(file.sourceContextMatchedCases) ? file.sourceContextMatchedCases : (file.sourceContextSupportedCases || 0)), 0);
  const sourceContextPartialCases = files.reduce((sum, file) => sum + (file.sourceContextPartialCases || 0), 0);
  const sourceContextUnavailableCases = files.reduce((sum, file) => sum + (file.sourceContextUnavailableCases || 0), 0);
  const sourceContextDenominator = sourceContextSupportedCases + sourceContextUnavailableCases;
  const sourceContextScenarioMatchCoveragePercent = registrations
    ? Number((sourceContextMatchedCases / registrations * 100).toFixed(1))
    : 100;
  const javascriptTestCaseRegistrations = files.reduce((sum, file) => sum + (file.javascriptTestCaseRegistrations || 0), 0);
  const sourceFixtureDeclarationCases = files.reduce((sum, file) => sum + (file.sourceFixtureDeclarationCases || 0), 0);
  const sourceLiteralFixtureEvidenceCases = files.reduce((sum, file) => sum + (file.sourceLiteralFixtureEvidenceCases || 0), 0);
  const safeLiteralInputEvidenceCases = files.reduce((sum, file) => sum + (file.safeLiteralInputEvidenceCases || 0), 0);
  const safeLiteralInputValueCount = files.reduce((sum, file) => sum + (file.safeLiteralInputValueCount || 0), 0);
  const safeLiteralInputScannedCases = files.reduce((sum, file) => sum + (file.safeLiteralInputScannedCases || 0), 0);
  const sourceSetupHookFixtureCases = files.reduce((sum, file) => sum + (file.sourceSetupHookFixtureCases || 0), 0);
  const sourceTestBodyEvidenceCases = files.reduce((sum, file) => sum + (file.sourceTestBodyEvidenceCases || 0), 0);
  const sourceFixtureDeclarationCount = files.reduce((sum, file) => sum + (file.sourceFixtureDeclarationCount || 0), 0);
  const sourceLiteralFixtureValueCount = files.reduce((sum, file) => sum + (file.sourceLiteralFixtureValueCount || 0), 0);
  const sourceFixtureInventoryCases = files.reduce((sum, file) => sum + (file.sourceFixtureInventoryCases || 0), 0);
  const sourceFixtureInventoryUnresolvedCases = files.reduce((sum, file) => sum + (file.sourceFixtureInventoryUnresolvedCases || 0), 0);
  const completeScenarioReportCases = files.reduce((sum, file) => sum + (file.completeScenarioReportCases || 0), 0);
  const completeScenarioReportUnresolvedCases = Math.max(0, registrations - completeScenarioReportCases);
  const sourceTransformPreviewCases = files.reduce((sum, file) => sum + (file.sourceTransformPreviewCases || 0), 0);
  const sourceTransformPreviewCoveredCases = files.reduce((sum, file) => sum + (file.sourceTransformPreviewCoveredCases || 0), 0);
  const sourceTransformPreviewUnresolvedCases = files.reduce((sum, file) => sum + (file.sourceTransformPreviewUnresolvedCases || 0), 0);
  const setupHookTransformPreviewCases = files.reduce((sum, file) => sum + (file.setupHookTransformPreviewCases || 0), 0);
  const setupHookTransformPreviewCapturedCases = files.reduce((sum, file) => sum + (file.setupHookTransformPreviewCapturedCases || 0), 0);
  const setupHookTransformPreviewUnresolvedCases = files.reduce((sum, file) => sum + (file.setupHookTransformPreviewUnresolvedCases || 0), 0);
  return {
    baseTestFiles: baseCount,
    headTestFiles: files.length,
    changedTestFiles: changedCount,
    unchangedTestFiles: files.length - changedCount,
    fullAutomaticDiagnosticsFiles: count('FULL_AUTO'),
    partialDiagnosticsFiles: count('PARTIAL'),
    unverifiedDiagnosticsFiles: count('UNVERIFIED'),
    testRegistrationsOrMethods: registrations,
    explicitScenarioContexts: explicitContexts,
    testRegistrationsWithExplicitScenarioContext: explicitContexts,
    testRegistrationsMissingExplicitScenarioContext: missingContexts,
    explicitScenarioContextCoveragePercent: contextCoverageDenominator
      ? Number((explicitContexts / contextCoverageDenominator * 100).toFixed(1))
      : 100,
    automaticStructuredContextCases,
    sourceMissingExplicitContexts,
    automaticStructuredContextCoveragePercent: registrations
      ? Number((automaticStructuredContextCases / registrations * 100).toFixed(1))
      : 100,
    completeDeclaredContextCases,
    completeDeclaredContextCoveragePercent: registrations
      ? Number((completeDeclaredContextCases / registrations * 100).toFixed(1))
      : 100,
    sourceExplicitScenarioContexts,
    sourceExplicitScenarioContextCoveragePercent: registrations
      ? Number((sourceExplicitScenarioContexts / registrations * 100).toFixed(1))
      : 100,
    sourceDeclaredCompleteContextCases,
    sourceDeclaredCompleteContextCoveragePercent: registrations
      ? Number((sourceDeclaredCompleteContextCases / registrations * 100).toFixed(1))
      : 100,
    adapterDeclaredContextCases,
    adapterDeclaredContextCoveragePercent: registrations
      ? Number((adapterDeclaredContextCases / registrations * 100).toFixed(1))
      : 100,
    testRegistrationsMissingCompleteScenarioContext,
    completeScenarioReportCases,
    completeScenarioReportUnresolvedCases,
    completeScenarioReportCoveragePercent: registrations ? Number((completeScenarioReportCases / registrations * 100).toFixed(1)) : 100,
    completeScenarioReportTargetPercent: 100,
    sourceTransformPreviewCases,
    sourceTransformPreviewCoveredCases,
    sourceTransformPreviewUnresolvedCases,
    sourceTransformPreviewCoveragePercent: sourceTransformPreviewCases
      ? Number((sourceTransformPreviewCoveredCases / sourceTransformPreviewCases * 100).toFixed(1))
      : 100,
    sourceTransformPreviewTargetPercent: 100,
    setupHookTransformPreviewCases,
    setupHookTransformPreviewCapturedCases,
    setupHookTransformPreviewUnresolvedCases,
    setupHookTransformPreviewCoveragePercent: setupHookTransformPreviewCases
      ? Number((setupHookTransformPreviewCapturedCases / setupHookTransformPreviewCases * 100).toFixed(1))
      : 100,
    setupHookTransformPreviewTargetPercent: 100,
    scenarioReportAdapterContracts: adapterContracts,
    fixtureStateCaptureCases,
    runtimeFixtureCaptureReadyCases: fixtureStateCaptureCases,
    runtimeFixtureCaptureUnresolvedCases: sourceOnlyFixtureStateCases,
    fixtureStateCaptureCoveragePercent: registrations
      ? Number((fixtureStateCaptureCases / registrations * 100).toFixed(1))
      : 100,
    runtimeFixtureCaptureTargetPercent: 100,
    sourceOnlyFixtureStateCases,
    sourceContextSupportedCases,
    sourceContextMatchedCases,
    sourceContextScenarioMatchCoveragePercent,
    sourceContextScenarioMatchTargetPercent: 100,
    sourceContextUnmatchedCases: Math.max(0, registrations - sourceContextMatchedCases),
    sourceContextPartialCases,
    sourceContextUnavailableCases,
    sourceContextMetadataCoveragePercent: sourceContextDenominator
      ? Number((sourceContextSupportedCases / sourceContextDenominator * 100).toFixed(1))
      : 100,
    filesWithSourceContextMetadata: files.filter(file => (file.sourceContextSupportedCases || 0) > 0).length,
    sourceFixtureDeclarationCases,
    sourceFixtureDeclarationCoveragePercent: registrations
      ? Number((sourceFixtureDeclarationCases / registrations * 100).toFixed(1))
      : 100,
    sourceFixtureInventoryCases,
    sourceFixtureInventoryUnresolvedCases,
    sourceFixtureInventoryCoveragePercent: registrations
      ? Number((sourceFixtureInventoryCases / registrations * 100).toFixed(1))
      : 100,
    sourceFixtureInventoryTargetPercent: 100,
    sourceLiteralFixtureEvidenceCases,
    sourceLiteralFixtureEvidenceCoveragePercent: registrations
      ? Number((sourceLiteralFixtureEvidenceCases / registrations * 100).toFixed(1))
      : 100,
    safeLiteralInputEvidenceCases,
    safeLiteralInputEvidenceAvailabilityPercent: registrations
      ? Number((safeLiteralInputEvidenceCases / registrations * 100).toFixed(1))
      : 100,
    safeLiteralInputValueCount,
    safeLiteralInputScannedCases,
    safeLiteralInputScanCoveragePercent: registrations
      ? Number((safeLiteralInputScannedCases / registrations * 100).toFixed(1))
      : 100,
    safeLiteralInputExtractionCoveragePercent: registrations
      ? Number((safeLiteralInputScannedCases / registrations * 100).toFixed(1))
      : 100,
    safeLiteralInputExtractionTargetPercent: 100,
    safeLiteralInputNoValueCases: Math.max(0, safeLiteralInputScannedCases - safeLiteralInputEvidenceCases),
    sourceSetupHookFixtureCases,
    sourceTestBodyEvidenceCases,
    sourceFixtureDeclarationCount,
    sourceLiteralFixtureValueCount,
    parameterizedRegistrations: files.reduce((sum, file) => sum + (file.parameterizedRegistrations || 0), 0),
    sourceReadFailures: files.filter(file => file.adapter === 'source-unavailable').length,
    coveragePercent: files.length ? Number((count('FULL_AUTO') / files.length * 100).toFixed(1)) : 0
  };
}

const [baseSha, headSha] = process.argv.slice(2);
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (!/^[a-f0-9]{40}$/i.test(baseSha || '') || !/^[a-f0-9]{40}$/i.test(headSha || '')) {
    process.stderr.write('Usage: node quality/testing/audit-test-scenario-coverage.mjs <base-sha> <head-sha>\n');
    process.exit(2);
  }

  try {
    for (const sha of [baseSha, headSha]) {
      try { git(['cat-file', '-e', sha + '^{commit}']); }
      catch { git(['fetch', '--no-tags', 'origin', sha]); }
    }
    const basePaths = trackedTestPaths(baseSha);
    const headPaths = trackedTestPaths(headSha);
    const changed = changedPathSet(baseSha, headSha);
    const adapterContracts = detectScenarioReportAdapterContracts(headSha);
    const files = headPaths.map(path => auditFile(headSha, path, changed.has(path), adapterContracts));
    const summary = summarize(files, basePaths.length, files.filter(file => file.changedInPr).length, adapterContracts);
    const report = {
      schema: 'da-test-scenario-audit-v1',
      generatedAt: new Date().toISOString(),
      baseSha, headSha, summary, files
    };
    const outputDirectory = join(process.env.RUNNER_TEMP || process.env.TMPDIR || process.cwd(), 'dogruadres-test-diagnostics');
    mkdirSync(outputDirectory, { recursive: true });
    const reportPath = join(outputDirectory, 'repo-scenario-audit.json');
    writeFileSync(reportPath, JSON.stringify(report, null, 2) + '\n', { mode: 0o600 });
    appendRecord('TEST_DIAGNOSTIC_REPO_AUDIT', {
      baseSha, headSha, summary, reportPath,
      expected: {
        sourceReadFailures: 0,
        sourceContextScenarioMatchCoveragePercent: 100,
        sourceFixtureInventoryCoveragePercent: 100,
        safeLiteralInputExtractionCoveragePercent: 100,
        completeScenarioReportCoveragePercent: 100,
        completeScenarioReportUnresolvedCases: 0,
        explicitScenarioContextCoveragePercent: 100,
        completeDeclaredContextCoveragePercent: 100,
        testRegistrationsMissingExplicitScenarioContext: 0,
        testRegistrationsMissingCompleteScenarioContext: 0,
        sourceTransformPreviewCoveragePercent: 100,
        sourceTransformPreviewUnresolvedCases: 0,
        setupHookTransformPreviewCoveragePercent: 100,
        setupHookTransformPreviewUnresolvedCases: 0,
        fixtureStateCaptureCoveragePercent: 100,
        sourceOnlyFixtureStateCases: 0
      },
      actual: {
        sourceReadFailures: summary.sourceReadFailures,
        sourceContextScenarioMatchCoveragePercent: summary.sourceContextScenarioMatchCoveragePercent,
        sourceFixtureInventoryCoveragePercent: summary.sourceFixtureInventoryCoveragePercent,
        safeLiteralInputExtractionCoveragePercent: summary.safeLiteralInputExtractionCoveragePercent,
        safeLiteralInputEvidenceCases: summary.safeLiteralInputEvidenceCases,
        safeLiteralInputValueCount: summary.safeLiteralInputValueCount,
        completeScenarioReportCoveragePercent: summary.completeScenarioReportCoveragePercent,
        completeScenarioReportUnresolvedCases: summary.completeScenarioReportUnresolvedCases,
        explicitScenarioContextCoveragePercent: summary.explicitScenarioContextCoveragePercent,
        completeDeclaredContextCoveragePercent: summary.completeDeclaredContextCoveragePercent,
        testRegistrationsMissingExplicitScenarioContext: summary.testRegistrationsMissingExplicitScenarioContext,
        testRegistrationsMissingCompleteScenarioContext: summary.testRegistrationsMissingCompleteScenarioContext,
        sourceTransformPreviewCoveragePercent: summary.sourceTransformPreviewCoveragePercent,
        sourceTransformPreviewUnresolvedCases: summary.sourceTransformPreviewUnresolvedCases,
        setupHookTransformPreviewCoveragePercent: summary.setupHookTransformPreviewCoveragePercent,
        setupHookTransformPreviewUnresolvedCases: summary.setupHookTransformPreviewUnresolvedCases,
        fixtureStateCaptureCoveragePercent: summary.fixtureStateCaptureCoveragePercent,
        sourceOnlyFixtureStateCases: summary.sourceOnlyFixtureStateCases
      },
      status: summary.sourceReadFailures ||
        summary.sourceContextScenarioMatchCoveragePercent < 100 ||
        summary.sourceFixtureInventoryCoveragePercent < 100 ||
        summary.safeLiteralInputExtractionCoveragePercent < 100 ||
        summary.completeScenarioReportCoveragePercent < 100 ||
        summary.completeScenarioReportUnresolvedCases > 0 ||
        summary.explicitScenarioContextCoveragePercent < 100 ||
        summary.completeDeclaredContextCoveragePercent < 100 ||
        summary.testRegistrationsMissingExplicitScenarioContext > 0 ||
        summary.testRegistrationsMissingCompleteScenarioContext > 0 ||
        summary.sourceTransformPreviewCoveragePercent < 100 ||
        summary.sourceTransformPreviewUnresolvedCases > 0 ||
        summary.setupHookTransformPreviewCoveragePercent < 100 ||
        summary.setupHookTransformPreviewUnresolvedCases > 0 ||
        summary.fixtureStateCaptureCoveragePercent < 100 ||
        summary.sourceOnlyFixtureStateCases > 0 ? 'FAIL' : 'PASS'
    });
    process.stdout.write(JSON.stringify({
      schema: report.schema, baseSha, headSha, summary, reportPath,
      partial: files.filter(file => file.grade === 'PARTIAL').map(file => ({
        path: file.path,
        adapter: file.adapter,
        sourceTransformPreviewStatus: file.sourceTransformPreviewStatus || null,
        sourceTransformPreviewReasons: file.sourceTransformPreviewReasons || [],
        sourceTransformPreviewUnresolvedCases: file.sourceTransformPreviewUnresolvedCases || 0,
        setupHookTransformPreviewUnresolvedCases: file.setupHookTransformPreviewUnresolvedCases || 0
      })),
      unverified: files.filter(file => file.grade === 'UNVERIFIED').map(file => ({ path: file.path, adapter: file.adapter }))
    }, null, 2) + '\n');
    if (summary.sourceReadFailures || summary.sourceContextScenarioMatchCoveragePercent < 100 ||
        summary.sourceFixtureInventoryCoveragePercent < 100 ||
        summary.safeLiteralInputExtractionCoveragePercent < 100 ||
        summary.completeScenarioReportCoveragePercent < 100 ||
        summary.completeScenarioReportUnresolvedCases > 0 ||
        summary.explicitScenarioContextCoveragePercent < 100 ||
        summary.completeDeclaredContextCoveragePercent < 100 ||
        summary.testRegistrationsMissingExplicitScenarioContext > 0 ||
        summary.testRegistrationsMissingCompleteScenarioContext > 0 ||
        summary.sourceTransformPreviewCoveragePercent < 100 ||
        summary.sourceTransformPreviewUnresolvedCases > 0 ||
        summary.setupHookTransformPreviewCoveragePercent < 100 ||
        summary.setupHookTransformPreviewUnresolvedCases > 0 ||
        summary.fixtureStateCaptureCoveragePercent < 100 ||
        summary.sourceOnlyFixtureStateCases > 0) process.exitCode = 1;
  } catch (error) {
    appendRecord('TEST_DIAGNOSTIC_REPO_AUDIT_ERROR', {
      baseSha, headSha, status: 'ERROR',
      error: { name: error.name, message: error.message, stack: error.stack }
    });
    process.stderr.write('Repository scenario audit failed: ' + error.message + '\n');
    process.exitCode = 1;
  }
}
