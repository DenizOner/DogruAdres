jest.mock("../../../infrastructure/http/security", () => ({
  access: jest.fn(),
  sessionToken: jest.fn(),
  enabled: jest.fn(() => true),
  csrf: jest.fn(),
}))

import { GET, POST } from "../catalog-merges/route"
import { POST as UNMERGE } from "../catalog-merges/[id]/unmerge/route"
import { GET as CANONICAL_GET } from "../../organization/catalog/canonical/route"
import { access, sessionToken, enabled, csrf } from "../../../infrastructure/http/security"
import { DOGRUADRES_CATALOG_MERGE_MODULE } from "../../../modules/dogruadres-catalog-merge"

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

describe("platform catalog-merges & organization canonical catalog routes", () => {
  beforeEach(() => {
    jest.clearAllMocks()
    ;(enabled as jest.Mock).mockReturnValue(true)
    ;(csrf as jest.Mock).mockResolvedValue(true)
    ;(sessionToken as jest.Mock).mockReturnValue("tok_valid")
  })

  it("denies non-staff caller on GET/POST /platform/catalog-merges (403)", async () => {
    ;(access as jest.Mock).mockReturnValue({
      personalStaff: jest.fn(async () => null),
    })

    const rGet = makeRes()
    await GET({ query: {}, scope: { resolve: jest.fn() } } as any, rGet)
    expect(rGet._status).toBe(403)

    const rPost = makeRes()
    await POST(
      {
        body: { source_product_id: "prod_Y", canonical_product_id: "prod_X", reason: "Aynı ürün" },
        scope: { resolve: jest.fn() },
      } as any,
      rPost
    )
    expect(rPost._status).toBe(403)
  })

  it("allows Platform Admin to merge and unmerge products", async () => {
    ;(access as jest.Mock).mockReturnValue({
      personalStaff: jest.fn(async () => ({
        person_id: "daprs_admin",
        actor_type: "user",
        actor_id: "usr_admin",
      })),
    })

    const mergeSvc = {
      mergeProducts: jest.fn(async () => ({
        id: "dacpm_1",
        source_product_id: "prod_Y",
        canonical_product_id: "prod_X",
        status: "active",
        merge_reason: "Aynı ürün",
        merged_by_actor_id: "usr_admin",
        merged_by_person_id: "daprs_admin",
        merged_at: "2026-12-02T12:00:00Z",
      })),
      unmergeMapping: jest.fn(async () => ({
        id: "dacpm_1",
        source_product_id: "prod_Y",
        canonical_product_id: "prod_X",
        status: "unmerged",
        unmerge_reason: "Hatalı eşleme",
        unmerged_at: "2026-12-02T13:00:00Z",
      })),
    }

    const productSvc = {
      listProducts: jest.fn(async () => [{ id: "prod_X" }, { id: "prod_Y" }]),
    }

    const rPost = makeRes()
    await POST(
      {
        body: { source_product_id: "prod_Y", canonical_product_id: "prod_X", reason: "Aynı ürün" },
        scope: {
          resolve: (k: string) =>
            k === DOGRUADRES_CATALOG_MERGE_MODULE ? mergeSvc : productSvc,
        },
      } as any,
      rPost
    )
    expect(rPost._status).toBe(201)
    expect(rPost._body.mapping.canonical_product_id).toBe("prod_X")

    const rUnmerge = makeRes()
    await UNMERGE(
      {
        params: { id: "dacpm_1" },
        body: { reason: "Hatalı eşleme" },
        scope: { resolve: () => mergeSvc },
      } as any,
      rUnmerge
    )
    expect(rUnmerge._status).toBe(200)
    expect(rUnmerge._body.mapping.status).toBe("unmerged")
  })

  it("resolves Y -> X and aggregates only the caller Buyer Organization's own historical purchases", async () => {
    ;(access as jest.Mock).mockReturnValue({
      personalBuyerOrganization: jest.fn(async () => ({
        organization_id: "daorg_1",
        person_id: "daprs_buyer",
      })),
      storeOwnerPauseAcceptingOrders: jest.fn(async () => true),
      personalStoreBuyerBlockDecision: jest.fn(async () => ({
        ownership_verified: true,
        blocked: false,
      })),
      personalActorBinding: jest.fn(async () => ({
        person_id: "daprs_buyer",
        actor_id: "cus_1",
        revoked_at: null,
      })),
      personalBuyerCartAttribution: jest.fn(
        async (_t: string, _o: string, cartId: string) => cartId === "cart_own"
      ),
    })

    const mergeSvc = {
      resolveCanonicalProductId: jest.fn(async () => ({
        canonical_product_id: "prod_X",
        is_alias: true,
        mapping_id: "dacpm_1",
      })),
      listProductFamilyIds: jest.fn(async () => ["prod_X", "prod_Y"]),
    }

    const productSvc = {
      listProducts: jest.fn(async () => [
        { id: "prod_X", title: "Kanonik Balata", handle: "kanonik-balata", status: "published" },
      ]),
    }

    const sellerSvc = {
      listSellers: jest.fn(async () => [{ id: "sel_1", name: "Yetkili Satıcı", status: "open" }]),
    }

    const offerSvc = {
      listOffers: jest.fn(async () => []),
    }

    const cartSvc = {
      listCarts: jest.fn(async ({ id }: { id: string }) =>
        id === "cart_own"
          ? [{ id: "cart_own", customer_id: "cus_1", completed_at: "2026-11-01T10:00:00Z" }]
          : [{ id, customer_id: "cus_1", completed_at: null }]
      ),
    }

    const querySvc = {
      graph: jest.fn(async () => ({
        data: [
          {
            id: "og_own",
            cart_id: "cart_own",
            customer_id: "cus_1",
            display_id: 101,
            created_at: "2026-11-01T10:00:00Z",
            orders: [
              {
                id: "ord_1",
                display_id: 101,
                created_at: "2026-11-01T10:00:00Z",
                items: [
                  { id: "li_1", product_id: "prod_Y", title: "Eski Balata", quantity: 2 },
                ],
              },
            ],
          },
          {
            id: "og_incomplete",
            cart_id: "cart_incomplete",
            customer_id: "cus_1",
            display_id: 103,
            created_at: "2026-11-03T10:00:00Z",
            orders: [
              {
                id: "ord_3",
                display_id: 103,
                items: [{ id: "li_3", product_id: "prod_X", title: "Tamamlanmamış", quantity: 1 }],
              },
            ],
          },
          {
            id: "og_other_org",
            cart_id: "cart_foreign",
            customer_id: "cus_1",
            display_id: 102,
            created_at: "2026-11-02T10:00:00Z",
            orders: [
              {
                id: "ord_2",
                display_id: 102,
                items: [{ id: "li_2", product_id: "prod_X", title: "Kanonik Balata", quantity: 5 }],
              },
            ],
          },
        ],
      })),
    }

    const res = makeRes()
    await CANONICAL_GET(
      {
        headers: {},
        query: { organization_id: "daorg_1", product_id: "prod_Y" },
        scope: {
          resolve: (k: string) => {
            if (k === DOGRUADRES_CATALOG_MERGE_MODULE) return mergeSvc
            if (k === "product") return productSvc
            if (k === "seller") return sellerSvc
            if (k === "cart") return cartSvc
            if (k === "query") return querySvc
            return offerSvc
          },
        },
      } as any,
      res
    )

    expect(res._status).toBe(200)
    expect(res._body.canonical_product.id).toBe("prod_X")
    expect(res._body.canonical_product.resolved_from_product_id).toBe("prod_Y")
    expect(res._body.purchase_history).toHaveLength(1)
    expect(res._body.purchase_history[0].original_product_id).toBe("prod_Y")
  })
})
