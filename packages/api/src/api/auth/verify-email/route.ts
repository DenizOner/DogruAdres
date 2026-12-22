import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils"
import type { IAuthModuleService } from "@medusajs/framework/types"
import { createHash } from "node:crypto"
import { confirmNativeVerificationOnce } from "../../../infrastructure/auth/confirm-verification-once"
import { z } from "@medusajs/framework/zod"

export const AUTHENTICATE = false

const tokenQuerySchema = z.object({
  token: z.string().min(1).max(512),
})

const tokenBodySchema = z.object({
  token: z.string().min(1).max(512),
}).strict()

/** KM-13 (#780, Denetci F1): expiry is measured from the provider record
 * itself using the INSTALLED Medusa 2.22.3 contract (verified in
 * `TokenVerificationProvider`, @medusajs/auth providers/verification/
 * token.js): the provider persists ONLY `provider_metadata.token_hash`
 * plus `requested_at`, and computes expiry as requested_at + ttl where
 * ttl defaults to 900s (15 min) but is configurable via the module option
 * `ttl_seconds`. There is no absolute expiry column to read, so the GET
 * probe mirrors the provider's own confirm() arithmetic with the same
 * 900s default — while POST confirmAuthVerification remains the single
 * authoritative semantic result (replay/expiry/provider drift all fail
 * closed there). If a future provider version persists an absolute
 * expiry, prefer it; the fallback below stays the provider default. */
const PROVIDER_DEFAULT_TTL_MS = 15 * 60 * 1000

function providerExpiryMs(row: any): number | null {
  const meta = row?.provider_metadata ?? {}
  const candidates = [meta.expires_at, meta.expiry, meta.expiresAt, row?.expires_at]
  for (const c of candidates) {
    if (typeof c === "string" && c) {
      const t = new Date(c).getTime()
      if (Number.isFinite(t)) return t
    }
    if (typeof c === "number" && Number.isFinite(c)) return c
  }
  const ttl = meta.ttl_ms ?? meta.ttlMs ?? row?.ttl_ms
  if (row?.requested_at) {
    const base = new Date(row.requested_at).getTime()
    if (!Number.isFinite(base)) return null
    const effective = typeof ttl === "number" && Number.isFinite(ttl) && ttl > 0 ? ttl : PROVIDER_DEFAULT_TTL_MS
    return base + effective
  }
  return null
}

/**
 * GET /auth/verify-email?token=<token>
 * 
 * Safe GET landing inspection:
 * - Computes SHA-256 hash of candidate token
 * - Looks up verification record in auth_verification without mutating state
 * - Protects against automated email link scanners (e.g. Outlook SafeLinks, Gmail scanners)
 * - Returns current status: "pending", "consumed", "expired", or "invalid"
 */
export const GET = async (req: MedusaRequest, res: MedusaResponse) => {
  res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, proxy-revalidate")
  res.setHeader("Pragma", "no-cache")
  res.setHeader("Expires", "0")
  res.setHeader("Referrer-Policy", "no-referrer")

  const parsed = tokenQuerySchema.safeParse(req.query)
  if (!parsed.success) {
    return res.status(400).json({
      ok: false,
      status: "invalid",
      message: "A valid token query parameter is required",
    })
  }

  const rawToken = parsed.data.token
  const tokenHash = createHash("sha256").update(rawToken).digest("hex")

  try {
    const pgConnection = req.scope.resolve(ContainerRegistrationKeys.PG_CONNECTION, {
      allowUnregistered: true,
    })

    if (!pgConnection) {
      return res.status(503).json({
        ok: false,
        status: "unavailable",
        message: "Database service unavailable",
      })
    }

    const rows = await pgConnection("auth_verification")
      .select("id", "verified_at", "requested_at", "provider_metadata")
      .whereRaw("provider_metadata->>'token_hash' = ?", [tokenHash])
      .whereNull("deleted_at")
      .limit(1)

    if (!rows || rows.length === 0) {
      return res.status(404).json({
        ok: false,
        status: "invalid",
        message: "Verification token is invalid or does not exist",
      })
    }

    const verification = rows[0]

    // KM-13 (#780): never report success-shaped `ok:true` for consumed or
    // expired links — naive clients must not render a false success. The
    // only success shape is ok:true + status "confirmed" from POST.
    if (verification.verified_at) {
      return res.status(200).json({
        ok: false,
        status: "consumed",
        message: "Verification link has already been used",
      })
    }

    const expiresAtMs = providerExpiryMs(verification)
    if (expiresAtMs !== null && Date.now() > expiresAtMs) {
      return res.status(410).json({
        ok: false,
        status: "expired",
        message: "Verification link has expired",
      })
    }

    return res.status(200).json({
      ok: true,
      status: expiresAtMs === null ? "pending_unconfirmed_expiry" : "pending",
    })
  } catch (err) {
    // G-01 (OWASP #376): 503 for unhandled internal errors — not a client fault
    return res.status(503).json({
      ok: false,
      status: "error",
      message: "Internal error inspecting verification status",
    })
  }
}

/**
 * POST /auth/verify-email
 * 
 * Explicit user confirmation action:
 * - Requires explicit user submission (button click)
 * - Invokes native Medusa auth.confirmAuthVerification
 * - Sets verified_at timestamp on auth_verification record
 * - Fails closed on replay, expiry, or invalid token
 */
export const POST = async (req: MedusaRequest, res: MedusaResponse) => {
  res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, proxy-revalidate")
  res.setHeader("Pragma", "no-cache")
  res.setHeader("Expires", "0")
  res.setHeader("Referrer-Policy", "no-referrer")

  const parsed = tokenBodySchema.safeParse(req.body)
  if (!parsed.success) {
    return res.status(400).json({
      ok: false,
      status: "invalid",
      message: "A valid token string in the request body is required",
    })
  }

  const rawToken = parsed.data.token

  try {
    const authService: IAuthModuleService = req.scope.resolve(Modules.AUTH)
    const manager = req.scope.resolve(ContainerRegistrationKeys.MANAGER)
    const diagnosticLogger = req.scope.resolve(ContainerRegistrationKeys.LOGGER)

    await confirmNativeVerificationOnce(manager, authService, {
      code: rawToken,
      code_provider: "token",
    }, diagnosticLogger)

    return res.status(200).json({
      ok: true,
      status: "confirmed",

      message: "Email address successfully verified",
    })
  } catch (err: any) {
    // G-04 (OWASP #376): check err.name and err.code in addition to err.message
    // to reduce coupling to Medusa upstream string literals that may change.
    const message: string = err?.message || ""
    const name: string = err?.name || ""
    const code: string = String(err?.code || "")

    if (message.includes("expired") || name.includes("expired") || code.includes("expired")) {
      return res.status(410).json({
        ok: false,
        status: "expired",
        message: "Verification link has expired",
      })
    }

    if (
      message.includes("already used") || message.includes("invalid") ||
      message.includes("consumed") ||
      name.includes("invalid") || name.includes("consumed") ||
      code.includes("invalid") || code.includes("consumed")
    ) {
      return res.status(409).json({
        ok: false,
        status: "consumed",
        message: "Verification link is invalid or already used",
      })
    }

    return res.status(400).json({
      ok: false,
      status: "failed",
      message: "Verification could not be completed",
    })
  }
}
