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
