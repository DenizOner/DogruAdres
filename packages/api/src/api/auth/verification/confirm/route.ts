import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import type { IAuthModuleService } from "@medusajs/framework/types"
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils"
import { z } from "@medusajs/framework/zod"
import { confirmNativeVerificationOnce } from "../../../../infrastructure/auth/confirm-verification-once"

export const AUTHENTICATE = false

const confirmationSchema = z.object({
  code: z.string().min(1).max(512),
  code_provider: z.string().min(1).max(128).optional(),
}).strict()

/** Overrides Medusa's public native confirm endpoint to prevent a bypass of
 * the single-use lock used by Storefront registration verification. */
export const POST = async (req: MedusaRequest, res: MedusaResponse) => {
  res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, proxy-revalidate")
  res.setHeader("Pragma", "no-cache")
  res.setHeader("Expires", "0")
  res.setHeader("Referrer-Policy", "no-referrer")

  const parsed = confirmationSchema.safeParse(req.body)
  if (!parsed.success) {
    return res.status(400).json({ message: "A valid verification code is required" })
  }

  try {
    const authService: IAuthModuleService = req.scope.resolve(Modules.AUTH)
    const manager = req.scope.resolve(ContainerRegistrationKeys.MANAGER)
    const diagnosticLogger = req.scope.resolve(ContainerRegistrationKeys.LOGGER)
    const authContext = (req as any).auth_context
    const result = await confirmNativeVerificationOnce(manager, authService, {
      ...(typeof authContext?.auth_identity_id === "string"
        ? { auth_identity_id: authContext.auth_identity_id }
        : {}),
      code: parsed.data.code,
      code_provider: parsed.data.code_provider ?? "token",
    }, diagnosticLogger)
    return res.status(200).json({
      entity_id: result.entity_id,
      entity_type: result.entity_type,
      code_provider: result.code_provider,
      verified_at: result.verified_at,
    })
  } catch (err: any) {
    const message = String(err?.message ?? "").toLowerCase()
    const name = String(err?.name ?? "").toLowerCase()
    const code = String(err?.code ?? "").toLowerCase()
    if (message.includes("expired") || name.includes("expired") || code.includes("expired")) {
      return res.status(410).json({ message: "Verification code has expired" })
    }
    if (message.includes("already used") || message.includes("invalid") ||
      name.includes("invalid") || code.includes("invalid")) {
      return res.status(409).json({ message: "Verification code is invalid or already used" })
    }
    return res.status(400).json({ message: "Verification could not be completed" })
  }
}
