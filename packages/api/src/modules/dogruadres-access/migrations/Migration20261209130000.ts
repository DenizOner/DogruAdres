import { Migration } from "@medusajs/framework/mikro-orm/migrations"

/**
 * Permanent Organization URL short name (slug) for /organization/<slug>.
 * Existing rows are backfilled deterministically from their legal name in
 * creation order; the numeric suffix loop guarantees uniqueness. The slug
 * is assigned once and never renamed afterwards, so this backfill only has
 * to run for rows that still have no slug.
 */
export class Migration20261209130000 extends Migration {
  async up(): Promise<void> {
    this.addSql(`alter table da_organization add column if not exists slug text;`)
    this.addSql(`
      do $$ declare
        rec record;
        base text;
        candidate text;
        n integer;
        reserved text[] := array['personal','organization','organizations','platform','admin','api','app','www','destek','support','help','yardim','login','giris','register','kayit','davet','invitation','invitations','sifre','password','reset','lock-screen','yeni','new','seller','sellers','daorg','audit-timeline','buyer-context','buyer-permissions','catalog','contacts','inventory','launcher','memberships','notifications','order-groups','product-drafts','quotes','return-requests','stores','vehicles'];
      begin
        for rec in select id, name from da_organization where slug is null order by created_at, id loop
          base := translate(lower(replace(replace(replace(replace(rec.name, 'ẞ', 'ss'), 'ß', 'ss'), 'İ', 'i'), 'I', 'ı')), 'şğıöçüâîû', 'sgiocuaiu');
          base := regexp_replace(base, '[^a-z0-9]+', '-', 'g');
          base := trim(both '-' from base);
          loop
            if base ~ '-(ltd|limited|sti|sirketi|as|anonim|company|inc|llc|gmbh|sarl)$' and position('-' in base) > 1 then
              base := regexp_replace(base, '-(ltd|limited|sti|sirketi|as|anonim|company|inc|llc|gmbh|sarl)$', '');
            elsif base ~ '-(a-s|s-t-i)$' and position('-' in base) > 1 then
              base := regexp_replace(base, '-(a-s|s-t-i)$', '');
            else
              exit;
            end if;
          end loop;
          loop
            exit when base not like 'store-%';
            base := substr(base, 7);
          end loop;
          if length(base) > 48 then
            base := left(base, 48);
            if position('-' in reverse(base)) > 1 and length(base) - position('-' in reverse(base)) >= 3 then
              base := substr(base, 1, length(base) - position('-' in reverse(base)));
            end if;
            base := trim(both '-' from base);
          end if;
          if base is null or length(base) < 3 or base ~ '^[0-9]+$' then
            base := 'sirket';
          end if;
          n := case when base = any (reserved) or base like 'store-%' then 2 else 1 end;
          loop
            candidate := case when n = 1 then base else base || '-' || n::text end;
            exit when not exists (select 1 from da_organization o where o.slug = candidate);
            n := n + 1;
          end loop;
          update da_organization set slug = candidate where id = rec.id;
        end loop;
      end $$;
    `)
    this.addSql(`alter table da_organization drop constraint if exists da_organization_slug_format;`)
    this.addSql(`alter table da_organization add constraint da_organization_slug_format check (slug is null or (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and length(slug) between 3 and 60));`)
    this.addSql(`create unique index if not exists "IDX_da_organization_slug_unique" on "da_organization" ("slug") where slug is not null;`)
  }

  async down(): Promise<void> {
    this.addSql(`drop index if exists "IDX_da_organization_slug_unique";`)
    this.addSql(`alter table da_organization drop constraint if exists da_organization_slug_format;`)
    this.addSql(`alter table da_organization drop column if exists slug;`)
  }
}
