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
    ],
    rules: {
      "@typescript-eslint/no-explicit-any": "off",
    },
  },
]);
