import { model } from "@medusajs/framework/utils"
export const JobCandidateEmployment = model.define("da_job_candidate_employment", {
  id:model.id({prefix:"dajce"}).primaryKey(), profile_id:model.text(), person_id:model.text(), profile_version:model.number(),
  employer_name:model.text(), position_title:model.text(),
  start_date:model.dateTime(), end_date:model.dateTime().nullable(), description:model.text().nullable(),
  sort_order:model.number().default(0), retention_class:model.text().default("job-candidate-profile"),
}).indexes([
  {name:"IDX_da_job_candidate_employment_person_live",on:["person_id","sort_order"],where:"deleted_at IS NULL"},
  {name:"IDX_da_job_candidate_employment_profile_version_live",on:["profile_id","profile_version","sort_order"],where:"deleted_at IS NULL"},
]).checks([
  {name:"da_job_candidate_employment_date_order",expression:'("end_date" IS NULL OR "end_date" >= "start_date")'},
  {name:"da_job_candidate_employment_employer_nonempty",expression:'length(btrim("employer_name")) > 0'},
  {name:"da_job_candidate_employment_position_nonempty",expression:'length(btrim("position_title")) > 0'},
  {name:"da_job_candidate_employment_profile_version_positive",expression:'"profile_version" > 0'},
])
