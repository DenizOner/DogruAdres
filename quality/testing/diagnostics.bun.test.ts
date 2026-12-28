import { readFileSync } from "node:fs";
import { expect, test } from "bun:test";
import diagnostics from "./diagnostics.cjs";

test("Bun preload records test lifecycle and matcher gate results in the common JSONL stream", (t) => {
  diagnostics.reportTestContext(t, {
    initialState: { fixture: "synthetic Bun test process", services: "none" },
    inputData: { matcher: "toBe", actual: 42, expected: 42 },
    intermediateGateResults: [],
    expected: { matcherResult: "PASS" },
    actual: { status: "RUNNING" }
  });
  const output = process.env.DA_TEST_DIAGNOSTICS_FILE;
  expect(output).toBeDefined();
  expect(readFileSync(output, "utf8")).toContain("TEST_CASE_START");
  expect(42).toBe(42);
});
