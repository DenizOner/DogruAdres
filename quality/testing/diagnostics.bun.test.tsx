import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { expect, test, it, reportTestContext } from "./bun-test.mjs";
import { test as nativeTest, expect as nativeExpect } from "bun:test";

const firstTestName = "Bun shared adapter records a real testcase identity and matcher gates";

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
