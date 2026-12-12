import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { z } from "@medusajs/framework/zod"
import { access, csrf, enabled, sessionToken } from "../../../infrastructure/http/security"
import { IdentityAccessDenied } from "../../../modules/dogruadres-access/sessions/identity-session"

export const AUTHENTICATE = false

const orgIdSchema = z.string().regex(/^daorg_[A-Za-z0-9_-]{1,80}$/)

const stringField = (max: number) =>
  z
    .string()
    .trim()
    .refine((s) => s.length >= 1 && s.length <= max && !/[\x00-\x1f\x7f]/.test(s))
    .nullable()
    .optional()

const patchSchema = z
  .object({
    legal_name: stringField(200).refine((v) => v == null || v.length >= 2, "legal_name too short"),
    tax_identifier: z
      .string()
      .trim()
      .regex(/^[0-9]{10,11}$/)
      .nullable()
      .optional(),
    company_phone: z
      .string()
      .trim()
      .max(40)
      .regex(/^[+0-9 ()-]+$/, "Invalid company_phone")
      .refine((s) => (s.match(/[0-9]/g) || []).length >= 7, "company_phone needs at least 7 digits")
      .nullable()
      .optional(),
    official_address: stringField(500),
  })
  .strict()
  .refine((v) => Object.keys(v).length > 0, { message: "Empty profile patch" })

function mapError(res: MedusaResponse, error: unknown) {
  if (error instanceof IdentityAccessDenied) {
    return res.status(403).json({ message: "Yetkisiz erişim" })
  }
  const message = String((error as any)?.message ?? "")
  if (message.includes("Access denied")) return res.status(403).json({ message: "Yetkisiz erişim" })
  if (message.includes("not found") || message.includes("NOT_FOUND")) {
    return res.status(404).json({ message: "Kuruluş bulunamadı" })
  }
  if (message.includes("Invalid")) return res.status(400).json({ message: "Kurumsal bilgi geçersiz" })
  return res.status(503).json({ message: "Kurumsal bilgiler kullanılamıyor" })
}

/** #779 G03: official company master data of the Organization. */
export const GET = async (req: MedusaRequest, res: MedusaResponse) => {
  res.setHeader("Cache-Control", "no-store")
  if (!enabled()) return res.status(503).json({ message: "Unavailable" })
  const parsedOrg = orgIdSchema.safeParse(req.query?.organization ?? req.query?.organization_id)
  if (!parsedOrg.success) return res.status(400).json({ message: "Geçerli kuruluş kimliği gerekli" })
  try {
    const profile = await access(req).personalOrganizationProfile(sessionToken(req), parsedOrg.data)
    return res.status(200).json({ profile })
  } catch (error) {
    return mapError(res, error)
  }
}

export const PATCH = async (req: MedusaRequest, res: MedusaResponse) => {
  res.setHeader("Cache-Control", "no-store")
  if (!enabled()) return res.status(503).json({ message: "Unavailable" })
  const parsedOrg = orgIdSchema.safeParse(req.query?.organization ?? req.query?.organization_id)
  if (!parsedOrg.success) return res.status(400).json({ message: "Geçerli kuruluş kimliği gerekli" })
  let csrfValid = false
  try {
    csrfValid = await csrf(req)
  } catch {}
  if (!csrfValid) return res.status(403).json({ message: "CSRF doğrulaması başarısız" })
  const parsed = patchSchema.safeParse(req.body ?? {})
  if (!parsed.success) return res.status(400).json({ message: "Kurumsal bilgi geçersiz" })
  try {
    const profile = await access(req).personalUpdateOrganizationProfile(
      sessionToken(req),
      parsedOrg.data,
      parsed.data as Record<string, string | null>
    )
    return res.status(200).json({ profile })
  } catch (error) {
    return mapError(res, error)
  }
}
