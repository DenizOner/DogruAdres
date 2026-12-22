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
