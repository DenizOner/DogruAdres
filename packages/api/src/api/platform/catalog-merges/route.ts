import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { z } from "@medusajs/framework/zod"
import { access, csrf, enabled, sessionToken } from "../../../infrastructure/http/security"
import { DOGRUADRES_CATALOG_MERGE_MODULE } from "../../../modules/dogruadres-catalog-merge"
import type CatalogMergeModuleService from "../../../modules/dogruadres-catalog-merge/service"
import {
  CatalogMergeInputError,
  suggestDuplicateProducts,
} from "../../../modules/dogruadres-catalog-merge/validation"

export const AUTHENTICATE = false

const statusFilter = z.enum(["active", "unmerged"])

const mergeBodySchema = z
  .object({
    source_product_id: z.string().regex(/^prod_[A-Za-z0-9_-]{1,80}$/),
    canonical_product_id: z.string().regex(/^prod_[A-Za-z0-9_-]{1,80}$/),
    reason: z.string(),
  })
  .strict()

function mapMapping(m: any) {
  return {
    id: m.id,
    source_product_id: m.source_product_id,
    canonical_product_id: m.canonical_product_id,
    status: m.status,
    merge_reason: m.merge_reason,
    unmerge_reason: m.unmerge_reason ?? null,
    merged_by_actor_id: m.merged_by_actor_id,
    merged_by_person_id: m.merged_by_person_id,
    merged_at: m.merged_at,
    unmerged_by_actor_id: m.unmerged_by_actor_id ?? null,
    unmerged_by_person_id: m.unmerged_by_person_id ?? null,
    unmerged_at: m.unmerged_at ?? null,
  }
}

export const GET = async (req: MedusaRequest, res: MedusaResponse) => {
  res.setHeader("Cache-Control", "no-store")
  if (!enabled()) return res.status(503).json({ message: "Unavailable" })

  const staff = await access(req).personalStaff(sessionToken(req), "catalog.merge", "platform")
  if (!staff) {
    return res.status(403).json({ message: "Access denied or strong authentication required" })
  }

  const rawStatus = req.query.status
  if (rawStatus !== undefined && (typeof rawStatus !== "string" || !statusFilter.safeParse(rawStatus).success)) {
    return res.status(400).json({ message: "Invalid status filter" })
  }

  const mergeService = req.scope.resolve<CatalogMergeModuleService>(DOGRUADRES_CATALOG_MERGE_MODULE)
  const mappings = await mergeService.listAllMappings(
    rawStatus ? { status: rawStatus as "active" | "unmerged" } : {}
  )

  let suggestions: ReturnType<typeof suggestDuplicateProducts> = []
  if (req.query.include_suggestions === "true") {
    const productSvc = req.scope.resolve<{
      listProducts(filters: object, config?: object): Promise<any[]>
    }>("product")
    const products = await productSvc.listProducts(
      { status: "published" },
      { take: 100, order: { id: "ASC" } }
    )
    const activeSources = new Set(
      mappings.filter((m: any) => m.status === "active").map((m: any) => m.source_product_id)
    )
    suggestions = suggestDuplicateProducts(
      products.filter((p) => !activeSources.has(p.id))
    )
  }

  return res.json({
    mappings: mappings.map(mapMapping),
    ...(req.query.include_suggestions === "true" ? { suggestions } : {}),
  })
}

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

  const parsed = mergeBodySchema.safeParse(req.body)
  if (!parsed.success) {
    return res.status(400).json({ message: "Invalid input" })
  }

  const productSvc = req.scope.resolve<{
    listProducts(filters: object, config?: object): Promise<any[]>
  }>("product")
  const found = await productSvc.listProducts(
    { id: [parsed.data.source_product_id, parsed.data.canonical_product_id] },
    { take: 3 }
  )
  const foundIds = new Set(found.map((p) => p.id))
  if (
    !foundIds.has(parsed.data.source_product_id) ||
    !foundIds.has(parsed.data.canonical_product_id)
  ) {
    return res.status(404).json({ message: "Belirtilen ürünlerden biri bulunamadı" })
  }

  const mergeService = req.scope.resolve<CatalogMergeModuleService>(DOGRUADRES_CATALOG_MERGE_MODULE)
  try {
    const mapping = await mergeService.mergeProducts(parsed.data, async () => {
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
    return res.status(201).json({ mapping: mapMapping(mapping) })
  } catch (error: any) {
    if (error instanceof CatalogMergeInputError) {
      return res.status(400).json({ message: error.message })
    }
    if (
      [
        "CATALOG_SOURCE_ALREADY_MERGED",
        "CATALOG_TARGET_IS_MERGED_ALIAS",
        "CATALOG_SOURCE_HAS_CHILDREN",
      ].includes(error?.message)
    ) {
      return res.status(409).json({
        message: "Ürün zaten aktif bir birleştirme zincirinde yer alıyor; zincirleme birleştirme yapılamaz",
      })
    }
    if (error?.message === "CATALOG_MERGE_ACCESS_DENIED") {
      return res.status(403).json({ message: "Access denied" })
    }
    throw error
  }
}
