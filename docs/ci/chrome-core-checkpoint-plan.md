# Chrome Core 4-Checkpoint Extraction Plan

The monolithic `packages/api/integration-tests/postgres/store-ui.exec.ts` (~11,172 lines, 134 direct markers) currently runs inside a single `Chrome Core — Store, Buyer, Seller & Document Scanner` job (~22–24 min).

Because subsequent sections reuse in-memory state (`A`, `B`, `browser`, `staff`, `org`, `seller`) created earlier in the same function, extraction must proceed incrementally using reusable fixtures under `packages/api/integration-tests/postgres/fixtures/`. The line ranges below are navigation hints only; scenario markers and the actual execution boundary are authoritative when the file changes.

## Target Semantic Checkpoints

| Checkpoint Job Name | Line Range (`store-ui.exec.ts`) | Primary Coverage |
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

The remaining inline sections of `store-ui.exec.ts` still share live in-memory browser, Person, Organization, Store, and Cart state. Before splitting `.github/workflows/identity-organization-foundation.yml` into 4 separate CI jobs (which would multiply PostgreSQL/Redis/Medusa/ClamAV startup overhead 4×), capture per-section timing evidence (`B22_SCENARIO_TIMING_REQUIRED`) and only extract standalone CI checkpoint jobs that measurably reduce wall-clock runtime without duplicating full inline setup.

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

## Current `CHROME_CORE_CHECKPOINT` checkpoints (not independent CI checkpoints)

- **Selector:** `packages/api/integration-tests/postgres/fixtures/chrome-core-checkpoint.ts` accepts `all`, `q1`, `q2`, `q3`, or `q4`, and fails closed on any other value.
- **Execution semantics:** `store-ui.exec.ts` always starts from a clean B22 fixture and runs the scenario prefix in order. `q1` exits after the first checkpoint; `q2` reruns q1 and then exits after q2; `q3` reruns q1–q2 and exits after q3; `q4` runs the complete q1–q4 path. These are cumulative early-exit checkpoints, not four disjoint test subsets.
- **State dependency:** later checkpoints consume the in-memory browser, Person, Organization, Store and Cart state established by earlier sections. Running q2/q3/q4 as independent jobs would either fail due to missing state or duplicate prerequisite work and PostgreSQL/Redis/Medusa/ClamAV startup.
- **Automatic PR contract:** the normal PR workflow must continue to use `all`, preserving full B22 provenance and browser-acceptance evidence. The optional `workflow_dispatch` selector is an operator diagnostic/reproduction aid only; it is not required to complete a pull request and must never be invoked by the PR orchestrator.
- **Safe future extraction gate:** do not turn these cumulative checkpoints into separate required jobs until each extracted suite has explicit fixture input/output contracts, isolated cleanup, independent scenario ownership/provenance, and repeated clean full-B22 equivalence evidence.

## Contract files to update per extracted checkpoint

Only after the prerequisites above are met, update the workflow, provenance producer, scenario manifest, coverage source matrix, CI impact planner and corresponding contract tests together.
