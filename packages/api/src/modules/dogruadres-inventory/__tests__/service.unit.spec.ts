import InventoryModuleService from "../service"
import { InventoryInputError } from "../validation"

describe("InventoryModuleService (DA-CAT-004 Option A)", () => {
  const makeService = () => {
    const svc = new InventoryModuleService({} as any) as any
    const items: any[] = []
    const ledgers: any[] = []
    const audits: any[] = []
    const outboxes: any[] = []
    const calls: string[] = []

    const txManager = {
      execute: jest.fn(async (sql: string) => {
        calls.push(sql)
        return []
      }),
    }

    svc.listInternalInventoryItems = jest.fn(async (filter: any) =>
      items.filter((row) =>
        Object.entries(filter).every(([k, v]) => (v === null ? row[k] == null : row[k] === v))
      )
    )
    svc.createInternalInventoryItems = jest.fn(async (data: any) => {
      const row = { id: `daii_${items.length + 1}`, deleted_at: null, ...data }
      items.push(row)
      return row
    })
    svc.updateInternalInventoryItems = jest.fn(async (data: any) => {
      const idx = items.findIndex((r) => r.id === data.id)
      items[idx] = { ...items[idx], ...data }
      return items[idx]
    })
    svc.listInternalInventoryLedgers = jest.fn(async (filter: any) =>
      ledgers.filter((row) =>
        Object.entries(filter).every(([k, v]) => (v === null ? row[k] == null : row[k] === v))
      )
    )
    svc.createInternalInventoryLedgers = jest.fn(async (data: any) => {
      const row = { id: `dail_${ledgers.length + 1}`, deleted_at: null, ...data }
      ledgers.push(row)
      return row
    })
    svc.updateInternalInventoryLedgers = jest.fn(async (data: any) => {
      const idx = ledgers.findIndex((r) => r.id === data.id)
      ledgers[idx] = { ...ledgers[idx], ...data }
      return ledgers[idx]
    })
    svc.createInventoryAuditEvents = jest.fn(async (data: any) => {
      const ev = { id: `daiae_${audits.length + 1}`, deleted_at: null, ...data }
      audits.push(ev)
      return ev
    })
    svc.createInventoryAuditOutboxes = jest.fn(async (data: any) => {
      const ob = { id: `daiao_${outboxes.length + 1}`, ...data }
      outboxes.push(ob)
      return ob
    })

    return { svc, txManager, items, ledgers, audits, outboxes, calls }
  }

  const ownerAdapter = jest.fn(async () => ({
    organizationId: "daorg_1",
    personId: "daprs_owner",
    actorType: "user" as const,
    actorId: "usr_owner",
    role: "owner" as const,
  }))

  it("creates internal item with initial ledger, atomic audit, and outbox", async () => {
    const { svc, txManager, items, ledgers, audits, outboxes } = makeService()
    const created = await svc.createItem(
      "daorg_1",
      { sku: "BOSCH-001", title: "Fren Balatası", unit: "adet", quantity_on_hand: 10 },
      ownerAdapter,
      { transactionManager: txManager } as any
    )
    expect(created.id).toBe("daii_1")
    expect(items[0].quantity_on_hand).toBe(10)
    expect(ledgers).toHaveLength(1)
    expect(ledgers[0].movement_type).toBe("initial")
    expect(audits[0].action).toBe("inventory.created")
    expect(outboxes[0].status).toBe("pending")
  })

  it("prevents negative stock and supports idempotent replay on adjustments", async () => {
    const { svc, txManager, items } = makeService()
    const created = await svc.createItem(
      "daorg_1",
      { sku: "SKU-2", title: "Filtre", unit: "adet", quantity_on_hand: 5 },
      ownerAdapter,
      { transactionManager: txManager } as any
    )

    await expect(
      svc.adjustQuantity(
        "daorg_1",
        created.id,
        { delta: -6, reason: "Fazla düşüm" },
        ownerAdapter,
        { transactionManager: txManager } as any
      )
    ).rejects.toThrow("INVENTORY_INSUFFICIENT_STOCK")

    const first = await svc.adjustQuantity(
      "daorg_1",
      created.id,
      { delta: -2, reason: "Sayım düzeltmesi", idempotency_key: "adj_key_123456" },
      ownerAdapter,
      { transactionManager: txManager } as any
    )
    expect(first.item.quantity_on_hand).toBe(3)
    expect(first.idempotent_replay).toBe(false)

    const replay = await svc.adjustQuantity(
      "daorg_1",
      created.id,
      { delta: -2, reason: "Sayım düzeltmesi", idempotency_key: "adj_key_123456" },
      ownerAdapter,
      { transactionManager: txManager } as any
    )
    expect(replay.idempotent_replay).toBe(true)
    expect(items[0].quantity_on_hand).toBe(3)

    // Reusing the same idempotency_key with a different delta must fail with conflict
    await expect(
      svc.adjustQuantity(
        "daorg_1",
        created.id,
        { delta: -1, reason: "Farklı miktar", idempotency_key: "adj_key_123456" },
        ownerAdapter,
        { transactionManager: txManager } as any
      )
    ).rejects.toThrow("INVENTORY_IDEMPOTENCY_CONFLICT")
  })

  it("reserves internal stock for offer transfer, compensates without live session, and blocks replay of compensated key", async () => {
    const { svc, txManager, calls } = makeService()
    const created = await svc.createItem(
      "daorg_1",
      { sku: "SKU-3", title: "Yağ", unit: "lt", quantity_on_hand: 12 },
      ownerAdapter,
      { transactionManager: txManager } as any
    )

    const reserved = await svc.reserveInternalForOfferTransfer(
      "daorg_1",
      created.id,
      {
        seller_id: "sel_1",
        offer_id: "offer_1",
        quantity: 4,
        reason: "Mağaza stoğuna aktarım",
        idempotency_key: "trf_key_123456",
      },
      ownerAdapter,
      { transactionManager: txManager } as any
    )
    expect(reserved.item.quantity_on_hand).toBe(8)
    expect(reserved.ledger.transfer_status).toBe("reserved")
    expect(calls.some((s) => s.includes("FOR UPDATE"))).toBe(true)
    expect(calls.some((s) => s.includes("pg_advisory_xact_lock"))).toBe(true)

    // Retry while still reserved must reject as pending (not return 200)
    await expect(
      svc.reserveInternalForOfferTransfer(
        "daorg_1",
        created.id,
        {
          seller_id: "sel_1",
          offer_id: "offer_1",
          quantity: 4,
          reason: "Mağaza stoğuna aktarım",
          idempotency_key: "trf_key_123456",
        },
        ownerAdapter,
        { transactionManager: txManager } as any
      )
    ).rejects.toThrow("INVENTORY_TRANSFER_PENDING")

    // Compensation requires a FRESH adapter decision (#761/GAP-FND-INT-04):
    // the captured reserve actor only pre-validates shape; a revoked actor
    // must fail closed via the fresh adapter.
    const revokedAdapter = async () => { throw new Error("INVENTORY_ACCESS_DENIED") }
    await expect(svc.compensateOfferTransfer(
      "daorg_1",
      created.id,
      reserved.ledger.id,
      4,
      "sel_1",
      "offer_1",
      reserved.actor,
      revokedAdapter as any,
      { transactionManager: txManager } as any
    )).rejects.toThrow("INVENTORY_ACCESS_DENIED")

    const compensated = await svc.compensateOfferTransfer(
      "daorg_1",
      created.id,
      reserved.ledger.id,
      4,
      "sel_1",
      "offer_1",
      reserved.actor,
      ownerAdapter,
      { transactionManager: txManager } as any
    )
    expect(compensated.quantity_on_hand).toBe(12)

    // Retry of compensated key must fail closed rather than returning 200
    await expect(
      svc.reserveInternalForOfferTransfer(
        "daorg_1",
        created.id,
        {
          seller_id: "sel_1",
          offer_id: "offer_1",
          quantity: 4,
          reason: "Mağaza stoğuna aktarım",
          idempotency_key: "trf_key_123456",
        },
        ownerAdapter,
        { transactionManager: txManager } as any
      )
    ).rejects.toThrow("INVENTORY_TRANSFER_ALREADY_COMPENSATED")
  })

  it("rejects invalid inputs", async () => {
    const { svc, txManager } = makeService()
    await expect(
      svc.createItem(
        "daorg_1",
        { sku: "", title: "Test" },
        ownerAdapter,
        { transactionManager: txManager } as any
      )
    ).rejects.toThrow(InventoryInputError)
  })

  it("refuses plain mutationActor contexts without an adapter function (INT-05 seam closure, #761)", async () => {
    const { svc, txManager, items, audits, outboxes } = makeService()
    const forged = {
      organizationId: "daorg_1",
      personId: "daprs_forged",
      actorType: "user" as const,
      actorId: "usr_forged",
      role: "owner" as const,
    }
    await expect(
      svc.createItem(
        "daorg_1",
        { sku: "X-1", title: "Sahte", unit: "adet", quantity_on_hand: 1 },
        undefined,
        { transactionManager: txManager, mutationActor: forged } as any
      )
    ).rejects.toThrow("INVENTORY_AUTHORIZATION_ADAPTER_NOT_IMPLEMENTED")
    expect(items).toHaveLength(0)
    expect(audits).toHaveLength(0)
    expect(outboxes).toHaveLength(0)
  })

  it("completeOfferTransfer requires a fresh adapter decision and fails closed on revocation (INT-05, #761)", async () => {
    const { svc, txManager, ledgers, audits, outboxes } = makeService()
    const created = await svc.createItem(
      "daorg_1",
      { sku: "TRF-002", title: "Tamamlama testi", unit: "adet", quantity_on_hand: 6 },
      ownerAdapter,
      { transactionManager: txManager } as any
    )
    const reserved = await svc.reserveInternalForOfferTransfer(
      "daorg_1",
      created.id,
      {
        seller_id: "sel_1",
        offer_id: "offer_1",
        quantity: 2,
        reason: "Aktarım",
        idempotency_key: "trf_key_999",
      },
      ownerAdapter,
      { transactionManager: txManager } as any
    )
    const revokedAdapter = async () => { throw new Error("INVENTORY_ACCESS_DENIED") }
    await expect(
      svc.completeOfferTransfer(
        "daorg_1",
        reserved.ledger.id,
        reserved.actor,
        revokedAdapter as any,
        { transactionManager: txManager } as any
      )
    ).rejects.toThrow("INVENTORY_ACCESS_DENIED")
    expect(ledgers.find((l: any) => l.id === reserved.ledger.id)?.transfer_status).toBe("reserved")

    await expect(
      svc.completeOfferTransfer(
        "daorg_1",
        reserved.ledger.id,
        reserved.actor,
        undefined,
        { transactionManager: txManager } as any
      )
    ).rejects.toThrow("INVENTORY_AUTHORIZATION_ADAPTER_NOT_IMPLEMENTED")
    expect(ledgers.find((l: any) => l.id === reserved.ledger.id)?.transfer_status).toBe("reserved")

    const completed: any = await svc.completeOfferTransfer(
      "daorg_1",
      reserved.ledger.id,
      reserved.actor,
      ownerAdapter,
      { transactionManager: txManager } as any
    )
    expect(completed.transfer_status).toBe("completed")

    // #798: completion writes exactly one canonical audit + outbox in the
    // same flow; idempotent replay produces no second audit.
    expect(audits.filter((a: any) => a.action === "inventory.transfer_completed")).toHaveLength(1)
    expect(outboxes.filter((o: any) => o.envelope?.action === "inventory.transfer_completed")).toHaveLength(1)
    const replayed: any = await svc.completeOfferTransfer(
      "daorg_1",
      reserved.ledger.id,
      reserved.actor,
      ownerAdapter,
      { transactionManager: txManager } as any
    )
    expect(replayed.transfer_status).toBe("completed")
    expect(audits.filter((a: any) => a.action === "inventory.transfer_completed")).toHaveLength(1)
    expect(outboxes.filter((o: any) => o.envelope?.action === "inventory.transfer_completed")).toHaveLength(1)
  })
})
