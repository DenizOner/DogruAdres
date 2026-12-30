import assert from "node:assert/strict";
import test from "node:test";

import { classifyTypescriptEslintScope } from "./typescript-eslint-scope.mjs";

test("Oracle operational shell scripts do not trigger TypeScript or ESLint workspaces", () => {
  const scope = classifyTypescriptEslintScope([
    "scripts/operations/deploy-oracle-release.sh",
    "scripts/operations/tests/pm2-boot-persistence.test.sh",
  ]);

  assert.equal(scope.mode, "no-code");
  assert.equal(scope.reason, "no_typescript_or_eslint_inputs");
  assert.deepEqual(scope.packages, []);
});

test("a TypeScript source change remains scoped to its owning workspace", () => {
  const scope = classifyTypescriptEslintScope([
    "scripts/operations/deploy-oracle-release.sh",
    "packages/api/src/workspaces/oracle/example.ts",
  ]);

  assert.equal(scope.mode, "impact-scoped");
  assert.equal(scope.packages.length, 1);
  assert.equal(scope.packages[0].key, "api");
  assert.equal(scope.packages[0].typecheck, true);
  assert.equal(scope.packages[0].lint, "changed");
  assert.deepEqual(scope.packages[0].files, ["src/workspaces/oracle/example.ts"]);
});

test("unknown non-TypeScript paths still fail closed to the full workspace", () => {
  const scope = classifyTypescriptEslintScope(["ops/unrecognized-input.dat"]);

  assert.equal(scope.mode, "full-fallback");
  assert.match(scope.reason, /unclassified_paths/);
  assert.equal(scope.packages.length, 4);
});
