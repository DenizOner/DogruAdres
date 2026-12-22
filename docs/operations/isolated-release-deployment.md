# Isolated Release Deployment Architecture (Draft Design)

This document defines the immutable release and atomic activation model for `dogruadres-demo` (`/home/ubuntu/DogruAdres`) to eliminate the verified build-in-live-tree risk where PM2 (`dogruadres-api`, `dogruadres-storefront`) runs directly inside the directories modified by `bun run build`.

> **Status:** Draft design, a filesystem-only atomic symlink helper with Linux tests, and a fail-closed deploy barrier. This PR does **not** yet implement release creation, PM2 activation, or a production rollback workflow. For a changed/forced deployment, `deploy-oracle.yml` now stops before checkout, dependency installation, migration, build, PM2 restart, and success-marker update. The former live-tree build/migration/restart commands have been removed from the workflow entirely, not merely placed after an exit statement. A no-change dispatch may still run the existing HTTPS checks. No production directories, PM2 processes, database schema, or `.env` files have been modified.

## Directory Layout

```text
/home/ubuntu/DogruAdres/
  releases/
    <release-sha-timestamp>/
      packages/api/.medusa/server
      apps/storefront/.next
  shared/
    env/                 # 0600 env files (never stored in git)
    uploads/             # persistent local file uploads
  current -> releases/<active-release>
```

## Activation Sequence

1. Create a unique directory under `releases/<release-id>`.
2. Check out the pinned `origin/main` SHA into the new release directory.
3. Install dependencies (`bun install --frozen-lockfile`).
4. Build `packages/api` (`bun run build`) and verify `.medusa/server`.
5. Build `apps/storefront` (`bun run build`) and verify `.next`.
6. Link `shared/env` and `shared/uploads` into the release directory.
7. Run a verified, non-empty `pg_dump` backup before any migration.
8. Confirm backward-compatible (expand/contract) DB schema before switching traffic.
9. Atomically swap `current` (the helper creates a temporary relative symlink in the same deployment directory and renames it over `current`; Linux tests verify activation and rollback).
10. Switch PM2 processes to the new `current` CWD/script paths.
11. Run mandatory HTTPS health checks.
12. Atomically update `.deploy-oracle-last-success-sha-v2` only after all HTTPS checks pass.
13. Retain the previous release directory for rollback; never delete it before health verification succeeds.

## Rollback

If migration, PM2 startup, or HTTPS health checks fail:
1. Atomically repoint `current` to the previous verified release directory.
2. Restart PM2 processes pointing at the previous release.
3. Re-run HTTPS health checks.
4. Preserve failed release artifacts and backup files for diagnosis.


## Implemented Test Helper Boundary

`quality/ci/isolated-release-layout.mjs` includes `activateReleaseSymlink`, a filesystem-only helper that:
- rejects invalid release IDs and paths escaping the releases directory;
- refuses to replace a real directory at `current`;
- uses a deployment-root lock to reject concurrent activation attempts;
- creates a temporary relative symlink and atomically renames it over `current`;
- leaves previous and failed release directories intact.

The helper does not build code, run migrations, change PM2, perform HTTPS checks, or write the deployment success marker. The deploy workflow remains fail-closed until the production PM2 start definitions and the complete release activation/rollback workflow are implemented.
