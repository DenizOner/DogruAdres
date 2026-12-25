import { model } from "@medusajs/framework/utils"

export const JobCandidateProfile = model.define("da_job_candidate_profile", {
  id: model.id({ prefix:"dajcp" }).primaryKey(),
  person_id: model.text(),
  summary: model.text().nullable(),
  no_prior_experience: model.boolean().default(false),
  profile_completed_at: model.dateTime().nullable(),
  version: model.number().default(1),
  retention_class: model.text().default("job-candidate-profile"),
}).indexes([
  { name:"IDX_da_job_candidate_profile_person_unique", on:["person_id"], unique:true, where:"deleted_at IS NULL" },
])
