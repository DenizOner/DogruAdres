/* eslint-disable @typescript-eslint/no-explicit-any */
import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { z } from "@medusajs/framework/zod"
import { access, csrf, enabled, sessionToken } from "../../../../infrastructure/http/security"
import { DOGRUADRES_VEHICLE_MODULE } from "../../../../modules/dogruadres-vehicle"
import type VehicleModuleService from "../../../../modules/dogruadres-vehicle/service"
import type { VehicleAuthorizationAdapter } from "../../../../modules/dogruadres-vehicle/service"

export const AUTHENTICATE = false

const orgIdSchema = z.string().regex(/^daorg_[A-Za-z0-9_-]{1,80}$/)
const vehicleIdSchema = z.string().regex(/^daveh_[A-Za-z0-9_-]{1,80}$/)
const orderGroupIdSchema = z.string().regex(/^og_[A-Za-z0-9_-]{1,123}$/)
const orderIdSchema = z.string().regex(/^order_[A-Za-z0-9_-]{1,123}$/)
const orderItemIdSchema = z.string().regex(/^[A-Za-z0-9_-]{4,128}$/)

const assignBodySchema = z
  .object({
    organization_id: orgIdSchema,
    vehicle_id: vehicleIdSchema,
    order_group_id: orderGroupIdSchema,
    order_id: orderIdSchema,
    order_item_id: orderItemIdSchema,
    quantity: z.number().int().min(1).max(100000),
    notes: z.string().max(300).nullable().optional(),
  })
  .strict()

const unassignBodySchema = z
  .object({
    organization_id: orgIdSchema,
    vehicle_id: vehicleIdSchema,
    order_item_id: orderItemIdSchema,
  })
  .strict()

// Keep the selector and authoritative POST validator aligned with the Buyer order-history policy:
// only Orders backed by a completed Cart and in completed/pending state are eligible.
const ASSIGNABLE_ORDER_STATUSES: ReadonlySet<string> = new Set(["completed", "pending"])

function normalizeOrderStatus(value: unknown): string | null {
  if (typeof value !== "string") return null
  const normalized = value.trim().toLowerCase()
  return normalized.length > 0 ? normalized : null
}

function buildPolicyAAdapter(
  accessSvc: ReturnType<typeof access>,
  token: string,
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  _orgParam: string
): VehicleAuthorizationAdapter {
  return async (_operation, orgId) => {
    const [buyer, orgDecision] = await Promise.all([
      accessSvc.personalBuyerOrganizationDecision(token, orgId),
      accessSvc.personalOrganizations(token, orgId),
    ]).catch(() => {
      throw new Error("VEHICLE_ACCESS_DENIED")
    })
    const activeOrg = orgDecision?.organizations?.[0]
    if (!buyer || buyer.organization_id !== orgId || !buyer.person_id ||
        !orgDecision || !orgDecision.organizations || orgDecision.organizations.length !== 1 ||
        !activeOrg || activeOrg.id !== orgId ||
        buyer.person_id !== orgDecision.person_id ||
        buyer.actor_type !== orgDecision.actor_type ||
        buyer.actor_id !== orgDecision.actor_id ||
        buyer.role !== activeOrg.role) {
      throw new Error("VEHICLE_ACCESS_DENIED")
    }
    const actorType = buyer.actor_type ?? ""
    const actorId = buyer.actor_id ?? ""
    const role = buyer.role ?? ""
    if (!["user", "member", "customer"].includes(actorType) || !actorId ||
        !["owner", "admin", "member"].includes(role)) {
      throw new Error("VEHICLE_ACCESS_DENIED")
    }
    const membershipId = (activeOrg as any).membership_id
    if (typeof membershipId !== "string") throw new Error("VEHICLE_ACCESS_DENIED")
    let vehicleUpdateAllowed = false
    try {
      vehicleUpdateAllowed = await accessSvc.personalEffectivePermission(membershipId, "vehicle.update")
    } catch {
      vehicleUpdateAllowed = false
    }
    if (!vehicleUpdateAllowed) throw new Error("VEHICLE_ACCESS_DENIED")
    return {
      organizationId: buyer.organization_id,
      personId: buyer.person_id,
      actorType: actorType as "user" | "member" | "customer",
      actorId,
      role: role as "owner" | "admin" | "member",
    }
  }
}

async function verifyCompletedOrderLineItem(
  req: MedusaRequest,
  svc: ReturnType<typeof access>,
  token: string,
  orgId: string,
  orderGroupId: string,
  orderId: string,
  orderItemId: string
): Promise<
  | { ok: false; status: 403 | 404 | 409; message: string }
  | {
      ok: true
      itemTitle: string
      itemQuantity: number
      orderDisplayId: number | null
      orderStatus: string | null
      unitPrice: string | null
    }
> {
  let buyer: Awaited<ReturnType<typeof svc.personalBuyerOrganization>>
  let binding: Awaited<ReturnType<typeof svc.personalActorBinding>>
  try {
    buyer = await svc.personalBuyerOrganization(token, orgId)
    binding = await svc.personalActorBinding(token, "customer")
  } catch {
    return { ok: false, status: 403, message: "Access denied" }
  }
  const customerId = binding?.actor_id
  if (
    !buyer ||
    buyer.organization_id !== orgId ||
    !binding ||
    binding.person_id !== buyer.person_id ||
    binding.revoked_at ||
    typeof customerId !== "string"
  ) {
    return { ok: false, status: 403, message: "Access denied" }
  }

  const sellerSvc = req.scope.resolve<{
    listOrderGroups(filter: { id: string }, config?: object): Promise<Array<{ id: string; cart_id: string; customer_id?: string | null }>>
  }>("seller")
  const groupRows = await sellerSvc.listOrderGroups({ id: orderGroupId }, { take: 2 })
  if (
    groupRows.length !== 1 ||
    groupRows[0]?.id !== orderGroupId ||
    groupRows[0].customer_id !== customerId ||
    !groupRows[0].cart_id
  ) {
    return { ok: false, status: 403, message: "Access denied" }
  }
  const cartId = groupRows[0].cart_id

  let cartAttributed = false
  try {
    cartAttributed = (await svc.personalBuyerCartAttribution(token, orgId, cartId, customerId)) === true
  } catch {
    cartAttributed = false
  }
  if (!cartAttributed) {
    return { ok: false, status: 403, message: "Access denied" }
  }

  const carts = req.scope.resolve<{
    listCarts(filter: { id: string; customer_id: string }): Promise<Array<{ id: string; customer_id?: string | null; completed_at?: string | Date | null }>>
  }>("cart")
  const cartRows = await carts.listCarts({ id: cartId, customer_id: customerId })
  if (
    cartRows.length !== 1 ||
    cartRows[0]?.id !== cartId ||
    cartRows[0].customer_id !== customerId ||
    cartRows[0].completed_at == null
  ) {
    return { ok: false, status: 403, message: "Access denied" }
  }

  const query = req.scope.resolve<{ graph(input: object): Promise<{ data: any[] }> }>("query")
  const linked = await query.graph({
    entity: "order_cart",
    filters: { cart_id: cartId },
    fields: ["cart_id", "order_id"],
  })
  const linkedOrderIds = new Set(
    (Array.isArray(linked?.data) ? linked.data : [])
      .filter((entry: any) => entry?.cart_id === cartId && typeof entry?.order_id === "string")
      .map((entry: any) => entry.order_id as string)
  )
  if (!linkedOrderIds.has(orderId)) {
    return { ok: false, status: 403, message: "Access denied" }
  }

  const response = await query.graph({
    entity: "order_group",
    filters: { id: orderGroupId },
    fields: [
      "id",
      "cart_id",
      "customer_id",
      "orders.id",
      "orders.display_id",
      "orders.status",
      "orders.items.id",
      "orders.items.title",
      "orders.items.quantity",
      "orders.items.unit_price",
    ],
  })
  const og = response?.data?.[0]
  if (!og || og.id !== orderGroupId || og.cart_id !== cartId || og.customer_id !== customerId || !Array.isArray(og.orders)) {
    return { ok: false, status: 403, message: "Access denied" }
  }
  const order = og.orders.find((o: any) => o?.id === orderId)
  const item = order && Array.isArray(order.items) ? order.items.find((i: any) => i?.id === orderItemId) : null
  if (!order) {
    return { ok: false, status: 404, message: "Order line item not found" }
  }
  const orderStatus = normalizeOrderStatus(order.status)
  if (!orderStatus) {
    return { ok: false, status: 409, message: "Order status is unavailable for vehicle assignment" }
  }
  if (!ASSIGNABLE_ORDER_STATUSES.has(orderStatus)) {
    return { ok: false, status: 409, message: "Only completed or pending orders can be assigned to a vehicle" }
  }
  if (!item || !Number.isSafeInteger(item.quantity) || item.quantity < 1) {
    return { ok: false, status: 404, message: "Order line item not found" }
  }

  return {
    ok: true,
    itemTitle: typeof item.title === "string" && item.title.length > 0 ? item.title.slice(0, 500) : orderItemId,
    itemQuantity: item.quantity,
    orderDisplayId: Number.isSafeInteger(order.display_id) ? order.display_id : null,
    orderStatus: (order.status as string).trim().slice(0, 60),
    unitPrice: item.unit_price != null ? String(item.unit_price) : null,
  }
}

export const GET = async (req: MedusaRequest, res: MedusaResponse) => {
  res.setHeader("Cache-Control", "no-store")
  if (!enabled()) return res.status(503).json({ message: "Unavailable" })

  const token = sessionToken(req)
  const orgParam = req.query.organization
  const vehicleParam = req.query.vehicle_id
  if (typeof orgParam !== "string" || !orgIdSchema.safeParse(orgParam).success) {
    return res.status(400).json({ message: "Invalid organization ID" })
  }
  if (vehicleParam !== undefined && (typeof vehicleParam !== "string" || !vehicleIdSchema.safeParse(vehicleParam).success)) {
    return res.status(400).json({ message: "Invalid vehicle ID" })
  }

  const svc = access(req)
  let orgDecision: Awaited<ReturnType<typeof svc.personalOrganizations>>
  try {
    orgDecision = await svc.personalOrganizations(token, orgParam)
  } catch {
    return res.status(403).json({ message: "Access denied" })
  }
  if (!orgDecision || !orgDecision.organizations || orgDecision.organizations.length === 0) {
    return res.status(403).json({ message: "Access denied" })
  }
  const activeOrg = orgDecision.organizations[0]
  if (!["owner", "admin", "member"].includes(activeOrg.role)) {
    return res.status(403).json({ message: "Access denied" })
  }

  // Require current buyer.purchase authorization before exposing order history, prices, and notes
  let buyer: Awaited<ReturnType<typeof svc.personalBuyerOrganization>>
  try {
    buyer = await svc.personalBuyerOrganization(token, activeOrg.id)
  } catch {
    return res.status(403).json({ message: "Access denied" })
  }
  if (!buyer || buyer.organization_id !== activeOrg.id || buyer.person_id !== orgDecision.person_id) {
    return res.status(403).json({ message: "Access denied" })
  }
  const membershipId = (activeOrg as any).membership_id
  if (typeof membershipId !== "string") return res.status(403).json({ message: "Access denied" })
  try {
    if (!(await svc.personalEffectivePermission(membershipId, "vehicle.read"))) {
      return res.status(403).json({ message: "Access denied" })
    }
  } catch {
    return res.status(403).json({ message: "Access denied" })
  }

  const vehicleSvc = req.scope.resolve<VehicleModuleService>(DOGRUADRES_VEHICLE_MODULE)
  const includeHistory = req.query.include_history === "true"

  if (typeof vehicleParam === "string") {
    const vehicles = await vehicleSvc.listVehicles(
      { id: vehicleParam, organization_id: activeOrg.id },
      { withDeleted: includeHistory, take: 1 }
    )
    if (!vehicles || vehicles.length !== 1) {
      return res.status(404).json({ message: "Vehicle not found" })
    }
  }

  const rows = await vehicleSvc.listVehicleOrderAssignments(activeOrg.id, {
    vehicle_id: typeof vehicleParam === "string" ? vehicleParam : undefined,
    include_history: includeHistory,
  })

  const assignments = rows.map((row: any) => ({
    assignment_id: row.id,
    organization_id: row.organization_id,
    vehicle_id: row.vehicle_id,
    order_group_id: row.order_group_id,
    order_id: row.order_id,
    order_item_id: row.order_item_id,
    quantity: Number(row.quantity),
    item_title_snapshot: row.item_title_snapshot,
    order_display_id_snapshot: row.order_display_id_snapshot ?? null,
    order_status_snapshot: row.order_status_snapshot ?? null,
    unit_price_snapshot_try: row.unit_price_snapshot_try ?? null,
    notes: row.notes ?? null,
    assigned_by_person_id: row.assigned_by_person_id,
    unassigned_at: row.unassigned_at ?? null,
    created_at: row.created_at ?? null,
  }))

  let availableItems: Array<{
    order_group_id: string
    order_id: string
    order_item_id: string
    order_display_id: number | null
    item_title: string
    total_quantity: number
    assigned_quantity: number
    remaining_quantity: number
  }> | undefined
  let availableItemsUnavailable = false
  let availableItemsTruncated = false

  if (req.query.include_available === "true") {
    availableItems = []
    try {
      const binding = await svc.personalActorBinding(token, "customer")
      const customerId = binding?.actor_id
      if (binding && binding.person_id === buyer.person_id && !binding.revoked_at && typeof customerId === "string") {
        const allLive = await vehicleSvc.listVehicleOrderAssignments(activeOrg.id, { include_history: false })
        const assignedByItem = new Map<string, number>()
        const assignedToCurrentVehicle = new Set<string>()
        for (const row of allLive) {
          assignedByItem.set(row.order_item_id, (assignedByItem.get(row.order_item_id) || 0) + Number(row.quantity || 0))
          if (typeof vehicleParam === "string" && row.vehicle_id === vehicleParam) {
            assignedToCurrentVehicle.add(row.order_item_id)
          }
        }
        const sellerSvc = req.scope.resolve<{
          listOrderGroups(filter: { customer_id: string }, config?: object): Promise<Array<{ id: string; cart_id: string; customer_id?: string | null }>>
        }>("seller")
        const carts = req.scope.resolve<{
          listCarts(filter: { id: string; customer_id: string }): Promise<Array<{ id: string; customer_id?: string | null; completed_at?: string | Date | null }>>
        }>("cart")
        const query = req.scope.resolve<{ graph(input: object): Promise<{ data: any[] }> }>("query")
        const pageSize = 50
        const maxOrderGroups = 5000
        let reachedEnd = false
        for (let skip = 0; skip < maxOrderGroups; skip += pageSize) {
          const groups = await sellerSvc.listOrderGroups({ customer_id: customerId }, { take: pageSize, skip })
          if (!Array.isArray(groups)) throw new Error("ORDER_GROUP_LIST_INVALID")
          if (groups.length === 0) {
            reachedEnd = true
            break
          }
          for (const g of groups) {
            // A service result that does not preserve the queried Buyer Org
            // ownership is not a safe source for the assignment selector.
            if (!g || typeof g.id !== "string" || typeof g.cart_id !== "string" || g.customer_id !== customerId) {
              throw new Error("ORDER_GROUP_SOURCE_MISMATCH")
            }
            if ((await svc.personalBuyerCartAttribution(token, activeOrg.id, g.cart_id, customerId)) !== true) continue
            const cartRows = await carts.listCarts({ id: g.cart_id, customer_id: customerId })
            if (!Array.isArray(cartRows)) throw new Error("ORDER_CART_LIST_INVALID")
            if (cartRows.length === 0) continue
            if (cartRows.length !== 1 || cartRows[0]?.id !== g.cart_id || cartRows[0]?.customer_id !== customerId) {
              throw new Error("ORDER_CART_SOURCE_MISMATCH")
            }
            if (cartRows[0].completed_at == null) continue

            const linked = await query.graph({ entity: "order_cart", filters: { cart_id: g.cart_id }, fields: ["cart_id", "order_id"] })
            if (!Array.isArray(linked?.data)) throw new Error("ORDER_CART_LINKS_INVALID")
            const linkedOrderIds = new Set(
              linked.data
                .filter((entry: any) => entry?.cart_id === g.cart_id && typeof entry?.order_id === "string")
                .map((entry: any) => entry.order_id as string)
            )
            const ogRes = await query.graph({
              entity: "order_group",
              filters: { id: g.id },
              fields: ["id", "cart_id", "customer_id", "orders.id", "orders.status", "orders.display_id", "orders.items.id", "orders.items.title", "orders.items.quantity"],
            })
            const og = ogRes?.data?.[0]
            if (!og || og.id !== g.id || og.cart_id !== g.cart_id || og.customer_id !== customerId || !Array.isArray(og.orders)) {
              throw new Error("ORDER_GROUP_SOURCE_MISMATCH")
            }
            for (const ord of og.orders) {
              const ordSt = normalizeOrderStatus(ord?.status)
              if (!ord?.id || !linkedOrderIds.has(ord.id) || !ordSt || !ASSIGNABLE_ORDER_STATUSES.has(ordSt)) continue
              for (const item of ord.items || []) {
                if (!item?.id || !Number.isSafeInteger(item.quantity) || item.quantity < 1) continue
                const assigned = assignedByItem.get(item.id) || 0
                const remaining = Math.max(0, item.quantity - assigned)
                if (remaining > 0 || assignedToCurrentVehicle.has(item.id)) {
                  availableItems.push({
                    order_group_id: g.id,
                    order_id: ord.id,
                    order_item_id: item.id,
                    order_display_id: Number.isSafeInteger(ord.display_id) ? ord.display_id : null,
                    item_title: typeof item.title === "string" && item.title ? item.title : item.id,
                    total_quantity: item.quantity,
                    assigned_quantity: assigned,
                    remaining_quantity: remaining,
                  })
                }
              }
            }
          }
          if (groups.length < pageSize) {
            reachedEnd = true
            break
          }
        }
        // Never silently present a capped result as a complete list. Probe
        // one row beyond the safety bound so exactly 5,000 results are not
        // incorrectly marked as truncated.
        if (!reachedEnd) {
          const probe = await sellerSvc.listOrderGroups(
            { customer_id: customerId },
            { take: 1, skip: maxOrderGroups }
          )
          if (!Array.isArray(probe)) throw new Error("ORDER_GROUP_LIST_INVALID")
          availableItemsTruncated = probe.length > 0
        }
      } else {
        // No valid Buyer customer binding means we could not prove that the
        // available-order selector is complete; do not report it as empty.
        availableItemsUnavailable = true
      }
    } catch {
      // Purchase history remains usable, but the UI must distinguish a failed
      // availability lookup from a genuinely empty set of assignable items.
      availableItems = []
      availableItemsUnavailable = true
      availableItemsTruncated = false
    }
  }

  return res.status(200).json({
    organization_id: activeOrg.id,
    vehicle_id: typeof vehicleParam === "string" ? vehicleParam : null,
    fitment_claimed: false,
    assignments,
    ...(availableItems !== undefined ? { available_items: availableItems } : {}),
    ...(req.query.include_available === "true"
      ? { available_items_unavailable: availableItemsUnavailable, available_items_truncated: availableItemsTruncated }
      : {}),
  })
}

export const POST = async (req: MedusaRequest, res: MedusaResponse) => {
  res.setHeader("Cache-Control", "no-store")
  if (!enabled()) return res.status(503).json({ message: "Unavailable" })
  if (!(await csrf(req))) return res.status(403).json({ message: "Access denied" })

  const parsed = assignBodySchema.safeParse(req.body)
  if (!parsed.success) return res.status(400).json({ message: "Invalid input" })

  const {
    organization_id: orgId,
    vehicle_id: vehicleId,
    order_group_id: orderGroupId,
    order_id: orderId,
    order_item_id: orderItemId,
    quantity,
    notes,
  } = parsed.data
  const token = sessionToken(req)
  const svc = access(req)

  let orgDecision: Awaited<ReturnType<typeof svc.personalOrganizations>>
  try {
    orgDecision = await svc.personalOrganizations(token, orgId)
  } catch {
    return res.status(403).json({ message: "Access denied" })
  }
  if (!orgDecision || !orgDecision.organizations || orgDecision.organizations.length === 0) {
    return res.status(403).json({ message: "Access denied" })
  }
  if (orgDecision.organizations.length !== 1) return res.status(403).json({ message: "Access denied" })
  const activeOrg = orgDecision.organizations[0]
  if (activeOrg.id !== orgId || !["owner", "admin", "member"].includes(activeOrg.role)) {
    return res.status(403).json({ message: "Access denied" })
  }
  const membershipId = (activeOrg as any).membership_id
  if (typeof membershipId !== "string") return res.status(403).json({ message: "Access denied" })
  try {
    // Preliminary permission check prevents order-existence/status disclosure.
    // The mutation service still repeats Policy A after its vehicle row lock.
    if (!(await svc.personalEffectivePermission(membershipId, "vehicle.update"))) {
      return res.status(403).json({ message: "Access denied" })
    }
  } catch {
    return res.status(403).json({ message: "Access denied" })
  }

  const verified = await verifyCompletedOrderLineItem(req, svc, token, orgId, orderGroupId, orderId, orderItemId)
  if (!verified.ok) return res.status(verified.status).json({ message: verified.message })

  const vehicleSvc = req.scope.resolve<VehicleModuleService>(DOGRUADRES_VEHICLE_MODULE)
  const adapter = buildPolicyAAdapter(svc, token, orgId)

  try {
    const assignment = await vehicleSvc.assignOrderItemToVehicle(
      {
        organizationId: orgId,
        vehicleId,
        orderGroupId,
        orderId,
        orderItemId,
        quantity,
        lineItemTotalQuantity: verified.itemQuantity,
        itemTitleSnapshot: verified.itemTitle,
        orderDisplayIdSnapshot: verified.orderDisplayId,
        orderStatusSnapshot: verified.orderStatus,
        unitPriceSnapshotTry: verified.unitPrice,
        notes: notes ?? null,
      },
      adapter
    )
    return res.status(200).json({ assignment, fitment_claimed: false })
  } catch (err: any) {
    const msg = err?.message || ""
    if (msg === "VEHICLE_ACCESS_DENIED") return res.status(403).json({ message: "Access denied" })
    if (msg === "VEHICLE_NOT_FOUND") return res.status(404).json({ message: "Vehicle not found" })
    if (msg === "VEHICLE_ORDER_QUANTITY_EXCEEDED") {
      return res.status(409).json({ message: "Assigned quantity exceeds order line item quantity" })
    }
    if (msg === "VEHICLE_ORDER_QUANTITY_INVALID") return res.status(400).json({ message: "Invalid quantity" })
    return res.status(500).json({ message: "Failed to assign order item to vehicle" })
  }
}

export const DELETE = async (req: MedusaRequest, res: MedusaResponse) => {
  res.setHeader("Cache-Control", "no-store")
  if (!enabled()) return res.status(503).json({ message: "Unavailable" })
  if (!(await csrf(req))) return res.status(403).json({ message: "Access denied" })

  const parsed = unassignBodySchema.safeParse(req.body)
  if (!parsed.success) return res.status(400).json({ message: "Invalid input" })

  const { organization_id: orgId, vehicle_id: vehicleId, order_item_id: orderItemId } = parsed.data
  const token = sessionToken(req)
  const svc = access(req)
  const vehicleSvc = req.scope.resolve<VehicleModuleService>(DOGRUADRES_VEHICLE_MODULE)
  const adapter = buildPolicyAAdapter(svc, token, orgId)

  try {
    const assignment = await vehicleSvc.unassignOrderItemFromVehicle(orgId, vehicleId, orderItemId, adapter)
    return res.status(200).json({ assignment })
  } catch (err: any) {
    const msg = err?.message || ""
    if (msg === "VEHICLE_ACCESS_DENIED") return res.status(403).json({ message: "Access denied" })
    if (msg === "VEHICLE_NOT_FOUND") return res.status(404).json({ message: "Vehicle not found" })
    if (msg === "VEHICLE_ORDER_ASSIGNMENT_NOT_FOUND") {
      return res.status(404).json({ message: "Order assignment not found" })
    }
    return res.status(500).json({ message: "Failed to unassign order item from vehicle" })
  }
}
