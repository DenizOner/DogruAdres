/* eslint-disable @typescript-eslint/no-explicit-any */
import { readFileSync } from "node:fs"
import { resolve } from "node:path"

jest.mock("../../../infrastructure/http/security", () => ({
  access: jest.fn(),
  csrf: jest.fn(),
  enabled: jest.fn(() => true),
  sessionToken: jest.fn(() => "test-token"),
}))

import { access, csrf, enabled } from "../../../infrastructure/http/security"
import { GET, POST, DELETE } from "../vehicles/orders/route"
import { DOGRUADRES_VEHICLE_MODULE } from "../../../modules/dogruadres-vehicle"
import VehicleModuleService from "../../../modules/dogruadres-vehicle/service"

function makeRes() {
  const res: any = {
    statusCode: 200,
    headers: {} as Record<string, string>,
    body: null as any,
    setHeader(k: string, v: string) {
      this.headers[k] = v
      return this
    },
    status(code: number) {
      this.statusCode = code
      return this
    },
    json(payload: any) {
      this.body = payload
      return this
    },
  }
  return res
}

describe("Organization Vehicle–Order Assignments (/organization/vehicles/orders)", () => {
  const orgId = "daorg_01"
  const vehicleId = "daveh_01"
  const orderGroupId = "og_01"
  const orderId = "order_01"
  const orderItemId = "ordli_01"

  beforeEach(() => {
    jest.clearAllMocks()
    ;(enabled as jest.Mock).mockReturnValue(true)
    ;(csrf as jest.Mock).mockResolvedValue(true)
  })

  it("allowlists /organization/vehicles/orders (GET, POST, DELETE) in frontdoor & security", () => {
    const frontdoor = readFileSync(
      resolve(__dirname, "../../../../scripts/personal-frontdoor.mjs"),
      "utf8"
    )
    const security = readFileSync(
      resolve(__dirname, "../../../infrastructure/http/security.ts"),
      "utf8"
    )
    expect(frontdoor).toContain("'/organization/vehicles/orders':['GET','POST','DELETE']")
    expect(security).toContain('path==="/organization/vehicles/orders"')
  })

  it("GET returns purchase history (including archived vehicle when include_history=true) with fitment_claimed=false", async () => {
    ;(access as jest.Mock).mockReturnValue({
      personalOrganizations: jest.fn().mockResolvedValue({
        person_id: "daprs_01",
        actor_type: "member",
        actor_id: "mem_01",
        organizations: [{ id: orgId, membership_id: "damem_vehicle_test", role: "member" }],
      }),
      personalBuyerOrganization: jest.fn().mockResolvedValue({
        person_id: "daprs_01",
        organization_id: orgId,
      }),
      personalBuyerOrganizationDecision: jest.fn().mockResolvedValue({
        person_id: "daprs_01",
        organization_id: orgId,
        actor_type: "member",
        actor_id: "mem_01",
        role: "member",
      }),
    
      personalEffectivePermission: jest.fn().mockResolvedValue(true),})
    const vehicleSvc = {
      listVehicles: jest.fn().mockResolvedValue([{ id: vehicleId, organization_id: orgId, deleted_at: new Date() }]),
      listVehicleOrderAssignments: jest.fn().mockResolvedValue([
        {
          id: "davoa_01",
          organization_id: orgId,
          vehicle_id: vehicleId,
          order_group_id: orderGroupId,
          order_id: orderId,
          order_item_id: orderItemId,
          quantity: 2,
          item_title_snapshot: "Ön Fren Balatası",
          order_display_id_snapshot: 1001,
          order_status_snapshot: "completed",
          unit_price_snapshot_try: "1250.50",
          notes: "Ön aks",
          assigned_by_person_id: "daprs_01",
          unassigned_at: null,
          created_at: "2026-12-04T10:00:00Z",
        },
      ]),
    }
    const req: any = {
      query: { organization: orgId, vehicle_id: vehicleId, include_history: "true" },
      scope: { resolve: (name: string) => (name === DOGRUADRES_VEHICLE_MODULE ? vehicleSvc : null) },
    }
    const res = makeRes()
    await GET(req, res)
    expect(res.statusCode).toBe(200)
    expect(res.body.fitment_claimed).toBe(false)
    expect(res.body.assignments).toHaveLength(1)
    expect(res.body.assignments[0].item_title_snapshot).toBe("Ön Fren Balatası")
    expect(res.body.assignments[0].unit_price_snapshot_try).toBe("1250.50")
  })

  it("GET returns 403 when caller lacks buyer.purchase permission (personalBuyerOrganization)", async () => {
    ;(access as jest.Mock).mockReturnValue({
      personalOrganizations: jest.fn().mockResolvedValue({
        person_id: "daprs_01",
        actor_type: "member",
        actor_id: "mem_01",
        organizations: [{ id: orgId, membership_id: "damem_vehicle_test", role: "member" }],
      }),
      personalBuyerOrganization: jest.fn().mockRejectedValue(new Error("FORBIDDEN")),
    
      personalEffectivePermission: jest.fn().mockResolvedValue(true),})
    const req: any = {
      query: { organization: orgId, vehicle_id: vehicleId },
      scope: { resolve: jest.fn() },
    }
    const res = makeRes()
    await GET(req, res)
    expect(res.statusCode).toBe(403)
  })

  it("GET with include_available=true returns completed Buyer Org items with remaining_quantity", async () => {
    const personalActorBinding = jest.fn().mockResolvedValue({ person_id: "daprs_01", actor_id: "cus_01", revoked_at: null })
    ;(access as jest.Mock).mockReturnValue({
      personalOrganizations: jest.fn().mockResolvedValue({
        person_id: "daprs_01",
        actor_type: "member",
        actor_id: "mem_01",
        organizations: [{ id: orgId, membership_id: "damem_vehicle_test", role: "member" }],
      }),
      personalBuyerOrganization: jest.fn().mockResolvedValue({
        person_id: "daprs_01",
        organization_id: orgId,
      }),
      personalBuyerOrganizationDecision: jest.fn().mockResolvedValue({
        person_id: "daprs_01",
        organization_id: orgId,
        actor_type: "member",
        actor_id: "mem_01",
        role: "member",
      }),
      personalActorBinding,
      personalBuyerCartAttribution: jest.fn().mockResolvedValue(true),
    
      personalEffectivePermission: jest.fn().mockResolvedValue(true),})
    const vehicleSvc = {
      listVehicles: jest.fn().mockResolvedValue([{ id: vehicleId, organization_id: orgId, deleted_at: null }]),
      listVehicleOrderAssignments: jest.fn().mockResolvedValue([
        { id: "davoa_01", organization_id: orgId, vehicle_id: "daveh_other", order_item_id: orderItemId, quantity: 2, unassigned_at: null },
      ]),
    }
    const sellerSvc = {
      listOrderGroups: jest.fn().mockResolvedValue([{ id: orderGroupId, cart_id: "cart_01", customer_id: "cus_01" }]),
    }
    const cartSvc = {
      listCarts: jest.fn().mockResolvedValue([{ id: "cart_01", customer_id: "cus_01", completed_at: "2026-12-04T09:00:00Z" }]),
    }
    const querySvc = {
      graph: jest.fn().mockImplementation(async ({ entity }: { entity: string }) => {
        if (entity === "order_cart") return {
          data: [
            { cart_id: "cart_01", order_id: orderId },
            { cart_id: "cart_01", order_id: "order_pending" },
            { cart_id: "cart_01", order_id: "order_archived" },
            { cart_id: "cart_01", order_id: "order_missing_status" },
            { cart_id: "cart_01", order_id: "order_blank_status" },
            { cart_id: "cart_01", order_id: "order_cancelled_whitespace" },
            { cart_id: "cart_01", order_id: "order_canceled_whitespace" },
            { cart_id: "cart_foreign", order_id: "order_foreign_cart" },
          ],
        }
        return {
          data: [
            {
              id: orderGroupId,
              cart_id: "cart_01",
              customer_id: "cus_01",
              orders: [
                {
                  id: orderId,
                  display_id: 42,
                  status: "completed",
                  items: [{ id: orderItemId, title: "Filtre Seti", quantity: 5, unit_price: 450 }],
                },
                { id: "order_pending", display_id: 43, status: "pending", items: [{ id: "ordli_pending", title: "Bekleyen sipariş", quantity: 2 }] },
                { id: "order_archived", display_id: 44, status: "archived", items: [{ id: "ordli_archived", title: "Arşivlenmiş sipariş", quantity: 1 }] },
                { id: "order_missing_status", status: undefined, items: [{ id: "ordli_missing", title: "Eksik durum", quantity: 1 }] },
                { id: "order_blank_status", status: "   ", items: [{ id: "ordli_blank", title: "Boş durum", quantity: 1 }] },
                { id: "order_cancelled_whitespace", status: " CANCELLED ", items: [{ id: "ordli_cancelled", title: "İptal", quantity: 1 }] },
                { id: "order_canceled_whitespace", status: " canceled ", items: [{ id: "ordli_canceled", title: "İptal", quantity: 1 }] },
                { id: "order_foreign_cart", status: "completed", items: [{ id: "ordli_foreign", title: "Başka sepet", quantity: 1 }] },
              ],
            },
          ],
        }
      }),
    }
    const req: any = {
      query: { organization: orgId, vehicle_id: vehicleId, include_available: "true" },
      scope: {
        resolve: (name: string) => {
          if (name === DOGRUADRES_VEHICLE_MODULE) return vehicleSvc
          if (name === "seller") return sellerSvc
          if (name === "cart") return cartSvc
          if (name === "query") return querySvc
          return null
        },
      },
    }
    const res = makeRes()
    await GET(req, res)
    expect(res.statusCode).toBe(200)
    expect(res.body.available_items).toHaveLength(2)
    expect(res.body.available_items.map((item: any) => item.order_item_id)).toEqual([orderItemId, "ordli_pending"])
    expect(res.body.available_items[1].order_id).toBe("order_pending")
    expect(res.body.available_items[0]).toEqual(
      expect.objectContaining({
        order_group_id: orderGroupId,
        order_id: orderId,
        order_item_id: orderItemId,
        total_quantity: 5,
        assigned_quantity: 2,
        remaining_quantity: 3,
      })
    )

    cartSvc.listCarts.mockResolvedValue([{ id: "cart_foreign", customer_id: "cus_01", completed_at: "2026-12-04T09:00:00Z" }])
    const foreignCartRes = makeRes()
    await GET(req, foreignCartRes)
    expect(foreignCartRes.statusCode).toBe(200)
    expect(foreignCartRes.body.available_items).toEqual([])
    expect(foreignCartRes.body.available_items_unavailable).toBe(true)

    cartSvc.listCarts.mockResolvedValue([{ id: "cart_01", customer_id: "cus_01", completed_at: "2026-12-04T09:00:00Z" }])
    querySvc.graph.mockImplementation(async ({ entity }: { entity: string }) => {
      if (entity === "order_cart") return { data: [{ cart_id: "cart_01", order_id: orderId }] }
      return { data: [{
        id: orderGroupId,
        cart_id: "cart_foreign",
        customer_id: "cus_01",
        orders: [{ id: orderId, display_id: 42, status: "completed", items: [{ id: orderItemId, title: "Filtre Seti", quantity: 5 }] }],
      }] }
    })
    const foreignOrderGroupRes = makeRes()
    await GET(req, foreignOrderGroupRes)
    expect(foreignOrderGroupRes.statusCode).toBe(200)
    expect(foreignOrderGroupRes.body.available_items).toEqual([])
    expect(foreignOrderGroupRes.body.available_items_unavailable).toBe(true)

    // Without a current Buyer customer binding, an empty selector is not a
    // verified empty purchase list; the client must distinguish unavailable.
    personalActorBinding.mockResolvedValue(null)
    const missingBindingRes = makeRes()
    await GET(req, missingBindingRes)
    expect(missingBindingRes.statusCode).toBe(200)
    expect(missingBindingRes.body.available_items).toEqual([])
    expect(missingBindingRes.body.available_items_unavailable).toBe(true)
  })

  it("POST rejects missing CSRF with 403", async () => {
    ;(csrf as jest.Mock).mockResolvedValue(false)
    const req: any = { body: {}, scope: { resolve: jest.fn() } }
    const res = makeRes()
    await POST(req, res)
    expect(res.statusCode).toBe(403)
  })

  it("POST rejects a non-catalog Organization role before resolving Buyer or order data", async () => {
    const personalEffectivePermission = jest.fn()
    const resolve = jest.fn()
    ;(access as jest.Mock).mockReturnValue({
      personalOrganizations: jest.fn().mockResolvedValue({
        person_id: "daprs_01",
        actor_type: "member",
        actor_id: "mem_01",
        organizations: [{ id: orgId, membership_id: "damem_vehicle_test", role: "guest" }],
      }),
      personalEffectivePermission,
    })
    const req: any = {
      body: {
        organization_id: orgId,
        vehicle_id: vehicleId,
        order_group_id: orderGroupId,
        order_id: orderId,
        order_item_id: orderItemId,
        quantity: 1,
      },
      scope: { resolve },
    }
    const res = makeRes()
    await POST(req, res)

    expect(res.statusCode).toBe(403)
    expect(personalEffectivePermission).not.toHaveBeenCalled()
    expect(resolve).not.toHaveBeenCalled()
  })

  it("POST fails closed when personal organization resolution is ambiguous", async () => {
    const personalEffectivePermission = jest.fn()
    const resolve = jest.fn()
    ;(access as jest.Mock).mockReturnValue({
      personalOrganizations: jest.fn().mockResolvedValue({
        person_id: "daprs_01",
        actor_type: "member",
        actor_id: "mem_01",
        organizations: [
          { id: orgId, membership_id: "damem_vehicle_test", role: "member" },
          { id: "org_another", membership_id: "damem_another", role: "member" },
        ],
      }),
      personalEffectivePermission,
    })
    const req: any = {
      body: {
        organization_id: orgId,
        vehicle_id: vehicleId,
        order_group_id: orderGroupId,
        order_id: orderId,
        order_item_id: orderItemId,
        quantity: 1,
      },
      scope: { resolve },
    }
    const res = makeRes()
    await POST(req, res)

    expect(res.statusCode).toBe(403)
    expect(personalEffectivePermission).not.toHaveBeenCalled()
    expect(resolve).not.toHaveBeenCalled()
  })

  it("POST fails closed when the active membership has no membership binding", async () => {
    const personalEffectivePermission = jest.fn()
    const resolve = jest.fn()
    ;(access as jest.Mock).mockReturnValue({
      personalOrganizations: jest.fn().mockResolvedValue({
        person_id: "daprs_01",
        actor_type: "member",
        actor_id: "mem_01",
        organizations: [{ id: orgId, role: "member" }],
      }),
      personalEffectivePermission,
    })
    const req: any = {
      body: {
        organization_id: orgId,
        vehicle_id: vehicleId,
        order_group_id: orderGroupId,
        order_id: orderId,
        order_item_id: orderItemId,
        quantity: 1,
      },
      scope: { resolve },
    }
    const res = makeRes()
    await POST(req, res)

    expect(res.statusCode).toBe(403)
    expect(personalEffectivePermission).not.toHaveBeenCalled()
    expect(resolve).not.toHaveBeenCalled()
  })

  it("POST rejects denied or unavailable vehicle.update before reading Buyer/order details", async () => {
    for (const decision of [false, new Error("permission store unavailable")]) {
      const personalBuyerOrganization = jest.fn()
      const resolve = jest.fn()
      const personalEffectivePermission = jest.fn(async () => {
        if (decision instanceof Error) throw decision
        return decision
      })
      ;(access as jest.Mock).mockReturnValue({
        personalOrganizations: jest.fn().mockResolvedValue({
          person_id: "daprs_01",
          actor_type: "member",
          actor_id: "mem_01",
          organizations: [{ id: orgId, membership_id: "damem_vehicle_test", role: "member" }],
        }),
        personalBuyerOrganization,
        personalEffectivePermission,
      })
      const req: any = {
        body: {
          organization_id: orgId,
          vehicle_id: vehicleId,
          order_group_id: orderGroupId,
          order_id: orderId,
          order_item_id: orderItemId,
          quantity: 1,
        },
        scope: { resolve },
      }
      const res = makeRes()
      await POST(req, res)

      expect(res.statusCode).toBe(403)
      expect(personalEffectivePermission).toHaveBeenCalledWith("damem_vehicle_test", "vehicle.update")
      expect(personalBuyerOrganization).not.toHaveBeenCalled()
      expect(resolve).not.toHaveBeenCalled()
    }
  })

  it("POST assigns order line item to vehicle with verified Buyer Org ownership", async () => {
    const vehicleUpdatePermission = jest.fn().mockResolvedValue(true)
    ;(access as jest.Mock).mockReturnValue({
      personalOrganizations: jest.fn().mockResolvedValue({
        person_id: "daprs_01",
        actor_type: "member",
        actor_id: "mem_01",
        organizations: [{ id: orgId, membership_id: "damem_vehicle_test", role: "member" }],
      }),
      personalBuyerOrganization: jest.fn().mockResolvedValue({
        person_id: "daprs_01",
        organization_id: orgId,
      }),
      personalBuyerOrganizationDecision: jest.fn().mockResolvedValue({
        person_id: "daprs_01",
        organization_id: orgId,
        actor_type: "member",
        actor_id: "mem_01",
        role: "member",
      }),
      personalActorBinding: jest.fn().mockResolvedValue({ person_id: "daprs_01", actor_id: "cus_01", revoked_at: null }),
      personalBuyerCartAttribution: jest.fn().mockResolvedValue(true),
    
      personalEffectivePermission: vehicleUpdatePermission,})
    const sellerSvc = {
      listOrderGroups: jest.fn().mockResolvedValue([{ id: orderGroupId, cart_id: "cart_01", customer_id: "cus_01" }]),
    }
    const cartSvc = {
      listCarts: jest.fn().mockResolvedValue([{ id: "cart_01", customer_id: "cus_01", completed_at: "2026-12-04T09:00:00Z" }]),
    }
    const querySvc = {
      graph: jest.fn().mockImplementation(async ({ entity }: { entity: string }) => {
        if (entity === "order_cart") return { data: [{ cart_id: "cart_01", order_id: orderId }] }
        return {
          data: [
            {
              id: orderGroupId,
              cart_id: "cart_01",
              customer_id: "cus_01",
              orders: [
                {
                  id: orderId,
                  display_id: 42,
                  status: "completed",
                  items: [{ id: orderItemId, title: "Filtre Seti", quantity: 5, unit_price: 450 }],
                },
              ],
            },
          ],
        }
      }),
    }
    const vehicleSvc = {
      assignOrderItemToVehicle: jest.fn().mockImplementation(async (_input: unknown, adapter: any) => {
        await adapter("update", orgId)
        return { id: "davoa_01", quantity: 3 }
      }),
    }
    const req: any = {
      body: {
        organization_id: orgId,
        vehicle_id: vehicleId,
        order_group_id: orderGroupId,
        order_id: orderId,
        order_item_id: orderItemId,
        quantity: 3,
        notes: "Bakım",
      },
      scope: {
        resolve: (name: string) => {
          if (name === "seller") return sellerSvc
          if (name === "cart") return cartSvc
          if (name === "query") return querySvc
          if (name === DOGRUADRES_VEHICLE_MODULE) return vehicleSvc
          return null
        },
      },
    }
    const res = makeRes()
    await POST(req, res)
    expect(res.statusCode).toBe(200)
    expect(res.body.fitment_claimed).toBe(false)
    expect(vehicleSvc.assignOrderItemToVehicle).toHaveBeenCalledWith(
      expect.objectContaining({
        organizationId: orgId,
        vehicleId,
        orderItemId,
        quantity: 3,
        lineItemTotalQuantity: 5,
        itemTitleSnapshot: "Filtre Seti",
        unitPriceSnapshotTry: "450",
      }),
      expect.any(Function)
    )

    // Buyer order-history also permits pending Orders when the native Cart is completed.
    querySvc.graph.mockImplementation(async ({ entity }: { entity: string }) => {
      if (entity === "order_cart") return { data: [{ cart_id: "cart_01", order_id: orderId }] }
      return { data: [{
        id: orderGroupId,
        cart_id: "cart_01",
        customer_id: "cus_01",
        orders: [{
          id: orderId,
          display_id: 42,
          status: "pending",
          items: [{ id: orderItemId, title: "Filtre Seti", quantity: 5, unit_price: 450 }],
        }],
      }] }
    })
    const pendingRes = makeRes()
    await POST(req, pendingRes)
    expect(pendingRes.statusCode).toBe(200)
    expect(vehicleSvc.assignOrderItemToVehicle).toHaveBeenCalledTimes(2)

    // The availability list excludes ineligible statuses; direct POSTs
    // must enforce the same allow-list and must not reach the assignment service.
    querySvc.graph.mockImplementation(async ({ entity }: { entity: string }) => {
      if (entity === "order_cart") return { data: [{ cart_id: "cart_01", order_id: orderId }] }
      return {
        data: [{
          id: orderGroupId,
          cart_id: "cart_01",
          customer_id: "cus_01",
          orders: [{
            id: orderId,
            display_id: 42,
            status: "cancelled",
            items: [{ id: orderItemId, title: "Filtre Seti", quantity: 5, unit_price: 450 }],
          }],
        }],
      }
    })
    const cancelledRes = makeRes()
    await POST(req, cancelledRes)
    expect(cancelledRes.statusCode).toBe(409)
    expect(vehicleSvc.assignOrderItemToVehicle).toHaveBeenCalledTimes(2)

    // Also reject the US spelling used by the upstream order status enum.
    querySvc.graph.mockImplementation(async ({ entity }: { entity: string }) => {
      if (entity === "order_cart") return { data: [{ cart_id: "cart_01", order_id: orderId }] }
      return {
        data: [{
          id: orderGroupId,
          cart_id: "cart_01",
          customer_id: "cus_01",
          orders: [{
            id: orderId,
            display_id: 42,
            status: "canceled",
            items: [{ id: orderItemId, title: "Filtre Seti", quantity: 5, unit_price: 450 }],
          }],
        }],
      }
    })
    const canceledRes = makeRes()
    await POST(req, canceledRes)
    expect(canceledRes.statusCode).toBe(409)
    expect(vehicleSvc.assignOrderItemToVehicle).toHaveBeenCalledTimes(2)

    // Missing or blank upstream order status is not enough evidence to
    // attach a purchase-history snapshot to a vehicle.
    for (const invalidStatus of [undefined, "   ", "archived", "requires_action"]) {
      querySvc.graph.mockImplementation(async ({ entity }: { entity: string }) => {
        if (entity === "order_cart") return { data: [{ cart_id: "cart_01", order_id: orderId }] }
        return {
          data: [{
            id: orderGroupId,
            cart_id: "cart_01",
            customer_id: "cus_01",
            orders: [{
              id: orderId,
              display_id: 42,
              status: invalidStatus,
              items: [{ id: orderItemId, title: "Filtre Seti", quantity: 5, unit_price: 450 }],
            }],
          }],
        }
      })
      const invalidStatusRes = makeRes()
      await POST(req, invalidStatusRes)
      expect(invalidStatusRes.statusCode).toBe(409)
      expect(vehicleSvc.assignOrderItemToVehicle).toHaveBeenCalledTimes(2)
    }

    // A linked order group that no longer contains the requested order is
    // distinct from a missing cart/ownership proof and returns 404.
    querySvc.graph.mockImplementation(async ({ entity }: { entity: string }) => {
      if (entity === "order_cart") return { data: [{ cart_id: "cart_01", order_id: orderId }] }
      return { data: [{
        id: orderGroupId,
        cart_id: "cart_01",
        customer_id: "cus_01",
        orders: [],
      }] }
    })
    const missingOrderRes = makeRes()
    await POST(req, missingOrderRes)
    expect(missingOrderRes.statusCode).toBe(404)
    expect(vehicleSvc.assignOrderItemToVehicle).toHaveBeenCalledTimes(2)

    // A linked cart with an unavailable OrderGroup response must not
    // be mistaken for a valid purchase source.
    querySvc.graph.mockImplementation(async ({ entity }: { entity: string }) => {
      if (entity === "order_cart") return { data: [{ cart_id: "cart_01", order_id: orderId }] }
      return { data: [] }
    })
    const missingOrderGroupRes = makeRes()
    await POST(req, missingOrderGroupRes)
    expect(missingOrderGroupRes.statusCode).toBe(403)
    expect(vehicleSvc.assignOrderItemToVehicle).toHaveBeenCalledTimes(2)

    // A present order with no matching line item must also fail closed.
    querySvc.graph.mockImplementation(async ({ entity }: { entity: string }) => {
      if (entity === "order_cart") return { data: [{ cart_id: "cart_01", order_id: orderId }] }
      return { data: [{
        id: orderGroupId,
        cart_id: "cart_01",
        customer_id: "cus_01",
        orders: [{ id: orderId, status: "completed", items: [] }],
      }] }
    })
    const missingItemRes = makeRes()
    await POST(req, missingItemRes)
    expect(missingItemRes.statusCode).toBe(404)
    expect(vehicleSvc.assignOrderItemToVehicle).toHaveBeenCalledTimes(2)

    // A malformed quantity must not be treated as an assignable line item.
    querySvc.graph.mockImplementation(async ({ entity }: { entity: string }) => {
      if (entity === "order_cart") return { data: [{ cart_id: "cart_01", order_id: orderId }] }
      return { data: [{
        id: orderGroupId,
        cart_id: "cart_01",
        customer_id: "cus_01",
        orders: [{
          id: orderId,
          status: "completed",
          items: [{ id: orderItemId, title: "Filtre Seti", quantity: 1.5, unit_price: 450 }],
        }],
      }] }
    })
    const invalidQuantityRes = makeRes()
    await POST(req, invalidQuantityRes)
    expect(invalidQuantityRes.statusCode).toBe(404)
    expect(vehicleSvc.assignOrderItemToVehicle).toHaveBeenCalledTimes(2)

    // The post-lock Policy A check must fail closed when the live Vehicle
    // permission service is unavailable.
    querySvc.graph.mockImplementation(async ({ entity }: { entity: string }) => {
      if (entity === "order_cart") return { data: [{ cart_id: "cart_01", order_id: orderId }] }
      return { data: [{
        id: orderGroupId,
        cart_id: "cart_01",
        customer_id: "cus_01",
        orders: [{
          id: orderId,
          display_id: 42,
          status: "completed",
          items: [{ id: orderItemId, title: "Filtre Seti", quantity: 5, unit_price: 450 }],
        }],
      }] }
    })
    // Let the preflight pass so the one-shot failure is exercised at the post-lock Policy A check.
    vehicleUpdatePermission.mockResolvedValueOnce(true).mockRejectedValueOnce(new Error("permission store unavailable"))
    const permissionUnavailableRes = makeRes()
    await POST(req, permissionUnavailableRes)
    expect(permissionUnavailableRes.statusCode).toBe(403)
    expect(vehicleSvc.assignOrderItemToVehicle).toHaveBeenCalledTimes(3)

    const accessService = (access as jest.Mock).mock.results[0].value as any
    // Buyer and Organization identity observations must be the same actor at
    // the post-lock Policy A point.
    accessService.personalBuyerOrganizationDecision.mockResolvedValueOnce({
      person_id: "daprs_01",
      organization_id: orgId,
      actor_type: "member",
      actor_id: "mem_other",
      role: "member",
    })
    // POST reads Organization once before verifying the order and again at
    // the post-lock Policy A L-point. Supply both observations explicitly.
    accessService.personalOrganizations
      .mockResolvedValueOnce({
        person_id: "daprs_01",
        actor_type: "member",
        actor_id: "mem_01",
        organizations: [{ id: orgId, membership_id: "damem_vehicle_test", role: "member" }],
      })
      .mockResolvedValueOnce({
        person_id: "daprs_01",
        actor_type: "member",
        actor_id: "mem_01",
        organizations: [{ id: orgId, membership_id: "damem_vehicle_test", role: "member" }],
      })
    const identityMismatchRes = makeRes()
    await POST(req, identityMismatchRes)
    expect(identityMismatchRes.statusCode).toBe(403)

    // Matching identity observations with an unsupported actor type must
    // still fail the adapter's actor allowlist.
    accessService.personalBuyerOrganizationDecision.mockResolvedValueOnce({
      person_id: "daprs_01",
      organization_id: orgId,
      actor_type: "service",
      actor_id: "service_01",
      role: "member",
    })
    accessService.personalOrganizations
      .mockResolvedValueOnce({
        person_id: "daprs_01",
        actor_type: "service",
        actor_id: "service_01",
        organizations: [{ id: orgId, membership_id: "damem_vehicle_test", role: "member" }],
      })
      .mockResolvedValueOnce({
        person_id: "daprs_01",
        actor_type: "service",
        actor_id: "service_01",
        organizations: [{ id: orgId, membership_id: "damem_vehicle_test", role: "member" }],
      })
    const unsupportedActorRes = makeRes()
    await POST(req, unsupportedActorRes)
    expect(unsupportedActorRes.statusCode).toBe(403)

    // A missing active membership identifier cannot be replaced by the
    // organization ID or a role label.
    accessService.personalBuyerOrganizationDecision.mockResolvedValueOnce({
      person_id: "daprs_01",
      organization_id: orgId,
      actor_type: "member",
      actor_id: "mem_01",
      role: "member",
    })
    accessService.personalOrganizations
      .mockResolvedValueOnce({
        // The pre-order check only needs to establish an active Member.
        person_id: "daprs_01",
        actor_type: "member",
        actor_id: "mem_01",
        organizations: [{ id: orgId, membership_id: "damem_vehicle_test", role: "member" }],
      })
      .mockResolvedValueOnce({
        // The fresh post-lock L-point must independently require membership ID.
        person_id: "daprs_01",
        actor_type: "member",
        actor_id: "mem_01",
        organizations: [{ id: orgId, role: "member" }],
      })
    const missingMembershipRes = makeRes()
    await POST(req, missingMembershipRes)
    expect(missingMembershipRes.statusCode).toBe(403)

    // The adapter must reject an empty actor ID after the matching identity
    // observations reach the post-lock Policy A point.
    accessService.personalBuyerOrganizationDecision.mockResolvedValueOnce({
      person_id: "daprs_01",
      organization_id: orgId,
      actor_type: "member",
      actor_id: "",
      role: "member",
    })
    accessService.personalOrganizations
      .mockResolvedValueOnce({
        person_id: "daprs_01",
        actor_type: "member",
        actor_id: "mem_01",
        organizations: [{ id: orgId, membership_id: "damem_vehicle_test", role: "member" }],
      })
      .mockResolvedValueOnce({
        person_id: "daprs_01",
        actor_type: "member",
        actor_id: "",
        organizations: [{ id: orgId, membership_id: "damem_vehicle_test", role: "member" }],
      })
    const emptyActorIdRes = makeRes()
    await POST(req, emptyActorIdRes)
    expect(emptyActorIdRes.statusCode).toBe(403)

    // Missing actor type is not inferred from the role label.
    accessService.personalBuyerOrganizationDecision.mockResolvedValueOnce({
      person_id: "daprs_01",
      organization_id: orgId,
      actor_type: undefined,
      actor_id: "mem_01",
      role: "member",
    })
    accessService.personalOrganizations
      .mockResolvedValueOnce({
        person_id: "daprs_01",
        actor_type: "member",
        actor_id: "mem_01",
        organizations: [{ id: orgId, membership_id: "damem_vehicle_test", role: "member" }],
      })
      .mockResolvedValueOnce({
        person_id: "daprs_01",
        actor_type: undefined,
        actor_id: "mem_01",
        organizations: [{ id: orgId, membership_id: "damem_vehicle_test", role: "member" }],
      })
    const missingActorTypeRes = makeRes()
    await POST(req, missingActorTypeRes)
    expect(missingActorTypeRes.statusCode).toBe(403)

    // A consistently observed but unsupported role must be rejected by the
    // adapter (the earlier preflight is still an ordinary active Member).
    accessService.personalBuyerOrganizationDecision.mockResolvedValueOnce({
      person_id: "daprs_01",
      organization_id: orgId,
      actor_type: "member",
      actor_id: "mem_01",
      role: "auditor",
    })
    accessService.personalOrganizations
      .mockResolvedValueOnce({
        person_id: "daprs_01",
        actor_type: "member",
        actor_id: "mem_01",
        organizations: [{ id: orgId, membership_id: "damem_vehicle_test", role: "member" }],
      })
      .mockResolvedValueOnce({
        person_id: "daprs_01",
        actor_type: "member",
        actor_id: "mem_01",
        organizations: [{ id: orgId, membership_id: "damem_vehicle_test", role: "auditor" }],
      })
    const unsupportedRoleRes = makeRes()
    await POST(req, unsupportedRoleRes)
    expect(unsupportedRoleRes.statusCode).toBe(403)
  })

  it("POST returns 409 when split quantities exceed line item quantity", async () => {
    ;(access as jest.Mock).mockReturnValue({
      personalOrganizations: jest.fn().mockResolvedValue({
        person_id: "daprs_01",
        actor_type: "owner",
        actor_id: "mem_01",
        organizations: [{ id: orgId, membership_id: "damem_vehicle_test", role: "owner", protected_owner: true }],
      }),
      personalBuyerOrganization: jest.fn().mockResolvedValue({
        person_id: "daprs_01",
        organization_id: orgId,
      }),
      personalBuyerOrganizationDecision: jest.fn().mockResolvedValue({
        person_id: "daprs_01",
        organization_id: orgId,
        actor_type: "member",
        actor_id: "mem_01",
        role: "member",
      }),
      personalActorBinding: jest.fn().mockResolvedValue({ person_id: "daprs_01", actor_id: "cus_01", revoked_at: null }),
      personalBuyerCartAttribution: jest.fn().mockResolvedValue(true),
    
      personalEffectivePermission: jest.fn().mockResolvedValue(true),})
    const sellerSvc = {
      listOrderGroups: jest.fn().mockResolvedValue([{ id: orderGroupId, cart_id: "cart_01", customer_id: "cus_01" }]),
    }
    const cartSvc = {
      listCarts: jest.fn().mockResolvedValue([{ id: "cart_01", customer_id: "cus_01", completed_at: "2026-12-04T09:00:00Z" }]),
    }
    const querySvc = {
      graph: jest.fn().mockImplementation(async ({ entity }: { entity: string }) => {
        if (entity === "order_cart") return { data: [{ cart_id: "cart_01", order_id: orderId }] }
        return {
          data: [
            {
              id: orderGroupId,
              cart_id: "cart_01",
              customer_id: "cus_01",
              orders: [
                {
                  id: orderId,
                  display_id: 42,
                  status: "completed",
                  items: [{ id: orderItemId, title: "Filtre Seti", quantity: 5, unit_price: 450 }],
                },
              ],
            },
          ],
        }
      }),
    }
    const vehicleSvc = {
      assignOrderItemToVehicle: jest.fn().mockRejectedValue(new Error("VEHICLE_ORDER_QUANTITY_EXCEEDED")),
    }
    const req: any = {
      body: {
        organization_id: orgId,
        vehicle_id: vehicleId,
        order_group_id: orderGroupId,
        order_id: orderId,
        order_item_id: orderItemId,
        quantity: 6,
      },
      scope: {
        resolve: (name: string) => {
          if (name === "seller") return sellerSvc
          if (name === "cart") return cartSvc
          if (name === "query") return querySvc
          if (name === DOGRUADRES_VEHICLE_MODULE) return vehicleSvc
          return null
        },
      },
    }
    const res = makeRes()
    await POST(req, res)
    expect(res.statusCode).toBe(409)
  })

  it("POST rejects uncompleted cart or missing order_cart link with 403", async () => {
    ;(access as jest.Mock).mockReturnValue({
      personalOrganizations: jest.fn().mockResolvedValue({
        person_id: "daprs_01",
        actor_type: "owner",
        actor_id: "mem_01",
        organizations: [{ id: orgId, membership_id: "damem_vehicle_test", role: "owner", protected_owner: true }],
      }),
      personalBuyerOrganization: jest.fn().mockResolvedValue({
        person_id: "daprs_01",
        organization_id: orgId,
      }),
      personalBuyerOrganizationDecision: jest.fn().mockResolvedValue({
        person_id: "daprs_01",
        organization_id: orgId,
        actor_type: "member",
        actor_id: "mem_01",
        role: "member",
      }),
      personalActorBinding: jest.fn().mockResolvedValue({ person_id: "daprs_01", actor_id: "cus_01", revoked_at: null }),
      personalBuyerCartAttribution: jest.fn().mockResolvedValue(true),
    
      personalEffectivePermission: jest.fn().mockResolvedValue(true),})
    const sellerSvc = {
      listOrderGroups: jest.fn().mockResolvedValue([{ id: orderGroupId, cart_id: "cart_01", customer_id: "cus_01" }]),
    }
    const cartSvc = {
      listCarts: jest.fn().mockResolvedValue([{ id: "cart_01", customer_id: "cus_01", completed_at: null }]),
    }
    const req: any = {
      body: {
        organization_id: orgId,
        vehicle_id: vehicleId,
        order_group_id: orderGroupId,
        order_id: orderId,
        order_item_id: orderItemId,
        quantity: 1,
      },
      scope: {
        resolve: (name: string) => {
          if (name === "seller") return sellerSvc
          if (name === "cart") return cartSvc
          return null
        },
      },
    }
    const res = makeRes()
    await POST(req, res)
    expect(res.statusCode).toBe(403)
  })

  it("DELETE unassigns order item and preserves history", async () => {
    ;(access as jest.Mock).mockReturnValue({
      personalOrganizations: jest.fn().mockResolvedValue({
        person_id: "daprs_01",
        actor_type: "member",
        actor_id: "mem_01",
        organizations: [{ id: orgId, membership_id: "damem_vehicle_test", role: "member" }],
      }),
      personalBuyerOrganization: jest.fn().mockResolvedValue({
        person_id: "daprs_01",
        organization_id: orgId,
      }),
      personalBuyerOrganizationDecision: jest.fn().mockResolvedValue({
        person_id: "daprs_01",
        organization_id: orgId,
        actor_type: "member",
        actor_id: "mem_01",
        role: "member",
      }),
    
      personalEffectivePermission: jest.fn().mockResolvedValue(true),})
    const vehicleSvc = {
      unassignOrderItemFromVehicle: jest.fn().mockImplementation(async (_org, _veh, _item, adapter) => {
        await adapter("update", orgId)
        return { id: "davoa_01", unassigned_at: "2026-12-04T12:00:00Z" }
      }),
    }
    const req: any = {
      body: { organization_id: orgId, vehicle_id: vehicleId, order_item_id: orderItemId },
      scope: { resolve: (name: string) => (name === DOGRUADRES_VEHICLE_MODULE ? vehicleSvc : null) },
    }
    const res = makeRes()
    await DELETE(req, res)
    expect(res.statusCode).toBe(200)
    expect(res.body.assignment.unassigned_at).toBeTruthy()
  })

  it("DELETE rejects caller lacking buyer.purchase permission (revoked or missing) with 403", async () => {
    ;(access as jest.Mock).mockReturnValue({
      personalOrganizations: jest.fn().mockResolvedValue({
        person_id: "daprs_01",
        actor_type: "member",
        actor_id: "mem_01",
        organizations: [{ id: orgId, membership_id: "damem_vehicle_test", role: "member" }],
      }),
      personalBuyerOrganizationDecision: jest.fn().mockRejectedValue(new Error("FORBIDDEN")),
    
      personalEffectivePermission: jest.fn().mockResolvedValue(true),})
    const vehicleSvc = {
      unassignOrderItemFromVehicle: jest.fn().mockImplementation(async (_org, _veh, _item, adapter) => {
        await adapter("update", orgId)
        return { id: "davoa_01" }
      }),
    }
    const req: any = {
      body: { organization_id: orgId, vehicle_id: vehicleId, order_item_id: orderItemId },
      scope: { resolve: (name: string) => (name === DOGRUADRES_VEHICLE_MODULE ? vehicleSvc : null) },
    }
    const res = makeRes()
    await DELETE(req, res)
    expect(res.statusCode).toBe(403)
  })

  it("GET keeps purchase history but reports an unavailable assignment list when order discovery fails", async () => {
    ;(access as jest.Mock).mockReturnValue({
      personalOrganizations: jest.fn().mockResolvedValue({
        person_id: "daprs_01",
        actor_type: "member",
        actor_id: "mem_01",
        organizations: [{ id: orgId, membership_id: "damem_vehicle_test", role: "member" }],
      }),
      personalBuyerOrganization: jest.fn().mockResolvedValue({ person_id: "daprs_01", organization_id: orgId }),
      personalActorBinding: jest.fn().mockResolvedValue({ person_id: "daprs_01", actor_id: "cus_01", revoked_at: null }),
      personalBuyerCartAttribution: jest.fn().mockResolvedValue(true),
    
      personalEffectivePermission: jest.fn().mockResolvedValue(true),})
    const vehicleSvc = {
      listVehicles: jest.fn().mockResolvedValue([{ id: vehicleId, organization_id: orgId, deleted_at: null }]),
      listVehicleOrderAssignments: jest.fn().mockResolvedValue([
        { id: "davoa_history", organization_id: orgId, vehicle_id: vehicleId, order_item_id: orderItemId, quantity: 1, item_title_snapshot: "Filtre", unassigned_at: null },
      ]),
    }
    const sellerSvc = { listOrderGroups: jest.fn().mockRejectedValue(new Error("orders unavailable")) }
    const req: any = {
      query: { organization: orgId, vehicle_id: vehicleId, include_history: "true", include_available: "true" },
      scope: { resolve: (name: string) => name === DOGRUADRES_VEHICLE_MODULE ? vehicleSvc : name === "seller" ? sellerSvc : null },
    }
    const res = makeRes()
    await GET(req, res)
    expect(res.statusCode).toBe(200)
    expect(res.body.assignments).toHaveLength(1)
    expect(res.body.available_items).toEqual([])
    expect(res.body.available_items_unavailable).toBe(true)
    expect(res.body.available_items_truncated).toBe(false)
  })

  it("GET treats an empty first order-group page as a complete, available-empty result", async () => {
    ;(access as jest.Mock).mockReturnValue({
      personalOrganizations: jest.fn().mockResolvedValue({
        person_id: "daprs_01",
        actor_type: "member",
        actor_id: "mem_01",
        organizations: [{ id: orgId, membership_id: "damem_vehicle_test", role: "member" }],
      }),
      personalBuyerOrganization: jest.fn().mockResolvedValue({ person_id: "daprs_01", organization_id: orgId }),
      personalActorBinding: jest.fn().mockResolvedValue({ person_id: "daprs_01", actor_id: "cus_01", revoked_at: null }),
      // The group pages are structurally valid but none are attributed to this Buyer session.
      // This exercises the attribution guard without requiring 5,000 cart/order graph fixtures.
      personalBuyerCartAttribution: jest.fn().mockResolvedValue(false),
      personalEffectivePermission: jest.fn().mockResolvedValue(true),
    })
    const vehicleSvc = {
      listVehicles: jest.fn().mockResolvedValue([{ id: vehicleId, organization_id: orgId, deleted_at: null }]),
      listVehicleOrderAssignments: jest.fn().mockResolvedValue([]),
    }
    const sellerSvc = { listOrderGroups: jest.fn().mockResolvedValue([]) }
    const req: any = {
      query: { organization: orgId, vehicle_id: vehicleId, include_available: "true" },
      scope: {
        resolve: (name: string) => {
          if (name === DOGRUADRES_VEHICLE_MODULE) return vehicleSvc
          if (name === "seller") return sellerSvc
          return null
        },
      },
    }
    const res = makeRes()
    await GET(req, res)
    expect(res.statusCode).toBe(200)
    expect(res.body.available_items).toEqual([])
    expect(res.body.available_items_unavailable).toBe(false)
    expect(res.body.available_items_truncated).toBe(false)
    expect(sellerSvc.listOrderGroups).toHaveBeenCalledTimes(1)
    expect(sellerSvc.listOrderGroups).toHaveBeenCalledWith({ customer_id: "cus_01" }, { take: 50, skip: 0 })
  })

  it("GET fails closed when the first order-group page is not an array", async () => {
    ;(access as jest.Mock).mockReturnValue({
      personalOrganizations: jest.fn().mockResolvedValue({
        person_id: "daprs_01",
        actor_type: "member",
        actor_id: "mem_01",
        organizations: [{ id: orgId, membership_id: "damem_vehicle_test", role: "member" }],
      }),
      personalBuyerOrganization: jest.fn().mockResolvedValue({ person_id: "daprs_01", organization_id: orgId }),
      personalActorBinding: jest.fn().mockResolvedValue({ person_id: "daprs_01", actor_id: "cus_01", revoked_at: null }),
    
      personalEffectivePermission: jest.fn().mockResolvedValue(true),})
    const vehicleSvc = {
      listVehicleOrderAssignments: jest.fn().mockResolvedValue([]),
    }
    const sellerSvc = { listOrderGroups: jest.fn().mockResolvedValue({ length: 0 }) }
    const req: any = {
      query: { organization: orgId, include_available: "true" },
      scope: {
        resolve: (name: string) => {
          if (name === DOGRUADRES_VEHICLE_MODULE) return vehicleSvc
          if (name === "seller") return sellerSvc
          return null
        },
      },
    }
    const res = makeRes()
    await GET(req, res)
    expect(res.statusCode).toBe(200)
    expect(res.body.available_items).toEqual([])
    expect(res.body.available_items_unavailable).toBe(true)
    expect(res.body.available_items_truncated).toBe(false)
    expect(sellerSvc.listOrderGroups).toHaveBeenCalledTimes(1)
  })

  it("GET fails closed when the 5,000-group boundary probe is not an array", async () => {
    ;(access as jest.Mock).mockReturnValue({
      personalOrganizations: jest.fn().mockResolvedValue({
        person_id: "daprs_01",
        actor_type: "member",
        actor_id: "mem_01",
        organizations: [{ id: orgId, membership_id: "damem_vehicle_test", role: "member" }],
      }),
      personalBuyerOrganization: jest.fn().mockResolvedValue({ person_id: "daprs_01", organization_id: orgId }),
      personalActorBinding: jest.fn().mockResolvedValue({ person_id: "daprs_01", actor_id: "cus_01", revoked_at: null }),
      personalBuyerCartAttribution: jest.fn().mockResolvedValue(false),
    
      personalEffectivePermission: jest.fn().mockResolvedValue(true),})
    const vehicleSvc = {
      listVehicleOrderAssignments: jest.fn().mockResolvedValue([]),
    }
    const groupsPage = Array.from({ length: 50 }, (_, i) => ({
      id: `group_${i}`,
      cart_id: `cart_${i}`,
      customer_id: "cus_01",
    }))
    const sellerSvc = {
      listOrderGroups: jest.fn(async (_filter: any, config: { skip: number }) =>
        config.skip === 5000 ? { length: 0 } as any : groupsPage
      ),
    }
    const req: any = {
      query: { organization: orgId, include_available: "true" },
      scope: {
        resolve: (name: string) => {
          if (name === DOGRUADRES_VEHICLE_MODULE) return vehicleSvc
          if (name === "seller") return sellerSvc
          return null
        },
      },
    }
    const res = makeRes()
    await GET(req, res)
    expect(res.statusCode).toBe(200)
    expect(res.body.available_items).toEqual([])
    expect(res.body.available_items_unavailable).toBe(true)
    expect(res.body.available_items_truncated).toBe(false)
    expect(sellerSvc.listOrderGroups).toHaveBeenCalledTimes(101)
    expect(sellerSvc.listOrderGroups).toHaveBeenLastCalledWith({ customer_id: "cus_01" }, { take: 1, skip: 5000 })
  })

  it("GET fails closed when an OrderGroup does not preserve the Buyer customer identity", async () => {
    const buyerCartAttribution = jest.fn().mockResolvedValue(true)
    ;(access as jest.Mock).mockReturnValue({
      personalOrganizations: jest.fn().mockResolvedValue({
        person_id: "daprs_01",
        actor_type: "member",
        actor_id: "mem_01",
        organizations: [{ id: orgId, membership_id: "damem_vehicle_test", role: "member" }],
      }),
      personalBuyerOrganization: jest.fn().mockResolvedValue({ person_id: "daprs_01", organization_id: orgId }),
      personalActorBinding: jest.fn().mockResolvedValue({ person_id: "daprs_01", actor_id: "cus_01", revoked_at: null }),
      personalBuyerCartAttribution: buyerCartAttribution,
      personalEffectivePermission: jest.fn().mockResolvedValue(true),
    })
    const vehicleSvc = {
      listVehicleOrderAssignments: jest.fn().mockResolvedValue([]),
    }
    const sellerSvc = {
      listOrderGroups: jest.fn().mockResolvedValue([
        { id: "group_01", cart_id: "cart_01", customer_id: "cus_other" },
      ]),
    }
    const req: any = {
      query: { organization: orgId, include_available: "true" },
      scope: {
        resolve: (name: string) => {
          if (name === DOGRUADRES_VEHICLE_MODULE) return vehicleSvc
          if (name === "seller") return sellerSvc
          return null
        },
      },
    }
    const res = makeRes()
    await GET(req, res)
    expect(res.statusCode).toBe(200)
    expect(res.body.available_items).toEqual([])
    expect(res.body.available_items_unavailable).toBe(true)
    expect(res.body.available_items_truncated).toBe(false)
    expect(buyerCartAttribution).not.toHaveBeenCalled()
  })

  it("GET marks assignment discovery as truncated when more than 5,000 order groups exist", async () => {
    ;(access as jest.Mock).mockReturnValue({
      personalOrganizations: jest.fn().mockResolvedValue({
        person_id: "daprs_01",
        actor_type: "member",
        actor_id: "mem_01",
        organizations: [{ id: orgId, membership_id: "damem_vehicle_test", role: "member" }],
      }),
      personalBuyerOrganization: jest.fn().mockResolvedValue({ person_id: "daprs_01", organization_id: orgId }),
      personalActorBinding: jest.fn().mockResolvedValue({ person_id: "daprs_01", actor_id: "cus_01", revoked_at: null }),
      // No group in this 5,000-row fixture is attributed to the active Buyer session.
      personalBuyerCartAttribution: jest.fn().mockResolvedValue(false),
      personalEffectivePermission: jest.fn().mockResolvedValue(true),
    })
    const vehicleSvc = {
      listVehicleOrderAssignments: jest.fn().mockResolvedValue([]),
    }
    const groupsPage = Array.from({ length: 50 }, (_, i) => ({ id: `group_${i}`, cart_id: `cart_${i}`, customer_id: "cus_01" }))
    const sellerSvc = {
      listOrderGroups: jest.fn(async (_filter: any, config: { skip: number }) =>
        config.skip === 5000 ? [{ id: "group_beyond_limit" }] : groupsPage
      ),
    }
    const req: any = {
      query: { organization: orgId, include_available: "true" },
      scope: { resolve: (name: string) => name === DOGRUADRES_VEHICLE_MODULE ? vehicleSvc : name === "seller" ? sellerSvc : null },
    }
    const res = makeRes()
    await GET(req, res)
    expect(res.statusCode).toBe(200)
    expect(res.body.available_items).toEqual([])
    expect(res.body.available_items_unavailable).toBe(false)
    expect(res.body.available_items_truncated).toBe(true)
    expect(sellerSvc.listOrderGroups).toHaveBeenCalledTimes(101)
  })

  it("GET with include_available=true paginates beyond 50 order groups", async () => {
    ;(access as jest.Mock).mockReturnValue({
      personalOrganizations: jest.fn().mockResolvedValue({
        person_id: "daprs_01",
        actor_type: "member",
        actor_id: "mem_01",
        organizations: [{ id: orgId, membership_id: "damem_vehicle_test", role: "member" }],
      }),
      personalBuyerOrganization: jest.fn().mockResolvedValue({
        person_id: "daprs_01",
        organization_id: orgId,
      }),
      personalBuyerOrganizationDecision: jest.fn().mockResolvedValue({
        person_id: "daprs_01",
        organization_id: orgId,
        actor_type: "member",
        actor_id: "mem_01",
        role: "member",
      }),
      personalActorBinding: jest.fn().mockResolvedValue({ person_id: "daprs_01", actor_id: "cus_01", revoked_at: null }),
      personalBuyerCartAttribution: jest.fn().mockImplementation(async (_tok, _org, cartId) => cartId === "cart_page2"),
    
      personalEffectivePermission: jest.fn().mockResolvedValue(true),})
    const vehicleSvc = {
      listVehicles: jest.fn().mockResolvedValue([{ id: vehicleId, organization_id: orgId, deleted_at: null }]),
      listVehicleOrderAssignments: jest.fn().mockResolvedValue([]),
    }
    const page1 = Array.from({ length: 50 }, (_, i) => ({ id: `og_other_${i}`, cart_id: `cart_other_${i}`, customer_id: "cus_01" }))
    const page2 = [{ id: "og_page2", cart_id: "cart_page2", customer_id: "cus_01" }]
    const sellerSvc = {
      listOrderGroups: jest.fn().mockImplementation(async (_filter, cfg) => (cfg?.skip === 50 ? page2 : page1)),
    }
    const cartSvc = {
      listCarts: jest.fn().mockResolvedValue([{ id: "cart_page2", customer_id: "cus_01", completed_at: "2026-12-04T09:00:00Z" }]),
    }
    const querySvc = {
      graph: jest.fn().mockImplementation(async ({ entity }: { entity: string }) => {
        if (entity === "order_cart") return { data: [{ cart_id: "cart_page2", order_id: "order_page2" }] }
        return {
          data: [
            {
              id: "og_page2",
              cart_id: "cart_page2",
              customer_id: "cus_01",
              orders: [
                {
                  id: "order_page2",
                  display_id: 99,
                  status: "completed",
                  items: [{ id: "ordli_page2", title: "Sayfa 2 Parça", quantity: 4, unit_price: 200 }],
                },
              ],
            },
          ],
        }
      }),
    }
    const req: any = {
      query: { organization: orgId, vehicle_id: vehicleId, include_available: "true" },
      scope: {
        resolve: (name: string) => {
          if (name === DOGRUADRES_VEHICLE_MODULE) return vehicleSvc
          if (name === "seller") return sellerSvc
          if (name === "cart") return cartSvc
          if (name === "query") return querySvc
          return null
        },
      },
    }
    const res = makeRes()
    await GET(req, res)
    expect(res.statusCode).toBe(200)
    expect(sellerSvc.listOrderGroups).toHaveBeenCalledTimes(2)
    expect(res.body.available_items).toHaveLength(1)
    expect(res.body.available_items[0].order_item_id).toBe("ordli_page2")
  })

  it("GET with include_available=true keeps fully assigned item editable for the selected vehicle", async () => {
    ;(access as jest.Mock).mockReturnValue({
      personalOrganizations: jest.fn().mockResolvedValue({
        person_id: "daprs_01",
        actor_type: "member",
        actor_id: "mem_01",
        organizations: [{ id: orgId, membership_id: "damem_vehicle_test", role: "member" }],
      }),
      personalBuyerOrganization: jest.fn().mockResolvedValue({ person_id: "daprs_01", organization_id: orgId }),
      personalActorBinding: jest.fn().mockResolvedValue({ person_id: "daprs_01", actor_id: "cus_01", revoked_at: null }),
      personalBuyerCartAttribution: jest.fn().mockResolvedValue(true),
    
      personalEffectivePermission: jest.fn().mockResolvedValue(true),})
    const vehicleSvc = {
      listVehicles: jest.fn().mockResolvedValue([{ id: vehicleId, organization_id: orgId, deleted_at: null }]),
      listVehicleOrderAssignments: jest.fn().mockResolvedValue([
        { id: "davoa_self", organization_id: orgId, vehicle_id: vehicleId, order_item_id: orderItemId, quantity: 5, unassigned_at: null },
        { id: "davoa_other", organization_id: orgId, vehicle_id: "daveh_other", order_item_id: "ordli_other", quantity: 3, unassigned_at: null },
      ]),
    }
    const sellerSvc = {
      listOrderGroups: jest.fn().mockResolvedValue([{ id: orderGroupId, cart_id: "cart_01", customer_id: "cus_01" }]),
    }
    const cartSvc = {
      listCarts: jest.fn().mockResolvedValue([{ id: "cart_01", customer_id: "cus_01", completed_at: "2026-12-04T09:00:00Z" }]),
    }
    const querySvc = {
      graph: jest.fn().mockImplementation(async ({ entity }: { entity: string }) => {
        if (entity === "order_cart") return { data: [{ cart_id: "cart_01", order_id: orderId }] }
        return {
          data: [
            {
              id: orderGroupId,
              cart_id: "cart_01",
              customer_id: "cus_01",
              orders: [
                {
                  id: orderId,
                  display_id: 42,
                  status: "completed",
                  items: [
                    { id: orderItemId, title: "Filtre Seti", quantity: 5, unit_price: 450 },
                    { id: "ordli_other", title: "Başka Araçtaki Parça", quantity: 3, unit_price: 100 },
                  ],
                },
              ],
            },
          ],
        }
      }),
    }
    const req: any = {
      query: { organization: orgId, vehicle_id: vehicleId, include_available: "true" },
      scope: {
        resolve: (name: string) => {
          if (name === DOGRUADRES_VEHICLE_MODULE) return vehicleSvc
          if (name === "seller") return sellerSvc
          if (name === "cart") return cartSvc
          if (name === "query") return querySvc
          return null
        },
      },
    }
    const res = makeRes()
    await GET(req, res)
    expect(res.statusCode).toBe(200)
    expect(res.body.available_items).toHaveLength(1)
    expect(res.body.available_items[0]).toEqual(
      expect.objectContaining({ order_item_id: orderItemId, remaining_quantity: 0 })
    )
  })

  it("GET fails closed or skips incomplete cart/link data and covers invalid order items", async () => {
    const accessService = {
      personalOrganizations: jest.fn().mockResolvedValue({
        person_id: "daprs_01",
        actor_type: "member",
        actor_id: "mem_01",
        organizations: [{ id: orgId, membership_id: "damem_vehicle_test", role: "member" }],
      }),
      personalBuyerOrganization: jest.fn().mockResolvedValue({
        person_id: "daprs_01",
        organization_id: orgId,
      }),
      personalEffectivePermission: jest.fn().mockResolvedValue(true),
      personalActorBinding: jest.fn().mockResolvedValue({
        person_id: "daprs_01",
        actor_id: "cus_01",
        revoked_at: null,
      }),
      personalBuyerCartAttribution: jest.fn().mockResolvedValue(true),
    }
    ;(access as jest.Mock).mockReturnValue(accessService)

    const vehicleSvc = {
      listVehicleOrderAssignments: jest.fn().mockResolvedValue([]),
    }
    const sellerSvc = {
      listOrderGroups: jest.fn().mockResolvedValue([
        { id: orderGroupId, cart_id: "cart_01", customer_id: "cus_01" },
      ]),
    }
    const cartSvc = { listCarts: jest.fn() }
    const querySvc = { graph: jest.fn() }
    const req: any = {
      query: { organization: orgId, include_available: "true" },
      scope: {
        resolve: (name: string) => {
          if (name === DOGRUADRES_VEHICLE_MODULE) return vehicleSvc
          if (name === "seller") return sellerSvc
          if (name === "cart") return cartSvc
          if (name === "query") return querySvc
          return null
        },
      },
    }
    const callGet = async () => {
      const res = makeRes()
      await GET(req, res)
      expect(res.statusCode).toBe(200)
      return res
    }
    const validCart = {
      id: "cart_01",
      customer_id: "cus_01",
      completed_at: "2026-12-04T09:00:00Z",
    }
    const setOrderGraph = (orders: any[], linked: any = [{ cart_id: "cart_01", order_id: orderId }]) => {
      querySvc.graph.mockImplementation(async ({ entity }: { entity: string }) => {
        if (entity === "order_cart") return { data: linked }
        return {
          data: [{
            id: orderGroupId,
            cart_id: "cart_01",
            customer_id: "cus_01",
            orders,
          }],
        }
      })
    }

    // Malformed service output is an unavailable selector, not an empty list.
    cartSvc.listCarts.mockResolvedValue({ rows: [] } as any)
    let res = await callGet()
    expect(res.body.available_items).toEqual([])
    expect(res.body.available_items_unavailable).toBe(true)

    // A valid query with no matching Cart, or an unfinished Cart, is a real empty result.
    cartSvc.listCarts.mockResolvedValue([])
    res = await callGet()
    expect(res.body.available_items_unavailable).toBe(false)

    cartSvc.listCarts.mockResolvedValue([{ ...validCart, completed_at: null }])
    res = await callGet()
    expect(res.body.available_items_unavailable).toBe(false)

    // Multiple rows and mismatched customer ownership are ambiguous sources.
    cartSvc.listCarts.mockResolvedValue([validCart, validCart])
    res = await callGet()
    expect(res.body.available_items_unavailable).toBe(true)

    cartSvc.listCarts.mockResolvedValue([{ ...validCart, customer_id: "cus_foreign" }])
    res = await callGet()
    expect(res.body.available_items_unavailable).toBe(true)

    cartSvc.listCarts.mockResolvedValue([validCart])
    setOrderGraph([], null)
    res = await callGet()
    expect(res.body.available_items_unavailable).toBe(true)

    // A valid link payload with no linked order, or an empty OrderGroup, is complete but empty.
    setOrderGraph([{ id: orderId, status: "completed", items: [] }], [])
    res = await callGet()
    expect(res.body.available_items).toEqual([])
    expect(res.body.available_items_unavailable).toBe(false)

    setOrderGraph([], [{ cart_id: "cart_01", order_id: orderId }])
    res = await callGet()
    expect(res.body.available_items).toEqual([])
    expect(res.body.available_items_unavailable).toBe(false)

    // An order with no items field takes the explicit empty-list fallback.
    setOrderGraph([{ id: orderId, status: "completed" }])
    res = await callGet()
    expect(res.body.available_items).toEqual([])
    expect(res.body.available_items_unavailable).toBe(false)

    // Invalid items are skipped; an unsafe display ID and empty title use safe fallbacks.
    setOrderGraph([{
      id: orderId,
      status: "completed",
      display_id: "not-a-number",
      items: [
        { id: "ordli_invalid_quantity", title: "Invalid", quantity: 0 },
        { title: "Missing ID", quantity: 1 },
        { id: "ordli_title_fallback", title: "", quantity: 1 },
      ],
    }])
    res = await callGet()
    expect(res.body.available_items).toEqual([
      expect.objectContaining({
        order_item_id: "ordli_title_fallback",
        order_display_id: null,
        item_title: "ordli_title_fallback",
      }),
    ])
    expect(res.body.available_items_unavailable).toBe(false)
  })

})

describe("VehicleModuleService order assignment & split-qty logic", () => {
  function makeServiceFixture(liveRows: any[] = []) {
    const svc = Object.create(VehicleModuleService.prototype) as any
    const execute = jest.fn(async () => [])
    const ctx = { transactionManager: { execute } }
    const actor = {
      organizationId: "daorg_01",
      personId: "daprs_01",
      actorType: "member" as const,
      actorId: "mem_01",
      role: "member" as const,
    }
    svc.authorizeMutation_ = jest.fn(async () => actor)
    svc.listVehicles = jest.fn(async () => [{ id: "daveh_02", organization_id: "daorg_01", deleted_at: null }])
    svc.listVehicleOrderAssignmentsBase = jest.fn(async () => liveRows)
    svc.createVehicleOrderAssignments = jest.fn(async (data: any) => ({ id: "davoa_new", ...data }))
    svc.updateVehicleOrderAssignments = jest.fn(async (data: any) => ({ ...liveRows[0], ...data }))
    svc.createVehicleAuditEvents = jest.fn(async (data: any) => ({ id: "davaud_01", ...data }))
    svc.createVehicleAuditOutboxes = jest.fn(async (data: any) => ({ id: "davob_01", ...data }))
    return { svc, ctx, execute }
  }

  it("acquires pg_advisory_xact_lock and allows split-qty within lineItemTotalQuantity", async () => {
    const { svc, ctx, execute } = makeServiceFixture([
      { id: "davoa_01", organization_id: "daorg_01", vehicle_id: "daveh_01", order_item_id: "ordli_01", quantity: 3 },
    ])
    const res = await svc.assignOrderItemToVehicle(
      {
        organizationId: "daorg_01",
        vehicleId: "daveh_02",
        orderGroupId: "og_01",
        orderId: "order_01",
        orderItemId: "ordli_01",
        quantity: 2,
        lineItemTotalQuantity: 5,
        itemTitleSnapshot: "Filtre",
        orderDisplayIdSnapshot: 10,
        orderStatusSnapshot: "completed",
        unitPriceSnapshotTry: "450",
        notes: null,
      },
      undefined,
      ctx
    )
    expect(res.id).toBe("davoa_new")
    expect(execute).toHaveBeenCalledWith(
      expect.stringContaining("pg_advisory_xact_lock"),
      ["daorg_01:ordli_01"]
    )
    expect(svc.createVehicleAuditEvents).toHaveBeenCalledWith(
      expect.objectContaining({ action: "vehicle.order_assigned", target_id: "daveh_02" }),
      ctx
    )
    expect(svc.createVehicleAuditOutboxes).toHaveBeenCalledWith(
      expect.objectContaining({ source_audit_event_id: "davaud_01", status: "pending" }),
      ctx
    )
  })

  it("rejects split-qty exceeding lineItemTotalQuantity with VEHICLE_ORDER_QUANTITY_EXCEEDED", async () => {
    const { svc, ctx } = makeServiceFixture([
      { id: "davoa_01", organization_id: "daorg_01", vehicle_id: "daveh_01", order_item_id: "ordli_01", quantity: 3 },
    ])
    await expect(
      svc.assignOrderItemToVehicle(
        {
          organizationId: "daorg_01",
          vehicleId: "daveh_02",
          orderGroupId: "og_01",
          orderId: "order_01",
          orderItemId: "ordli_01",
          quantity: 3,
          lineItemTotalQuantity: 5,
          itemTitleSnapshot: "Filtre",
          orderDisplayIdSnapshot: 10,
          orderStatusSnapshot: "completed",
          unitPriceSnapshotTry: "450",
          notes: null,
        },
        undefined,
        ctx
      )
    ).rejects.toThrow("VEHICLE_ORDER_QUANTITY_EXCEEDED")
    expect(svc.createVehicleOrderAssignments).not.toHaveBeenCalled()
    expect(svc.createVehicleAuditEvents).not.toHaveBeenCalled()
  })

  it("refuses normal order unassignment after the vehicle has been archived", async () => {
    const { svc, ctx } = makeServiceFixture([
      { id: "davoa_02", organization_id: "daorg_01", vehicle_id: "daveh_02", order_item_id: "ordli_01", quantity: 2 },
    ])
    // A deleted_at IS NULL query excludes an archived row, even if it exists
    // in the historical assignment table.
    svc.listVehicles = jest.fn(async () => [])
    await expect(
      svc.unassignOrderItemFromVehicle("daorg_01", "daveh_02", "ordli_01", undefined, ctx)
    ).rejects.toThrow("VEHICLE_NOT_FOUND")
    expect(svc.listVehicles).toHaveBeenCalledWith(
      { id: "daveh_02", organization_id: "daorg_01", deleted_at: null },
      { take: 2 },
      ctx
    )
    expect(svc.updateVehicleOrderAssignments).not.toHaveBeenCalled()
    expect(svc.createVehicleAuditEvents).not.toHaveBeenCalled()
    expect(svc.createVehicleAuditOutboxes).not.toHaveBeenCalled()
  })


describe("Vehicle purchase history read permission", () => {
  it("denies GET when the buyer can read purchases but Vehicle read permission is denied", async () => {
    const readOrgId = "daorg_01JBMX1234567890ABCDEFGH0"
    const readVehicleId = "daveh_01JBMX1234567890ABCDEFGH1"
    const effective = jest.fn().mockResolvedValue(false)
    ;(access as jest.Mock).mockReturnValue({
      personalOrganizations: jest.fn().mockResolvedValue({
        person_id: "daprs_01",
        actor_type: "member",
        actor_id: "mem_01",
        organizations: [{ id: readOrgId, membership_id: "damem_vehicle_test", role: "member" }],
      }),
      personalBuyerOrganization: jest.fn().mockResolvedValue({
        person_id: "daprs_01",
        organization_id: readOrgId,
      }),
      personalEffectivePermission: effective,
    })
    const req: any = {
      query: { organization: readOrgId, vehicle_id: readVehicleId },
      scope: { resolve: jest.fn() },
    }
    const res = makeRes()
    await GET(req, res)
    expect(effective).toHaveBeenCalledWith("damem_vehicle_test", "vehicle.read")
    expect(res.statusCode).toBe(403)
  })

  it("fails closed when the Vehicle read permission lookup throws", async () => {
    const readOrgId = "daorg_01JBMX1234567890ABCDEFGH0"
    const readVehicleId = "daveh_01JBMX1234567890ABCDEFGH1"
    const effective = jest.fn().mockRejectedValue(new Error("permission store unavailable"))
    ;(access as jest.Mock).mockReturnValue({
      personalOrganizations: jest.fn().mockResolvedValue({
        person_id: "daprs_01",
        actor_type: "member",
        actor_id: "mem_01",
        organizations: [{ id: readOrgId, membership_id: "damem_vehicle_test", role: "member" }],
      }),
      personalBuyerOrganization: jest.fn().mockResolvedValue({
        person_id: "daprs_01",
        organization_id: readOrgId,
      }),
      personalEffectivePermission: effective,
    })
    const req: any = {
      query: { organization: readOrgId, vehicle_id: readVehicleId },
      scope: { resolve: jest.fn() },
    }
    const res = makeRes()
    await GET(req, res)
    expect(effective).toHaveBeenCalledWith("damem_vehicle_test", "vehicle.read")
    expect(res.statusCode).toBe(403)
  })

  it("fails closed when the active Organization has no membership identifier", async () => {
    const readOrgId = "daorg_01JBMX1234567890ABCDEFGH0"
    const readVehicleId = "daveh_01JBMX1234567890ABCDEFGH1"
    const effective = jest.fn().mockResolvedValue(true)
    ;(access as jest.Mock).mockReturnValue({
      personalOrganizations: jest.fn().mockResolvedValue({
        person_id: "daprs_01",
        actor_type: "member",
        actor_id: "mem_01",
        organizations: [{ id: readOrgId, role: "member" }],
      }),
      personalBuyerOrganization: jest.fn().mockResolvedValue({
        person_id: "daprs_01",
        organization_id: readOrgId,
      }),
      personalEffectivePermission: effective,
    })
    const req: any = {
      query: { organization: readOrgId, vehicle_id: readVehicleId },
      scope: { resolve: jest.fn() },
    }
    const res = makeRes()
    await GET(req, res)
    expect(effective).not.toHaveBeenCalled()
    expect(res.statusCode).toBe(403)
  })
})



describe("Vehicle order history purchaser identity binding", () => {
  it("denies purchase history when the Buyer Person differs from the Organization session Person", async () => {
    const mismatchOrganizationId = "daorg_01JBMX1234567890ABCDEFGH0"
    const mismatchVehicleId = "daveh_01JBMX1234567890ABCDEFGH1"
    const buyerLookup = jest.fn().mockResolvedValue({
      person_id: "daprs_other_person",
      organization_id: mismatchOrganizationId,
    })
    ;(access as jest.Mock).mockReturnValue({
      personalOrganizations: jest.fn().mockResolvedValue({
        person_id: "daprs_01",
        actor_type: "member",
        actor_id: "mem_01",
        organizations: [{ id: mismatchOrganizationId, membership_id: "damem_vehicle_test", role: "member" }],
      }),
      personalBuyerOrganization: buyerLookup,
      personalEffectivePermission: jest.fn().mockResolvedValue(true),
    })
    const req: any = {
      query: { organization: mismatchOrganizationId, vehicle_id: mismatchVehicleId },
      scope: { resolve: jest.fn() },
    }
    const res = makeRes()
    await GET(req, res)
    expect(buyerLookup).toHaveBeenCalled()
    expect(res.statusCode).toBe(403)
  })
})

})
