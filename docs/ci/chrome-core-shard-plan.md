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

## Remaining Prerequisite Before Workflow Splitting

The remaining inline sections of `store-ui.exec.ts` still share live in-memory browser, Person, Organization, Store, and Cart state. Before splitting `.github/workflows/identity-organization-foundation.yml` into 4 separate CI jobs (which would multiply PostgreSQL/Redis/Medusa/ClamAV startup overhead 4×), capture per-section timing evidence (`B22_SCENARIO_TIMING_REQUIRED`) and only extract standalone CI shard jobs that measurably reduce wall-clock runtime without duplicating full inline setup.

## Contract Files to Update per Extracted Shard

1. `.github/workflows/identity-organization-foundation.yml` (add shard job + wire into aggregate job)
2. `quality/ci/produce-provenance.mjs` (add shard producer definition + required markers)
3. `quality/ci/chrome-scenario-manifest.json` (move extracted markers to new shard owner)
4. `quality/ci/coverage-source-matrix.json` (update workflow job names)
5. `quality/ci/ci-impact-plan.test.mjs` and `quality/ci/chrome-scenario-inventory.test.mjs`
