import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"

export const AUTHENTICATE = false

/**
 * Candidate profile storage is deliberately closed until Product Owner approves
 * a lawful retention/disposal schedule and the platform retention engine can
 * enforce it. Email verification alone is not enough to start storing
 * employment history as additional personal data.
 */
function unavailable(res: MedusaResponse) {
  res.setHeader("Cache-Control","no-store")
  return res.status(503).json({
    message:"Aday profili ve başvuru kaydı, kişisel veri saklama politikası ve gerçek kişi doğrulama entegrasyonu etkinleştirilene kadar kapalıdır.",
    code:"JOB_CANDIDATE_RETENTION_POLICY_REQUIRED",
  })
}

export const GET = async (_req: MedusaRequest, res: MedusaResponse) => unavailable(res)
export const POST = async (_req: MedusaRequest, res: MedusaResponse) => unavailable(res)
