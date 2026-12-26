# Chrome Core 4-Shard Extraction Plan

The monolithic `packages/api/integration-tests/postgres/store-ui.exec.ts` (~11,172 lines, 134 direct markers) currently runs inside a single `Chrome Core — Store, Buyer, Seller & Document Scanner` job (~22–24 min).

Because subsequent sections reuse in-memory state (`A`, `B`, `browser`, `staff`, `org`, `seller`) created earlier in the same function, extraction must proceed incrementally using reusable fixtures under `packages/api/integration-tests/postgres/fixtures/`. The line ranges below are navigation hints only; scenario markers and the actual execution boundary are authoritative when the file changes.

## Target Semantic Shards

| Shard Job Name | Line Range (`store-ui.exec.ts`) | Primary Coverage |
|---|---|---|
| `chrome-store-onboarding` | `1–4499` | Primary identity/MFA/R1 activation, org & store applications, scheduled seller window |
| `chrome-buyer-cart-orders` | `4500–5699` | Name transfer, staff race, buyer cart, order history, native seller order attribution |
| `chrome-platform-closing-appeal` | `5700–6999` | Platform closing appeal, independent staff closing decision, co-owner member notice |
| `chrome-document-scanner` | `7000–11172` | MFA policy transitions, foreign draft, reviewer approval, document scanner (ClamAV), day-31 seller, real-TLS visitor-quota & forged-header checks |

## Completed Reusable Extractions

1. **PR #915:** `packages/api/integration-tests/postgres/fixtures/chrome-core-auth.ts` (`verifyAndFinalizePersonRegistration`)
2. **PR #921:** `packages/api/integration-tests/postgres/fixtures/platform-closing-appeal-suite.ts` (`runPlatformClosingAppealSuite`)
3. **PR #924:** `packages/api/integration-tests/postgres/fixtures/coowner-closing-notice-suite.ts` (`runCoownerClosingNoticeSuite`)
4. **PR #925:** `packages/api/integration-tests/postgres/fixtures/buyer-order-history-suite.ts` (`runBuyerOrderHistorySuite`)
5. **PR #926:** `packages/api/integration-tests/postgres/fixtures/seller-day31-approval-suite.ts` (`runSellerDay31ApprovalSuite`, preserving the `chrome-scenario-manifest.json` marker via `onDay31Verified`)
6. **PR #929:** `packages/api/integration-tests/postgres/fixtures/store-name-transfer-suite.ts` (`runStoreNameTransferSuite`)
7. **Batch PR (current):**
   - `packages/api/integration-tests/postgres/fixtures/store-name-race-suite.ts` (`runStoreNameRaceSuite`)
   - `packages/api/integration-tests/postgres/fixtures/foreign-order-history-suite.ts` (`runForeignHistoricalOrderCheck`, `runAuthorizedForeignHistoricalOrderCheck`)
   - `packages/api/integration-tests/postgres/fixtures/scheduled-seller-window-suite.ts` (`runScheduledSellerWindowSuite`)

All major suite-level calls inside `store-ui.exec.ts` are now extracted into reusable orchestrators under `packages/api/integration-tests/postgres/fixtures/`.

## Remaining Prerequisite Before Workflow Splitting

The remaining inline sections of `store-ui.exec.ts` still share live in-memory browser, Person, Organization, Store, and Cart state. Before splitting `.github/workflows/identity-organization-foundation.yml` into 4 separate CI jobs (which would multiply PostgreSQL/Redis/Medusa/ClamAV startup overhead 4×), capture per-section timing evidence (`B22_SCENARIO_TIMING_REQUIRED`) and only extract standalone CI shard jobs that measurably reduce wall-clock runtime without duplicating full inline setup.

## Measured Baseline (`B22-SCENARIO-TIMING-v1`, Run `51780401866`)

- **Total runtime:** `1,307,858 ms` (**21.8 min**), `231` markers (limit: `45 min`).
- **Time-balanced quartiles:**
  - **Q1 (0–25%, 0.0–5.5 min, `#1–#50`):** Boot + M0 Person mobile through `PASS B22 two platform-approved Stores`
  - **Q2 (25–50%, 5.5–11.0 min, `#51–#125`):** Store applications, name transfer, staff race through `PASS B22 official Redis provider`
  - **Q3 (50–75%, 11.0–16.6 min, `#126–#183`):** `PASS B22 native Cart TTL units` (135.0s) through `PASS B22 Chrome+HTTP+PG16 E2E: full Vehicle, Rehber-Vehicle, multi-item Manual Quote lifecycle`
  - **Q4 (75–100%, 16.6–21.8 min, `#184–#231`):** MFA session differential, observer lock, delayed reviewer response, OrderGroup history, real-TLS visitor-quota checks
- **Slowest single steps:**
  1. `135.0s` (`#126`) — `PASS B22 native Cart TTL units` (real 120s PG lease wait)
  2. `66.3s` (`#1`) — First boot + M0 canonical Person private mobile GET
  3. `64.2s` (`#193`) — `PASS B22 Store price group F-01/F-02`
  4. `56.4s` (`#107`) — `PASS B22 Chrome/HTTPS/PG16: two independent strong Staff Persons race`
  5. `51.4s` (`#23`) — `PASS B22 Chrome: same-name active Members`

## Measured 50% Split Boundary (`CHROME_CORE_SHARD`)

- **Midpoint marker:** `PASS B22 official Redis provider: independent process exit, live-lock denial, automatic TTL recovery; native Mercur Cart checkout NOT TESTED on Redis` (`store-ui.exec.ts` line `5553`, `~11.0 min / 21.8 min`).
- **Shard selector helper:** `packages/api/integration-tests/postgres/fixtures/chrome-core-shard.ts` (`resolveChromeCoreShard`), defaulting to `"all"` and failing closed on unknown values. Valid values: `all`, `q1-q2`, `q3-q4`.
- **Runtime wiring:** `store-ui.exec.ts` validates `process.env.CHROME_CORE_SHARD` at startup via `resolveChromeCoreShard(...)` and returns cleanly (running full `finally` cleanup) right after the midpoint marker when `CHROME_CORE_SHARD=q1-q2`.
- **Workflow input:** `.github/workflows/identity-organization-foundation.yml` includes `b22-ui` in `workflow_dispatch.inputs.scope` and exposes an optional `chrome_core_shard` choice (`all | q1-q2 | q3-q4`, default `all`), passing `CHROME_CORE_SHARD: ${{ inputs.chrome_core_shard || 'all' }}` only to the Chrome Core step (`if: github.event_name != 'workflow_dispatch' || inputs.scope == 'b22-ui'`). `foundation-medusa-cli.pg16.test.ts` checks the midpoint marker and returns cleanly when `CHROME_CORE_SHARD=q1-q2`. Automatic PR runs stay on `all` so existing `b22-core-provenance` and `b22-browser-acceptance` contracts remain intact with zero regression.
- **Contract tests:** `quality/ci/chrome-core-shard.test.mjs` (`3/3 PASS`).
- **Live `q1-q2` proof:** `workflow_dispatch` Run `51860298463` on `main` (`scope=b22-ui`, `chrome_core_shard=q1-q2`) completed green in **`13m 17s`** (vs ~22–24 min full run), executing `NSS/certutil`, `ClamAV DB`, `ClamAV probe`, and `B22 real Chrome after signed R1 activation on separate disposable database` cleanly through the midpoint marker.

## Contract Files to Update per Extracted Shard

1. `.github/workflows/identity-organization-foundation.yml` (add shard job + wire into aggregate job)
2. `quality/ci/produce-provenance.mjs` (add shard producer definition + required markers)
3. `quality/ci/chrome-scenario-manifest.json` (move extracted markers to new shard owner)
4. `quality/ci/coverage-source-matrix.json` (update workflow job names)
5. `quality/ci/ci-impact-plan.test.mjs` and `quality/ci/chrome-scenario-inventory.test.mjs`
