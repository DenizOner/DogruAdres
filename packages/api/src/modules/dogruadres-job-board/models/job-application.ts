import { model } from "@medusajs/framework/utils"
export const JobApplication = model.define("da_job_application", {
  id: model.id({prefix:"dajapp"}).primaryKey(),
  listing_id:model.text(), organization_id:model.text(), person_id:model.text(), candidate_profile_id:model.text(),
  status:model.enum(["submitted","reviewing","accepted","rejected","withdrawn"]).default("submitted"),
  submitted_at:model.dateTime(), profile_version_at_submission:model.number(), version:model.number().default(1),
  retention_class:model.text().default("job-applications"),
}).indexes([
  {name:"IDX_da_job_application_org_listing_status",on:["organization_id","listing_id","status"],where:"deleted_at IS NULL"},
  {name:"IDX_da_job_application_person_time",on:["person_id","submitted_at"],where:"deleted_at IS NULL"},
  {name:"IDX_da_job_application_listing_person_unique",on:["listing_id","person_id"],unique:true,where:"deleted_at IS NULL"},
]).checks([
  {name:"da_job_application_version_positive",expression:'"version" > 0'},
  {name:"da_job_application_profile_version_positive",expression:'"profile_version_at_submission" > 0'},
])
