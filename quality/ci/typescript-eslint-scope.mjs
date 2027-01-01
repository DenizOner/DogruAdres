// CI-QUALITY-SCOPE-v1
// Select only the workspace checks affected by a PR/push.
// Unknown paths or incomplete Git evidence fail closed to all workspaces.
import { execFileSync } from "node:child_process";
import { appendFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

export const QUALITY_WORKSPACES = Object.freeze([
  { key: "admin", name: "@acme/admin", directory: "apps/admin" },
  { key: "vendor", name: "@acme/vendor", directory: "apps/vendor" },
  { key: "storefront", name: "@mercurjs/storefront", directory: "apps/storefront" },
  { key: "api", name: "@acme/api", directory: "packages/api" },
]);

const CODE_FILE = /\.(?:[cm]?[jt]sx?)$/i;
const JSON_INPUT = /\.json$/i;
const GENERATED_PATH = /(?:^|\/)(?:node_modules|dist|coverage|\.next|\.medusa|\.mercur|\.cache)(?:\/|$)/;
const EMPTY_PACKAGE = () => ({ typecheck: false, lint: "none", files: [] });

function allWorkspaces(reason, changedFiles = []) {
  return {
    version: 1,
    mode: "full-fallback",
    reason,
    changedFiles,
    packages: QUALITY_WORKSPACES.map((workspace) => ({
      ...workspace, typecheck: true, lint: "full", files: [],
    })),
  };
}

function isDocumentationOrCiOnly(path) {
  const lower = path.toLowerCase();
  return lower.endsWith(".md") ||
    lower.startsWith("docs/") ||
    lower.startsWith(".agents/skills/") ||
    lower.startsWith(".github/workflows/") ||
    lower.startsWith(".github/actions/") ||
    lower.startsWith("quality/") ||
    path === "AGENTS.md" ||
    path === "README.md" ||
    path === "turbo.json";
}

// These repository-level policy inputs are validated by their dedicated CI jobs,
// but they are not TypeScript/JavaScript sources or ESLint configuration.
// Keep them out of the TS/ESLint scope without treating them as documentation.
function isNonTypescriptEslintInput(path) {
  // Operational shell scripts and their contract tests have dedicated Bash
  // validation; they cannot affect TypeScript or ESLint workspace results.
  return path === "codecov.yml" ||
    path === "infra/redis/users.acl.template" ||
    path.startsWith("scripts/operations/");
}

function isStaticAsset(path) {
  return /\.(?:css|scss|sass|less|svg|png|jpe?g|gif|webp|ico|woff2?|ttf|map)$/i.test(path);
}

function isEslintConfig(path) {
  const base = path.split("/").at(-1) ?? "";
  return /^eslint\.config\.(?:[cm]?js|json)$/i.test(base) ||
    /^\.eslintrc(?:\..+)?$/i.test(base);
}

function isTypeScriptProjectConfig(path) {
  const base = path.split("/").at(-1) ?? "";
  return /^tsconfig(?:\..+)?\.json$/i.test(base) ||
    /^(?:vite|next|medusa)-config\.(?:[cm]?js|ts)$/i.test(base);
}

function comparableManifest(manifest) {
  if (!manifest || typeof manifest !== "object" || Array.isArray(manifest)) return null;
  const copy = { ...manifest };
  delete copy.scripts;
  return JSON.stringify(copy);
}

/**
 * Pure classifier. manifestChanges maps changed package.json paths to
 * { nonScriptFieldsChanged, checkTypesChanged, lintChanged, lintScriptAdded }.
 */
export function classifyTypescriptEslintScope(
  changedFiles,
  { manifestChanges = {}, deletedFiles = [], forceFull = false } = {},
) {
  if (forceFull) return allWorkspaces("manual_full_scope");
  if (!Array.isArray(changedFiles) ||
      changedFiles.some((path) => typeof path !== "string" || path.length === 0)) {
    return allWorkspaces("invalid_changed_file_list");
  }

  const normalized = [...new Set(changedFiles)].sort();
  if (!Array.isArray(deletedFiles) ||
      deletedFiles.some((path) => typeof path !== "string" || !path.length)) {
    return allWorkspaces("invalid_deleted_file_list", normalized);
  }
  const deleted = new Set(deletedFiles);
  if (normalized.length === 0) {
    return { version: 1, mode: "no-code", reason: "empty_diff", changedFiles: [], packages: [] };
  }

  const packageScopes = new Map(
    QUALITY_WORKSPACES.map((workspace) => [workspace.key, {
      ...workspace, ...EMPTY_PACKAGE(),
    }]),
  );
  const addAll = (reason) => allWorkspaces(reason, normalized);
  let globalFull = false;
  const unknownPaths = [];

  for (const path of normalized) {
    // This generated declaration is a shared contract imported by API and
    // dashboard/storefront workspaces; changes must re-check every consumer.
    if (path === "packages/api/.mercur/routes.d.ts") {
      for (const pkg of packageScopes.values()) pkg.typecheck = true;
      continue;
    }
    if (isDocumentationOrCiOnly(path) || isNonTypescriptEslintInput(path) || isStaticAsset(path) || GENERATED_PATH.test(path)) continue;

    // Root dependency/toolchain changes can affect every workspace.
    if (path === "bun.lock" || path === "bun.lockb" || path === "bunfig.toml") {
      globalFull = true;
      continue;
    }
    if (path === "package.json") {
      const change = manifestChanges[path];
      if (!change) return addAll("root_manifest_comparison_unavailable");
      if (change.nonScriptFieldsChanged) globalFull = true;
      else {
        if (change.checkTypesChanged) {
          for (const pkg of packageScopes.values()) pkg.typecheck = true;
        }
        if (change.lintChanged && !change.lintScriptAdded) {
          for (const pkg of packageScopes.values()) {
            pkg.lint = "full";
            pkg.files = [];
          }
        }
      }
      continue;
    }
    const workspace = QUALITY_WORKSPACES.find((candidate) =>
      path.startsWith(candidate.directory + "/"));

    // The repository-root TypeScript base config is shared by every workspace.
    // It requires all TypeScript projects, but does not change ESLint rules.
    if (!workspace && /^tsconfig(?:\..+)?\.json$/i.test(path)) {
      for (const pkg of packageScopes.values()) pkg.typecheck = true;
      continue;
    }

    // A root ESLint config changes the lint policy for every workspace.
    // Workspace-local ESLint configs are handled after the owning package
    // has been identified, so unrelated workspace linters stay skipped.
    if (isEslintConfig(path) && !workspace) {
      for (const pkg of packageScopes.values()) {
        pkg.lint = "full";
        pkg.files = [];
      }
      continue;
    }
    if (!workspace) {
      unknownPaths.push(path);
      continue;
    }

    const relativePath = path.slice(workspace.directory.length + 1);
    const pkg = packageScopes.get(workspace.key);

    if (relativePath === "package.json") {
      const change = manifestChanges[path];
      if (!change) return addAll("workspace_manifest_comparison_unavailable");
      if (change.nonScriptFieldsChanged) {
        // Package exports/dependencies can affect every workspace consumer.
        // Recheck all project graphs; the lockfile/toolchain path decides when
        // a complete lint is also justified.
        for (const dependent of packageScopes.values()) dependent.typecheck = true;
      } else {
        // Project-check script changes require a TypeScript project run.
        if (change.checkTypesChanged) pkg.typecheck = true;
        // A changed pre-existing lint script can alter lint coverage/flags,
        // so run its workspace task. A newly added lint script is exercised
        // against files explicitly changed alongside it, if any.
        if (change.lintChanged && !change.lintScriptAdded) {
          pkg.lint = "full";
          pkg.files = [];
        }
      }
      continue;
    }

    if (isTypeScriptProjectConfig(path)) {
      pkg.typecheck = true;
      if (JSON_INPUT.test(relativePath)) continue;
    }

    if (isEslintConfig(path)) {
      if (deleted.has(path)) {
        // Removing a local ESLint config changes the package's effective
        // lint rules, so validate the package under its fallback config.
        pkg.lint = "full";
        pkg.files = [];
      } else {
        // Validate a changed config without linting thousands of untouched
        // legacy files; changed source files in this PR are added below.
        pkg.lint = "changed";
        pkg.files.push(relativePath);
      }
      continue;
    }

    if (CODE_FILE.test(relativePath)) {
      // A deleted module can break imports and project compilation, but it
      // no longer exists on disk and must not be passed to ESLint.
      pkg.typecheck = true;
      if (!deleted.has(path) && pkg.lint !== "full") {
        pkg.lint = "changed";
        pkg.files.push(relativePath);
      }
      continue;
    }

    // JSON imported by TypeScript (for example locale resources) can alter
    // consumer types even though ESLint cannot lint JSON itself.
    if (JSON_INPUT.test(relativePath)) {
      pkg.typecheck = true;
      continue;
    }

    if (isStaticAsset(relativePath) || relativePath.toLowerCase().endsWith(".md")) continue;
    unknownPaths.push(path);
  }

  if (globalFull) return addAll("root_toolchain_or_dependency_change");
  if (unknownPaths.length > 0) {
    return addAll("unclassified_paths: " + unknownPaths.join(", "));
  }

  const packages = [...packageScopes.values()]
    .map((pkg) => ({ ...pkg, files: [...new Set(pkg.files)].sort() }))
    .filter((pkg) => pkg.typecheck || pkg.lint !== "none");

  return {
    version: 1,
    mode: packages.length ? "impact-scoped" : "no-code",
    reason: packages.length ? "workspace_file_impact" : "no_typescript_or_eslint_inputs",
    changedFiles: normalized,
    packages,
  };
}

function readManifestAt(ref, path) {
  try {
    const content = execFileSync("git", ["show", `${ref}:${path}`], { encoding: "utf8" });
    return JSON.parse(content);
  } catch {
    return null;
  }
}

function compareManifest(refBase, refHead, path) {
  const before = readManifestAt(refBase, path);
  const after = readManifestAt(refHead, path);
  if (!before || !after) return null;
  return {
    nonScriptFieldsChanged: comparableManifest(before) !== comparableManifest(after),
    checkTypesChanged: before.scripts?.["check-types"] !== after.scripts?.["check-types"],
    lintChanged: before.scripts?.lint !== after.scripts?.lint,
    lintScriptAdded: before.scripts?.lint === undefined &&
      typeof after.scripts?.lint === "string",
  };
}

function changedFilesBetween(base, head) {
  // --no-renames produces an explicit deletion + addition pair. Deletions
  // still trigger TypeScript checks, but are excluded from ESLint file args.
  const output = execFileSync("git", [
    "diff", "--name-status", "-z", "--no-renames", "--diff-filter=ACMRTD", base, head,
  ], { encoding: "buffer" });
  const entries = output.toString("utf8").split("\0").filter(Boolean);
  const files = [];
  const deletedFiles = [];
  for (let index = 0; index < entries.length; index += 2) {
    const status = entries[index];
    const filename = entries[index + 1];
    if (!status || !filename) throw new Error("Malformed Git name-status diff");
    files.push(filename);
    if (status.startsWith("D")) deletedFiles.push(filename);
  }
  return { files, deletedFiles };
}

function parseArgs(args) {
  const result = {};
  for (let index = 0; index < args.length; index += 1) {
    const value = args[index];
    if (value === "--base") result.base = args[++index];
    else if (value === "--head") result.head = args[++index];
    else if (value === "--output") result.output = args[++index];
    else if (value === "--full") result.full = args[++index] === "true";
    else throw new Error(`Unknown argument: ${value}`);
  }
  return result;
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!args.output) throw new Error("--output is required");

  let scope;
  if (args.full) {
    scope = classifyTypescriptEslintScope([], { forceFull: true });
  } else if (!args.base || !args.head ||
             !/^[0-9a-f]{40}$/i.test(args.base) ||
             !/^[0-9a-f]{40}$/i.test(args.head)) {
    scope = allWorkspaces("missing_or_invalid_git_range");
  } else {
    try {
      const { files, deletedFiles } = changedFilesBetween(args.base, args.head);
      const manifests = {};
      const manifestPaths = files.filter((file) =>
        file === "package.json" || /^(?:apps\/[^/]+|packages\/[^/]+)\/package\.json$/.test(file));
      for (const path of manifestPaths) manifests[path] = compareManifest(args.base, args.head, path);
      scope = classifyTypescriptEslintScope(files, {
        manifestChanges: manifests,
        deletedFiles,
      });
    } catch (error) {
      scope = allWorkspaces("git_diff_failed: " + String(error));
    }
  }

  writeFileSync(args.output, JSON.stringify(scope, null, 2) + "\n");
  if (process.env.GITHUB_OUTPUT) {
    appendFileSync(process.env.GITHUB_OUTPUT, [
      `has_checks=${scope.packages.length > 0}`,
      `has_typechecks=${scope.packages.some((pkg) => pkg.typecheck)}`,
      `has_lint=${scope.packages.some((pkg) => pkg.lint !== "none")}`,
      `scope_mode=${scope.mode}`,
      `scope_reason=${scope.reason.replace(/[\r\n]/g, " ")}`,
      `scope_file=${args.output}`,
      "",
    ].join("\n"));
  }

  process.stdout.write(
    `TypeScript/ESLint scope: ${scope.mode} — ${scope.reason}\n` +
    scope.packages.map((pkg) =>
      `  ${pkg.name}: typecheck=${pkg.typecheck}, lint=${pkg.lint}` +
      (pkg.files.length ? ` (${pkg.files.length} changed file(s))` : ""),
    ).join("\n") + "\n",
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { main(); } catch (error) {
    process.stderr.write(String(error) + "\n");
    process.exitCode = 1;
  }
}
