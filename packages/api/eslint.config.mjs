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
]);
