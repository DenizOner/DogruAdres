import assert from "node:assert/strict"
import test from "node:test"
import { execFileSync } from "node:child_process"
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { getChangedCodecovSources } from "./coverage-baseline-required.mjs"
import {
  isTrustedBaselineRun,
  isPendingTrustedBaselineRun,
  hasTrustedBaselineArtifact,
} from "./coverage-baseline-required.mjs"

const SHA = "5e06792bdcafbde0dfbe8501ff59a8f88043ef74"

test("trusted baseline requires exact main SHA, workflow, trusted event and successful completion", () => {
  const good = {
    head_sha: SHA,
    head_branch: "main",
    path: ".github/workflows/coverage-main-baseline.yml",
    event: "push",
    status: "completed",
    conclusion: "success",
  }
  assert.equal(isTrustedBaselineRun(good, SHA), true)
  for (const bad of [
    { ...good, head_sha: "a".repeat(40) },
    { ...good, head_branch: "feature/branch" },
    { ...good, path: ".github/workflows/identity-organization-foundation.yml" },
    { ...good, event: "pull_request" },
    { ...good, status: "in_progress" },
    { ...good, conclusion: "failure" },
    { ...good, conclusion: "cancelled" },
  ]) assert.equal(isTrustedBaselineRun(bad, SHA), false)
})


test("pending exact-main baseline runs are waited for instead of failing a concurrent PR workflow", () => {
  const good = {
    head_sha: SHA,
    head_branch: "main",
    path: ".github/workflows/coverage-main-baseline.yml",
    event: "push",
    status: "in_progress",
  }
  assert.equal(isPendingTrustedBaselineRun(good, SHA), true)
  assert.equal(isPendingTrustedBaselineRun({ ...good, status: "queued" }, SHA), true)
  assert.equal(isPendingTrustedBaselineRun({ ...good, status: "waiting" }, SHA), true)
  for (const bad of [
    { ...good, head_sha: "a".repeat(40) },
    { ...good, head_branch: "feature/branch" },
    { ...good, path: ".github/workflows/identity-organization-foundation.yml" },
    { ...good, event: "pull_request" },
    { ...good, status: "completed" },
  ]) assert.equal(isPendingTrustedBaselineRun(bad, SHA), false)
})

test("trusted baseline requires the exact non-expired non-empty artifact", () => {
  const valid = { name: "dogruadres-main-baseline-" + SHA, expired: false, size_in_bytes: 1024 }
  assert.equal(hasTrustedBaselineArtifact([valid], SHA), true)
  assert.equal(hasTrustedBaselineArtifact([{ ...valid, expired: true }], SHA), false)
  assert.equal(hasTrustedBaselineArtifact([{ ...valid, size_in_bytes: 0 }], SHA), false)
  assert.equal(hasTrustedBaselineArtifact([{ ...valid, name: "dogruadres-main-baseline-other" }], SHA), false)
  assert.equal(hasTrustedBaselineArtifact([], SHA), false)
})


test("baseline gate requires baseline only for changed Codecov-eligible production files", () => {
  const root = mkdtempSync(join(tmpdir(), "coverage-baseline-diff-"))
  const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim()
  try {
    git("init", "-b", "main")
    git("config", "user.email", "coverage-test@example.invalid")
    git("config", "user.name", "Coverage Contract Test")
    mkdirSync(join(root, "packages/api/src/modules/dogruadres-quote"), { recursive: true })
    writeFileSync(join(root, "packages/api/src/modules/dogruadres-quote/service.ts"), "export const quote = true\n")
    git("add", ".")
    git("commit", "-m", "base")
    const base = git("rev-parse", "HEAD")

    writeFileSync(join(root, "packages/api/src/modules/dogruadres-quote/service.ts"), "export const quote = false\n")
    mkdirSync(join(root, "apps/storefront"), { recursive: true })
    writeFileSync(join(root, "apps/storefront/next.config.ts"), "export const runtime = true\\n")
    mkdirSync(join(root, "apps/admin"), { recursive: true })
    writeFileSync(join(root, "apps/admin/vite.config.ts"), "export const build = true\\n")
    mkdirSync(join(root, "packages/api/src/modules/dogruadres-quote/migrations"), { recursive: true })
    writeFileSync(join(root, "packages/api/src/modules/dogruadres-quote/migrations/Migration20990101000000.ts"), "export class Migration20990101000000 {}\n")
    mkdirSync(join(root, "packages/api/src/workspaces/features/hr"), { recursive: true })
    writeFileSync(join(root, "packages/api/src/workspaces/features/hr/script.ts"), "export const browserRuntime = true\n")
    mkdirSync(join(root, "apps/admin/src/i18n/__tests__"), { recursive: true })
    writeFileSync(join(root, "apps/admin/src/i18n/__tests__/resource.test.ts"), "export const contract = true\n")
    git("add", ".")
    git("commit", "-m", "PR changes")
    const head = git("rev-parse", "HEAD")

    assert.deepEqual(getChangedCodecovSources(base, head, root), [
      "apps/storefront/next.config.ts",
      "packages/api/src/modules/dogruadres-quote/service.ts",
    ])
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})


test("baseline source selection uses the PR merge-base, not changes made only on main after branch divergence", () => {
  const root = mkdtempSync(join(tmpdir(), "coverage-baseline-merge-base-"))
  const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim()
  try {
    git("init", "-q", "-b", "main")
    git("config", "user.email", "coverage-test@example.invalid")
    git("config", "user.name", "Coverage Baseline Merge-Base Test")
    mkdirSync(join(root, "packages/api/src/modules/x"), { recursive: true })
    mkdirSync(join(root, "packages/api/src/modules/y"), { recursive: true })
    writeFileSync(join(root, "packages/api/src/modules/x/service.ts"), "export const stable = 1\n")
    writeFileSync(join(root, "packages/api/src/modules/y/main-only.ts"), "export const shared = 1\n")
    git("add", ".")
    git("commit", "-q", "-m", "common base")
    git("branch", "pr-head")
    const commonBase = git("rev-parse", "HEAD")

    git("switch", "pr-head")
    writeFileSync(join(root, "packages/api/src/modules/x/service.ts"), "export const stable = 1\nexport const feature = 2\n")
    git("add", ".")
    git("commit", "-q", "-m", "PR-only source change")
    const head = git("rev-parse", "HEAD")

    git("switch", "main")
    writeFileSync(join(root, "packages/api/src/modules/x/service.ts"), "export const stable = 99\n")
    writeFileSync(join(root, "packages/api/src/modules/y/main-only.ts"), "export const shared = 1\nexport const baseOnly = 2\n")
    git("add", ".")
    git("commit", "-q", "-m", "base-only source changes")
    const latestBase = git("rev-parse", "HEAD")

    assert.equal(git("merge-base", latestBase, head), commonBase)
    assert.deepEqual(getChangedCodecovSources(latestBase, head, root), [
      "packages/api/src/modules/x/service.ts",
    ])
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
