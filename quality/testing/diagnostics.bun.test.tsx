import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { expect, test, it, reportTestContext } from "./bun-test.mjs";
import { test as nativeTest, expect as nativeExpect } from "bun:test";
import { createBunTestOnLoadHandler } from "./bun-plugin-loader.mjs";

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
