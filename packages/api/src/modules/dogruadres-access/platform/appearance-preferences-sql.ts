/**
 * SQL statements for canonical Person-scoped appearance preferences.
 * Partial patches are applied atomically: omitted fields keep the current
 * values (or use defaults on first insert/reactivation), and concurrent
 * updates to different fields cannot overwrite one another.
 */
export const APPEARANCE_SELECT_SQL = `select ui_locale, display_currency, navigation_country, theme_mode
       from da_person_appearance where person_id = ? and deleted_at is null`

export const APPEARANCE_UPSERT_SQL = `insert into da_person_appearance (
         person_id, ui_locale, display_currency, navigation_country, theme_mode, version
       )
       values (
         ?,
         coalesce(?, 'tr'),
         coalesce(?, 'TRY'),
         coalesce(?, 'TR'),
         coalesce(?, 'system'),
         1
       )
       on conflict (person_id) do update
         set ui_locale = case
               when ? then excluded.ui_locale
               when da_person_appearance.deleted_at is not null then 'tr'
               else da_person_appearance.ui_locale
             end,
             display_currency = case
               when ? then excluded.display_currency
               when da_person_appearance.deleted_at is not null then 'TRY'
               else da_person_appearance.display_currency
             end,
             navigation_country = case
               when ? then excluded.navigation_country
               when da_person_appearance.deleted_at is not null then 'TR'
               else da_person_appearance.navigation_country
             end,
             theme_mode = case
               when ? then excluded.theme_mode
               when da_person_appearance.deleted_at is not null then 'system'
               else da_person_appearance.theme_mode
             end,
             version = da_person_appearance.version + 1,
             updated_at = clock_timestamp(),
             deleted_at = null
       where da_person_appearance.deleted_at is not null
          or (? and da_person_appearance.ui_locale is distinct from excluded.ui_locale)
          or (? and da_person_appearance.display_currency is distinct from excluded.display_currency)
          or (? and da_person_appearance.navigation_country is distinct from excluded.navigation_country)
          or (? and da_person_appearance.theme_mode is distinct from excluded.theme_mode)
       returning ui_locale, display_currency, navigation_country, theme_mode, version`
