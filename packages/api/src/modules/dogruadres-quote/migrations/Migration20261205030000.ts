import { Migration } from "@medusajs/framework/mikro-orm/migrations"

export class Migration20261205030000 extends Migration {
  override async up(): Promise<void> {
    this.addSql(`ALTER TABLE "da_quote" ADD COLUMN IF NOT EXISTS "approved_by_person_id" text;`)
    this.addSql(`ALTER TABLE "da_quote" ADD COLUMN IF NOT EXISTS "approved_at" timestamptz;`)
    this.addSql(`DO $$
DECLARE c record;
BEGIN
  FOR c IN
    SELECT conname
    FROM pg_constraint
    WHERE conrelid = 'da_quote'::regclass
      AND contype = 'c'
      AND pg_get_constraintdef(oid) LIKE '%status%'
  LOOP
    EXECUTE format('ALTER TABLE da_quote DROP CONSTRAINT %I', c.conname);
  END LOOP;
END $$;`)
    this.addSql(
      `ALTER TABLE "da_quote" ADD CONSTRAINT "CHK_da_quote_status" CHECK ("status" in ('draft','approved','sent','accepted','rejected','expired','cancelled'));`
    )
    this.addSql(`DO $$
DECLARE c record;
BEGIN
  FOR c IN
    SELECT conname
    FROM pg_constraint
    WHERE conrelid = 'da_quote_audit_event'::regclass
      AND contype = 'c'
      AND pg_get_constraintdef(oid) LIKE '%action%'
  LOOP
    EXECUTE format('ALTER TABLE da_quote_audit_event DROP CONSTRAINT %I', c.conname);
  END LOOP;
END $$;`)
    this.addSql(
      `ALTER TABLE "da_quote_audit_event" ADD CONSTRAINT "CHK_da_quote_audit_action" CHECK ("action" in ('quote.created','quote.updated','quote.version_created','quote.cloned','quote.approved','quote.status_changed','quote.sent_recorded','quote.settings_updated','quote.exported','quote.deleted'));`
    )
  }

  override async down(): Promise<void> {
    this.addSql(`ALTER TABLE "da_quote_audit_event" DROP CONSTRAINT IF EXISTS "CHK_da_quote_audit_action";`)
    this.addSql(
      `ALTER TABLE "da_quote_audit_event" ADD CONSTRAINT "da_quote_audit_event_action_check" CHECK ("action" in ('quote.created','quote.updated','quote.version_created','quote.cloned','quote.status_changed','quote.sent_recorded','quote.settings_updated','quote.exported','quote.deleted'));`
    )
    this.addSql(`ALTER TABLE "da_quote" DROP CONSTRAINT IF EXISTS "CHK_da_quote_status";`)
    this.addSql(
      `ALTER TABLE "da_quote" ADD CONSTRAINT "da_quote_status_check" CHECK ("status" in ('draft','sent','accepted','rejected','expired','cancelled'));`
    )
    this.addSql(`ALTER TABLE "da_quote" DROP COLUMN IF EXISTS "approved_at";`)
    this.addSql(`ALTER TABLE "da_quote" DROP COLUMN IF EXISTS "approved_by_person_id";`)
  }
}
