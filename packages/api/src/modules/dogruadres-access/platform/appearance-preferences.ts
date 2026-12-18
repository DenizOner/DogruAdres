import type { Context } from "@medusajs/framework/types"
import { APPEARANCE_SELECT_SQL, APPEARANCE_UPSERT_SQL } from "./appearance-preferences-sql"
import {
  IdentitySessions,
  securitySql,
  IdentityAccessDenied,
  type SecuritySql,
} from "../sessions/identity-session"

/** KM-20 (#780, #588): canonical appearance preferences.
 * Server row (da_person_appearance) is authoritative after login;
 * the da_appearance cookie remains only a pre-login helper. Values
 * never create Organization authority or pricing rights. */

export type AppearancePreferences = {
  ui_locale: "tr" | "en" | "ar"
  display_currency: "TRY" | "USD" | "EUR"
  navigation_country: string
  theme_mode: "system" | "light" | "dark"
}

export const DEFAULT_APPEARANCE: AppearancePreferences = {
  ui_locale: "tr",
  display_currency: "TRY",
  navigation_country: "TR",
  theme_mode: "system",
}

function normalize(input: Partial<AppearancePreferences>): AppearancePreferences {
  const locale = input.ui_locale === "en" || input.ui_locale === "ar" ? input.ui_locale : "tr"
  const currency = input.display_currency === "USD" || input.display_currency === "EUR" ? input.display_currency : "TRY"
  const countryRaw = typeof input.navigation_country === "string" ? input.navigation_country.trim().toUpperCase() : "TR"
  const country = /^[A-Z]{2}$/.test(countryRaw) ? countryRaw : "TR"
  const theme = input.theme_mode === "light" || input.theme_mode === "dark" ? input.theme_mode : "system"
  return { ui_locale: locale, display_currency: currency, navigation_country: country, theme_mode: theme }
}

export class AppearancePreferencesOperations {
  constructor(private svc: any) { void this.svc }

  private async rowFor(db: SecuritySql, personId: string): Promise<AppearancePreferences> {
    const rows = await db.execute(
      APPEARANCE_SELECT_SQL,
      [personId],
    )
    if (rows.length !== 1) return { ...DEFAULT_APPEARANCE }
    return normalize(rows[0] as Partial<AppearancePreferences>)
  }

  async personalAppearance(token: string, ctx: Context = {}): Promise<AppearancePreferences | null> {
    const db = securitySql(ctx.transactionManager)
    const sessions = new IdentitySessions(db)
    const current = await sessions.current(token, false)
    if (!current) return null
    return this.rowFor(db, current.person_id)
  }

  async personalSaveAppearance(
    token: string,
    input: Partial<AppearancePreferences>,
    ctx: Context = {},
  ): Promise<AppearancePreferences | null> {
    const db = securitySql(ctx.transactionManager)
    const sessions = new IdentitySessions(db)
    const current = await sessions.current(token, false)
    if (!current) return null
    const prefs = normalize(input)
    const rows = await db.execute(
      APPEARANCE_UPSERT_SQL,
      [current.person_id, prefs.ui_locale, prefs.display_currency, prefs.navigation_country, prefs.theme_mode],
    )
    if (rows.length !== 1) throw new IdentityAccessDenied()
    return normalize(rows[0] as Partial<AppearancePreferences>)
  }
}
