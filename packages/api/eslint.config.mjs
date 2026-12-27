import js from "@eslint/js";
import globals from "globals";
import tseslint from "typescript-eslint";
import { defineConfig, globalIgnores } from "eslint/config";

// The API workspace uses the same ESLint 9 / typescript-eslint toolchain
// as the dashboard workspaces. Generated output and installed dependencies
// are excluded; authored API source and unit tests remain in scope.
export default defineConfig([
  globalIgnores([
    ".medusa/**",
    ".mercur/**",
    ".cache/**",
    "coverage/**",
    "dist/**",
    "node_modules/**",
  ]),
  {
    files: ["**/*.{js,cjs,mjs,ts,tsx}"],
    extends: [js.configs.recommended, ...tseslint.configs.recommended],
    languageOptions: {
      globals: {
        ...globals.node,
        ...globals.browser,
        ...globals.bun,
        ...globals.jest,
      },
    },
  },
  {
    // Unit tests frequently model Medusa's dynamic container and SQL adapters.
    // Keep the exception test-only; production API code remains subject to the
    // explicit-any rule and all other recommended TypeScript checks.
    files: [
      "**/__tests__/**/*.{js,cjs,mjs,ts,tsx}",
      "integration-tests/postgres/company-launcher.accept.ts",
      "integration-tests/postgres/fixtures/legacy-admin-grant-suite.ts",
      "integration-tests/postgres/job-board.pg16.test.ts",
      // Native PG16/Chrome orchestration drivers use dynamic Medusa container,
      // SQL, HTTP and CDP boundaries. Keep the exception confined to these
      // integration harnesses; unit tests and production modules stay strict.
      "integration-tests/postgres/audit-worker.exec.ts",
      "integration-tests/postgres/native-verification-http.ts",
      "integration-tests/postgres/store-closing-lifecycle.accept.ts",
      // Preserve main's narrowly scoped B19 notification integration exception.
      "integration-tests/postgres/notifications.exec.ts",
    ],
    rules: {
      "@typescript-eslint/no-explicit-any": "off",
    },
  },
]);
