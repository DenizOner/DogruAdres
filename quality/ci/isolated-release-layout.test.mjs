import assert from "node:assert/strict"
import test from "node:test"
import { planReleaseTransition } from "./isolated-release-layout.mjs"

const base = {
  previousRelease: "rel-old",
  nextRelease: "rel-new",
  apiBuildOk: true,
  storefrontBuildOk: true,
  backupVerified: true,
  schemaBackwardCompatible: true,
  migrationOk: true,
  healthcheckOk: true,
}

test("failed API build never changes active release", () => {
  const res = planReleaseTransition({ ...base, apiBuildOk: false })
  assert.equal(res.activeRelease, "rel-old")
  assert.equal(res.markerUpdated, false)
  assert.equal(res.retainPrevious, true)
})

test("failed Storefront build never changes active release", () => {
  const res = planReleaseTransition({ ...base, storefrontBuildOk: false })
  assert.equal(res.activeRelease, "rel-old")
  assert.equal(res.markerUpdated, false)
})

test("unverified backup blocks migration and activation", () => {
  const res = planReleaseTransition({ ...base, backupVerified: false })
  assert.equal(res.activeRelease, "rel-old")
  assert.equal(res.action, "abort_backup_unverified")
})

test("incompatible schema blocks activation", () => {
  const res = planReleaseTransition({ ...base, schemaBackwardCompatible: false })
  assert.equal(res.activeRelease, "rel-old")
  assert.equal(res.action, "abort_schema_incompatible")
})

test("failed migration blocks activation", () => {
  const res = planReleaseTransition({ ...base, migrationOk: false })
  assert.equal(res.activeRelease, "rel-old")
  assert.equal(res.action, "abort_migration_failed")
})

test("failed healthcheck rolls back to previous release", () => {
  const res = planReleaseTransition({ ...base, healthcheckOk: false })
  assert.equal(res.activeRelease, "rel-old")
  assert.equal(res.markerUpdated, false)
  assert.equal(res.action, "rollback_to_previous")
  assert.equal(res.retainPrevious, true)
})

test("full success activates next release and retains previous for rollback", () => {
  const res = planReleaseTransition(base)
  assert.equal(res.activeRelease, "rel-new")
  assert.equal(res.markerUpdated, true)
  assert.equal(res.retainPrevious, true)
})


test("real filesystem activation atomically replaces current and can roll back", async (t) => {
  if (process.platform === "win32") {
    t.skip("POSIX symlink rename semantics are validated on Linux CI")
    return
  }

  const { mkdtempSync, mkdirSync, symlinkSync, readlinkSync, realpathSync, rmSync, writeFileSync } =
    await import("node:fs")
  const { tmpdir } = await import("node:os")
  const { join, relative } = await import("node:path")
  const { activateReleaseSymlink } = await import("./isolated-release-layout.mjs")

  const root = mkdtempSync(join(tmpdir(), "dogruadres-release-"))
  try {
    const releases = join(root, "releases")
    const oldRelease = join(releases, "release-old")
    const newRelease = join(releases, "release-new")
    mkdirSync(oldRelease, { recursive: true })
    mkdirSync(newRelease, { recursive: true })
    writeFileSync(join(oldRelease, "release.txt"), "old")
    writeFileSync(join(newRelease, "release.txt"), "new")
    symlinkSync(relative(root, oldRelease), join(root, "current"), "dir")

    const activated = activateReleaseSymlink({ deploymentRoot: root, releaseId: "release-new" })
    assert.equal(activated.releaseId, "release-new")
    assert.equal(realpathSync(join(root, "current")), realpathSync(newRelease))
    assert.equal(readlinkSync(join(root, "current")), relative(root, newRelease))
    assert.equal(realpathSync(oldRelease), oldRelease, "previous release must remain available")

    const rolledBack = activateReleaseSymlink({ deploymentRoot: root, releaseId: "release-old" })
    assert.equal(rolledBack.releaseId, "release-old")
    assert.equal(realpathSync(join(root, "current")), realpathSync(oldRelease))
    assert.equal(realpathSync(newRelease), newRelease, "failed release artifacts remain available")
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test("real filesystem activation rejects traversal and non-symlink current without changing state", async (t) => {
  if (process.platform === "win32") {
    t.skip("POSIX symlink semantics are validated on Linux CI")
    return
  }

  const { mkdtempSync, mkdirSync, symlinkSync, realpathSync, rmSync, lstatSync, writeFileSync, readFileSync } = await import("node:fs")
  const { tmpdir } = await import("node:os")
  const { join, relative } = await import("node:path")
  const { activateReleaseSymlink } = await import("./isolated-release-layout.mjs")

  const root = mkdtempSync(join(tmpdir(), "dogruadres-release-refuse-"))
  try {
    const releases = join(root, "releases")
    const release = join(releases, "release-safe")
    const outside = join(root, "outside")
    mkdirSync(release, { recursive: true })
    mkdirSync(outside)
    symlinkSync(relative(root, release), join(root, "current"), "dir")
    assert.throws(
      () => activateReleaseSymlink({ deploymentRoot: root, releaseId: "../outside" }),
      /Invalid release identifier/
    )
    assert.equal(realpathSync(join(root, "current")), realpathSync(release))

    rmSync(join(root, "current"))
    mkdirSync(join(root, "current"))
    writeFileSync(join(root, "current", "sentinel.txt"), "keep")
    assert.throws(
      () => activateReleaseSymlink({ deploymentRoot: root, releaseId: "release-safe" }),
      /not a symlink/
    )
    assert.equal(lstatSync(join(root, "current")).isDirectory(), true)
    assert.equal(readFileSync(join(root, "current", "sentinel.txt"), "utf8"), "keep")
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
