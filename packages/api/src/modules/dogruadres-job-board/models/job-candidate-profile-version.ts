import { model } from "@medusajs/framework/utils"

/**
 * Immutable Person-owned profile snapshot.
 *
 * Applications reference this row by (profile_id, person_id, version); the
 * snapshot is never copied into an Organization-owned record.
 */
export const JobCandidateProfileVersion = model.define("da_job_candidate_profile_version", {
  id:model.id({prefix:"dajcpv"}).primaryKey(),
  profile_id:model.text(),
  person_id:model.text(),
  version:model.number(),
  summary:model.text().nullable(),
  no_prior_experience:model.boolean(),
  profile_completed_at:model.dateTime().nullable(),
  retention_class:model.text().default("job-candidate-profile"),
}).indexes([
  {name:"IDX_da_job_candidate_profile_version_identity",on:["profile_id","person_id","version"],unique:true},
  {name:"IDX_da_job_candidate_profile_version_person",on:["person_id","version"]},
]).checks([
  {name:"da_job_candidate_profile_version_positive",expression:'"version" > 0'},
])
