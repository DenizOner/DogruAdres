import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { z } from "@medusajs/framework/zod"
import { access, csrf, enabled, sessionToken } from "../../../infrastructure/http/security"
import { IdentityAccessDenied } from "../../../modules/dogruadres-access/sessions/identity-session"
import { organizationActionAllowed } from "../../../modules/dogruadres-access/authorization/role-action-policy"
import { DOGRUADRES_INVENTORY_MODULE } from "../../../modules/dogruadres-inventory"
import type InventoryModuleService from "../../../modules/dogruadres-inventory/service"
import type { InventoryAuthorizationAdapter } from "../../../modules/dogruadres-inventory/service"
import { InventoryInputError, INVENTORY_UNITS } from "../../../modules/dogruadres-inventory/validation"

export const AUTHENTICATE = false

const orgIdSchema = z.string().regex(/^daorg_[A-Za-z0-9_-]{1,80}$/)

const createInventoryBodySchema = z
  .object({
    organization_id: orgIdSchema,
    sku: z.string(),
    title: z.string(),
    unit: z.enum(INVENTORY_UNITS).optional(),
    quantity_on_hand: z.number().int().min(0).optional(),
    warehouse_label: z.string().nullable().optional(),
    product_id: z.string().regex(/^prod_[A-Za-z0-9_-]{1,80}$/).nullable().optional(),
  })
  .strict()

export function buildInventoryPolicyAAdapter(
  accessSvc: ReturnType<typeof access>,
  token: string,
  orgParam: string
): InventoryAuthorizationAdapter {
  return async (_operation, orgId) => {
    let orgDecision: Awaited<ReturnType<typeof accessSvc.personalOrganizations>>
    try {
      orgDecision = await accessSvc.personalOrganizations(token, orgParam)
    } catch {
      throw new Error("INVENTORY_ACCESS_DENIED")
    }
    if (!orgDecision || !orgDecision.organizations || orgDecision.organizations.length === 0) {
      throw new Error("INVENTORY_ACCESS_DENIED")
    }
    const activeOrg = orgDecision.organizations[0]
    if (orgId !== activeOrg.id) throw new Error("INVENTORY_ACCESS_DENIED")
    const actorType = orgDecision.actor_type ?? ""
    const actorId = orgDecision.actor_id ?? ""
    if (!["user", "member", "customer"].includes(actorType)) {
      throw new Error("INVENTORY_ACCESS_DENIED")
    }
    if (
      !organizationActionAllowed(
        activeOrg.role,
        "inventory.manage",
        activeOrg.role === "owner",
        false
      )
    ) {
      throw new Error("INVENTORY_ACCESS_DENIED")
    }
    return {
      organizationId: activeOrg.id,
      personId: orgDecision.person_id,
      actorType: actorType as "user" | "member" | "customer",
      actorId,
      role: activeOrg.role as "owner" | "admin" | "member",
    }
  }
}

export function mapInventoryItemResponse(item: any) {
  return {
    id: item.id,
    organization_id: item.organization_id,
    sku: item.sku,
    title: item.title,
    unit: item.unit,
    quantity_on_hand: Number(item.quantity_on_hand ?? 0),
    warehouse_label: item.warehouse_label ?? null,
    product_id: item.product_id ?? null,
    status: item.status,
    created_at: item.created_at,
    updated_at: item.updated_at,
  }
}

export const GET = async (req: MedusaRequest, res: MedusaResponse) => {
  res.setHeader("Cache-Control", "no-store")
  if (!enabled()) return res.status(503).json({ message: "Unavailable" })

  const orgParam = req.query.organization_id ?? req.query.organization
  if (typeof orgParam !== "string" || !orgIdSchema.safeParse(orgParam).success) {
    return res.status(400).json({ message: "Invalid organization ID" })
  }

  const token = sessionToken(req)
  const svc = access(req)
  let orgDecision: Awaited<ReturnType<typeof svc.personalOrganizations>>
  try {
    orgDecision = await svc.personalOrganizations(token, orgParam)
  } catch (error) {
    if (error instanceof IdentityAccessDenied) {
      return res.status(403).json({ message: "Access denied" })
    }
    throw error
  }
  if (!orgDecision || !orgDecision.organizations || orgDecision.organizations.length === 0) {
    return res.status(403).json({ message: "Access denied" })
  }
  const activeOrg = orgDecision.organizations[0]
  if (
    !organizationActionAllowed(
      activeOrg.role,
      "inventory.read",
      activeOrg.role === "owner",
      false
    )
  ) {
    return res.status(403).json({ message: "Access denied" })
  }

  const invService = req.scope.resolve<InventoryModuleService>(DOGRUADRES_INVENTORY_MODULE)
  const items = await invService.listLiveItems(activeOrg.id)
  return res.json({ items: items.map(mapInventoryItemResponse) })
}

export const POST = async (req: MedusaRequest, res: MedusaResponse) => {
  res.setHeader("Cache-Control", "no-store")
  if (!enabled() || !(await csrf(req))) {
    return res.status(403).json({ message: "Access denied" })
  }

  const parsed = createInventoryBodySchema.safeParse(req.body)
  if (!parsed.success) {
    return res.status(400).json({ message: "Invalid input" })
  }

  const { organization_id: orgId, ...payload } = parsed.data
  const token = sessionToken(req)
  const svc = access(req)
  const invService = req.scope.resolve<InventoryModuleService>(DOGRUADRES_INVENTORY_MODULE)

  try {
    const item = await invService.createItem(
      orgId,
      payload,
      buildInventoryPolicyAAdapter(svc, token, orgId)
    )
    return res.status(201).json({ item: mapInventoryItemResponse(item) })
  } catch (error: any) {
    if (error instanceof InventoryInputError) {
      return res.status(400).json({ message: error.message })
    }
    if (error?.message === "INVENTORY_SKU_ALREADY_EXISTS") {
      return res.status(409).json({ message: "Bu SKU için kuruluş iç stoğunda zaten kayıt mevcut" })
    }
    if (error?.message === "INVENTORY_ACCESS_DENIED") {
      return res.status(403).json({ message: "Access denied" })
    }
    throw error
  }
}
