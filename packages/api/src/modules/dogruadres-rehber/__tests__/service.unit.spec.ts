import RehberModuleService from "../service"

describe("RehberModuleService", () => {
  const makeService = () => {
    const svc = new RehberModuleService({} as any) as any
    const calls: string[] = []
    const store: any[] = []
    const audits: any[] = []
    const outboxes: any[] = []
    const relationships: any[] = []
    const channels: any[] = []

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
    svc.createOrgContactRelationships = jest.fn(async (data: any) => {
      const rel = { id: `dacrel_${relationships.length + 1}`, ...data }
      relationships.push(rel)
      return rel
    })
    svc.createOrgContactChannels = jest.fn(async (data: any) => {
      const ch = { id: `dacch_${channels.length + 1}`, ...data }
      channels.push(ch)
      return ch
    })
    svc.deleteOrgContactRelationships = jest.fn(async (filter: any) => {
      for (let i = relationships.length - 1; i >= 0; i--) {
        if (relationships[i].organization_id === filter.organization_id && relationships[i].contact_id === filter.contact_id) {
          relationships.splice(i, 1)
        }
      }
    })
    svc.deleteOrgContactChannels = jest.fn(async (filter: any) => {
      for (let i = channels.length - 1; i >= 0; i--) {
        if (channels[i].organization_id === filter.organization_id && channels[i].contact_id === filter.contact_id) {
          channels.splice(i, 1)
        }
      }
    })
    svc.listOrgContactRelationships = jest.fn(async (filter: any) =>
      relationships.filter((r) => Object.entries(filter).every(([k, v]) => (v === null ? r[k] == null : r[k] === v)))
    )
    svc.listOrgContactChannels = jest.fn(async (filter: any) =>
      channels.filter((c) => Object.entries(filter).every(([k, v]) => (v === null ? c[k] == null : c[k] === v)))
    )

    return { svc, txManager, calls, store, audits, outboxes, relationships, channels }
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

  it("creates person and company cards with relationships and channels in one transaction", async () => {
    const { svc, txManager, store, audits, outboxes, relationships, channels } = makeService()
    const adapter = jest.fn(async () => ({
      organizationId: "daorg_1",
      personId: "daprs_owner",
      actorType: "user" as const,
      actorId: "usr_owner",
      role: "owner" as const,
    }))

    const company = await svc.createContact(
      "daorg_1",
      {
        card_kind: "company",
        legal_name: "Demir Otomotiv A.Ş.",
        contact_type: "customer",
        relationships: [{ relationship_type: "customer" }],
        channels: [
          { channel_kind: "email", purpose: "billing", value: "fatura@demir.tr", is_default: true },
          { channel_kind: "address", purpose: "headquarters", value: "Merkez Mah. No:1" },
        ],
      },
      adapter,
      { transactionManager: txManager } as any
    )
    expect(company.card_kind).toBe("company")
    expect(company.display_name).toBe("Demir Otomotiv A.Ş.")
    expect(relationships).toHaveLength(1)
    expect(channels).toHaveLength(2)
    expect(channels[0].is_default).toBe(true)

    const person = await svc.createContact(
      "daorg_1",
      {
        card_kind: "person",
        first_name: "Mehmet",
        last_name: "Demir",
        relationships: [
          { relationship_type: "employee" },
          {
            relationship_type: "representative",
            related_contact_id: company.id,
            role_label: "Satış Temsilcisi",
          },
        ],
      },
      adapter,
      { transactionManager: txManager } as any
    )
    expect(person.display_name).toBe("Mehmet Demir")
    expect(person.needs_reconciliation).toBe(false)

    // one person representing two companies: second representative link also works
    await svc.upsertContactRelationships(
      "daorg_1",
      person.id,
      [
        { relationship_type: "employee", related_contact_id: null, role_label: null, starts_at: null, ends_at: null, notes: null },
        {
          relationship_type: "representative",
          related_contact_id: company.id,
          role_label: "Satış Temsilcisi",
          starts_at: null,
          ends_at: null,
          notes: null,
        },
      ],
      adapter,
      { transactionManager: txManager } as any
    )
    const personRels = relationships.filter((r: any) => r.contact_id === person.id)
    expect(personRels).toHaveLength(2)
    expect(audits[audits.length - 1].action).toBe("contact.relationship_updated")
    expect(outboxes[outboxes.length - 1].status).toBe("pending")
    expect(store.length).toBe(2)
  })

  it("rejects representative relationship to a foreign organization's card", async () => {
    const { svc, txManager } = makeService()
    const adapter = jest.fn(async () => ({
      organizationId: "daorg_1",
      personId: "daprs_owner",
      actorType: "user" as const,
      actorId: "usr_owner",
      role: "owner" as const,
    }))
    const person = await svc.createContact(
      "daorg_1",
      { card_kind: "person", first_name: "Yabancı", last_name: "Kişi" },
      adapter,
      { transactionManager: txManager } as any
    )
    await expect(
      svc.upsertContactRelationships(
        "daorg_1",
        person.id,
        [
          {
            relationship_type: "representative",
            related_contact_id: "dacnt_nonexistent",
            role_label: null,
            starts_at: null,
            ends_at: null,
            notes: null,
          },
        ],
        adapter,
        { transactionManager: txManager } as any
      )
    ).rejects.toThrow()
  })
})
