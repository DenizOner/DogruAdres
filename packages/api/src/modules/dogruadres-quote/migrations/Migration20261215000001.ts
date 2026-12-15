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
 *     Denetçi A2 correction: rule 3 must NOT reset when the earliest
 *     version could not have been send-overwritten — i.e. when the
 *     earliest version is NOT the active version AND its
 *     created_at is strictly before the first send AND it is the ONLY
 *     version created before the first send (a sole pre-send version
 *     was necessarily the send-time active row's predecessor chain
 *     head that the #784 overwrite could not have reached; with a
 *     second pre-send version present, which of them was active at
 *     send time is unprovable from timestamps alone, so the exemption
 *     fails closed and reset applies — PG16 scenario M, where v1 AND
 *     v2 both predate the send, proves this). When ev IS the active
 *     version, the audit comparison cannot exonerate (the overwrite
 *     travelled through the active row), so reset applies. PG16
 *     scenario N (sole pre-send v1, send back to the original target)
 *     proves preservation.
 *  4. Version rows of candidates (and any version whose target equals
 *     its own recipient while a backfilled send exists for a quote
 *     whose legacy recipient equals that backfilled send) are cleared
 *     to NULL as unproven — EXCEPT versions whose target differs from
 *     the version's OWN recipient (a deliberate per-version choice,
 *     e.g. E/F v2 Mehmet/Can): those snapshots must survive even when
 *     the quote-level target was reset by rule 3. Without this guard
 *     the E/F scenarios were being wiped by this step (proven by PG16
 *     CI runs 49539785540 / 49564693405). The guard replaces the
 *     earlier explicit-audit NOT EXISTS clause entirely: an audit can
 *     only prove a choice existed, never which contact it named, and
 *     the target≠recipient predicate is self-sufficient evidence on
 *     the row itself.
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
          SELECT v."recipient_contact_id", v."version_number", v."created_at" AS "ev_created_at"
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
          AND NOT (
            -- Denetçi A2: a never-active earliest version strictly
            -- predating the first proven send, when it is the ONLY
            -- pre-send version, cannot have been overwritten; its
            -- recipient is genuine proof (12120000 rule 2) and the
            -- target must survive even when the send went back to
            -- that target. With a second pre-send version (scenario
            -- M), send-time activeness is unprovable and we fail
            -- closed (reset), exactly as the pre-A2 rule did.
            ev."version_number" <> q."active_version"
            AND EXISTS (
              SELECT 1 FROM sent_audit sa
              WHERE sa."quote_id" = q."id" AND sa."organization_id" = q."organization_id"
                AND sa."first_sent_audit_at" < '2026-12-13T15:49:00Z'::timestamptz
                AND sa."first_sent_audit_at" > ev."ev_created_at"
            )
            AND NOT EXISTS (
              SELECT 1 FROM "da_quote_version" pv
              WHERE pv."quote_id" = q."id" AND pv."organization_id" = q."organization_id"
                AND pv."deleted_at" IS NULL
                AND pv."version_number" <> ev."version_number"
                AND pv."created_at" < (SELECT min(sa2."first_sent_audit_at") FROM sent_audit sa2
                      WHERE sa2."quote_id" = q."id" AND sa2."organization_id" = q."organization_id"
                        AND sa2."first_sent_audit_at" < '2026-12-13T15:49:00Z'::timestamptz)
            )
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
              -- Deliberate-choice guard (rule 4): a version whose target
              -- DIFFERS from its own recipient record is never cleared,
              -- even when the quote is a reset candidate. The buggy
              -- equal-target rows are exactly what rule 3 promotes.
              SELECT 1 FROM "da_quote_version" dv
              WHERE dv."quote_id" = v."quote_id"
                AND dv."organization_id" = v."organization_id"
                AND dv."deleted_at" IS NULL
                AND dv."target_contact_id" IS NOT NULL
                AND dv."target_contact_id" IS DISTINCT FROM dv."recipient_contact_id"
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
