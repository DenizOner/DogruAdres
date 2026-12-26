// Runs only the workspace checks selected by typescript-eslint-scope.mjs.
// TypeScript is project-scoped because tsc needs the complete workspace graph;
// ESLint is file-scoped unless that workspace's lint/toolchain config changed.
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

const scriptDirectory = dirname(fileURLToPath(import.meta.url));
const repositoryRoot = resolve(scriptDirectory, "../..");
const scopePath = process.argv[2];

if (!scopePath) {
  process.stderr.write("Usage: node run-typescript-eslint-quality.mjs <scope-json>\n");
  process.exit(2);
}

const scope = JSON.parse(readFileSync(scopePath, "utf8"));
if (!scope || scope.version !== 1 || !Array.isArray(scope.packages)) {
  throw new Error("Invalid TypeScript/ESLint scope document");
}

if (scope.packages.length === 0) {
  process.stdout.write("No TypeScript or ESLint inputs changed; dependency installation skipped.\n");
  process.exit(0);
}

// Bun supports workspace filters and dependency relations (package...).
// Always include the root workspace for shared TypeScript/ESLint toolchain
// dependencies, then include only selected workspaces and their dependencies.
// Frontend workspaces import `@acme/api/_generated`, which imports API route
// sources referencing `@medusajs/framework/*`, so include `@acme/api...`
// whenever any frontend workspace runs TypeScript project checking.
const installArgs = ["install", "--frozen-lockfile", "--filter", "./"];
let needsApiTypes = false;
for (const workspace of scope.packages) {
  if (typeof workspace.name !== "string" || !workspace.name.length) {
    throw new Error("Invalid workspace name in quality scope");
  }
  installArgs.push("--filter", workspace.name + "...");
  if (workspace.typecheck && ["admin", "vendor", "storefront"].includes(workspace.key)) {
    needsApiTypes = true;
  }
}
if (needsApiTypes && !scope.packages.some((workspace) => workspace.key === "api")) {
  installArgs.push("--filter", "@acme/api...");
}
process.stdout.write(
  "Installing selected workspace dependencies: " +
  scope.packages.map((workspace) => workspace.name).join(", ") +
  (needsApiTypes && !scope.packages.some((workspace) => workspace.key === "api") ? " (+ @acme/api types)" : "") +
  "\n",
);
const install = spawnSync("bun", installArgs, {
  cwd: repositoryRoot,
  stdio: "inherit",
  env: process.env,
});
if (install.error) throw install.error;
if (install.status !== 0) process.exit(install.status ?? 1);

function run(workspace, args, description) {
  process.stdout.write(`\n=== ${workspace.name}: ${description} ===\n`);
  const result = spawnSync("bun", args, {
    cwd: resolve(repositoryRoot, workspace.directory),
    stdio: "inherit",
    env: process.env,
  });
  if (result.error) {
    process.stderr.write(String(result.error) + "\n");
    return false;
  }
  return result.status === 0;
}

let failed = false;
for (const workspace of scope.packages) {
  if (workspace.typecheck) {
    if (!run(workspace, ["run", "check-types"], "TypeScript project check")) failed = true;
  }

  if (workspace.lint === "full") {
    // Configuration/toolchain changes can affect the complete package.
    // Keep the zero-warning policy consistent with changed-file lint runs.
    const lintArgs = workspace.key === "api"
      ? ["x", "eslint", "--max-warnings", "0", "src", "medusa-config.ts"]
      : ["x", "eslint", "--max-warnings", "0", "."];
    if (!run(workspace, lintArgs, "full workspace ESLint — zero warnings")) failed = true;
  } else if (workspace.lint === "changed") {
    const files = [...new Set(workspace.files ?? [])]
      .filter((path) => typeof path === "string" && path.length > 0);
    if (files.length === 0) {
      process.stderr.write(`Invalid changed-file lint scope for ${workspace.name}\n`);
      failed = true;
      continue;
    }
    if (!run(
      workspace,
      ["x", "eslint", "--max-warnings", "0", "--", ...files],
      `ESLint on ${files.length} changed file(s)`,
    )) failed = true;
  }
}

if (failed) process.exitCode = 1;
else process.stdout.write("\nScoped TypeScript and ESLint checks passed.\n");
