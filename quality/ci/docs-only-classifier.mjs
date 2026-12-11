// Thin compatibility wrapper (bootstrap fallback only). The single decision
// source is ci-impact-plan.mjs; this file keeps the legacy docs-only CLI
// contract (docs_only / classification outputs) for trusted bases that do not
// yet contain the planner. New workflows must use ci-impact-plan.mjs.
import { appendFileSync, readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { REPOSITORY, MAX_CHANGED_FILES, isAllowedDocumentPath,
  classifyDocsOnlyFiles, fetchPullRequestContext } from "./ci-impact-plan.mjs";

export { REPOSITORY, MAX_CHANGED_FILES, isAllowedDocumentPath };
export const classifyChangedFiles = (files, declaredCount) => classifyDocsOnlyFiles(files, declaredCount);

const full = reason => ({ mode: "full", docsOnly: false, reason });

export async function classifyGithubPullRequest(event, opts = {}) {
  const ctx = await fetchPullRequestContext(event, { ...opts, treeCheck: "docs-only" });
  if (!ctx.ok) return full(ctx.reason);
  if (ctx.mainSha !== ctx.baseSha) return full("main_version_changed");
  return classifyDocsOnlyFiles(ctx.files, ctx.declaredCount);
}

async function main() {
  let result = full("invalid_event");
  try {
    const event = JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, "utf8"));
    result = await classifyGithubPullRequest(event, {
      eventName: process.env.GITHUB_EVENT_NAME, repository: process.env.GITHUB_REPOSITORY,
      token: process.env.GITHUB_TOKEN
    });
  } catch { result = full("invalid_event"); }
  process.stdout.write("CI file-classification: " + result.mode + " (" + result.reason + ")\n");
  if (process.env.GITHUB_OUTPUT) {
    appendFileSync(process.env.GITHUB_OUTPUT,
      "docs_only=" + String(result.docsOnly) + "\nclassification=" + result.mode + "\n");
  } else if (process.env.GITHUB_ACTIONS === "true") {
    process.stderr.write("GITHUB_OUTPUT missing: cannot publish classification\n");
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main();
}
