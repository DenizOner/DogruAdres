import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { Modules } from "@medusajs/framework/utils"
import { z } from "@medusajs/framework/zod"
import { MercurModules } from "@mercurjs/types"
import { access, csrf, enabled, sessionToken } from "../../../../personal/security"
import { IdentityAccessDenied } from "../../../../../modules/dogruadres-access/identity-session"
import { DOGRUADRES_INVENTORY_MODULE } from "../../../../../modules/dogruadres-inventory"
import type InventoryModuleService from "../../../../../modules/dogruadres-inventory/service"
import { InventoryInputError } from "../../../../../modules/dogruadres-inventory/validation"
import { buildInventoryPolicyAAdapter, mapInventoryItemResponse } from "../../route"

export const AUTHENTICATE = false

const itemIdSchema = z.string().regex(/^daii_[A-Za-z0-9_-]{1,80}$/)
const transferBodySchema = z
  .object({
    organization_id: z.string().regex(/^daorg_[A-Za-z0-9_-]{1,80}$/),
    seller_id: z.string().regex(/^sel_[A-Za-z0-9_-]{1,80}$/),
    offer_id: z.string().regex(/^offer_[A-Za-z0-9_-]{1,80}$/),
    quantity: z.number().int().min(1),
    reason: z.string(),
    idempotency_key: z.string().nullable().optional(),
  })
  .strict()

/**
 * Controlled manual transfer from Organization-private internal inventory
 * to an Organization-owned Store's Mercur Offer inventory (DA-CAT-004 Option A).
 * Never runs automatically during marketplace checkout or reservations.
 */
export const POST = async (req: MedusaRequest, res: MedusaResponse) => {
  res.setHeader("Cache-Control", "no-store")
  if (!enabled() || !(await csrf(req))) {
    return res.status(403).json({ message: "Access denied" })
  }

  const itemId = req.params.id
  if (!itemIdSchema.safeParse(itemId).success) {
    return res.status(400).json({ message: "Invalid inventory item ID" })
  }
  const parsed = transferBodySchema.safeParse(req.body)
  if (!parsed.success) {
    return res.status(400).json({ message: "Invalid input" })
  }

  const { organization_id: orgId, seller_id: sellerId, offer_id: offerId, quantity } = parsed.data
  const token = sessionToken(req)
  const svc = access(req)

  // 1. Verify legal Organization -> Store (Seller) ownership
  try {
    const legalSellers = await svc.personalLegalSellerIds(token, orgId)
    if (!legalSellers || !legalSellers.seller_ids.includes(sellerId)) {
      return res.status(403).json({ message: "Bu mağaza seçili kuruluşa ait değil" })
    }
  } catch (error) {
    if (error instanceof IdentityAccessDenied) {
      return res.status(403).json({ message: "Access denied" })
    }
    throw error
  }

  // 2. Verify Offer belongs to the verified Seller and has a linked Medusa InventoryItem + LocationLevel
  const offerSvc = req.scope.resolve<{
    listOffers(filters: object, config?: object): Promise<any[]>
  }>(MercurModules.OFFER)
  const offers = await offerSvc.listOffers({ id: offerId, seller_id: sellerId }, { take: 2 })
  if (!Array.isArray(offers) || offers.length !== 1 || offers[0]?.seller_id !== sellerId) {
    return res.status(404).json({ message: "Mağazaya ait teklif bulunamadı" })
  }

  const query = req.scope.resolve<{ graph(input: object): Promise<{ data: any[] }> }>("query")
  const { data: offerGraphs } = await query.graph({
    entity: "offer",
    filters: { id: offerId },
    fields: [
      "id",
      "seller_id",
      "inventory_item_link.required_quantity",
      "inventory_item_link.inventory_item.id",
      "inventory_item_link.inventory_item.location_levels.id",
      "inventory_item_link.inventory_item.location_levels.location_id",
    ],
  })

  const offerNode = offerGraphs?.[0]
  const invLink = Array.isArray(offerNode?.inventory_item_link)
    ? offerNode.inventory_item_link[0]
    : offerNode?.inventory_item_link
  const targetInvItemId = invLink?.inventory_item?.id
  const targetLevel = invLink?.inventory_item?.location_levels?.[0]
  if (!targetInvItemId || !targetLevel?.location_id) {
    return res.status(409).json({
      message: "Hedef teklife bağlı aktif stok lokasyonu bulunamadı",
    })
  }

  const invService = req.scope.resolve<InventoryModuleService>(DOGRUADRES_INVENTORY_MODULE)
  const adapter = buildInventoryPolicyAAdapter(svc, token, orgId)

  let reserved: Awaited<ReturnType<InventoryModuleService["reserveInternalForOfferTransfer"]>>
  try {
    reserved = await invService.reserveInternalForOfferTransfer(
      orgId,
      itemId,
      {
        seller_id: sellerId,
        offer_id: offerId,
        quantity,
        reason: parsed.data.reason,
        idempotency_key: parsed.data.idempotency_key ?? null,
      },
      adapter
    )
  } catch (error: any) {
    if (error instanceof InventoryInputError) {
      return res.status(400).json({ message: error.message })
    }
    if (error?.message === "INVENTORY_INSUFFICIENT_STOCK") {
      return res.status(409).json({ message: "Yetersiz iç stok" })
    }
    if (error?.message === "INVENTORY_ITEM_NOT_FOUND") {
      return res.status(404).json({ message: "Not found" })
    }
    if (error?.message === "INVENTORY_ACCESS_DENIED") {
      return res.status(403).json({ message: "Access denied" })
    }
    throw error
  }

  if (reserved.idempotent_replay) {
    return res.json({
      item: mapInventoryItemResponse(reserved.item),
      ledger_id: reserved.ledger.id,
      idempotent_replay: true,
    })
  }

  // 3. Increment Mercur Offer's linked Medusa InventoryLevel; compensate internal stock on failure
  const medusaInv = req.scope.resolve<{
    adjustInventoryLevels(
      updates: Array<{ inventory_item_id: string; location_id: string; adjustment: number }>
    ): Promise<unknown>
  }>(Modules.INVENTORY)

  try {
    await medusaInv.adjustInventoryLevels([
      {
        inventory_item_id: targetInvItemId,
        location_id: targetLevel.location_id,
        adjustment: quantity,
      },
    ])
  } catch {
    await invService.compensateOfferTransfer(
      orgId,
      itemId,
      quantity,
      sellerId,
      offerId,
      adapter
    )
    return res.status(503).json({
      message: "Teklif stoğu güncellenemediği için iç stok geri yüklendi",
    })
  }

  return res.json({
    item: mapInventoryItemResponse(reserved.item),
    ledger_id: reserved.ledger.id,
    transferred_to: {
      seller_id: sellerId,
      offer_id: offerId,
      inventory_item_id: targetInvItemId,
      location_id: targetLevel.location_id,
      quantity,
    },
    idempotent_replay: false,
  })
}
