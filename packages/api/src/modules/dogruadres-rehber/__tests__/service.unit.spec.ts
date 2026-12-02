import RehberModuleService from "../service"

describe("RehberModuleService", () => {
  const makeService = () => {
    const svc = new RehberModuleService({} as any) as any
    const calls: string[] = []
    const store: any[] = []
    const audits: any[] = []
    const outboxes: any[] = []

    const txManager = {
      execute: jest.fn(async (sql: string) => {
        calls.push(sql)
        return []
      }),
    }

    svc.listOrgContacts = jest.fn(async (filter: any) => {
      return store.filter((row) =>
        Object.entries(filter).every(([k, v]) => {
          if (v === null) return row[k] == null
          return row[k] === v
        })
      )
    })
    svc.createOrgContacts = jest.fn(async (data: any) => {
      const row = { id: `dacnt_${store.length + 1}`, deleted_at: null, departed_at: null, ...data }
      store.push(row)
      return row
    })
    svc.updateOrgContacts = jest.fn(async (data: any) => {
      const idx = store.findIndex((r) => r.id === data.id)
      store[idx] = { ...store[idx], ...data }
      return store[idx]
    })
    svc.softDeleteOrgContacts = jest.fn(async (id: string) => {
      const idx = store.findIndex((r) => r.id === id)
      store[idx] = { ...store[idx], deleted_at: new Date() }
    })
    svc.createOrgContactAuditEvents = jest.fn(async (data: any) => {
      const ev = { id: `dacae_${audits.length + 1}`, deleted_at: null, ...data }
      audits.push(ev)
      return ev
    })
    svc.createOrgContactAuditOutboxes = jest.fn(async (data: any) => {
      const ob = { id: `dacao_${outboxes.length + 1}`, ...data }
      outboxes.push(ob)
      return ob
    })

    return { svc, txManager, calls, store, audits, outboxes }
  }

  it("creates an org-private contact with atomic audit and outbox", async () => {
    const { svc, txManager, store, audits, outboxes } = makeService()
    const adapter = jest.fn(async () => ({
      organizationId: "daorg_1",
      personId: "daprs_owner",
      actorType: "user" as const,
      actorId: "usr_owner",
      role: "owner" as const,
    }))

    const created = await svc.createContact(
      "daorg_1",
      { display_name: "Mehmet Demir", contact_type: "customer", business_email: "m@firma.tr" },
      adapter,
      { transactionManager: txManager } as any
    )

    expect(created.id).toBe("dacnt_1")
    expect(created.organization_id).toBe("daorg_1")
    expect(store).toHaveLength(1)
    expect(audits).toHaveLength(1)
    expect(audits[0].action).toBe("contact.created")
    expect(outboxes).toHaveLength(1)
    expect(outboxes[0].status).toBe("pending")
  })

  it("enforces Policy A lock-before-auth and prevents duplicate person_id within same org", async () => {
    const { svc, txManager, calls } = makeService()
    const adapter = jest.fn(async () => ({
      organizationId: "daorg_1",
      personId: "daprs_owner",
      actorType: "user" as const,
      actorId: "usr_owner",
      role: "owner" as const,
    }))

    const first = await svc.createContact(
      "daorg_1",
      { display_name: "Ali Veli", contact_type: "employee", person_id: "daprs_emp1" },
      adapter,
      { transactionManager: txManager } as any
    )

    await expect(
      svc.createContact(
        "daorg_1",
        { display_name: "Ali Veli Tekrar", contact_type: "customer", person_id: "daprs_emp1" },
        adapter,
        { transactionManager: txManager } as any
      )
    ).rejects.toThrow("REHBER_PERSON_ALREADY_LINKED")

    // Different organization CAN maintain its own independent card for the same person_id
    const otherOrgAdapter = jest.fn(async () => ({
      organizationId: "daorg_2",
      personId: "daprs_owner2",
      actorType: "user" as const,
      actorId: "usr_owner2",
      role: "owner" as const,
    }))
    const secondOrgCard = await svc.createContact(
      "daorg_2",
      { display_name: "Ali Veli (Diğer Şirket)", contact_type: "supplier", person_id: "daprs_emp1" },
      otherOrgAdapter,
      { transactionManager: txManager } as any
    )
    expect(secondOrgCard.organization_id).toBe("daorg_2")

    // Departing an employee preserves the card and sets departed_at after FOR UPDATE lock
    const departed = await svc.markContactDeparted(
      "daorg_1",
      first.id,
      adapter,
      { transactionManager: txManager } as any
    )
    expect(departed.departed_at).toBeInstanceOf(Date)
    expect(calls.some((sql) => sql.includes("FOR UPDATE"))).toBe(true)
  })

  it("fails closed when authorization adapter rejects or organization mismatches", async () => {
    const { svc, txManager, store } = makeService()
    const badAdapter = jest.fn(async () => ({
      organizationId: "daorg_other",
      personId: "daprs_1",
      actorType: "user" as const,
      actorId: "usr_1",
      role: "owner" as const,
    }))

    await expect(
      svc.createContact(
        "daorg_1",
        { display_name: "Yetkisiz" },
        badAdapter,
        { transactionManager: txManager } as any
      )
    ).rejects.toThrow("REHBER_ACCESS_DENIED")
    expect(store).toHaveLength(0)
  })
})
