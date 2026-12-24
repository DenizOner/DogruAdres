import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  fingerprint, latestTrustedPulseComment, md, publishPulse, renderPulse, validateTrustedExecution,
} from "./repo-pulse.mjs";

const state = (date = "2026-10-24T10:00:00Z", headChecks = "2 HEAD kontrolü") => ({
  mainProtected: false, openPullCount: 1,
  issues: [{ number: 147, state: "open", updated: date }],
  pullRequests: [{ number: 227, draft: true, sha: "f2d947e2d578cecd0ea3dbf259bbf244fa2d1b4c", headChecks }],
});
const bot = (body) => ({ user: { login: "github-actions[bot]", type: "Bot" }, body });
const user = (body) => ({ user: { login: "DenizOner", type: "User" }, body });
const managed = (content) => `<!-- DA-GOVERNANCE-PULSE-245:v1:${fingerprint(content)} -->\n${content}`;

function fixture(pages, fail = null) {
  const posts = [], paths = [];
  const api = async (path, opts = {}) => {
    paths.push(path);
    if (fail === "read" && !opts.method) throw Error("Synthetic HTTP 503");
    if (opts.method === "POST") {
      if (fail === "post") throw Error("Synthetic HTTP 500");
      posts.push(JSON.parse(opts.body)); return { id: 1 };
    }
    const page = +new URL("https://example.test" + path).searchParams.get("page");
    return pages[page - 1] ?? [];
  };
  return { api, posts, paths };
}

test("Markdown escaping and no product-acceptance masquerade", () => {
  assert.equal(md("<token>|next\nline"), "&lt;token&gt;&#124;next line");
  const s = renderPulse(state());
  assert.match(s, /ETKİN DEĞİL/);
  assert.match(s, /gerçek tarayıcı\/HTTP\/PG kabulüyle eşdeğer değildir/);
});

test("rename-safe changed-path discovery retains both old and new browser input paths", () => {
  const root = mkdtempSync(join(tmpdir(), "dogruadres-rename-paths-"));
  try {
    const git = (...args) => execFileSync("git", ["-C", root, ...args], { encoding: "utf8" });
    git("init", "--quiet");
    git("config", "user.name", "CI test");
    git("config", "user.email", "ci@example.test");
    writeFileSync(join(root, "Chip.tsx"), "export const Chip = 1;\\n");
    git("add", "Chip.tsx");
    git("commit", "--quiet", "-m", "add tracked browser input");
    const base = git("rev-parse", "HEAD").trim();
    git("mv", "Chip.tsx", "RenamedChip.tsx");
    git("commit", "--quiet", "-m", "rename browser input");
    const head = git("rev-parse", "HEAD").trim();

    const changed = git("diff", "--no-renames", "--name-only", "-z", base, head)
      .split("\0").filter(Boolean).sort();
    assert.deepEqual(changed, ["Chip.tsx", "RenamedChip.tsx"]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("Foundation captures snapshot and feedback inventory as one bounded matching pair", () => {
  const workflow = readFileSync(new URL("../../.github/workflows/identity-organization-foundation.yml", import.meta.url), "utf8");
  const at = workflow.indexOf("name: Live read-only review metadata contract");
  assert.ok(at >= 0, "the read-only live evidence step must exist");
  const end = workflow.indexOf("\n      - name:", at + 1);
  const block = workflow.slice(at, end < 0 ? workflow.length : end);

  assert.match(block, /for attempt in 1 2 3/);
  assert.equal(block.split(': > "$error_path"').length - 1, 2,
    "each read must clear its own prior diagnostic before a new attempt");
  const snapshotAt = block.indexOf("review-gate.mjs snapshot");
  const inventoryAt = block.indexOf("review-gate.mjs pre-resume");
  const pairAt = block.indexOf(".feedbackVersion == $version");
  assert.equal(block.includes(".gapFeedbackVersion == $version"), false,
    "GAP freshness intentionally excludes GAP records and is not the full feedback inventory digest");
  assert.match(block, /\\.feedbackVersion \\| test\("\^\[a-f0-9\]\{64\}\$"\\)/);
  const snapshotWriteAt = block.indexOf('> "$snapshot_path"');
  const inventoryWriteAt = block.indexOf('> "$feedback_path"');
  assert.ok(snapshotAt >= 0 && inventoryAt > snapshotAt,
    "both live reads must happen in the same bounded retry loop");
  assert.ok(pairAt > inventoryAt,
    "the snapshot and inventory feedback versions must match before publication");
  assert.ok(snapshotWriteAt > pairAt && inventoryWriteAt > pairAt,
    "neither file may be published before pair validation");
  assert.equal((block.match(/grep -Fq 'PR evidence changed during check'/g) ?? []).length, 2,
    "both live-read failure points must retry only the known transient condition");
  assert.ok(block.includes('test -s "$snapshot_path"'));
  assert.ok(block.includes('test -s "$feedback_path"'));
});

test("fingerprint hashes only meaningfully visible report", () => {
  const a = renderPulse(state());
  assert.equal(a, renderPulse(state("2026-10-24T23:59:00Z")));
  assert.equal(fingerprint(a), fingerprint(renderPulse(state("2026-10-24T23:59:00Z"))));
  assert.notEqual(fingerprint(a), fingerprint(renderPulse(state("2026-10-25T10:00:00Z"))));
  assert.notEqual(fingerprint(a), fingerprint(renderPulse(state(undefined, "1 başarısız kontrol"))));
});

test("fake bot identity or malformed marker does not suppress a comment", async () => {
  const s = renderPulse(state());
  assert.equal(latestTrustedPulseComment([user(managed(s))]), undefined);
  assert.equal(latestTrustedPulseComment([bot("<!-- DA-GOVERNANCE-PULSE-245:v1:notahash -->\nhello")]), undefined);
  const f = fixture([[user(managed(s))]]);
  assert.equal(await publishPulse(f.api, 245, s), "posted");
  assert.deepEqual(f.posts, [{ body: managed(s) }]);
});

test("pagination reads later bot comment and deduplicates without POST", async () => {
  const s = renderPulse(state());
  const hundred = Array.from({ length: 100 }, () => user("irrelevant"));
  const f = fixture([hundred, [bot(managed(s))]]);
  assert.equal(await publishPulse(f.api, 245, s), "unchanged");
  assert.equal(f.paths.length, 2);
  assert.equal(f.posts.length, 0);
});

test("same visible report after a hidden timestamp change emits no comment", async () => {
  const s = renderPulse(state());
  const f = fixture([[bot(managed(s))]]);
  assert.equal(await publishPulse(f.api, 245, renderPulse(state("2026-10-24T23:10:00Z"))), "unchanged");
  assert.equal(f.posts.length, 0);
});

test("new visible state posts once, only to canonical Issue #245", async () => {
  const s = renderPulse(state());
  const f = fixture([[]]);
  assert.equal(await publishPulse(f.api, 245, s), "posted");
  assert.equal(f.posts.length, 1);
  assert.equal(f.paths.at(-1), "/issues/245/comments");
  await assert.rejects(publishPulse(f.api, 208, s), /Unexpected target Issue/);
  assert.equal(f.posts.length, 1);
});

test("read failures, write failures and 100 full pages fail closed", async () => {
  const s = renderPulse(state());
  const failedRead = fixture([], "read");
  await assert.rejects(publishPulse(failedRead.api, 245, s), /HTTP 503/);
  assert.equal(failedRead.posts.length, 0);
  await assert.rejects(publishPulse(fixture([[]], "post").api, 245, s), /HTTP 500/);
  const pages = Array.from({ length: 100 }, () => Array.from({ length: 100 }, () => user("x")));
  const cap = fixture(pages);
  await assert.rejects(publishPulse(cap.api, 245, s), /pagination safety limit/);
  assert.equal(cap.posts.length, 0);
});

test("write-capable runner must come from trusted default branch and event", () => {
  const good = {
    repository: "DenizOner/DogruAdres", issueNumber: 245, ref: "refs/heads/main",
    workflowRef: "DenizOner/DogruAdres/.github/workflows/governance-automation.yml@refs/heads/main",
    eventName: "workflow_dispatch",
  };
  assert.doesNotThrow(() => validateTrustedExecution(good));
  assert.doesNotThrow(() => validateTrustedExecution({ ...good, eventName: "schedule" }));
  for (const variant of [
    { ref: "refs/heads/feature" },
    { eventName: "pull_request" },
    { issueNumber: 208 },
    { repository: "attacker/fork" },
    { workflowRef: "DenizOner/DogruAdres/.github/workflows/governance-automation.yml@refs/heads/dev" },
  ]) assert.throws(() => validateTrustedExecution({ ...good, ...variant }), /Untrusted/);
});

test("privileged workflow source is explicitly locked to main", () => {
  const y = readFileSync(new URL("../../.github/workflows/governance-automation.yml", import.meta.url), "utf8");
  assert.match(y, /github\.ref == 'refs\/heads\/main'/);
  assert.match(y, /github\.repository == 'DenizOner\/DogruAdres'/);
  assert.match(y, /Checkout trusted default-branch source[\s\S]*?ref: main/);
  assert.doesNotMatch(y, /pull_request_target/);
});

test("governance PRs do not install Chromium unless browser inputs change", () => {
  const y = readFileSync(new URL("../../.github/workflows/governance-automation.yml", import.meta.url), "utf8");
  assert.match(y, /Detect changed governance and browser inputs/);

  // The event path filter must dispatch the workflow for every exact browser
  // dependency inspected by the in-workflow changed-file classifier.
  const triggerPaths = y.split(/^    paths:\s*$/m)[1]?.split(/^  workflow_dispatch:/m)[0] ?? "";
  assert.ok(triggerPaths.includes("'quality/automation/**'"));
  assert.ok(triggerPaths.includes("'quality/governance/**'"));
  for (const source of [
  "bun.lock",
  "package.json",
  "apps/storefront/package.json",
  "apps/storefront/src/components/atoms/Chip/Chip.tsx",
  "apps/storefront/src/components/cells/ActiveFilterElement/ActiveFilterElement.tsx",
  "apps/storefront/src/hooks/useFilters.tsx",
  "apps/storefront/src/hooks/useUpdateSearchParams.ts",
  "apps/storefront/src/lib/helpers/hreflang.ts",
  "apps/storefront/src/lib/utils.ts",
  "apps/storefront/src/lib/helpers/sanitize-rich-text.ts",
  "apps/storefront/src/lib/helpers/serialize-json-ld.ts"
]) {
    assert.ok(triggerPaths.includes("'" + source + "'"),
      "pull_request path filter must trigger for browser input: " + source);
  }
  assert.match(y, /git diff --no-renames --name-only -z/);
  const hygiene = readFileSync(new URL("../../.github/workflows/ci-workflow-and-secret-hygiene.yml", import.meta.url), "utf8");
  assert.match(hygiene, /git diff --no-renames --name-only/,
    "workflow/secret hygiene path detection must preserve the old path of renamed files");
  assert.match(y, /GITHUB_SHA/);
  assert.match(y, /governance-changed-files\.bin/);
  assert.match(y, /decode\("utf-8"\)\.split\("\\0"\)/);
  assert.match(y, /path\.startswith\("quality\/automation\/"\)/);
  assert.match(y, /path\.startswith\("quality\/e2e\/"\)/);
  for (const source of [
    "bun.lock",
    "package.json",
    "apps/storefront/package.json",
    "apps/storefront/src/components/atoms/Chip/Chip.tsx",
    "apps/storefront/src/components/cells/ActiveFilterElement/ActiveFilterElement.tsx",
    "apps/storefront/src/hooks/useFilters.tsx",
    "apps/storefront/src/hooks/useUpdateSearchParams.ts",
    "apps/storefront/src/lib/helpers/hreflang.ts",
    "apps/storefront/src/lib/utils.ts",
    "apps/storefront/src/lib/helpers/sanitize-rich-text.ts",
    "apps/storefront/src/lib/helpers/serialize-json-ld.ts",
  ]) {
    assert.ok(y.includes('"' + source + '"'), "Chromium scope is missing a real bundle dependency: " + source);
  }
  assert.match(y, /browser_page\.fullmatch\(path\)/);
  assert.match(y, /Governance unit and contract tests\n\s+if:.*steps\.scope\.outputs\.automation/);
  assert.match(y, /node --test quality\/automation\/\*\.test\.mjs quality\/governance\/\*\.test\.mjs/);
  assert.match(y, /path\.startswith\("quality\/governance\/"\)/);
  for (const step of [
    "Setup Bun for locked storefront component dependencies",
    "Install existing locked dependencies",
    "Bundle actual SellerHeading with synthetic child widgets",
    "Install isolated free Playwright tooling",
    "Chromium tooling, SellerHeading and JSON-LD security checks",
  ]) {
    const at = y.indexOf("name: " + step);
    assert.ok(at >= 0, "Missing step: " + step);
    const next = y.indexOf("\n      - name:", at + 1);
    const block = y.slice(at, next < 0 ? y.length : next);
    assert.match(block, /steps\.scope\.outputs\.browser/);
  }
});
