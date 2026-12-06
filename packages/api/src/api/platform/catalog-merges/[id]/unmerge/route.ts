import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { z } from "@medusajs/framework/zod"
import { access, csrf, enabled, sessionToken } from "../../../../../infrastructure/http/security"
import { DOGRUADRES_CATALOG_MERGE_MODULE } from "../../../../../modules/dogruadres-catalog-merge"
import type CatalogMergeModuleService from "../../../../../modules/dogruadres-catalog-merge/service"
import { CatalogMergeInputError } from "../../../../../modules/dogruadres-catalog-merge/validation"

export const AUTHENTICATE = false

const mappingIdSchema = z.string().regex(/^dacpm_[A-Za-z0-9_-]{1,80}$/)
const unmergeBodySchema = z
  .object({
    reason: z.string(),
  })
  .strict()

export const POST = async (req: MedusaRequest, res: MedusaResponse) => {
  res.setHeader("Cache-Control", "no-store")
  if (!enabled() || !(await csrf(req))) {
    return res.status(403).json({ message: "Access denied" })
  }

  const token = sessionToken(req)
  const accessSvc = access(req)
  const staff = await accessSvc.personalStaff(token, "catalog.merge", "platform")
  if (!staff) {
    return res.status(403).json({ message: "Access denied or strong authentication required" })
  }

  const mappingId = req.params.id
  if (!mappingIdSchema.safeParse(mappingId).success) {
    return res.status(400).json({ message: "Invalid mapping ID" })
  }
  const parsed = unmergeBodySchema.safeParse(req.body)
  if (!parsed.success) {
    return res.status(400).json({ message: "Invalid input" })
  }

  const mergeService = req.scope.resolve<CatalogMergeModuleService>(DOGRUADRES_CATALOG_MERGE_MODULE)
  try {
    const updated = await mergeService.unmergeMapping(mappingId, parsed.data.reason, async () => {
      const freshStaff = await accessSvc.personalStaff(token, "catalog.merge", "platform")
      if (!freshStaff || !["user", "member", "customer"].includes(freshStaff.actor_type)) {
        throw new Error("CATALOG_MERGE_ACCESS_DENIED")
      }
      return {
        personId: freshStaff.person_id,
        actorType: freshStaff.actor_type as "user" | "member" | "customer",
        actorId: freshStaff.actor_id,
      }
    })
    return res.json({
      mapping: {
        id: updated.id,
        source_product_id: updated.source_product_id,
        canonical_product_id: updated.canonical_product_id,
        status: updated.status,
        unmerge_reason: updated.unmerge_reason,
        unmerged_at: updated.unmerged_at,
      },
    })
  } catch (error: any) {
    if (error instanceof CatalogMergeInputError) {
      return res.status(400).json({ message: error.message })
    }
    if (error?.message === "CATALOG_MAPPING_NOT_FOUND") {
      return res.status(404).json({ message: "Not found" })
    }
    if (error?.message === "CATALOG_MAPPING_ALREADY_UNMERGED") {
      return res.status(409).json({ message: "Bu eşleme zaten ayrılmış" })
    }
    if (error?.message === "CATALOG_MERGE_ACCESS_DENIED") {
      return res.status(403).json({ message: "Access denied" })
    }
    throw error
  }
}
