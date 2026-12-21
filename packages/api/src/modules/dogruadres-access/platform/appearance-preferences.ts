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

function normalize(input: Partial<AppearancePreferences>): Partial<AppearancePreferences> {
  const out: Partial<AppearancePreferences> = {}
  if (input.ui_locale === "en" || input.ui_locale === "ar") out.ui_locale = input.ui_locale
  else if (input.ui_locale !== undefined) out.ui_locale = "tr"
  if (input.display_currency === "USD" || input.display_currency === "EUR") out.display_currency = input.display_currency
  else if (input.display_currency !== undefined) out.display_currency = "TRY"
  if (input.navigation_country !== undefined) {
    const countryRaw = typeof input.navigation_country === "string"
      ? input.navigation_country.trim().toUpperCase()
      : ""
    out.navigation_country = /^[A-Z]{2}$/.test(countryRaw) ? countryRaw : "TR"
  }
  if (input.theme_mode === "light" || input.theme_mode === "dark") out.theme_mode = input.theme_mode
  else if (input.theme_mode !== undefined) out.theme_mode = "system"
  return out
}

function normalizeComplete(input: Partial<AppearancePreferences>): AppearancePreferences {
  return { ...DEFAULT_APPEARANCE, ...normalize(input) }
}

export class AppearancePreferencesOperations {
  constructor(private svc: any) { void this.svc }

  private async rowFor(db: SecuritySql, personId: string): Promise<AppearancePreferences> {
    const rows = await db.execute(
      APPEARANCE_SELECT_SQL,
      [personId],
    )
    if (rows.length !== 1) return { ...DEFAULT_APPEARANCE }
    return normalizeComplete(rows[0] as Partial<AppearancePreferences>)
  }

  async personalAppearance(token: string, ctx?: Context): Promise<AppearancePreferences | null> {
    const db = securitySql(ctx?.transactionManager)
    const sessions = new IdentitySessions(db)
    const current = await sessions.current(token, false)
    if (!current) return null
    return this.rowFor(db, current.person_id)
  }

  async personalSaveAppearance(
    token: string,
    input: Partial<AppearancePreferences>,
    ctx?: Context,
  ): Promise<AppearancePreferences | null> {
    const db = securitySql(ctx?.transactionManager)
    const sessions = new IdentitySessions(db)
    // Person-scoped writes lock Person before session/security rows. This
    // matches account lifecycle and session-creation lock order, preventing
    // deadlocks and writes racing Person anonymization.
    const current = await sessions.currentWithPersonLock(token, false, true)
    if (!current) return null
    const prefs = normalize(input)
    // An empty patch is a read-only no-op: it never bumps version or
    // reactivates a soft-deleted row.
    if (Object.keys(prefs).length === 0) return this.rowFor(db, current.person_id)
    const supplied = {
      ui_locale: Object.prototype.hasOwnProperty.call(prefs, "ui_locale"),
      display_currency: Object.prototype.hasOwnProperty.call(prefs, "display_currency"),
      navigation_country: Object.prototype.hasOwnProperty.call(prefs, "navigation_country"),
      theme_mode: Object.prototype.hasOwnProperty.call(prefs, "theme_mode"),
    }
    const rows = await db.execute(APPEARANCE_UPSERT_SQL, [
      current.person_id,
      prefs.ui_locale ?? null,
      prefs.display_currency ?? null,
      prefs.navigation_country ?? null,
      prefs.theme_mode ?? null,
      supplied.ui_locale,
      supplied.display_currency,
      supplied.navigation_country,
      supplied.theme_mode,
      supplied.ui_locale,
      supplied.display_currency,
      supplied.navigation_country,
      supplied.theme_mode,
    ])
    // No returned row means an existing, non-deleted row already had every
    // supplied value. Return its canonical state without incrementing version.
    if (rows.length === 0) return this.rowFor(db, current.person_id)
    if (rows.length !== 1) throw new IdentityAccessDenied()
    return normalizeComplete(rows[0] as Partial<AppearancePreferences>)
  }
}
