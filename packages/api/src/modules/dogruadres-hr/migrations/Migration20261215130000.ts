import { Migration } from "@medusajs/framework/mikro-orm/migrations"

/** HR-REM-04 real document storage: validity window on the document plus
 * ClamAV scan identity / compression / stored length on versions, mirroring
 * the Organization Application private-store record shape. Additive and
 * null-safe: legacy metadata-only versions stay unscanned and unreadable. */
export class Migration20261215130000 extends Migration {
  override async up(): Promise<void> {
    this.addSql(`alter table "da_hr_document" add column if not exists "valid_from" timestamptz;`)
    this.addSql(`alter table "da_hr_document" add column if not exists "valid_to" timestamptz;`)
    this.addSql(`alter table "da_hr_document" drop constraint if exists "da_hr_document_validity_order";`)
    this.addSql(`alter table "da_hr_document" add constraint "da_hr_document_validity_order" check ("valid_to" is null or "valid_from" is null or "valid_to" >= "valid_from");`)
    this.addSql(`alter table "da_hr_document_version" add column if not exists "scanned_clamav_identity" text;`)
    this.addSql(`alter table "da_hr_document_version" add column if not exists "compression" text;`)
    this.addSql(`alter table "da_hr_document_version" add column if not exists "stored_byte_length" bigint;`)
    this.addSql(`alter table "da_hr_document_version" drop constraint if exists "da_hr_doc_version_scan_identity";`)
    this.addSql(`alter table "da_hr_document_version" add constraint "da_hr_doc_version_scan_identity" check ("scanned_clamav_identity" is null or "scanned_clamav_identity" ~ '^[A-Za-z0-9_.+-]{1,40}/[1-9][0-9]*/[0-9]{13}$');`)
    this.addSql(`alter table "da_hr_document_version" drop constraint if exists "da_hr_doc_version_compression";`)
    this.addSql(`alter table "da_hr_document_version" add constraint "da_hr_doc_version_compression" check ("compression" is null or "compression" in ('gzip', 'none'));`)
    this.addSql(`alter table "da_hr_document_version" drop constraint if exists "da_hr_doc_version_stored_len";`)
    this.addSql(`alter table "da_hr_document_version" add constraint "da_hr_doc_version_stored_len" check ("stored_byte_length" is null or ("stored_byte_length" > 0 and "stored_byte_length" <= 10485760));`)
  }

  override async down(): Promise<void> {
    this.addSql(`alter table "da_hr_document_version" drop constraint if exists "da_hr_doc_version_stored_len";`)
    this.addSql(`alter table "da_hr_document_version" drop constraint if exists "da_hr_doc_version_compression";`)
    this.addSql(`alter table "da_hr_document_version" drop constraint if exists "da_hr_doc_version_scan_identity";`)
    this.addSql(`alter table "da_hr_document_version" drop column if exists "stored_byte_length";`)
    this.addSql(`alter table "da_hr_document_version" drop column if exists "compression";`)
    this.addSql(`alter table "da_hr_document_version" drop column if exists "scanned_clamav_identity";`)
    this.addSql(`alter table "da_hr_document" drop constraint if exists "da_hr_document_validity_order";`)
    this.addSql(`alter table "da_hr_document" drop column if exists "valid_to";`)
    this.addSql(`alter table "da_hr_document" drop column if exists "valid_from";`)
  }
}
