import CatalogMergeModuleService from "../service"
import {
  CatalogMergeInputError,
  dedupeStoreOffersForCanonicalView,
  suggestDuplicateProducts,
} from "../validation"

describe("CatalogMergeModuleService & validation", () => {
  const makeService = () => {
    const svc = new CatalogMergeModuleService({} as any) as any
    const store: any[] = []
    const audits: any[] = []
    const outboxes: any[] = []
    const calls: string[] = []

    const txManager = {
      execute: jest.fn(async (sql: string) => {
        calls.push(sql)
        return []
      }),
    }

    svc.listCanonicalProductMappings = jest.fn(async (filter: any) =>
      store.filter((row) =>
        Object.entries(filter).every(([k, v]) => {
          if (v === null) return row[k] == null
          return row[k] === v
        })
      )
    )
    svc.createCanonicalProductMappings = jest.fn(async (data: any) => {
      const row = { id: `dacpm_${store.length + 1}`, deleted_at: null, ...data }
      store.push(row)
      return row
    })
    svc.updateCanonicalProductMappings = jest.fn(async (data: any) => {
      const idx = store.findIndex((r) => r.id === data.id)
      store[idx] = { ...store[idx], ...data }
      return store[idx]
    })
    svc.createCatalogMergeAuditEvents = jest.fn(async (data: any) => {
      const ev = { id: `dacmae_${audits.length + 1}`, ...data }
      audits.push(ev)
      return ev
    })
    svc.createCatalogMergeAuditOutboxes = jest.fn(async (data: any) => {
      const ob = { id: `dacmao_${outboxes.length + 1}`, ...data }
      outboxes.push(ob)
      return ob
    })

    return { svc, txManager, store, audits, outboxes, calls }
  }

  const adminActor = { personId: "daprs_admin", actorType: "user" as const, actorId: "usr_admin" }

  it("merges duplicate product Y into canonical X with audit/outbox and unmerges cleanly", async () => {
    const { svc, txManager, audits, outboxes, calls } = makeService()

    const mapping = await svc.mergeProducts(
      {
        source_product_id: "prod_Y",
        canonical_product_id: "prod_X",
        reason: "Aynı fiziksel Bosch fren balatası",
      },
      async () => adminActor,
      { transactionManager: txManager } as any
    )

    expect(mapping.status).toBe("active")
    expect(calls.some((s) => s.includes("FOR UPDATE"))).toBe(true)
    expect(audits).toHaveLength(1)
    expect(audits[0].action).toBe("catalog.merged")
    expect(outboxes).toHaveLength(1)

    const resolved = await svc.resolveCanonicalProductId("prod_Y")
    expect(resolved).toEqual({
      canonical_product_id: "prod_X",
      is_alias: true,
      mapping_id: mapping.id,
    })

    const family = await svc.listProductFamilyIds("prod_X")
    expect(family).toEqual(["prod_X", "prod_Y"])

    const unmerged = await svc.unmergeMapping(
      mapping.id,
      "Yanlış eşleme düzeltildi",
      async () => adminActor,
      { transactionManager: txManager } as any
    )
    expect(unmerged.status).toBe("unmerged")
    expect(audits).toHaveLength(2)
    expect(audits[1].action).toBe("catalog.unmerged")

    const afterUnmerge = await svc.resolveCanonicalProductId("prod_Y")
    expect(afterUnmerge).toEqual({
      canonical_product_id: "prod_Y",
      is_alias: false,
      mapping_id: null,
    })
  })

  it("rejects self-merge, double-merge, and multi-hop chains", async () => {
    const { svc, txManager } = makeService()

    await expect(
      svc.mergeProducts(
        { source_product_id: "prod_X", canonical_product_id: "prod_X", reason: "Geçersiz" },
        async () => adminActor,
        { transactionManager: txManager } as any
      )
    ).rejects.toThrow(CatalogMergeInputError)

    await svc.mergeProducts(
      { source_product_id: "prod_Y", canonical_product_id: "prod_X", reason: "Aynı ürün" },
      async () => adminActor,
      { transactionManager: txManager } as any
    )

    // Cannot merge Y again
    await expect(
      svc.mergeProducts(
        { source_product_id: "prod_Y", canonical_product_id: "prod_Z", reason: "Tekrar" },
        async () => adminActor,
        { transactionManager: txManager } as any
      )
    ).rejects.toThrow("CATALOG_SOURCE_ALREADY_MERGED")

    // Cannot merge Z into already-merged Y (chain)
    await expect(
      svc.mergeProducts(
        { source_product_id: "prod_Z", canonical_product_id: "prod_Y", reason: "Zincir" },
        async () => adminActor,
        { transactionManager: txManager } as any
      )
    ).rejects.toThrow("CATALOG_TARGET_IS_MERGED_ALIAS")

    // Cannot merge X (which already has children) into W
    await expect(
      svc.mergeProducts(
        { source_product_id: "prod_X", canonical_product_id: "prod_W", reason: "Zincir" },
        async () => adminActor,
        { transactionManager: txManager } as any
      )
    ).rejects.toThrow("CATALOG_SOURCE_HAS_CHILDREN")
  })

  it("deduplicates same-store offers across X and Y without double-counting", () => {
    const deduped = dedupeStoreOffersForCanonicalView(
      [
        { offer_id: "offer_y1", seller_id: "sel_1", seller_name: "Mağaza 1", product_id: "prod_Y" },
        { offer_id: "offer_x1", seller_id: "sel_1", seller_name: "Mağaza 1", product_id: "prod_X" },
        { offer_id: "offer_y2", seller_id: "sel_2", seller_name: "Mağaza 2", product_id: "prod_Y" },
      ],
      "prod_X"
    )
    expect(deduped).toHaveLength(2)
    const sel1 = deduped.find((o) => o.seller_id === "sel_1")!
    expect(sel1.offer_id).toBe("offer_x1")
    expect(sel1.has_duplicate_store_offer).toBe(true)
    const sel2 = deduped.find((o) => o.seller_id === "sel_2")!
    expect(sel2.offer_id).toBe("offer_y2")
    expect(sel2.has_duplicate_store_offer).toBe(false)
  })

  it("suggests potential duplicates only for published products without auto-merging", () => {
    const suggestion = suggestDuplicateProducts([
      { id: "prod_1", title: "Bosch Fren Balatası", status: "published" },
      { id: "prod_2", title: "bosch fren balatası!", status: "published" },
      { id: "prod_3", title: "Bosch Fren Balatası", status: "draft" },
    ])
    expect(suggestion).toHaveLength(1)
    expect(suggestion[0].product_a_id).toBe("prod_1")
    expect(suggestion[0].product_b_id).toBe("prod_2")
  })

  it("fails closed when Policy A staff adapter denies after acquiring lock", async () => {
    const { svc, txManager, store, calls } = makeService()
    const deniedAdapter = jest.fn(async () => {
      throw new Error("CATALOG_MERGE_ACCESS_DENIED")
    })

    await expect(
      svc.mergeProducts(
        {
          source_product_id: "prod_Y",
          canonical_product_id: "prod_X",
          reason: "Yetki iptal testi",
        },
        deniedAdapter,
        { transactionManager: txManager } as any
      )
    ).rejects.toThrow("CATALOG_MERGE_ACCESS_DENIED")

    expect(calls.some((s) => s.includes("pg_advisory_xact_lock"))).toBe(true)
    expect(calls.some((s) => s.includes("FOR UPDATE"))).toBe(true)
    expect(store).toHaveLength(0)
  })

  it("refuses plain-object authorizers without a fresh staff adapter function (INT-05 seam closure, #761)", async () => {
    const { svc, txManager, store, audits, outboxes } = makeService()
    await expect(
      svc.mergeProducts(
        {
          source_product_id: "prod_Y",
          canonical_product_id: "prod_X",
          reason: "Sahte aktor",
        },
        adminActor as any,
        { transactionManager: txManager } as any
      )
    ).rejects.toThrow("CATALOG_MERGE_ACCESS_DENIED")
    expect(store).toHaveLength(0)
    expect(audits).toHaveLength(0)
    expect(outboxes).toHaveLength(0)
  })
})
