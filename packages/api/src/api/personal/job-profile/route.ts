import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"

export const AUTHENTICATE = false

/**
 * Candidate employment history is personal data. Keep profile reads and writes
 * closed until the central #589 retention/erasure policy is implemented and
 * approved for the Job Board data classes. Do not infer a retention period.
 */
function retentionPolicyRequired(res: MedusaResponse) {
  res.setHeader("Cache-Control", "no-store")
  return res.status(503).json({
    message: "Aday profili ve iş geçmişi, merkezi kişisel veri saklama/silme politikası etkinleştirilene kadar kapalıdır.",
    code: "JOB_CANDIDATE_RETENTION_POLICY_REQUIRED",
  })
}

export const GET = async (_req: MedusaRequest, res: MedusaResponse) =>
  retentionPolicyRequired(res)

export const POST = async (_req: MedusaRequest, res: MedusaResponse) =>
  retentionPolicyRequired(res)
