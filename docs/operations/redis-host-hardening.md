# Local Redis 7.4 Hardening Runbook

This runbook hardens the existing standalone `redis7` Docker container on `dogruadres-demo` (`eu-frankfurt-1`) without adding paid infrastructure (`GÜV-ÜCRETSİZ-001`).

> **Status:** Configuration templates and runbook only. No production Redis container, ACL, password, or `.env` has been changed.

## Verified Current Baseline

- Container: `redis7` (`redis:7-alpine`, version `7.4.12`, standalone `docker run`, `LABELS={}`)
- Network binding: `127.0.0.1:6379->6379/tcp` (loopback only, not publicly exposed)
- Restart policy: `always`
- Healthcheck: `null` (should be added on recreation)
- Persistent volume: `redis_data` -> `/data` (rw)
- Persistence: `appendonly=yes`, `appendfsync=everysec`, `aof_last_write_status=ok`, `rdb_last_bgsave_status=ok`
- Memory: `used_memory_human=1.07M`, `maxmemory=0`, `maxmemory_policy=noeviction`
- Auth: `default` user currently allows local `PING` without authentication

## Hardening Plan (Requires Separate Production Approval)

1. **ACL & Authentication:** Disable `default nopass` (`user default off`) **only after** every Redis consumer (`REDIS_URL` and `EVENTS_REDIS_URL`) is updated to an authenticated URL. Use dedicated least-privilege users (`medusa_session`, `medusa_events`). Store `users.acl` outside Git with mode `0600` and owner matching the container UID.
2. **Memory Budget:** Keep `maxmemory-policy noeviction` (required by BullMQ). Set `maxmemory` via environment/template after measuring real queue and session growth on the 12 GB host (reserve at least 4–6 GB for OS, PostgreSQL, API, and Storefront).
3. **Persistence & Recovery:** Preserve the existing `redis_data` volume; do not remove it during container recreation. Back up `/data/appendonlydir` and `dump.rdb` before maintenance.
4. **Secret Safety:** Never commit real passwords or ACL hashes. Store `.env` with mode `0600`, mask credentials in all logs/error messages, and rotate passwords on any suspected exposure.
