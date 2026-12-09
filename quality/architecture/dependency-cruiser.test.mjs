import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const config = require("./dependency-cruiser.cjs");

test("dependency-cruiser config defines required ADR boundary rules", () => {
  assert.ok(Array.isArray(config.forbidden), "forbidden rules array must exist");
  const ruleNames = new Set(config.forbidden.map((r) => r.name));
  for (const required of [
    "no-circular-dependencies",
    "no-modules-importing-api-or-workspaces",
    "no-infrastructure-importing-api-or-workspaces",
    "no-apps-importing-api-internals",
    "no-product-source-importing-quality-harness",
  ]) {
    assert.ok(ruleNames.has(required), `missing required rule: ${required}`);
  }
});
