import { model } from "@medusajs/framework/utils"
import { Person } from "./person"

/** KM-20 (#780): canonical appearance preferences, one row per Person.
 * Server-authoritative after login; cookie is pre-login helper only. */
export const PersonAppearance = model
  .define("da_person_appearance", {
    id: model.id({ prefix: "dapap" }).primaryKey(),
    person: model.belongsTo(() => Person),
    ui_locale: model.enum(["tr", "en", "ar"]).default("tr"),
    display_currency: model.enum(["TRY", "USD", "EUR"]).default("TRY"),
    navigation_country: model.text().default("TR"),
    theme_mode: model.enum(["system", "light", "dark"]).default("system"),
    version: model.number().default(1),
  })
  .indexes([{ properties: ["person"], unique: true }])
