import { model } from "@medusajs/framework/utils"
export const JobListing = model.define("da_job_listing", {
  id: model.id({ prefix: "dajob" }).primaryKey(),
  organization_id: model.text(),
  title: model.text(), summary: model.text(), description: model.text(),
  employment_type: model.enum(["full_time","part_time","contract","temporary","internship"]),
  workplace_type: model.enum(["on_site","hybrid","remote"]), location: model.text(),
  status: model.enum(["draft","pending_review","published","rejected","closed","suspended","removed"]).default("draft"),
  version: model.number().default(1),
  created_by_person_id: model.text(), updated_by_person_id: model.text(),
  submitted_at: model.dateTime().nullable(), published_at: model.dateTime().nullable(), closed_at: model.dateTime().nullable(),
  moderated_by_person_id: model.text().nullable(), moderated_at: model.dateTime().nullable(), moderation_reason: model.text().nullable(),
}).indexes([
  {name:"IDX_da_job_listing_org_status_live",on:["organization_id","status"],where:"deleted_at IS NULL"},
  {name:"IDX_da_job_listing_public_live",on:["status","published_at"],where:"deleted_at IS NULL"},
]).checks([
  {name:"da_job_listing_version_positive",expression:'"version" > 0'},
  {name:"da_job_listing_title_nonempty",expression:'length(btrim("title")) > 0'},
])
