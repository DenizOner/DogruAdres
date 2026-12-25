import { model } from "@medusajs/framework/utils"

/**
 * Provider-owned proof ledger. No browser/API write route exists for this
 * table. Only a future, separately approved trusted identity-provider
 * adapter may create/revoke rows. Email, password, MFA and phone fields are
 * deliberately not treated as real-person identity evidence.
 */
export const JobRealPersonProof = model.define("da_job_real_person_proof", {
  id: model.id({ prefix: "dajid" }).primaryKey(),
  person_id: model.text(),
  provider: model.text(),
  provider_reference_hash: model.text(),
  verified_at: model.dateTime(),
  revoked_at: model.dateTime().nullable(),
  retention_class: model.text().default("job-identity-proof"),
  created_at: model.dateTime(),
}).indexes([
  { name: "IDX_da_job_real_person_proof_person_live", on: ["person_id", "verified_at"], where: "deleted_at IS NULL AND revoked_at IS NULL" },
  { name: "IDX_da_job_real_person_proof_provider_reference_unique", on: ["provider", "provider_reference_hash"], unique: true, where: "deleted_at IS NULL" },
])
