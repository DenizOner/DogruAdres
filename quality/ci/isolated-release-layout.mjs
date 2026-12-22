import {
  existsSync,
  lstatSync,
  mkdirSync,
  realpathSync,
  renameSync,
  rmdirSync,
  symlinkSync,
  unlinkSync,
} from "node:fs"
import { randomUUID } from "node:crypto"
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path"

/**
 * Deterministic state-machine evaluator for immutable release activation.
 * Ensures failed builds, backups, migrations, or incompatible schemas never
 * advance the active `current` release symlink or success SHA marker.
 */
export function planReleaseTransition(input) {
  const {
    previousRelease,
    nextRelease,
    apiBuildOk,
    storefrontBuildOk,
    backupVerified,
    schemaBackwardCompatible,
    migrationOk,
    healthcheckOk,
  } = input

  if (!apiBuildOk) {
    return { activeRelease: previousRelease, markerUpdated: false, action: "abort_api_build_failed", retainPrevious: true }
  }
  if (!storefrontBuildOk) {
    return { activeRelease: previousRelease, markerUpdated: false, action: "abort_storefront_build_failed", retainPrevious: true }
  }
  if (!backupVerified) {
    return { activeRelease: previousRelease, markerUpdated: false, action: "abort_backup_unverified", retainPrevious: true }
  }
  if (!schemaBackwardCompatible) {
    return { activeRelease: previousRelease, markerUpdated: false, action: "abort_schema_incompatible", retainPrevious: true }
  }
  if (!migrationOk) {
    return { activeRelease: previousRelease, markerUpdated: false, action: "abort_migration_failed", retainPrevious: true }
  }
  if (!healthcheckOk) {
    return { activeRelease: previousRelease, markerUpdated: false, action: "rollback_to_previous", retainPrevious: true }
  }
  return { activeRelease: nextRelease, markerUpdated: true, action: "activate_and_mark_success", retainPrevious: true }
}


/**
 * Atomically point <deploymentRoot>/current at an existing immutable release.
 *
 * This helper is filesystem-only. It does not restart PM2, run migrations,
 * modify the success marker, or claim that a release is production-ready.
 * Callers must complete all build/backup/schema checks before invoking it.
 */
export function activateReleaseSymlink({ deploymentRoot, releaseId }) {
  if (process.platform === "win32") {
    throw new Error("Atomic release symlink activation requires a POSIX filesystem.")
  }
  if (typeof releaseId !== "string" || !/^[A-Za-z0-9._-]+$/.test(releaseId) || releaseId === "." || releaseId === "..") {
    throw new Error("Invalid release identifier.")
  }

  const root = realpathSync(deploymentRoot)
  const releasesDir = realpathSync(join(root, "releases"))
  const requestedRelease = resolve(releasesDir, releaseId)
  const releasePath = realpathSync(requestedRelease)
  const relativeRelease = relative(releasesDir, releasePath)
  if (!relativeRelease || relativeRelease === "." || relativeRelease.startsWith(".." + sep) || isAbsolute(relativeRelease)) {
    throw new Error("Release path must be a child of the releases directory.")
  }
  if (!lstatSync(releasePath).isDirectory()) {
    throw new Error("Release target must be a directory.")
  }

  const currentPath = join(root, "current")
  if (existsSync(currentPath) && !lstatSync(currentPath).isSymbolicLink()) {
    throw new Error("Refusing to replace current because it is not a symlink.")
  }
  try {
    const currentStat = lstatSync(currentPath)
    if (!currentStat.isSymbolicLink()) {
      throw new Error("Refusing to replace current because it is not a symlink.")
    }
  } catch (error) {
    if (error?.code !== "ENOENT") throw error
  }

  // The lock makes two concurrent activation attempts fail closed. It is
  // created under the deployment root on the same filesystem as current.
  const lockPath = join(root, ".deploy-activation.lock")
  try {
    mkdirSync(lockPath)
  } catch (error) {
    if (error?.code === "EEXIST") {
      throw new Error("Another release activation is already in progress.")
    }
    throw error
  }

  const temporaryLink = join(root, `.current.${process.pid}.${randomUUID()}.tmp`)
  try {
    // A relative symlink keeps the tree relocatable and rename stays on one FS.
    symlinkSync(relative(root, releasePath), temporaryLink, "dir")
    renameSync(temporaryLink, currentPath)
  } catch (error) {
    try { unlinkSync(temporaryLink) } catch {}
    throw error
  } finally {
    try { rmdirSync(lockPath) } catch {}
  }

  return { currentPath, activeRelease: releasePath, releaseId }
}
