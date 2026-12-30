import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import diagnostics from "./diagnostics.cjs";
import { expect, test, it, reportTestContext, resolveTestLocation } from "./bun-test.mjs";
import { test as nativeTest, expect as nativeExpect } from "bun:test";
import { bunLoaderForPath, createBunTestOnLoadHandler } from "./bun-plugin-loader.mjs";

const firstTestName = "Bun shared adapter records a real testcase identity and matcher gates";

test("Bun runtime onLoad always returns a module for excluded, unchanged and transformed files", async (t) => {
  reportTestContext(t, {
    initialState: { fixture: "synthetic Bun onLoad modules", runtime: "Bun runtime plugin" },
    inputData: {
      excludedPath: "/repo/node_modules/legacy.test.ts",
      unchangedPath: "/repo/fixtures/unchanged.spec.ts",
      transformedPath: "/repo/quality/testing/diagnostics.extra.test.tsx"
    },
    intermediateGateResults: [],
    expected: { everyMatchingOnLoadReturnsObject: true },
    actual: { status: "RUNNING" }
  });

  const reads = [];
  const transforms = [];
  const instrumented = [];
  const handler = createBunTestOnLoadHandler({
    readFile: async (path) => {
      reads.push(path);
      if (path.includes("node_modules")) return "export const dependency = true;";
      if (path.includes("unchanged")) return "export const unchanged = 1;";
      return "test('fixture', () => {});";
    },
    transform: (source, path) => {
      transforms.push(path);
      if (path.includes("unchanged")) return { changed: false, code: source };
      return {
        changed: true,
        code: source + String.fromCharCode(10) + "// instrumented",
        callbacks: 1,
        localCaptures: 2
      };
    },
    onInstrumented: (record) => instrumented.push(record)
  });

  const excluded = await handler({ path: "/repo/node_modules/legacy.test.ts" });
  expect(excluded).toEqual({
    contents: "export const dependency = true;",
    loader: "ts"
  });
  expect(transforms).toHaveLength(0);

  const unchanged = await handler({ path: "/repo/fixtures/unchanged.spec.ts" });
  expect(unchanged).toEqual({
    contents: "export const unchanged = 1;",
    loader: "ts"
  });

  const transformed = await handler({ path: "/repo/quality/testing/diagnostics.extra.test.tsx" });
  expect(transformed).toEqual({
    contents: "test('fixture', () => {});" + String.fromCharCode(10) + "// instrumented",
    loader: "tsx"
  });
  expect(instrumented).toEqual([{
    testFile: "/repo/quality/testing/diagnostics.extra.test.tsx",
    callbacks: 1,
    localBindingCheckpoints: 2,
    scriptFixtureCapturePoints: 0
  }]);
  expect(reads).toHaveLength(3);
  expect(transforms).toEqual([
    "/repo/fixtures/unchanged.spec.ts",
    "/repo/quality/testing/diagnostics.extra.test.tsx"
  ]);
});


test("Bun shared adapter records a real testcase identity and matcher gates", (t) => {
  reportTestContext(t, {
    initialState: { fixture: "synthetic Bun test process", services: "none" },
    inputData: { matcher: "toBe", actual: 42, expected: 42 },
    intermediateGateResults: [],
    expected: { matcherResult: "PASS" },
    actual: { status: "RUNNING" }
  });
  const output = process.env.DA_TEST_DIAGNOSTICS_FILE;
  expect(output).toBeDefined();

  const records = readFileSync(output, "utf8").split(/\r?\n/)
    .filter(Boolean).map((line) => JSON.parse(line));

  const start = records.find((record) =>
    record.event === "TEST_CASE_START" && record.testName === firstTestName
  );
  expect(start).toBeDefined();
  expect(start.testFile).toContain("diagnostics.bun.test.tsx");

  expect(42).toBe(42);
  assert.equal(42, 42, "Node assert calls must share the active Bun testcase context");

  const assertionGate = readFileSync(output, "utf8").split(/\r?\n/)
    .filter(Boolean).map((line) => JSON.parse(line))
    .find((record) =>
      record.event === "GATE_RESULT" &&
      record.gate === "assertion:equal" &&
      record.testName === firstTestName
    );
  expect(assertionGate).toBeDefined();
  expect(assertionGate.status).toBe("PASS");
  expect(assertionGate.expected).toBe(42);
  expect(assertionGate.actual).toBe(42);

  const matcherGate = readFileSync(output, "utf8").split(/\r?\n/)
    .filter(Boolean).map((line) => JSON.parse(line))
    .find((record) =>
      record.event === "GATE_RESULT" &&
      record.gate === "assertion:toBe" &&
      record.testName === firstTestName
    );
  expect(matcherGate).toBeDefined();
  expect(matcherGate.status).toBe("PASS");
  expect(matcherGate.expected).toBe(42);
  expect(matcherGate.actual).toBe(42);
});

test("Bun shared adapter writes the completed testcase after its callback returns", (t) => {
  reportTestContext(t, {
    initialState: { fixture: "previous Bun testcase completed" },
    inputData: { priorTest: firstTestName },
    intermediateGateResults: [],
    expected: { previousTestStatus: "PASS" },
    actual: { status: "RUNNING" }
  });
  const output = process.env.DA_TEST_DIAGNOSTICS_FILE;
  const records = readFileSync(output, "utf8").split(/\r?\n/)
    .filter(Boolean).map((line) => JSON.parse(line));
  const completed = records.find((record) =>
    record.event === "TEST_CASE_PASS" && record.testName === firstTestName
  );
  expect(completed).toBeDefined();
  expect(completed.status).toBe("PASS");
});


nativeTest("legacy direct bun:test imports use shared testcase diagnostics", (t) => {
  reportTestContext(t, {
    scenario: { name: "native Bun import compatibility", source: "preload-plugin-regression" },
    initialState: { nativeImport: "bun:test", adapter: "runtime-resolver" },
    inputData: { actual: { status: "ready" }, expected: { status: "ready" } },
    intermediateGateResults: [],
    expected: { status: "PASS" },
    actual: { status: "RUNNING" }
  });
  const output = process.env.DA_TEST_DIAGNOSTICS_FILE;
  nativeExpect(output).toBeDefined();
  nativeExpect({ status: "ready" }).toEqual({ status: "ready" });

  const records = readFileSync(output, "utf8").split(/\r?\n/)
    .filter(Boolean).map((line) => JSON.parse(line));
  const start = records.find((record) =>
    record.event === "TEST_CASE_START" &&
    record.testName === "legacy direct bun:test imports use shared testcase diagnostics"
  );
  const gate = records.find((record) =>
    record.event === "GATE_RESULT" &&
    record.gate === "assertion:toEqual" &&
    record.testName === "legacy direct bun:test imports use shared testcase diagnostics"
  );
  const adapter = records.find((record) =>
    record.event === "BUN_NATIVE_TEST_IMPORT_ADAPTER" &&
    record.status === "PASS"
  );
  nativeExpect(adapter).toBeDefined();
  nativeExpect(start?.testId).toBeDefined();
  nativeExpect(gate?.testId).toBe(start?.testId);
  nativeExpect(gate?.expected).toEqual({ status: "ready" });
  nativeExpect(gate?.actual).toEqual({ status: "ready" });
});


it("Bun shared adapter supports the it alias and matcher context", (t) => {
  const name = "Bun shared adapter supports the it alias and matcher context";
  reportTestContext(t, {
    scenario: { name: "Bun it alias source and matcher identity", source: "bun-it-adapter-selftest" },
    initialState: { fixture: "synthetic Bun it testcase" },
    inputData: { expectedValue: 17, actualValue: 17 },
    intermediateGateResults: [],
    expected: { status: "PASS", value: 17 },
    actual: { status: "RUNNING" }
  });

  expect(17).toBe(17);
  const output = process.env.DA_TEST_DIAGNOSTICS_FILE;
  const records = readFileSync(output, "utf8").split(/\r?\n/)
    .filter(Boolean).map((line) => JSON.parse(line));
  const start = records.findLast((record) =>
    record.event === "TEST_CASE_START" && record.testName === name
  );
  const gate = records.findLast((record) =>
    record.event === "GATE_RESULT" &&
    record.gate === "assertion:toBe" &&
    record.testName === name
  );
  expect(start).toBeDefined();
  expect(start.testFile).toContain("diagnostics.bun.test.tsx");
  expect(gate).toBeDefined();
  expect(gate.testId).toBe(start.testId);
  expect(gate.expected).toBe(17);
  expect(gate.actual).toBe(17);
});


test("Bun onLoad validates source and transform contracts and resolves all loader types", async (t) => {
  reportTestContext(t, {
    initialState: { fixture: "synthetic Bun onLoad contract inputs" },
    inputData: {
      extensions: [".js", ".jsx", ".ts", ".tsx", ".mjs", "extensionless"],
      invalidCases: ["missing readFile", "non-text source", "missing changed flag", "missing transformed code"]
    },
    intermediateGateResults: [],
    expected: { loaderMapping: "PASS", invalidContracts: "TypeError", optionalInstrumentationCallback: "supported" },
    actual: { status: "RUNNING" }
  });

  expect(bunLoaderForPath("/repo/file.js")).toBe("js");
  expect(bunLoaderForPath("/repo/file.jsx")).toBe("jsx");
  expect(bunLoaderForPath("/repo/file.ts")).toBe("ts");
  expect(bunLoaderForPath("/repo/file.tsx")).toBe("tsx");
  expect(bunLoaderForPath("/repo/file.mjs")).toBe("js");
  expect(bunLoaderForPath("/repo/no-extension")).toBe("ts");

  assert.throws(
    () => createBunTestOnLoadHandler({ readFile: "not a function", transform: () => ({ changed: false }) }),
    TypeError
  );
  assert.throws(
    () => createBunTestOnLoadHandler({ readFile: async () => "source", transform: "not a function" }),
    TypeError
  );

  const nonTextSource = createBunTestOnLoadHandler({
    readFile: async () => new Uint8Array([1, 2, 3]),
    transform: () => ({ changed: false })
  });
  await assert.rejects(nonTextSource({ path: "/repo/non-text.test.ts" }), TypeError);

  const missingChangedFlag = createBunTestOnLoadHandler({
    readFile: async () => "test('synthetic', () => {});",
    transform: () => ({ code: "unchanged" })
  });
  await assert.rejects(missingChangedFlag({ path: "/repo/missing-changed.test.ts" }), /boolean changed flag/);

  const missingChangedCode = createBunTestOnLoadHandler({
    readFile: async () => "test('synthetic', () => {});",
    transform: () => ({ changed: true })
  });
  await assert.rejects(missingChangedCode({ path: "/repo/missing-code.test.ts" }), /include transformed code/);

  const noInstrumentationCallback = createBunTestOnLoadHandler({
    readFile: async () => "test('synthetic', () => {});",
    transform: (source) => ({ changed: true, code: source + "// transformed" })
  });
  const result = await noInstrumentationCallback({ path: "/repo/no-callback.test.js?cache=1" });
  expect(result.loader).toBe("js");
  expect(result.contents).toContain("// transformed");
});


test("Bun onLoad excludes both internal adapters and Windows node_modules paths", async (t) => {
  reportTestContext(t, {
    initialState: { fixture: "synthetic excluded module paths" },
    inputData: {
      paths: [
        "/repo/quality/testing/bun-test.mjs",
        "/repo/quality/testing/scenario-context-transform.cjs",
        "C:\\repo\\\\node_modules\\\\dependency\\\\example.test.ts"
      ]
    },
    intermediateGateResults: [],
    expected: { transforms: 0, modulesReturned: 3 },
    actual: { status: "RUNNING" }
  });

  const reads = [];
  let transformCalls = 0;
  const handler = createBunTestOnLoadHandler({
    readFile: async (path) => {
      reads.push(path);
      return "export const excluded = true;";
    },
    transform: () => {
      transformCalls += 1;
      return { changed: true, code: "unexpected" };
    }
  });

  const paths = [
    "/repo/quality/testing/bun-test.mjs",
    "/repo/quality/testing/scenario-context-transform.cjs",
    "C:\\repo\\\\node_modules\\\\dependency\\\\example.test.ts"
  ];
  for (const path of paths) {
    const result = await handler({ path });
    expect(result.contents).toBe("export const excluded = true;");
  }
  expect(transformCalls).toBe(0);
  expect(reads).toEqual(paths);
});


test("Bun adapter resolves importer, file URL, stack, environment and fallback locations", (t) => {
  reportTestContext(t, {
    initialState: { fixture: "synthetic Bun module and stack metadata" },
    inputData: {
      sources: ["da_test_file query", "file URL", "stack URL", "plain stack path", "DA_TEST_FILE", "invalid URI", "malformed UTF-8 stack URL fallback"]
    },
    intermediateGateResults: [],
    expected: { everyResolutionIsDeterministic: true, lineFallback: null },
    actual: { everyResolutionIsDeterministic: true, lineFallback: null }
  });

  const fromImporterPath = resolveTestLocation({
    moduleUrl: "file:///repo/quality/testing/bun-test.mjs?da_test_file=%2Frepo%2Ffrom-import.test.ts",
    env: {},
    stack: "Error\n at adapter (file:///repo/quality/testing/bun-test.mjs:1:1)\\n at diagnostics (file:///repo/quality/testing/diagnostics.cjs:2:2)"
  });
  expect(fromImporterPath).toEqual({ testFile: "/repo/from-import.test.ts", line: null });

  const fromImporterFileUrl = resolveTestLocation({
    moduleUrl: "file:///repo/quality/testing/bun-test.mjs?da_test_file=file%3A%2F%2F%2Frepo%2Ffrom-file-url.test.ts",
    env: {},
    stack: "Error"
  });
  expect(fromImporterFileUrl).toEqual({ testFile: "/repo/from-file-url.test.ts", line: null });

  const fromStackUrl = resolveTestLocation({
    moduleUrl: "file:///repo/quality/testing/bun-test.mjs",
    env: {},
    stack: "Error\n at register (file:///repo/tests/from-stack.test.ts:42:9)"
  });
  expect(fromStackUrl).toEqual({ testFile: "/repo/tests/from-stack.test.ts", line: 42 });

  const fromMalformedStackUrl = resolveTestLocation({
    moduleUrl: "file:///repo/quality/testing/bun-test.mjs",
    env: {},
    stack: "Error\n at malformed (file:///repo/%ZZ.test.ts:2:3)"
  });
  expect(fromMalformedStackUrl).toEqual({ testFile: "/repo/%ZZ.test.ts", line: 2 });

  // A malformed UTF-8 escape must make fileURLToPath throw. The adapter must
  // catch that URI error, then recover the plain absolute path and line number.
  const fromMalformedUtf8StackUrl = resolveTestLocation({
    moduleUrl: "file:///repo/quality/testing/bun-test.mjs",
    env: {},
    stack: "Error\n at malformed (file:///repo/%E0%A4%A.test.ts:6:7)"
  });
  expect(fromMalformedUtf8StackUrl).toEqual({
    testFile: "/repo/%E0%A4%A.test.ts",
    line: 6
  });

  const fromPlainStack = resolveTestLocation({
    moduleUrl: "file:///repo/quality/testing/bun-test.mjs",
    env: {},
    stack: "Error\n at register (/repo/tests/from-plain-stack.test.ts:54:7)"
  });
  expect(fromPlainStack).toEqual({ testFile: "/repo/tests/from-plain-stack.test.ts", line: 54 });

  const fromEnvironment = resolveTestLocation({
    moduleUrl: "file:///repo/quality/testing/bun-test.mjs",
    env: { DA_TEST_FILE: "/repo/tests/from-env.test.ts" },
    stack: "Error\n at adapter (file:///repo/quality/testing/bun-test.mjs:1:1)\\n at diagnostics (file:///repo/quality/testing/diagnostics.cjs:2:2)"
  });
  expect(fromEnvironment).toEqual({ testFile: "/repo/tests/from-env.test.ts", line: null });

  // A non-local file URL host is rejected by fileURLToPath on this runtime.
  const invalidImporterFileUrl = resolveTestLocation({
    moduleUrl: "file:///repo/quality/testing/bun-test.mjs?da_test_file=file%3A%2F%2Fserver%2Frepo%2Fbad.test.ts",
    env: {},
    stack: "Error\n at adapter (file:///repo/quality/testing/bun-test.mjs:1:1)"
  });
  expect(invalidImporterFileUrl).toEqual({ testFile: null, line: null });

  // A valid outer URL may contain a malformed, nested file URL. The importer
  // decoder must reject that value without falling through to an unrelated
  // stack frame or throwing during module registration.
  const malformedImporterEncoding = resolveTestLocation({
    moduleUrl: "file:///repo/quality/testing/bun-test.mjs?da_test_file=file%3A%2F%2F%2Frepo%2Fbad%25ZZ.test.ts",
    env: {},
    stack: "Error"
  });
  expect(malformedImporterEncoding).toEqual({ testFile: null, line: null });

  const noLocation = resolveTestLocation({
    moduleUrl: "file:///repo/quality/testing/bun-test.mjs",
    env: {},
    stack: "Error\n at adapter (file:///repo/quality/testing/bun-test.mjs:1:1)\\n at diagnostics (file:///repo/quality/testing/diagnostics.cjs:2:2)"
  });
  expect(noLocation).toEqual({ testFile: null, line: null });
});


test("shared diagnostics runtime covers context, source inventory, traces and assertion adapters", async (t) => {
  reportTestContext(t, {
    initialState: { fixture: "diagnostics runtime API contracts" },
    inputData: { branches: ["source file outcomes", "isolated contexts", "trace success and failure", "assertion success and failure"] },
    intermediateGateResults: [],
    expected: { everyDiagnosticApiReturnsOrRecords: true },
    actual: { status: "RUNNING" }
  });

  const output = process.env.DA_TEST_DIAGNOSTICS_FILE;
  expect(output).toBeDefined();

  // Safe snapshots redact secret keys and circular values without throwing.
  const circular = { organizationId: "synthetic-org" };
  circular.self = circular;
  const safe = diagnostics.snapshot({
    accessToken: "do-not-persist",
    nested: { password: "also-secret" },
    circular
  });
  expect(safe.accessToken).toBe("[REDACTED]");
  expect(safe.nested.password).toBe("[REDACTED]");
  expect(safe.circular.self).toBe("[Circular]");
  expect(diagnostics.redactString("Bearer synthetic-token-value")).not.toContain("synthetic-token-value");
  expect(diagnostics.runtimeSnapshot().runtime).toBeDefined();

  const error = new Error("diagnostic error serialization");
  error.actual = { status: 500 };
  error.expected = { status: 200 };
  error.cause = new Error("nested cause");
  const serialized = diagnostics.serializeError(error);
  expect(serialized.actual).toEqual({ status: 500 });
  expect(serialized.expected).toEqual({ status: 200 });
  expect(serialized.cause.message).toBe("nested cause");

  // Cover diagnostic snapshot edge cases without evaluating getters or
  // retaining unbounded arrays, deep objects, or binary payloads.
  const getterOnly = {};
  Object.defineProperty(getterOnly, "deferred", {
    enumerable: true,
    get() { throw new Error("getter must not execute"); }
  });
  const snapshotEdges = diagnostics.snapshot({
    validDate: new Date("2026-12-30T12:00:00.000Z"),
    invalidDate: new Date(Number.NaN),
    binary: Buffer.from([0, 1, 255]),
    values: Array.from({ length: 22 }, (_, index) => index),
    deep: { a: { b: { c: { d: { e: { f: "bounded" } } } } } },
    getterOnly
  });
  expect(snapshotEdges.validDate).toBe("2026-12-30T12:00:00.000Z");
  expect(snapshotEdges.invalidDate).toBe("[Invalid Date]");
  expect(snapshotEdges.binary).toEqual({ type: "Buffer", length: 3, preview: "0001ff" });
  expect(snapshotEdges.values.omitted).toBe(2);
  expect(snapshotEdges.deep.a.b.c.d).toBe("[Max diagnostic depth]");
  expect(snapshotEdges.getterOnly.deferred).toBe("[Getter omitted]");

  const circularError = new Error("circular cause");
  circularError.cause = circularError;
  expect(diagnostics.serializeError(circularError).cause.message).toBe("[Circular cause]");
  expect(diagnostics.serializeError("non-error value")).toEqual({ message: "non-error value" });

  // Exercise the Node assertion installer under Bun as well as the higher-level
  // expect/assert adapters. Nested expected failures must be recorded as PASS.
  expect(() => diagnostics.installDiagnosticAssertions(null)).toThrow(
    "An assertion library object is required."
  );
  const assertionLibrary = {
    strictEqual(actual, expected) {
      if (actual !== expected) {
        const failure = new Error("synthetic installed assertion failure");
        failure.actual = actual;
        failure.expected = expected;
        throw failure;
      }
      return true;
    },
    throws(callback, matcher) {
      let caught;
      try { callback(); } catch (error) { caught = error; }
      if (!caught || (matcher instanceof RegExp && !matcher.test(caught.message))) {
        throw new Error("Expected a synchronous callback to throw");
      }
      return caught;
    },
    rejects(callback, matcher) {
      return Promise.resolve().then(callback).then(
        () => { throw new Error("Expected an asynchronous callback to reject"); },
        error => {
          if (matcher instanceof RegExp && !matcher.test(error.message)) {
            throw new Error("Promise rejected with an unexpected error");
          }
          return error;
        }
      );
    }
  };
  const installedAssertions = diagnostics.installDiagnosticAssertions(assertionLibrary, {
    runner: "bun-installed-assertions"
  });
  expect(installedAssertions.strictEqual(7, 7)).toBe(true);
  expect(installedAssertions.throws(
    () => installedAssertions.strictEqual(7, 8),
    /synthetic installed assertion failure/
  )).toBeInstanceOf(Error);
  await expect(installedAssertions.rejects(
    async () => installedAssertions.strictEqual(8, 9),
    /synthetic installed assertion failure/
  )).resolves.toBeInstanceOf(Error);
  expect(diagnostics.installDiagnosticAssertions(assertionLibrary)).toBe(assertionLibrary);

  diagnostics.reportGateResult("synthetic-explicit-status", 1, 2, {
    status: "PASS",
    reason: "The caller explicitly supplied the gate outcome."
  });

  const firstId = diagnostics.stableTestId("/repo/synthetic.test.ts", "stable scenario", 42);
  expect(diagnostics.stableTestId("/repo/synthetic.test.ts", "stable scenario", 42)).toBe(firstId);
  expect(diagnostics.stableTestId("/repo/synthetic.test.ts", "stable scenario", 43)).not.toBe(firstId);

  const sourceFile = diagnostics.sourceFileScenarioContext(import.meta.url, "Bun diagnostics source inventory");
  expect(sourceFile.status).toBe("available");
  expect(sourceFile.sourceMapping.matchMethod).toBe("STANDALONE_SCRIPT_SOURCE_INVENTORY");
  expect(Array.isArray(sourceFile.fixtureDeclarations)).toBe(true);
  expect(diagnostics.sourceFileScenarioContext(null).status).toBe("unavailable");
  expect(diagnostics.sourceFileScenarioContext("/tmp/outside-repository.test.ts").status).toBe("outside-workspace");
  const missingSource = diagnostics.sourceFileScenarioContext(
    new URL("./does-not-exist.test.ts", import.meta.url).href,
    "missing source file"
  );
  expect(missingSource.status).toBe("unavailable");
  expect(missingSource.reason).toContain("ENOENT");

  // The adapter preserves registrations without callbacks and reports the
  // absence as metadata rather than inventing a testcase invocation.
  const registrations = [];
  const register = (...args) => {
    registrations.push(args);
    return "registered-without-callback";
  };
  const adapter = diagnostics.createDiagnosticTest(register, {
    runner: "bun-diagnostics-self-test",
    testFile: "synthetic-registration.test.ts"
  });
  expect(adapter("registration without callback", { timeout: 50 })).toBe("registered-without-callback");
  expect(registrations[0][0]).toBe("registration without callback");

  // Optional native APIs may throw when accessed under CI. The adapter must
  // keep initializing and record each unavailable option without hiding it.
  const guardedRegister = (...args) => args;
  for (const property of ["skip", "todo", "concurrent", "failing", "each", "for", "skipIf", "todoIf"]) {
    Object.defineProperty(guardedRegister, property, {
      configurable: true,
      get() { throw new Error("synthetic unavailable " + property); }
    });
  }
  expect(() => diagnostics.createDiagnosticTest(guardedRegister, { runner: "bun-options-self-test" })).not.toThrow();

  const context = diagnostics.createTestContext({
    id: "bun-diagnostic-context-self-test",
    name: "diagnostic context lifecycle",
    file: "diagnostics.bun.test.tsx",
    runner: "bun:test"
  });
  expect(context.id).toBe("bun-diagnostic-context-self-test");
  await diagnostics.withTestContext(context, async () => {
    expect(diagnostics.currentTestContext().id).toBe(context.id);
    diagnostics.reportAutomaticTestContext("diagnostic runtime context", {
      initialState: { fixture: "declared under isolated AsyncLocalStorage context" },
      callbackParameters: { values: [1, 2], argumentCount: 2 },
      expected: { status: "PASS" },
      actual: { status: "PASS" }
    });
    await Promise.resolve();
    expect(diagnostics.currentTestContext().id).toBe(context.id);
  });
  expect(diagnostics.currentTestContext()).toBeDefined();

  // Keep failure-path traces out of this testcase's own gate ledger; they are
  // intentionally asserted here and are separately inspected in JSONL.
  await diagnostics.withTestContext(null, async () => {
    const tracedAdd = diagnostics.traceDiagnosticCall("synthetic-add", (a, b) => a + b);
    expect(tracedAdd(2, 3)).toBe(5);

    const tracedThrow = diagnostics.traceDiagnosticCall("synthetic-throw", () => {
      throw new Error("synthetic traced failure");
    });
    expect(() => tracedThrow()).toThrow("synthetic traced failure");

    const tracedAsync = diagnostics.traceDiagnosticCall("synthetic-async", async value => value * 2);
    await expect(tracedAsync(4)).resolves.toBe(8);

    const tracedAsyncReject = diagnostics.traceDiagnosticCall("synthetic-async-reject", async () => {
      throw new Error("synthetic async rejection");
    });
    await expect(tracedAsyncReject()).rejects.toThrow("synthetic async rejection");
  });

  const isolatedAssert = diagnostics.createDiagnosticAssert(assert, {
    runner: "bun-diagnostics-assert-self-test",
    isolateTestContext: true
  });
  expect(isolatedAssert(true)).toBeUndefined();
  isolatedAssert.strictEqual("same", "same");
  expect(() => isolatedAssert.strictEqual("actual", "expected")).toThrow();
  isolatedAssert.throws(() => { throw new Error("expected assertion throw"); }, /expected assertion throw/);
  await isolatedAssert.rejects(Promise.reject(new Error("expected assertion rejection")), /expected assertion rejection/);

  const diagnosticLines = readFileSync(output, "utf8").split(/\r?\n/).filter(Boolean);
  expect(diagnosticLines.length).toBeGreaterThan(1);
  const records = diagnosticLines.map(line => JSON.parse(line));
  const tracedEvents = records.filter(record =>
    ["GATE_CALL_RESULT", "GATE_CALL_THROW"].includes(record.event) &&
    String(record.gate || "").startsWith("synthetic-")
  );
  expect(tracedEvents.some(record => record.gate === "synthetic-add" && record.status === "PASS")).toBe(true);
  expect(tracedEvents.some(record => record.gate === "synthetic-throw" && record.status === "FAIL")).toBe(true);
  expect(tracedEvents.some(record => record.gate === "synthetic-async" && record.status === "PASS")).toBe(true);
  expect(tracedEvents.some(record => record.gate === "synthetic-async-reject" && record.status === "FAIL")).toBe(true);

  const assertionEvents = records.filter(record =>
    record.runner === "bun-diagnostics-assert-self-test" &&
    record.event === "GATE_RESULT" && String(record.gate).startsWith("assertion:")
  );
  expect(assertionEvents.some(record => record.gate === "assertion:strictEqual" && record.status === "PASS")).toBe(true);
  expect(assertionEvents.some(record => record.gate === "assertion:strictEqual" && record.status === "FAIL")).toBe(true);
  expect(assertionEvents.some(record => record.gate === "assertion:throws" && record.status === "PASS")).toBe(true);
  expect(assertionEvents.some(record => record.gate === "assertion:rejects" && record.status === "PASS")).toBe(true);
});
