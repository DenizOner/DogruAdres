import { Migration } from "@medusajs/framework/mikro-orm/migrations"

/**
 * DA-QUOTE-REPAIR-AND-CLOSURE-01 — forward-only legacy target repair.
 *
 * Migration20261212120000 classified legacy targets using
 * `da_quote_send` absence and version `created_at` as proof. That is
 * not trustworthy: Migration20261211000001 only created a
 * `daqs_backfill_*` send row when every legacy send field was present,
 * and the old recordSend overwrote the ACTIVE version's recipient_*
 * in place — so a pre-first-send `created_at` does not prove the
 * recorded recipient predates the mutation. This repair reclassifies
 * ONLY rows whose current target provably came from those unsafe
 * backfills, while preserving anything a user explicitly chose after
 * the 12120000 migration ran (proven by a later `quote.version_created`
 * audit whose changed_fields carry `recipient_contact_id`).
 *
 * Rules (forward-only, idempotent, no deletes, no guesses):
 *  1. A quote is "explicitly re-targeted" iff a `quote.version_created`
 *     audit exists AFTER the migration boundary
 *     ('2026-12-13T15:49:00Z', PR #801 merge + buffer) with
 *     `recipient_contact_id` in changed_fields.fields. Such rows are
 *     never touched.
 *  2. Direct-buggy candidates: target_contact_id equals the quote's
 *     legacy recipient_contact_id, no `da_quote_send` row exists, the
 *     quote is sent/sent-like (status='sent' OR sent_at IS NOT NULL),
 *     and a `quote.sent_recorded` audit proves a send happened before
 *     the G02 migration. These are reset to unknown.
 *  3. Earliest-version-buggy candidates: target equals the earliest
 *     version's recipient (or the quote's own legacy recipient), a
 *     `daqs_backfill_*` send exists whose recipient EQUALS the target,
 *     and NO `quote.sent_recorded` audit predates the boundary with the
 *     earliest version's created_at strictly before the earliest proven
 *     send (the "equality" case is unprovable because an audit at the
 *     same instant cannot order the overwrite). These are reset to
 *     unknown. The 11100001 active-version backfill condition from the
 *     original draft (`version_number = active_version`) was dropped:
 *     a post-send edit that BUMPS active_version (creating v2) leaves
 *     the overwritten earliest version non-active, yet 12120000 still
 *     promoted it — PG16 scenario M proved this path must reset.
 *  4. Version rows of candidates (and any version whose target equals
 *     its own recipient while a backfilled send exists for a quote
 *     whose legacy recipient equals that backfilled send) are cleared
 *     to NULL as unproven — EXCEPT versions whose quote carries a
 *     post-boundary explicit-retarget audit (rule 1): those snapshots
 *     record the user's deliberate choice and must survive even when
 *     the quote-level target was reset by rule 3. Without this guard
 *     the E/F scenarios (v2 Mehmet/Can) were being wiped by this step
 *     (proven by PG16 CI). The audit match here is deliberately LOOSER
 *     than rule 1's exact `fields @> ["recipient_contact_id"]` —
 *     `changed_fields::text LIKE '%recipient_contact_id%'` — because
 *     preserving a version snapshot only needs evidence that a
 *     retargeting edit occurred, not that the buggy candidate's own
 *     fields carried the contact; PG16 E2E (CI run 49539785540) proved
 *     the exact-match containment can miss rows whose audit shape
 *     differs, while the LIKE form still requires the post-boundary
 *     `quote.version_created` event naming the quote.
 *  5. Remaining non-deleted quotes with target_contact_id NULL,
 *     recipient_contact_id NOT NULL, and ANY send evidence (a real
 *     send row or a `quote.sent_recorded` audit) are flagged
 *     target_legacy_unknown = true. Vehicle-only quotes keep the flag
 *     false when there is no send evidence (recipient_* is simply the
 *     never-overwritten creation target there).
 *
 * Legacy recipient_* columns and all da_quote_send rows (including
 * `daqs_backfill_*` rows) are preserved losslessly. down() stays
 * fail-closed, matching the existing quote migrations.
 */
export class Migration20261215000001 extends Migration {
  override async up(): Promise<void> {
    this.addSql(`
      WITH explicit AS (
        SELECT DISTINCT ae."target_id" AS "quote_id", ae."organization_id"
        FROM "da_quote_audit_event" ae
        WHERE ae."module" = 'dogruadres-quote'
          AND ae."action" = 'quote.version_created'
          AND ae."deleted_at" IS NULL
          AND ae."occurred_at" > '2026-12-13T15:49:00Z'::timestamptz
          AND ae."changed_fields" -> 'fields' @> '["recipient_contact_id"]'::jsonb
      ),
      sent_audit AS (
        SELECT ae."target_id" AS "quote_id", ae."organization_id",
               min(ae."occurred_at") AS "first_sent_audit_at"
        FROM "da_quote_audit_event" ae
        WHERE ae."module" = 'dogruadres-quote'
          AND ae."action" = 'quote.sent_recorded'
          AND ae."deleted_at" IS NULL
        GROUP BY ae."target_id", ae."organization_id"
      ),
      candidates AS (
        SELECT q."id" AS "quote_id", q."organization_id"
        FROM "da_quote" q
        WHERE q."deleted_at" IS NULL
          AND q."target_contact_id" IS NOT NULL
          AND q."target_contact_id" IS NOT DISTINCT FROM q."recipient_contact_id"
          AND NOT EXISTS (
            SELECT 1 FROM "da_quote_send" s
            WHERE s."quote_id" = q."id" AND s."organization_id" = q."organization_id" AND s."deleted_at" IS NULL
          )
          AND (q."status" = 'sent' OR q."sent_at" IS NOT NULL)
          AND EXISTS (
            SELECT 1 FROM sent_audit sa
            WHERE sa."quote_id" = q."id" AND sa."organization_id" = q."organization_id"
              AND sa."first_sent_audit_at" < '2026-12-13T15:49:00Z'::timestamptz
          )
          AND NOT EXISTS (
            SELECT 1 FROM explicit e
            WHERE e."quote_id" = q."id" AND e."organization_id" = q."organization_id"
          )
        UNION
        SELECT q."id", q."organization_id"
        FROM "da_quote" q
        JOIN LATERAL (
          SELECT v."recipient_contact_id", v."version_number"
          FROM "da_quote_version" v
          WHERE v."quote_id" = q."id" AND v."organization_id" = q."organization_id"
            AND v."deleted_at" IS NULL AND v."recipient_contact_id" IS NOT NULL
          ORDER BY v."created_at" ASC, v."version_number" ASC
          LIMIT 1
        ) ev ON true
        JOIN "da_quote_send" bs
          ON bs."quote_id" = q."id"
         AND bs."organization_id" = q."organization_id"
         AND bs."deleted_at" IS NULL
         AND bs."id" LIKE 'daqs_backfill_%'
         AND bs."recipient_contact_id" = q."target_contact_id"
        WHERE q."deleted_at" IS NULL
          AND q."target_contact_id" IS NOT NULL
          AND q."target_contact_id" = ev."recipient_contact_id"
          AND NOT EXISTS (
            SELECT 1 FROM explicit e
            WHERE e."quote_id" = q."id" AND e."organization_id" = q."organization_id"
          )
          AND NOT EXISTS (
            SELECT 1 FROM sent_audit sa
            WHERE sa."quote_id" = q."id" AND sa."organization_id" = q."organization_id"
              AND sa."first_sent_audit_at" < '2026-12-13T15:49:00Z'::timestamptz
              AND sa."first_sent_audit_at" <= (SELECT min(v2."created_at") FROM "da_quote_version" v2
                    WHERE v2."quote_id" = q."id" AND v2."organization_id" = q."organization_id" AND v2."deleted_at" IS NULL)
          )
      )
      UPDATE "da_quote" q
      SET "target_contact_id" = NULL,
          "target_name" = NULL,
          "target_legacy_unknown" = true
      FROM candidates c
      WHERE q."id" = c."quote_id" AND q."organization_id" = c."organization_id";
    `)

    this.addSql(`
      UPDATE "da_quote_version" v
      SET "target_contact_id" = NULL,
          "target_name" = NULL
      WHERE v."deleted_at" IS NULL
        AND v."target_contact_id" IS NOT NULL
        AND EXISTS (
          SELECT 1
          FROM "da_quote" q
          WHERE q."id" = v."quote_id"
            AND q."organization_id" = v."organization_id"
            AND q."deleted_at" IS NULL
            AND q."target_contact_id" IS NULL
            AND q."target_legacy_unknown" = true
            AND v."recipient_contact_id" IS NOT NULL
            AND v."target_contact_id" = v."recipient_contact_id"
            AND EXISTS (
              SELECT 1 FROM "da_quote_send" bs
              WHERE bs."quote_id" = q."id"
                AND bs."organization_id" = q."organization_id"
                AND bs."deleted_at" IS NULL
                AND bs."id" LIKE 'daqs_backfill_%'
                AND bs."recipient_contact_id" = v."recipient_contact_id"
            )
            AND NOT EXISTS (
              SELECT 1 FROM "da_quote_audit_event" ae
              WHERE ae."module" = 'dogruadres-quote'
                AND ae."action" = 'quote.version_created'
                AND ae."target_id" = q."id"
                AND ae."organization_id" = q."organization_id"
                AND ae."deleted_at" IS NULL
                AND ae."occurred_at" > '2026-12-13T15:49:00Z'::timestamptz
                AND ae."changed_fields"::text LIKE '%recipient_contact_id%'
            )
        );
    `)

    this.addSql(`
      UPDATE "da_quote" q
      SET "target_legacy_unknown" = true
      WHERE q."deleted_at" IS NULL
        AND q."target_contact_id" IS NULL
        AND q."recipient_contact_id" IS NOT NULL
        AND (
          EXISTS (
            SELECT 1 FROM "da_quote_send" s
            WHERE s."quote_id" = q."id" AND s."organization_id" = q."organization_id" AND s."deleted_at" IS NULL
          )
          OR EXISTS (
            SELECT 1 FROM "da_quote_audit_event" ae
            WHERE ae."module" = 'dogruadres-quote'
              AND ae."action" = 'quote.sent_recorded'
              AND ae."target_id" = q."id"
              AND ae."organization_id" = q."organization_id"
              AND ae."deleted_at" IS NULL
          )
        );
    `)
  }

  override async down(): Promise<void> {
    throw new Error("Migration20261215000001 down() requires an approved quote history preservation plan.")
  }
}
