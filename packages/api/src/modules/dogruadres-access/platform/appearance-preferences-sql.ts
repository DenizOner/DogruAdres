/**
 * SQL statements for canonical Person-scoped appearance preferences.
 * Executed by AppearancePreferencesOperations and verified on disposable
 * PostgreSQL 16 by integration-tests/postgres/appearance-km22.pg16.test.ts.
 */
export const APPEARANCE_SELECT_SQL = `select ui_locale, display_currency, navigation_country, theme_mode
       from da_person_appearance where person_id = ? and deleted_at is null`

export const APPEARANCE_UPSERT_SQL = `insert into da_person_appearance (person_id, ui_locale, display_currency, navigation_country, theme_mode, version)
       values (?, ?, ?, ?, ?, 1)
       on conflict (person_id) do update
         set ui_locale = coalesce(NULLIF(excluded.ui_locale, ''), da_person_appearance.ui_locale, 'tr'),
             display_currency = coalesce(NULLIF(excluded.display_currency, ''), da_person_appearance.display_currency, 'TRY'),
             navigation_country = coalesce(NULLIF(excluded.navigation_country, ''), da_person_appearance.navigation_country, 'TR'),
             theme_mode = coalesce(NULLIF(excluded.theme_mode, ''), da_person_appearance.theme_mode, 'system'),
             version = da_person_appearance.version + 1,
             updated_at = clock_timestamp(),
             deleted_at = null
       returning ui_locale, display_currency, navigation_country, theme_mode, version`
