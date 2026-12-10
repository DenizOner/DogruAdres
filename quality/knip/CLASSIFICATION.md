# Knip inventory classification (#724, GAP remediation)

Knip runs as an **advisory** weekly/dispatch inventory (`knip-unused-inventory` job,
`|| true`, step-summary report). It never blocks merge and never auto-deletes.
This document classifies its finding classes so a human reviewer can separate
real unused code from dynamic-entry false positives before any cleanup.

## Entry coverage in `knip.json` (Medusa loader aware)

| Dynamic surface | Knip entry pattern | Verdict |
|---|---|---|
| API routes | `src/api/**/route.ts` | Entry — not unused |
| API middlewares | `src/api/middlewares.ts` | Entry |
| Modules | `src/modules/*/index.ts` | Entry (Medusa registers by file discovery) |
| Subscribers / jobs / links | `src/subscribers/*.ts`, `src/jobs/*.ts`, `src/links/*.ts` | Entry |
| Workflows | `src/workflows/**/*.ts` | Entry |
| Scripts (CLI-invoked by path) | `src/scripts/*.ts` | Entry |
| Medusa config | `medusa-config.ts` | Entry |
| Integration tests | `integration-tests/**` | Entry (executed by path in CI steps) |
| Admin/vendor/storefront apps | `src/admin/**`, `src/vendor/**`, `src/app/**` (framework entry conventions) | Entry |
| Migrations | ignored (`**/migrations/**`) | Medusa CLI discovers by class/file convention; excluded deliberately |
| Quality tooling | ignored (`quality/**`) | Fixtures validated separately (below), not product inventory |

## False-positive classes to expect in the advisory report

1. **Re-export barrels** (`index.ts` re-exports): reachable only through the barrel;
   Knip follows re-exports, but a symbol consumed only via a barrel in a
   dynamic loader path can still appear unused — verify with grep before acting.
2. **Type-only contracts** consumed across modules through `import type`:
   Knip is type-aware, but types used only in declaration emit or via
   `Parameters<>`/`ReturnType<>` utilities may be misreported.
3. **String-loaded files**: anything referenced by path string in workflows,
   scripts or config (covered by entry patterns above where known).
4. **Generated/declaration files** under `src/` excluded by the project's own
   ignores; do not delete generated output based on Knip alone.

## Validation fixtures (executed in CI)

`quality/knip/fixtures/` + `knip.fixtures.json` prove detection both ways on
every Knip job run: `unusedFixtureExport`/`UnusedFixtureType` must be reported,
`usedFixtureExport` (imported by the fixture entry) must not. Historical
per-item inventories were not retained as artifacts before this change; the
Knip job now uploads its report as an artifact (`knip-report`) so future
inventories are reviewable evidence rather than ephemeral summaries.

## Rule for consumers of this inventory

Never auto-delete from Knip output, especially for Medusa loader-discovered
files. Each candidate requires a grep for dynamic references (string paths,
loader conventions, workflow/subscriber registration) and a normal PR review.
