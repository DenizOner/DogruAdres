# Isolated Release Deployment

This workflow replaces the unsafe build-in-live-tree deployment for the Oracle host `dogruadres-demo`.

## Verified production launch contract

The read-only PM2 inventory confirmed:

| Service | Existing launch | Listener | New release launch |
|---|---|---:|---|
| `dogruadres-api` | `bash -c "bun start"` from `packages/api` | `0.0.0.0:9000` | Same Bun start command, CWD inside the immutable release |
| `dogruadres-storefront` | `bash -c "bun run start -p 8000"` from `apps/storefront` | `*:8000` | Node `.next/standalone/server.js` from the standalone directory, `PORT=8000`, `HOSTNAME=127.0.0.1` |

The Storefront has `output: "standalone"` in `next.config.ts`. The release builder resolves the actual `server.js` under `.next/standalone` (including workspace-nested output), copies `public/` and `.next/static/` into that entrypoint directory, and runs the generated server; it does not call `next start` for new releases.

Caddy remains unchanged: API paths are proxied to `127.0.0.1:9000`, all other paths to `127.0.0.1:8000`. The deployment script verifies both proxy targets, all eight API path matchers (`/personal*`, `/organization*`, `/platform*`, `/auth*`, `/admin*`, `/dashboard*`, `/seller*`, `/store*`) and the three public host mappings before activation.

## Release layout

```text
/home/ubuntu/DogruAdres/
  releases/
    <commit-sha>-<github-run-id>-<attempt>/
      packages/api/
      apps/storefront/
        .next/standalone/server.js
  shared/
    env/api/.env
    env/store/.env*
    env/root/.env
    uploads/
  current -> releases/<active-release>
```

The repository root is never checked out or built in-place by the new release script. It fetches the pinned `origin/main` commit and exports it with `git archive` to a new release directory. Dependency install and API/Storefront build happen there.

## Shared state and secrets

- Existing API and Storefront `.env*` files are copied once to `shared/env` with mode `0600`; the directory tree is mode `0700`.
- Once shared env files exist, they become the canonical runtime configuration for future releases. Updating production environment settings requires a separately approved secure edit to the corresponding shared file.
- The Medusa Local File provider defaults to the `static` directory. Existing `packages/api/static` contents are copied into `shared/uploads` on first initialization; every new release gets a symlink from `packages/api/static` to that shared directory.
- The directory containing the resolved Storefront standalone `server.js` receives symlinks to the shared Storefront env files. Secret values are never printed by the workflow.
- Previous release directories are retained; this workflow does not prune releases.

## Activation sequence

1. Verify exact requested SHA equals the fetched `origin/main`.
2. Skip only when the success marker already equals that SHA and `force_deploy=false`.
3. For a changed deployment, require an active and enabled PM2 systemd unit for user `ubuntu` that runs `pm2 resurrect` with `PM2_HOME=/home/ubuntu/.pm2`; `pm2 save` alone is not reboot recovery.
4. Reject the deployment if the changed commit range contains database migration files. This script does not run Medusa migrations.
5. Acquire a same-filesystem deployment lock.
6. Preserve the current env files and local uploads outside releases.
7. Create and build the pinned release with frozen Bun dependencies.
8. Verify that the Next standalone `server.js` and static assets exist.
9. Snapshot the two current PM2 process CWD/launch modes and the previous marker.
10. Start both new processes on temporary loopback ports and run local health checks.
11. Replace the two PM2 processes with the new release processes on ports 9000 and 8000.
12. Verify local API and Storefront health, atomically update the `current` symlink, and run `pm2 save`.
13. Run public HTTPS checks for `/tr`, `/tr/login` and `/personal`.
14. Only after those HTTPS checks pass, finalize the success marker with an atomic rename and an exact `origin/main` SHA fence.

If the remote script fails after PM2 cutover, its exit trap attempts to restore the old process CWD/launch modes, `current` symlink and previous marker. If the public HTTPS or finalization step fails, the GitHub workflow invokes the explicit rollback action using the GitHub run ID/attempt state file.

## Deliberate fail-closed boundaries

- Any database migration delta blocks activation. A verified database backup/restore and backward-compatible migration workflow is not implemented here; there is no `medusa db:migrate` call.
- A new release must pass temporary-port smoke checks before existing PM2 processes are stopped.
- PM2 launch metadata that does not match the inspected API Bun and Storefront launch forms is rejected rather than guessed.
- Caddy proxy targets must still match the read-only inventory.
- The process environment is read from the shared `.env*` files, not copied into source control or echoed in logs.
- The script does not run against Oracle in CI. CI validates shell syntax and the release/rollback contract; the production workflow is owner-only manual dispatch under the protected `production` environment.

## Remaining production acceptance

This PR does not authorize production activation. Before the first real deployment, a separate independent read-only reviewer must verify the exact PR source and the sanitized live PM2/Caddy/env/storage contract. In addition, production acceptance still requires:

- confirming the shared env and upload migration plan against the live filesystem;
- verifying the production `EVENTS_REDIS_URL` requirement if PR #908 is already merged (the current runtime inventory reported it missing);
- proving a real DB backup/restore and backward-compatible migration method before migration-bearing releases;
- testing the first deployment and rollback under a separately approved production change window.

No production deployment, PM2 restart, shared env copy, current symlink change, database migration or file write was performed while preparing this PR.


## Environment and persistence details

- Existing API and Storefront environment files are copied once to `/home/ubuntu/DogruAdres/shared/env` with mode `0600`; directory permissions are `0700`. Those shared files become the canonical runtime configuration after the first activation. Later env edits must target the shared copy through a separately approved secure operation.
- The Medusa Local File provider defaults to the `static` upload directory. The first release preparation copies existing `packages/api/static` content into `shared/uploads`; every release exposes that shared directory through `packages/api/static`.
- The Next standalone builder resolves the generated `server.js` directory beneath `.next/standalone`, copies `public/` and `.next/static/` there, and starts `node server.js` with that exact directory as PM2 CWD. Finalization verifies the same resolved CWD.
- PM2 processes use the physical immutable release paths, not the `current` symlink. The symlink is the human/operations pointer to the active release.
- PM2 rollback metadata is retained in `~/.deploy-oracle-state` so a lost SSH acknowledgement during marker finalization can still be reconciled. Files are mode `0600` and contain no environment values.
- No release cleanup policy is implemented; old release folders are retained.

## Known blockers before the first production run

- Database migration changes are rejected. There is no production DB backup/restore or migration runner in this workflow.
- The Oracle inventory reported no active PM2 systemd service. The deploy script refuses changed releases until an active, enabled `ubuntu` PM2 `resurrect` unit with `/home/ubuntu/.pm2` is installed and verified. Installing/enabling that service is a separate production operation and is not done by this PR.
- If PR #908 has been merged, production currently lacks `EVENTS_REDIS_URL`; the fail-closed Medusa build will stop until that variable and the authenticated Redis account are provisioned through separately approved work.
- The first activation and rollback have not been run in production and require a separate owner-approved change window after a genuine independent read-only review and final GAP audit.
