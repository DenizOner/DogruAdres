import { model } from "@medusajs/framework/utils"

export const Organization = model.define("da_organization", {
  id: model.id({ prefix: "daorg" }).primaryKey(),
  name: model.text(),
  // Permanent URL short name (/organization/<slug>); assigned once at
  // provisioning, unique, never renamed. Nullable only for raw legacy rows;
  // provisioning always sets it and the migration backfills existing rows.
  slug: model.text().nullable(),
  status: model.enum(["active", "suspended"]).default("active"),
  // Company-level right to submit NEW Store applications. Never suspends a live Seller.
  store_application_enabled: model.boolean().default(true),
  // Monotonic revision blocks stale Staff tabs and repeated HTTP decisions.
  store_application_version: model.number().default(0),
}).indexes([{ on: ["slug"], unique: true }])
