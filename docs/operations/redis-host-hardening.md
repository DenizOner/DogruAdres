# Local Redis 7.4 Hardening Runbook

This runbook hardens the existing standalone `redis7` Docker container on `dogruadres-demo` (`eu-frankfurt-1`) without adding paid infrastructure (`GÜV-ÜCRETSİZ-001`).

> **Status:** Draft templates and a fail-closed runbook only. ACL users intentionally have zero command/key/channel permissions, and the memory cap remains a placeholder. Do not activate this template until the explicit ACL allowlist, measured memory bound, and Docker network boundary have been independently verified. No production Redis container, ACL, password, or `.env` has been changed.

## Verified Current Baseline

- Container: `redis7` (`redis:7-alpine`, version `7.4.12`, standalone `docker run`, `LABELS={}`)
- Docker host publish: `127.0.0.1:6379->6379/tcp` (host loopback only). The Redis process is inside a container; binding `127.0.0.1` inside Redis would bind container-loopback and can break traffic forwarded to the container interface.
- Restart policy: `always`
- Healthcheck: `null` (should be added on recreation)
- Persistent volume: `redis_data` -> `/data` (rw)
- Persistence: `appendonly=yes`, `appendfsync=everysec`, `aof_last_write_status=ok`, `rdb_last_bgsave_status=ok`
- Memory: `used_memory_human=1.07M`, `maxmemory=0`, `maxmemory_policy=noeviction`
- Auth: `default` user currently allows local `PING` without authentication

## Hardening Plan (Requires Separate Production Approval)

1. **ACL & Authentication:** The checked-in ACL template disables `default` and gives both service users no command, key, or channel permissions. The ACL file contains only Redis `user` directives; keep explanatory comments in this runbook because Redis 7.4 rejects comment lines in an ACL file. This is deliberately non-operational. Inventory the actual Medusa session, BullMQ/Event Bus, and other Redis commands plus key/channel prefixes; prove the smallest allowlist in isolated integration tests before granting any command or key/channel access. Update every consumer (`REDIS_URL` and `EVENTS_REDIS_URL`) with authenticated URLs before disabling the default user. Store the real `users.acl` outside Git with mode `0600` and the container UID as owner.
2. **Docker boundary:** Keep the Docker host publish bound to `127.0.0.1:6379:6379`. Inside the container, use `bind 0.0.0.0` so Redis accepts Docker-forwarded connections; verify exact container network attachments and ensure no public host bind or unintended published port exists.
3. **Memory Budget:** Keep `maxmemory-policy noeviction` (appropriate for BullMQ). The template intentionally leaves `maxmemory` unset; do not activate it until peak session/queue use and host contention are measured, then set a real cap and validate OOM behavior. `noeviction` alone does not bound memory.
4. **Persistence & Recovery:** Preserve the existing `redis_data` volume; do not remove it during container recreation. Back up `/data/appendonlydir` and `dump.rdb` before maintenance.
5. **Secret Safety:** Never commit real passwords or ACL hashes. Store `.env` with mode `0600`, mask credentials in all logs/error messages, and rotate passwords on any suspected exposure.
