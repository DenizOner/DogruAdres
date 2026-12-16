import { Migration } from "@medusajs/framework/mikro-orm/migrations"

/**
 * KM-20 (#780, #588): canonical appearance preferences live on
 * da_person_appearance (one row per Person, server-authoritative).
 * Values mirror the existing client contract exactly:
 * ui_locale tr|en|ar, display_currency TRY|USD|EUR,
 * navigation_country 2-letter uppercase, theme_mode system|light|dark.
 * Cookie remains a pre-login helper only; server row wins after login.
 */
export class Migration20261219000000 extends Migration {
  override async up(): Promise<void> {
    this.addSql(`create table if not exists da_person_appearance (
      id text primary key default ('dapap_' || gen_random_uuid()::text),
      person_id text not null unique references da_person(id),
      ui_locale text not null default 'tr' check (ui_locale in ('tr','en','ar')),
      display_currency text not null default 'TRY' check (display_currency in ('TRY','USD','EUR')),
      navigation_country text not null default 'TR' check (navigation_country ~ '^[A-Z]{2}$'),
      theme_mode text not null default 'system' check (theme_mode in ('system','light','dark')),
      version integer not null default 1 check (version between 1 and 2147483646),
      created_at timestamptz not null default clock_timestamp(),
      updated_at timestamptz not null default clock_timestamp(),
      deleted_at timestamptz null
    );`)
  }

  override async down(): Promise<void> {
    throw new Error("Appearance preferences require a separately approved lossless rollback")
  }
}
