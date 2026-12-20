-- DA-QUOTE-REPAIR-AND-CLOSURE-01 — production read-only impact analysis.
--
-- Parameterized by $1 = analysis organization_id (pattern 'daorg_%' for
-- all organizations). READ-ONLY: SELECT-only, no names/emails/PII are
-- returned; only counts and booleans. Run inside a read-only transaction
-- (BEGIN TRANSACTION READ ONLY) against a replica/backup if available.
--
-- Purpose: classify every legacy quote row affected by the unsafe
-- Migration20261212120000 backfills before Migration20261215000001 is
-- applied in production:
--   bucket A (definite_repair): target was provably derived from a
--     send-overwritten recipient (direct rule or earliest-version rule)
--     and no explicit post-boundary re-target exists → repair clears it.
--   bucket B (suspect): backfill send exists and target equals the
--     backfilled recipient but the strict repair conditions do not all
--     hold (e.g. earliest version is not the active version, or an
--     audit precedes the earliest version) → manual review.
--   bucket C (uncertain_stays_unknown): target NULL + recipient NOT NULL
--     with any send evidence (a da_quote_send row or a quote.sent_recorded
--     audit). This includes rows that already carry
--     target_legacy_unknown=true AND rows that still carry the legacy
--     default target_legacy_unknown=false — the migration rule 5 flags
--     the latter, so the analysis intentionally counts them together
--     rather than requiring the migration's postcondition to be
--     pre-existing. → stays unknown, no manual action needed.
--   bucket D (already_correct): everything else (target proven or
--     never-sent) → untouched by the repair.
--
-- Boundary constant must mirror Migration20261215000001:
-- '2026-12-13T15:49:00Z' (PR #801 merge + buffer).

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
classified AS (
  SELECT
    q."id" AS "quote_id",
    CASE
      WHEN EXISTS (
        SELECT 1 FROM explicit e
        WHERE e."quote_id" = q."id" AND e."organization_id" = q."organization_id"
      ) THEN 'already_correct_explicit'
      WHEN q."target_contact_id" IS NOT NULL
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
      THEN 'definite_repair_direct'
      WHEN q."target_contact_id" IS NOT NULL
        AND EXISTS (
          SELECT 1
          FROM LATERAL (
            SELECT v."recipient_contact_id", v."version_number"
            FROM "da_quote_version" v
            WHERE v."quote_id" = q."id"
              AND v."organization_id" = q."organization_id"
              AND v."deleted_at" IS NULL
              AND v."recipient_contact_id" IS NOT NULL
            ORDER BY v."created_at" ASC, v."version_number" ASC
            LIMIT 1
          ) ev
          WHERE ev."recipient_contact_id" = q."target_contact_id"
        )
        AND EXISTS (
          SELECT 1 FROM "da_quote_send" bs
          WHERE bs."quote_id" = q."id"
            AND bs."organization_id" = q."organization_id"
            AND bs."deleted_at" IS NULL
            AND bs."id" LIKE 'daqs_backfill_%'
            AND bs."recipient_contact_id" = q."target_contact_id"
        )
        AND NOT EXISTS (
          SELECT 1
          FROM explicit e
          WHERE e."quote_id" = q."id" AND e."organization_id" = q."organization_id"
        )
        AND NOT EXISTS (
          -- Mirror Migration20261215000001 exactly: preserve the earliest
          -- version when a higher-numbered version already existed strictly
          -- before the first proven pre-boundary send. That proves the
          -- earliest version was not the send-time active row.
          SELECT 1
          FROM "da_quote_version" nv
          WHERE nv."quote_id" = q."id"
            AND nv."organization_id" = q."organization_id"
            AND nv."deleted_at" IS NULL
            AND nv."version_number" > (
              SELECT ev."version_number"
              FROM "da_quote_version" ev
              WHERE ev."quote_id" = q."id"
                AND ev."organization_id" = q."organization_id"
                AND ev."deleted_at" IS NULL
                AND ev."recipient_contact_id" IS NOT NULL
              ORDER BY ev."created_at" ASC, ev."version_number" ASC
              LIMIT 1
            )
            AND nv."created_at" < (
              SELECT min(sa."first_sent_audit_at")
              FROM sent_audit sa
              WHERE sa."quote_id" = q."id"
                AND sa."organization_id" = q."organization_id"
                AND sa."first_sent_audit_at" < '2026-12-13T15:49:00Z'::timestamptz
            )
        )
      THEN 'definite_repair_earliest_version'
      WHEN q."target_contact_id" IS NOT NULL
        AND EXISTS (
          SELECT 1 FROM "da_quote_send" bs
          WHERE bs."quote_id" = q."id" AND bs."organization_id" = q."organization_id"
            AND bs."deleted_at" IS NULL AND bs."id" LIKE 'daqs_backfill_%'
            AND bs."recipient_contact_id" = q."target_contact_id"
        )
      THEN 'suspect_manual_review'
      WHEN q."target_contact_id" IS NULL
        AND q."recipient_contact_id" IS NOT NULL
        AND (
          EXISTS (
            SELECT 1 FROM "da_quote_send" s
            WHERE s."quote_id" = q."id" AND s."organization_id" = q."organization_id" AND s."deleted_at" IS NULL
          )
          OR EXISTS (
            SELECT 1 FROM sent_audit sa
            WHERE sa."quote_id" = q."id" AND sa."organization_id" = q."organization_id"
          )
        )
      THEN 'uncertain_stays_unknown'
      ELSE 'already_correct'
    END AS "bucket"
  FROM "da_quote" q
  WHERE q."deleted_at" IS NULL
    AND q."organization_id" LIKE $1
)
SELECT "bucket", count(*)::bigint AS "quote_count"
FROM classified
GROUP BY "bucket"
ORDER BY "bucket";
