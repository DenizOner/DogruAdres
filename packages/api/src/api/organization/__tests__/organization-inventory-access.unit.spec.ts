jest.mock("../../../infrastructure/http/security", () => ({
  access: jest.fn(),
  sessionToken: jest.fn(),
  enabled: jest.fn(() => true),
  csrf: jest.fn(),
}))

import { Modules } from "@medusajs/framework/utils"
import { MercurModules } from "@mercurjs/types"
import { GET, POST } from "../inventory/route"
import { POST as ADJUST } from "../inventory/[id]/adjust/route"
import { POST as TRANSFER } from "../inventory/[id]/transfer-to-offer/route"
import { access, sessionToken, enabled, csrf } from "../../../infrastructure/http/security"
import { DOGRUADRES_INVENTORY_MODULE } from "../../../modules/dogruadres-inventory"

function makeRes() {
  const res: any = {
    _status: 200,
    _body: undefined,
    setHeader: jest.fn(),
    status: jest.fn((code: number) => {
      res._status = code
      return res
    }),
    json: jest.fn((body: any) => {
      res._body = body
      return res
    }),
  }
  return res
}

describe("/organization/inventory routes (DA-CAT-004 Option A)", () => {
  beforeEach(() => {
    jest.clearAllMocks()
    ;(enabled as jest.Mock).mockReturnValue(true)
    ;(csrf as jest.Mock).mockResolvedValue(true)
    ;(sessionToken as jest.Mock).mockReturnValue("tok_valid")
  })

  it("denies cross-org GET and non-owner member/admin without audited grant (403)", async () => {
    ;(access as jest.Mock).mockReturnValue({
      personalOrganizations: jest.fn(async () => ({
        person_id: "daprs_1",
        actor_type: "user",
        actor_id: "usr_1",
        organizations: [{ id: "daorg_1", role: "member" }],
      })),
    })

    const res = makeRes()
    await GET({ query: { organization_id: "daorg_1" }, scope: { resolve: jest.fn() } } as any, res)
    expect(res._status).toBe(403)
  })

  it("allows owner to list, create, and adjust internal inventory", async () => {
    ;(access as jest.Mock).mockReturnValue({
      personalOrganizations: jest.fn(async () => ({
        person_id: "daprs_owner",
        actor_type: "user",
        actor_id: "usr_owner",
        organizations: [{ id: "daorg_1", role: "owner" }],
      })),
    })

    const invSvc = {
      listLiveItems: jest.fn(async () => [
        { id: "daii_1", organization_id: "daorg_1", sku: "S1", title: "Parça", unit: "adet", quantity_on_hand: 5, status: "active" },
      ]),
      createItem: jest.fn(async () => ({
        id: "daii_2", organization_id: "daorg_1", sku: "S2", title: "Parça 2", unit: "adet", quantity_on_hand: 3, status: "active",
      })),
      adjustQuantity: jest.fn(async () => ({
        item: { id: "daii_1", organization_id: "daorg_1", sku: "S1", title: "Parça", unit: "adet", quantity_on_hand: 7, status: "active" },
        ledger: { id: "dail_1" },
        idempotent_replay: false,
      })),
    }

    const rGet = makeRes()
    await GET({ query: { organization_id: "daorg_1" }, scope: { resolve: () => invSvc } } as any, rGet)
    expect(rGet._status).toBe(200)
    expect(rGet._body.items).toHaveLength(1)

    const rPost = makeRes()
    await POST(
      { body: { organization_id: "daorg_1", sku: "S2", title: "Parça 2", quantity_on_hand: 3 }, scope: { resolve: () => invSvc } } as any,
      rPost
    )
    expect(rPost._status).toBe(201)

    const rAdj = makeRes()
    await ADJUST(
      { params: { id: "daii_1" }, body: { organization_id: "daorg_1", delta: 2, reason: "Giriş" }, scope: { resolve: () => invSvc } } as any,
      rAdj
    )
    expect(rAdj._status).toBe(200)
    expect(rAdj._body.item.quantity_on_hand).toBe(7)
  })

  it("denies transfer-to-offer when seller does not belong to the organization (403)", async () => {
    ;(access as jest.Mock).mockReturnValue({
      personalLegalSellerIds: jest.fn(async () => ({
        person_id: "daprs_owner",
        seller_ids: ["sel_own"],
      })),
    })

    const res = makeRes()
    await TRANSFER(
      {
        params: { id: "daii_1" },
        body: {
          organization_id: "daorg_1",
          seller_id: "sel_foreign",
          offer_id: "offer_1",
          quantity: 2,
          reason: "Yetkisiz mağaza testi",
        },
        scope: { resolve: jest.fn() },
      } as any,
      res
    )
    expect(res._status).toBe(403)
  })

  it("compensates internal stock if Medusa adjustInventoryLevels fails during transfer", async () => {
    ;(access as jest.Mock).mockReturnValue({
      personalLegalSellerIds: jest.fn(async () => ({
        person_id: "daprs_owner",
        seller_ids: ["sel_own"],
      })),
      personalActorBinding: jest.fn(async () => ({
        person_id: "daprs_owner",
        actor_id: "mem_1",
        revoked_at: null,
      })),
      storeOwnerPauseAcceptingOrders: jest.fn(async () => true),
      personalOrganizations: jest.fn(async () => ({
        person_id: "daprs_owner",
        actor_type: "user",
        actor_id: "usr_owner",
        organizations: [{ id: "daorg_1", role: "owner" }],
      })),
    })

    const invSvc = {
      reserveInternalForOfferTransfer: jest.fn(async () => ({
        item: { id: "daii_1", organization_id: "daorg_1", sku: "S1", title: "Parça", unit: "adet", quantity_on_hand: 3, status: "active" },
        ledger: { id: "dail_2", transfer_status: "reserved" },
        actor: { organizationId: "daorg_1", personId: "daprs_owner", actorType: "user", actorId: "usr_owner", role: "owner" },
        idempotent_replay: false,
      })),
      completeOfferTransfer: jest.fn(async () => ({ id: "dail_2", transfer_status: "completed" })),
      compensateOfferTransfer: jest.fn(async () => ({ id: "daii_1", quantity_on_hand: 5 })),
    }
    const sellerSvc = {
      listSellerMembers: jest.fn(async () => [{ seller_id: "sel_own", member_id: "mem_1" }]),
      listMembers: jest.fn(async () => [{ id: "mem_1", is_active: true }]),
      listSellers: jest.fn(async () => [{ id: "sel_own", status: "open", approved_at: "2026-11-01T00:00:00Z" }]),
    }
    const offerSvc = {
      listOffers: jest.fn(async () => [{ id: "offer_1", seller_id: "sel_own" }]),
    }
    const querySvc = {
      graph: jest.fn(async () => ({
        data: [
          {
            id: "offer_1",
            seller_id: "sel_own",
            inventory_item_link: {
              required_quantity: 1,
              inventory_item: { id: "iitem_1", location_levels: [{ id: "ilev_1", location_id: "sloc_1" }] },
            },
          },
        ],
      })),
    }
    const medusaInv = {
      adjustInventoryLevels: jest.fn(async () => {
        throw new Error("MEDUSA_INV_UNAVAILABLE")
      }),
    }

    const res = makeRes()
    await TRANSFER(
      {
        params: { id: "daii_1" },
        body: {
          organization_id: "daorg_1",
          seller_id: "sel_own",
          offer_id: "offer_1",
          quantity: 2,
          reason: "Mağaza stoğuna kontrollü aktarım",
        },
        scope: {
          resolve: (k: string) => {
            if (k === DOGRUADRES_INVENTORY_MODULE) return invSvc
            if (k === MercurModules.OFFER) return offerSvc
            if (k === "seller") return sellerSvc
            if (k === "query") return querySvc
            if (k === Modules.INVENTORY) return medusaInv
            return null
          },
        },
      } as any,
      res
    )

    expect(res._status).toBe(503)
    expect(invSvc.compensateOfferTransfer).toHaveBeenCalledTimes(1)
  })

  it("does NOT compensate internal stock when Medusa increment succeeded, completeOfferTransfer failed, and Medusa revert also failed", async () => {
    const invSvc = {
      reserveInternalForOfferTransfer: jest.fn(async () => ({
        item: { id: "daii_1", quantity_on_hand: 3 },
        ledger: { id: "dail_1" },
        actor: { person_id: "per_1", org_id: "daorg_1", member_id: "mem_1" },
        idempotent_replay: false,
      })),
      completeOfferTransfer: jest.fn(async () => {
        throw new Error("LOCAL_DB_WRITE_FAILED")
      }),
      compensateOfferTransfer: jest.fn(async () => ({ id: "daii_1", quantity_on_hand: 5 })),
    }
    const sellerSvc = {
      listSellerMembers: jest.fn(async () => [{ seller_id: "sel_own", member_id: "mem_1" }]),
      listMembers: jest.fn(async () => [{ id: "mem_1", is_active: true }]),
      listSellers: jest.fn(async () => [{ id: "sel_own", status: "open", approved_at: "2026-11-01T00:00:00Z" }]),
    }
    const offerSvc = {
      listOffers: jest.fn(async () => [{ id: "offer_1", seller_id: "sel_own" }]),
    }
    const querySvc = {
      graph: jest.fn(async () => ({
        data: [
          {
            id: "offer_1",
            seller_id: "sel_own",
            inventory_item_link: {
              required_quantity: 1,
              inventory_item: { id: "iitem_1", location_levels: [{ id: "ilev_1", location_id: "sloc_1" }] },
            },
          },
        ],
      })),
    }
    const medusaInv = {
      adjustInventoryLevels: jest
        .fn()
        .mockResolvedValueOnce(undefined)
        .mockRejectedValueOnce(new Error("MEDUSA_REVERT_FAILED")),
    }

    const res = makeRes()
    await TRANSFER(
      {
        params: { id: "daii_1" },
        body: {
          organization_id: "daorg_1",
          seller_id: "sel_own",
          offer_id: "offer_1",
          quantity: 2,
          reason: "Mağaza stoğuna kontrollü aktarım",
        },
        scope: {
          resolve: (k: string) => {
            if (k === DOGRUADRES_INVENTORY_MODULE) return invSvc
            if (k === MercurModules.OFFER) return offerSvc
            if (k === "seller") return sellerSvc
            if (k === "query") return querySvc
            if (k === Modules.INVENTORY) return medusaInv
            return null
          },
        },
      } as any,
      res
    )

    expect(res._status).toBe(500)
    expect(res._body).toEqual(expect.objectContaining({ ledger_id: "dail_1" }))
    expect(medusaInv.adjustInventoryLevels).toHaveBeenCalledTimes(2)
    expect(invSvc.compensateOfferTransfer).not.toHaveBeenCalled()
  })
})
