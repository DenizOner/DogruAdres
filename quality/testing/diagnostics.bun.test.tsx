import { readFileSync } from "node:fs";
import { expect } from "bun:test";
import { test, reportTestContext } from "./bun-test.mjs";

test("Bun native JUnit reports individual cases into the common JSONL stream", (t) => {
  reportTestContext(t, {
    initialState: { fixture: "synthetic Bun test process", services: "none" },
    inputData: { matcher: "toBe", actual: 42, expected: 42 },
    intermediateGateResults: [],
    expected: { matcherResult: "PASS" },
    actual: { status: "RUNNING" }
  });
  const output = process.env.DA_TEST_DIAGNOSTICS_FILE;
  expect(output).toBeDefined();
  expect(readFileSync(output, "utf8")).toContain("TEST_CONTEXT");
  expect(readFileSync(output, "utf8")).toContain("TEST_CASE_START")
  expect(readFileSync(output, "utf8")).toContain("TEST_CASE_END");
  expect(42).toBe(42);
  const matcherRecords = readFileSync(output, "utf8");
  expect(matcherRecords).toContain("assertion:toBe");
});
