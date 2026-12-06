import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { z } from "@medusajs/framework/zod"
import { access, csrf, enabled, sessionToken } from "../../../../../infrastructure/http/security"
import { DOGRUADRES_INVENTORY_MODULE } from "../../../../../modules/dogruadres-inventory"
import type InventoryModuleService from "../../../../../modules/dogruadres-inventory/service"
import { InventoryInputError } from "../../../../../modules/dogruadres-inventory/validation"
import { buildInventoryPolicyAAdapter, mapInventoryItemResponse } from "../../route"

export const AUTHENTICATE = false

const itemIdSchema = z.string().regex(/^daii_[A-Za-z0-9_-]{1,80}$/)
const adjustBodySchema = z
  .object({
    organization_id: z.string().regex(/^daorg_[A-Za-z0-9_-]{1,80}$/),
    delta: z.number().int(),
    reason: z.string(),
    idempotency_key: z.string().nullable().optional(),
  })
  .strict()

export const POST = async (req: MedusaRequest, res: MedusaResponse) => {
  res.setHeader("Cache-Control", "no-store")
  if (!enabled() || !(await csrf(req))) {
    return res.status(403).json({ message: "Access denied" })
  }

  const itemId = req.params.id
  if (!itemIdSchema.safeParse(itemId).success) {
    return res.status(400).json({ message: "Invalid inventory item ID" })
  }
  const parsed = adjustBodySchema.safeParse(req.body)
  if (!parsed.success) {
    return res.status(400).json({ message: "Invalid input" })
  }

  const { organization_id: orgId, ...payload } = parsed.data
  const token = sessionToken(req)
  const svc = access(req)
  const invService = req.scope.resolve<InventoryModuleService>(DOGRUADRES_INVENTORY_MODULE)

  try {
    const result = await invService.adjustQuantity(
      orgId,
      itemId,
      payload,
      buildInventoryPolicyAAdapter(svc, token, orgId)
    )
    return res.json({
      item: mapInventoryItemResponse(result.item),
      ledger_id: result.ledger.id,
      idempotent_replay: result.idempotent_replay,
    })
  } catch (error: any) {
    if (error instanceof InventoryInputError) {
      return res.status(400).json({ message: error.message })
    }
    if (error?.message === "INVENTORY_IDEMPOTENCY_CONFLICT") {
      return res.status(409).json({ message: "Bu işlem anahtarı farklı bir içerikle daha önce kullanıldı" })
    }
    if (error?.message === "INVENTORY_INSUFFICIENT_STOCK") {
      return res.status(409).json({ message: "Yetersiz iç stok; miktar sıfırın altına düşemez" })
    }
    if (error?.message === "INVENTORY_ITEM_NOT_FOUND") {
      return res.status(404).json({ message: "Not found" })
    }
    if (error?.message === "INVENTORY_ACCESS_DENIED") {
      return res.status(403).json({ message: "Access denied" })
    }
    throw error
  }
}
