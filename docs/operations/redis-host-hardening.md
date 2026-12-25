# Local Redis 7.4 Hardening Runbook

This runbook hardens the existing standalone `redis7` Docker container on `dogruadres-demo` (`eu-frankfurt-1`) without adding paid infrastructure (`GÜV-ÜCRETSİZ-001`).

> **Status:** Draft templates and a fail-closed runbook only. ACL users intentionally have zero command/key/channel permissions, and the memory cap remains a placeholder. Do not activate this template until the explicit ACL allowlist, measured memory bound, and Docker network boundary have been independently verified. No production Redis container, ACL, password, or `.env` has been changed.

## Verified Current Baseline

- Container: `redis7` (`redis:7-alpine`, version `7.4.12`, standalone `docker run`, `LABELS={}`)
- Docker host publish: `127.0.0.1:6379->6379/tcp` (host loopback only). The Redis process is inside a container; binding `127.0.0.1` inside Redis would bind container-loopback and can break traffic forwarded to the container interface.
- Network: default Docker `bridge`, shared with `postgres16` (confirmed by the read-only inventory). This is an unnecessary peer-network exposure: the API process runs on the host and connects through the loopback-published port, so Redis does not need to share a Docker network with PostgreSQL.
- Restart policy: `always`
- Healthcheck: `null` (current baseline; the hardened template workflow now defines a PING-only `redis_health` ACL identity and verifies the resulting Docker healthcheck in CI)
- Persistent volume: `redis_data` -> `/data` (rw)
- Persistence: `appendonly=yes`, `appendfsync=everysec`, `aof_last_write_status=ok`, `rdb_last_bgsave_status=ok`
- Memory: `used_memory_human=1.07M`, `maxmemory=0`, `maxmemory_policy=noeviction`
- Auth: `default` user currently allows local `PING` without authentication

## Hardening Plan (Requires Separate Production Approval)

1. **ACL & Authentication:** The checked-in ACL template disables `default`; `medusa_session` has only the verified runtime session-store commands on `sess:*`, `redis_health` has `PING` only, and `medusa_events` has the BullMQ 5.13.0 command set proven by the real Medusa 2.22.3 publish/subscribe integration, limited to `RedisEventBusService:events-queue:*` and `staging:*` keys. No application ACL grants `+@all`, `~*` or `&*`. The ACL file contains only Redis `user` directives; keep explanatory comments in this runbook because Redis 7.4 rejects comment lines in an ACL file. This is deliberately non-operational. Inventory the actual Medusa session, BullMQ/Event Bus, and other Redis commands plus key/channel prefixes; prove the smallest allowlist in isolated integration tests before granting any command or key/channel access. Update every consumer (`REDIS_URL` and `EVENTS_REDIS_URL`) with authenticated URLs before disabling the default user. Store the real `users.acl` outside Git with mode `0600` and the container UID as owner.
2. **Docker boundary:** Keep the Docker host publish bound to `127.0.0.1:6379:6379`. Inside the container, use `bind 0.0.0.0` so Redis accepts Docker-forwarded connections. Move Redis to a dedicated user-defined bridge containing only Redis (`docker network create --opt com.docker.network.bridge.enable_ip_masquerade=false --opt com.docker.network.bridge.enable_icc=false dogruadres-redis`); leave `postgres16` on its existing network. Disable IP masquerading so the bridge does not provide container-to-internet NAT, while retaining the loopback-published host port required by the host-based API. The API is host-based and requires only the loopback-published port, so Redis and PostgreSQL do not need container-to-container connectivity. The isolated CI integration creates a dedicated per-run user-defined Docker bridge with IP masquerading and inter-container communication disabled and asserts Redis has exactly that one network attachment, the network does not NAT outbound traffic, and the host-published port remains loopback-only and reachable by the host process.
3. **Memory Budget:** Keep `maxmemory-policy noeviction` (appropriate for BullMQ). The template intentionally leaves `maxmemory` unset; do not activate it until peak session/queue use and host contention are measured, then set a real cap and validate OOM behavior. `noeviction` alone does not bound memory.
4. **Persistence & Recovery:** Preserve the existing `redis_data` volume; do not remove it during container recreation. Back up `/data/appendonlydir` and `dump.rdb` before maintenance.
5. **Healthcheck:** Use a dedicated `redis_health` ACL identity with `+ping` only. Mount its password from a root-owned/Redis-readable secret file, read-only, and configure Docker healthcheck to use `REDISCLI_AUTH` rather than embedding credentials in command arguments or logs. The isolated CI integration verifies `PING=PONG`, denies `GET` with `NOPERM`, and waits for Docker's `healthy` state.
6. **Secret Safety:** Never commit real passwords or ACL hashes. Store `.env` with mode `0600`, mask credentials in all logs/error messages, and rotate passwords on any suspected exposure.


## Dedicated Docker Network Migration (Production — Not Executed)

The live inventory confirmed that `redis7` and `postgres16` share Docker's default `bridge` network. That shared peer visibility is not required: the Medusa API runs directly on the host and reaches Redis through `127.0.0.1:6379`.

The intended hardened topology is:

- `postgres16` remains on its existing network.
- `redis7` is recreated on a dedicated user-defined network such as `dogruadres-redis`.
- Redis keeps the same host publication `127.0.0.1:6379:6379`, so the host-based API connection does not change.
- No other application/database container is attached to the dedicated Redis network.
- The network is not published externally; the host port remains loopback-only.

This migration must be performed only after the ACL allowlist, authenticated healthcheck, memory budget, backup/restore and container-recreation plan have been independently reviewed. Container recreation requires preserving the existing `redis_data` volume and verifying the data after recreation. Do not disconnect/recreate the live container merely to achieve this network change, and never remove the existing volume. The CI workflow proves only the isolated network and port-binding contract; it does not change production networking.


### Healthcheck secret handling

The hardened ACL template adds `redis_health` with permission for `PING` only. On container recreation, provision a separate random password outside the repository, mount it read-only at `/run/secrets/redis-health-password`, and set file ownership so the Redis container user can read it. Docker's healthcheck reads that file into `REDISCLI_AUTH` for `redis-cli --user redis_health PING`; the password must never appear in command-line arguments, Docker labels, or logs. The CI test uses a disposable password file and proves this identity cannot read application keys.


## Verified Medusa session-store ACL

The pinned Medusa 2.22.3 workspace uses `connect-redis@5.2.0` with `ioredis@5.11.1` for Express sessions when `projectConfig.redisUrl` is set. The exact `connect-redis@5.2.0` runtime methods used by the request lifecycle are:

- `GET sess:<session-id>`
- `SET sess:<session-id> <serialized-session> EX <ttl>`
- `EXPIRE sess:<session-id> <ttl>`
- `DEL sess:<session-id>`

The session ACL allows only `GET`, `SET`, `EXPIRE`, `DEL`, and the ioredis connection handshake subcommand `CLIENT SETINFO`, with key access limited to `sess:*`. It does not allow `PING`, `SCAN`, `KEYS`, database-wide commands, or reads outside the session prefix. The isolated Redis integration installs the exact pinned package versions into a temporary runner directory and executes the real RedisStore get/set/touch/destroy flow, then proves denied commands and out-of-prefix keys return `NOPERM`.

Maintenance methods in connect-redis (such as listing or clearing all sessions) are intentionally not granted to the runtime identity. If operational session maintenance is required later, it needs a separate audited administrative path.

The `medusa_events` ACL has now been exercised by the isolated Medusa 2.22.3 / BullMQ 5.13.0 publish/subscribe integration. The worker requires `BZPOPMIN` in addition to the non-blocking sorted-set commands; the ACL grants `+bzpopmin` only to the dedicated `medusa_events` identity and retains the existing `RedisEventBusService:events-queue:*` and `staging:*` key restrictions. This is still a CI-verified template, not production activation approval.


## Verified Medusa Event Bus ACL

The real Medusa 2.22.3 Event Bus integration at PR #908 HEAD `71a5afd62873b5ee361cec8a118e75d1199dd6d3` (workflow run `51159740231`) passed both the production `medusa db:migrate` Redis loader check and the actual publish/subscriber tests while using the following restricted application identity:

- Queue prefix: `RedisEventBusService` (the concrete Medusa module class name).
- Queue name: `events-queue` (the actual default production queue name).
- Group staging keys: `staging:<eventGroupId>`.
- Commands are explicitly listed on `medusa_events`; the account has no command-category wildcard and no channel access.
- Key access is restricted to `RedisEventBusService:events-queue:*` and `staging:*`.

The allowed command set was exercised by the exact module integration (including the BullMQ worker lifecycle, queue completion/retention and subscriber-error path). Keep the queue name and Redis prefix stable unless the ACL template and integration tests are updated together. If a future Medusa/BullMQ upgrade introduces a new command or key family, the integration must fail with `NOPERM`; update the allowlist only after reviewing the new upstream command/key usage.

The isolated CI integration uses a separate `ci_observer` account with broad diagnostic privileges only inside its disposable Redis container. That observer does not appear in this ACL template and must never be provisioned in production.
