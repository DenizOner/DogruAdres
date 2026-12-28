import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { expect, test, reportTestContext } from "./bun-test.mjs";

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

  const matcherGate = readFileSync(output, "utf8").split(/\r?\n/)
    .filter(Boolean).map((line) => JSON.parse(line))
    .find((record) =>
      record.event === "GATE_RESULT" &&
      record.gate === "assertion:toBe" &&
      record.testName === firstTestName
    );
  expect(matcherGate).toBeDefined();
  expect(matcherGate.status).toBe("PASS");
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
