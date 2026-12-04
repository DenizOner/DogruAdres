import { readFileSync } from "node:fs"
import { resolve } from "node:path"

jest.mock("../../personal/security", () => ({
  access: jest.fn(),
  csrf: jest.fn(),
  enabled: jest.fn(() => true),
  sessionToken: jest.fn(() => "test-token"),
}))

import { access, csrf, enabled } from "../../personal/security"
import { GET, POST, DELETE } from "../vehicles/orders/route"
import { DOGRUADRES_VEHICLE_MODULE } from "../../../modules/dogruadres-vehicle"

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
      resolve(__dirname, "../../personal/security.ts"),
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
        organizations: [{ id: orgId, role: "member" }],
      }),
    })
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

  it("POST rejects missing CSRF with 403", async () => {
    ;(csrf as jest.Mock).mockResolvedValue(false)
    const req: any = { body: {}, scope: { resolve: jest.fn() } }
    const res = makeRes()
    await POST(req, res)
    expect(res.statusCode).toBe(403)
  })

  it("POST assigns order line item to vehicle with verified Buyer Org ownership", async () => {
    ;(access as jest.Mock).mockReturnValue({
      personalOrganizations: jest.fn().mockResolvedValue({
        person_id: "daprs_01",
        actor_type: "member",
        actor_id: "mem_01",
        organizations: [{ id: orgId, role: "member" }],
      }),
      personalBuyerOrganization: jest.fn().mockResolvedValue({ person_id: "daprs_01", organization_id: orgId }),
      personalActorBinding: jest.fn().mockResolvedValue({ person_id: "daprs_01", actor_id: "cus_01", revoked_at: null }),
      personalBuyerCartAttribution: jest.fn().mockResolvedValue(true),
    })
    const sellerSvc = {
      listOrderGroups: jest.fn().mockResolvedValue([{ id: orderGroupId, cart_id: "cart_01", customer_id: "cus_01" }]),
    }
    const querySvc = {
      graph: jest.fn().mockResolvedValue({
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
      }),
    }
    const vehicleSvc = {
      assignOrderItemToVehicle: jest.fn().mockResolvedValue({ id: "davoa_01", quantity: 3 }),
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
  })

  it("POST returns 409 when split quantities exceed line item quantity", async () => {
    ;(access as jest.Mock).mockReturnValue({
      personalOrganizations: jest.fn().mockResolvedValue({
        person_id: "daprs_01",
        actor_type: "owner",
        actor_id: "mem_01",
        organizations: [{ id: orgId, role: "owner" }],
      }),
      personalBuyerOrganization: jest.fn().mockResolvedValue({ person_id: "daprs_01", organization_id: orgId }),
      personalActorBinding: jest.fn().mockResolvedValue({ person_id: "daprs_01", actor_id: "cus_01", revoked_at: null }),
      personalBuyerCartAttribution: jest.fn().mockResolvedValue(true),
    })
    const sellerSvc = {
      listOrderGroups: jest.fn().mockResolvedValue([{ id: orderGroupId, cart_id: "cart_01", customer_id: "cus_01" }]),
    }
    const querySvc = {
      graph: jest.fn().mockResolvedValue({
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

  it("DELETE unassigns order item and preserves history", async () => {
    ;(access as jest.Mock).mockReturnValue({})
    const vehicleSvc = {
      unassignOrderItemFromVehicle: jest.fn().mockResolvedValue({ id: "davoa_01", unassigned_at: "2026-12-04T12:00:00Z" }),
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
})
