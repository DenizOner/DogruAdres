import RehberModuleService, { decodeRehberCursor, encodeRehberCursor, resolveRehberPageExecutor_ } from "../service"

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

    // REH-049: operator-aware matcher ($or/$and/$gt/$in/$ilike) + order/take/skip
    const matchVal = (actual: any, cond: any): boolean => {
      if (cond === null) return actual == null
      if (cond && typeof cond === "object" && !(cond instanceof Date)) {
        if ("$gt" in cond) {
          if (actual == null) return false
          return cond.$gt instanceof Date
            ? new Date(actual).getTime() > cond.$gt.getTime()
            : String(actual) > String(cond.$gt)
        }
        if ("$in" in cond) return cond.$in.includes(actual)
        if ("$ilike" in cond) {
          if (actual == null) return false
          const needle = String(cond.$ilike).replace(/^%/, "").replace(/%$/, "").replace(/\\([%_\\])/g, "$1").toLowerCase()
          return String(actual).toLowerCase().includes(needle)
        }
        return actual === cond
      }
      if (cond instanceof Date) return actual instanceof Date && actual.getTime() === cond.getTime()
      return actual === cond
    }
    const matchFilter = (row: any, filter: any): boolean =>
      Object.entries(filter ?? {}).every(([k, v]: any) => {
        if (k === "$or") return v.some((f: any) => matchFilter(row, f))
        if (k === "$and") return v.every((f: any) => matchFilter(row, f))
        return matchVal(row?.[k], v)
      })
    const applyOpts = (rows: any[], options: any) => {
      let out = [...rows]
      if (options?.order) {
        const entries = Object.entries(options.order)
        out.sort((a: any, b: any) => {
          for (const [field, dir] of entries) {
            const av = a[field] instanceof Date ? a[field].getTime() : a[field]
            const bv = b[field] instanceof Date ? b[field].getTime() : b[field]
            if (av === bv) continue
            const cmp = av < bv ? -1 : 1
            return dir === "DESC" ? -cmp : cmp
          }
          return 0
        })
      }
      if (options?.skip) out = out.slice(options.skip)
      if (options?.take !== undefined) out = out.slice(0, options.take)
      return out
    }

    svc.listOrgContacts = jest.fn(async (filter: any, options?: any) =>
      applyOpts(store.filter((row) => matchFilter(row, filter)), options)
    )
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
    const merges: any[] = []
    let relSeq = 0
    let chSeq = 0
    svc.createOrgContactRelationships = jest.fn(async (data: any) => {
      const rel = { id: `dacrel_${++relSeq}`, ends_at: null, ...data }
      relationships.push(rel)
      return rel
    })
    svc.createOrgContactChannels = jest.fn(async (data: any) => {
      const ch = { id: `dacch_${++chSeq}`, ...data }
      channels.push(ch)
      return ch
    })
    svc.deleteOrgContactRelationships = jest.fn(async (filter: any) => {
      for (let i = relationships.length - 1; i >= 0; i--) {
        const matchId = !filter.id || relationships[i].id === filter.id
        const matchOrg = !filter.organization_id || relationships[i].organization_id === filter.organization_id
        const matchContact = !filter.contact_id || relationships[i].contact_id === filter.contact_id
        if (matchId && matchOrg && matchContact) relationships.splice(i, 1)
      }
    })
    svc.deleteOrgContactChannels = jest.fn(async (filter: any) => {
      for (let i = channels.length - 1; i >= 0; i--) {
        const matchId = !filter.id || channels[i].id === filter.id
        const matchOrg = !filter.organization_id || channels[i].organization_id === filter.organization_id
        const matchContact = !filter.contact_id || channels[i].contact_id === filter.contact_id
        if (matchId && matchOrg && matchContact) channels.splice(i, 1)
      }
    })
    svc.listOrgContactRelationships = jest.fn(async (filter: any, options?: any) =>
      applyOpts(relationships.filter((r) => matchFilter(r, filter)), options)
    )
    svc.updateOrgContactRelationships = jest.fn(async (data: any) => {
      const idx = relationships.findIndex((r: any) => r.id === data.id)
      if (idx >= 0) relationships[idx] = { ...relationships[idx], ...data }
      return relationships[idx]
    })
    svc.listOrgContactChannels = jest.fn(async (filter: any, options?: any) =>
      applyOpts(channels.filter((c) => matchFilter(c, filter)), options)
    )
    svc.createOrgContactMerges = jest.fn(async (data: any) => {
      const m = { id: `dacmrg_${merges.length + 1}`, ...data, unmerged_at: null }
      merges.push(m)
      return m
    })
    svc.listOrgContactMerges = jest.fn(async (filter: any) =>
      merges.filter((m) => Object.entries(filter).every(([k, v]) => (v === null ? m[k] == null : m[k] === v)))
    )
    svc.updateOrgContactMerges = jest.fn(async (data: any) => {
      const idx = merges.findIndex((m) => m.id === data.id)
      merges[idx] = { ...merges[idx], ...data }
      return merges[idx]
    })


    // Deterministic adapter for the production raw keyset page query. Keep
    // timestamp text at PostgreSQL's six-digit precision for regression tests.
    svc.rehberPageExecute_ = jest.fn(async (_query: string, params: unknown[]) => {
      const cursorTime = params[1] == null ? null : String(params[1])
      const cursorId = params[3] == null ? null : String(params[3])
      const contactType = params[4] == null ? null : String(params[4])
      const status = params[6] == null ? null : String(params[6])
      const hasSearch = _query.includes("ILIKE")
      const pattern = hasSearch ? String(params[8] ?? "") : ""
      const needle = pattern.slice(1, -1).replace(/\\([%_\\])/g, "$1").toLowerCase()
      const matchedIds = hasSearch ? params.slice(13, -1).map(String) : []
      const pageLimit = Number(params[params.length - 1])
      const timeText = (value: any) => {
        if (typeof value === "string") return value
        const iso = new Date(value ?? 0).toISOString()
        return iso.replace(/(\.\d{3})Z$/, (_match, ms) => ms + "000Z")
      }
      return store
        .filter((row) => {
          if (row.organization_id !== params[0] || row.deleted_at != null) return false
          if (contactType && row.contact_type !== contactType) return false
          if (status && row.status !== status) return false
          if (cursorTime) {
            const stamp = timeText(row.created_at)
            if (!(stamp > cursorTime || (stamp === cursorTime && String(row.id) > String(cursorId)))) return false
          }
          if (hasSearch) {
            const fields = [row.display_name, row.legal_name, row.company_alias, row.business_email, row.business_phone]
            if (!fields.some((value) => String(value ?? "").toLowerCase().includes(needle)) && !matchedIds.includes(String(row.id))) return false
          }
          return true
        })
        .sort((a, b) => {
          const left = timeText(a.created_at), right = timeText(b.created_at)
          return left === right ? String(a.id).localeCompare(String(b.id)) : left.localeCompare(right)
        })
        .slice(0, pageLimit)
        .map((row) => ({ id: String(row.id), _cursor_created_at: timeText(row.created_at) }))
    })

    return { svc, txManager, calls, store, audits, outboxes, relationships, channels, merges }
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

    // REH-043: legacy card without relationship rows keeps card-level departed_at
    const departed = await svc.markContactDeparted(
      "daorg_1",
      first.id,
      adapter,
      { transactionManager: txManager } as any
    )
    expect(departed.departed_at).toBeInstanceOf(Date)
    expect(calls.some((sql) => sql.includes("FOR UPDATE"))).toBe(true)
  })

  it("REH-043: depart ends only the employee relationship; card, customer/supplier relations and history stay intact; repeat is stable", async () => {
    const { svc, txManager, store, relationships, audits } = makeService()
    const adapter = jest.fn(async () => ({
      organizationId: "daorg_1",
      personId: "daprs_owner",
      actorType: "user" as const,
      actorId: "usr_owner",
      role: "owner" as const,
    }))
    const card = await svc.createContact(
      "daorg_1",
      {
        display_name: "Çok İlişkili Kişi",
        contact_type: "employee",
        relationships: [
          { relationship_type: "employee", role_label: "Teknisyen" },
          { relationship_type: "customer" },
          { relationship_type: "supplier" },
        ],
      },
      adapter,
      { transactionManager: txManager } as any
    )
    const empRel = relationships.find((r: any) => r.relationship_type === "employee")
    const custRel = relationships.find((r: any) => r.relationship_type === "customer")
    const suppRel = relationships.find((r: any) => r.relationship_type === "supplier")
    expect(empRel.ends_at).toBeFalsy()

    await svc.markContactDeparted("daorg_1", card.id, adapter, { transactionManager: txManager } as any)
    // Only employee relationship ended; card-level departed_at untouched.
    // (update mock replaces the row object, so re-read from the store.)
    const relNow = (type: string) => relationships.find((r: any) => r.relationship_type === type)
    expect(relNow("employee").ends_at).toBeInstanceOf(Date)
    expect(relNow("customer").ends_at).toBeFalsy()
    expect(relNow("supplier").ends_at).toBeFalsy()
    expect(store.find((r: any) => r.id === card.id).departed_at).toBeFalsy()
    expect(store.find((r: any) => r.id === card.id).status).toBe("active")
    expect(audits[audits.length - 1].action).toBe("contact.departed")

    // Idempotent repeat: ends_at value does not churn.
    const firstEnd = relNow("employee").ends_at
    await svc.markContactDeparted("daorg_1", card.id, adapter, { transactionManager: txManager } as any)
    expect(relNow("employee").ends_at).toBe(firstEnd)
  })

  it("REH-046: delete blocked (409) when only a quote-send recipient reference exists, and when channels exist", async () => {
    const { svc, txManager, store } = makeService()
    const adapter = jest.fn(async () => ({
      organizationId: "daorg_1",
      personId: "daprs_owner",
      actorType: "user" as const,
      actorId: "usr_owner",
      role: "owner" as const,
    }))
    const card = await svc.createContact(
      "daorg_1",
      { display_name: "Sadece Gönderim Alıcısı", contact_type: "customer" },
      adapter,
      { transactionManager: txManager } as any
    )
    const originalExecute = txManager.execute as jest.Mock
    txManager.execute = jest.fn(async (sql: string, params?: any[]) => {
      if (sql.includes("da_quote_send")) return [{ "?column?": 1 }]
      return originalExecute(sql as any, params as any)
    }) as any
    await expect(
      svc.deleteContact("daorg_1", card.id, adapter, { transactionManager: txManager } as any)
    ).rejects.toThrow("REHBER_CONTACT_HAS_BUSINESS_REFS")
    expect(store[0].deleted_at).toBeFalsy()

    // Channels block too (no silent orphans).
    const card2 = await svc.createContact(
      "daorg_1",
      {
        display_name: "Kanallı Kart",
        contact_type: "customer",
        channels: [{ channel_kind: "email", purpose: "general", value: "k@firma.tr" }],
      },
      adapter,
      { transactionManager: txManager } as any
    )
    txManager.execute = jest.fn(async (sql: string, params?: any[]) => {
      if (sql.includes("da_org_contact_channel")) return [{ "?column?": 1 }]
      return originalExecute(sql as any, params as any)
    }) as any
    await expect(
      svc.deleteContact("daorg_1", card2.id, adapter, { transactionManager: txManager } as any)
    ).rejects.toThrow("REHBER_CONTACT_HAS_BUSINESS_REFS")
    expect(store.find((r: any) => r.id === card2.id).deleted_at).toBeFalsy()

    // HR employee reference blocks too (no orphaned HR record).
    const card3 = await svc.createContact(
      "daorg_1",
      { display_name: "İK Çalışanı Kartı", contact_type: "employee" },
      adapter,
      { transactionManager: txManager } as any
    )
    txManager.execute = jest.fn(async (sql: string, params?: any[]) => {
      if (sql.includes("da_hr_employee")) return [{ "?column?": 1 }]
      return originalExecute(sql as any, params as any)
    }) as any
    await expect(
      svc.deleteContact("daorg_1", card3.id, adapter, { transactionManager: txManager } as any)
    ).rejects.toThrow("REHBER_CONTACT_HAS_BUSINESS_REFS")
    expect(store.find((r: any) => r.id === card3.id).deleted_at).toBeFalsy()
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

  it("archives and restores a card with distinct audit actions", async () => {
    const { svc, txManager, audits } = makeService()
    const adapter = jest.fn(async () => ({
      organizationId: "daorg_1",
      personId: "daprs_owner",
      actorType: "user" as const,
      actorId: "usr_owner",
      role: "owner" as const,
    }))
    const created = await svc.createContact(
      "daorg_1",
      { display_name: "Arşivlenecek Kişi", contact_type: "customer" },
      adapter,
      { transactionManager: txManager } as any
    )
    const archived = await svc.archiveContact("daorg_1", created.id, adapter, { transactionManager: txManager } as any)
    expect(archived.status).toBe("archived")
    expect(audits[audits.length - 1].action).toBe("contact.archived")

    const restored = await svc.restoreContact("daorg_1", created.id, adapter, { transactionManager: txManager } as any)
    expect(restored.status).toBe("active")
    expect(audits[audits.length - 1].action).toBe("contact.restored")
  })

  it("blocks delete when the card has business relationships", async () => {
    const { svc, txManager, store } = makeService()
    const adapter = jest.fn(async () => ({
      organizationId: "daorg_1",
      personId: "daprs_owner",
      actorType: "user" as const,
      actorId: "usr_owner",
      role: "owner" as const,
    }))
    const created = await svc.createContact(
      "daorg_1",
      {
        display_name: "İlişkili Kişi",
        contact_type: "customer",
        relationships: [{ relationship_type: "customer" }],
      },
      adapter,
      { transactionManager: txManager } as any
    )
    // managerHasBusinessRefs_ queries relationships via execute; wire it:
    const originalExecute = txManager.execute as jest.Mock
    txManager.execute = jest.fn(async (sql: string, params?: any[]) => {
      if (sql.includes("da_org_contact_relationship") && sql.includes("contact_id = ?")) {
        return [{ "?column?": 1 }]
      }
      return originalExecute(sql as any, params as any)
    }) as any
    await expect(
      svc.deleteContact("daorg_1", created.id, adapter, { transactionManager: txManager } as any)
    ).rejects.toThrow("REHBER_CONTACT_HAS_BUSINESS_REFS")
    expect(store[0].deleted_at).toBeNull()
  })

  it("is idempotent for repeated client_mutation_id creates", async () => {
    const { svc, txManager, store } = makeService()
    const adapter = jest.fn(async () => ({
      organizationId: "daorg_1",
      personId: "daprs_owner",
      actorType: "user" as const,
      actorId: "usr_owner",
      role: "owner" as const,
    }))
    const first = await svc.createContact(
      "daorg_1",
      { display_name: "Idempotent Kişi", client_mutation_id: "mut-1" },
      adapter,
      { transactionManager: txManager } as any
    )
    const second = await svc.createContact(
      "daorg_1",
      { display_name: "Idempotent Kişi", client_mutation_id: "mut-1" },
      adapter,
      { transactionManager: txManager } as any
    )
    expect(second.id).toBe(first.id)
    expect(store).toHaveLength(1)
  })

  it("REH-045: same client_mutation_id with different payload conflicts (409), same payload replays", async () => {
    const { svc, txManager, store } = makeService()
    const adapter = jest.fn(async () => ({
      organizationId: "daorg_1",
      personId: "daprs_owner",
      actorType: "user" as const,
      actorId: "usr_owner",
      role: "owner" as const,
    }))
    await svc.createContact(
      "daorg_1",
      { display_name: "Orijinal", client_mutation_id: "mut-x" },
      adapter,
      { transactionManager: txManager } as any
    )
    await expect(
      svc.createContact(
        "daorg_1",
        { display_name: "Farklı İçerik", client_mutation_id: "mut-x" },
        adapter,
        { transactionManager: txManager } as any
      )
    ).rejects.toThrow("REHBER_IDEMPOTENCY_CONFLICT")
    expect(store).toHaveLength(1)
    // Legacy rows without a hash are never trusted as equal-payload replays.
    ;(store[0] as any).client_payload_hash = null
    await expect(
      svc.createContact(
        "daorg_1",
        { display_name: "Orijinal", client_mutation_id: "mut-x" },
        adapter,
        { transactionManager: txManager } as any
      )
    ).rejects.toThrow("REHBER_IDEMPOTENCY_CONFLICT")

    // REH-045: a REVOKED caller (L-point adapter rejects) can never replay
    // the prior record; the idempotent return is gated by fresh auth.
    const revokedAdapter = jest.fn(async () => {
      throw new Error("REHBER_ACCESS_DENIED")
    })
    await expect(
      svc.createContact(
        "daorg_1",
        { display_name: "Orijinal", client_mutation_id: "mut-x" },
        revokedAdapter,
        { transactionManager: txManager } as any
      )
    ).rejects.toThrow("REHBER_ACCESS_DENIED")
  })

  it("REH-044: linkPersonToContact re-verifies active membership at L point and writes audit/outbox", async () => {
    const { svc, txManager, store, audits, outboxes } = makeService()
    const adapter = jest.fn(async () => ({
      organizationId: "daorg_1",
      personId: "daprs_owner",
      actorType: "user" as const,
      actorId: "usr_owner",
      role: "owner" as const,
    }))
    const card = await svc.createContact(
      "daorg_1",
      { display_name: "Bağlantısız Kart", contact_type: "employee" },
      adapter,
      { transactionManager: txManager } as any
    )
    // Wire the L-point membership check: active member in THIS org.
    ;(txManager.execute as jest.Mock).mockImplementation(async (sql: string, params?: any[]) => {
      if (sql.includes("da_organization_membership")) {
        return params?.[1] === "daprs_target"
          ? [{ id: "daomem_target", person_id: "daprs_target" }]
          : []
      }
      return []
    })
    const linked = await svc.linkPersonToContact(
      "daorg_1",
      card.id,
      { person_id: "daprs_target", linked_membership_id: "daomem_target" },
      adapter,
      { transactionManager: txManager } as any
    )
    expect(linked.person_id).toBe("daprs_target")
    expect(linked.linked_membership_id).toBe("daomem_target")
    expect(audits[audits.length - 1].action).toBe("contact.person_linked")
    expect(outboxes[outboxes.length - 1].status).toBe("pending")

    // Non-member Person: rejected, no write.
    const card2 = await svc.createContact(
      "daorg_1",
      { display_name: "İkinci Kart", contact_type: "customer" },
      adapter,
      { transactionManager: txManager } as any
    )
    await expect(
      svc.linkPersonToContact(
        "daorg_1",
        card2.id,
        { person_id: "daprs_stranger" },
        adapter,
        { transactionManager: txManager } as any
      )
    ).rejects.toThrow("REHBER_PERSON_NOT_ACTIVE_MEMBER")
    expect(store.find((r: any) => r.id === card2.id).person_id).toBeFalsy()

    // Unlink clears the binding but keeps the card.
    const unlinked = await svc.unlinkPersonFromContact(
      "daorg_1",
      card.id,
      adapter,
      { transactionManager: txManager } as any
    )
    expect(unlinked.person_id).toBeFalsy()
    expect(audits[audits.length - 1].action).toBe("contact.person_unlinked")
  })

  it("merges a source card into canonical and unmerges it back", async () => {
    const { svc, txManager, store, relationships, channels, merges } = makeService()
    const adapter = jest.fn(async () => ({
      organizationId: "daorg_1",
      personId: "daprs_owner",
      actorType: "user" as const,
      actorId: "usr_owner",
      role: "owner" as const,
    }))
    const canonical = await svc.createContact(
      "daorg_1",
      { display_name: "Kanonik Kart", contact_type: "customer" },
      adapter,
      { transactionManager: txManager } as any
    )
    const source = await svc.createContact(
      "daorg_1",
      {
        display_name: "Kanonik Kart",
        contact_type: "customer",
        relationships: [{ relationship_type: "supplier" }],
        channels: [{ channel_kind: "email", purpose: "general", value: "eski@firma.tr" }],
      },
      adapter,
      { transactionManager: txManager } as any
    )

    const merged = await svc.mergeContacts(
      "daorg_1",
      canonical.id,
      source.id,
      { reason: "Aynı kişi, mükerrer kayıt", preserved_fields: {} },
      adapter,
      { transactionManager: txManager } as any
    )
    expect(merged.merge.id).toBeTruthy()
    expect(store.find((r: any) => r.id === source.id).status).toBe("archived")
    expect(relationships.filter((r: any) => r.contact_id === canonical.id)).toHaveLength(1)
    expect(channels.filter((c: any) => c.contact_id === canonical.id)).toHaveLength(1)
    expect(merges).toHaveLength(1)

    const unmerged = await svc.unmergeContacts(
      "daorg_1",
      merged.merge.id,
      adapter,
      { transactionManager: txManager } as any
    )
    expect(unmerged.merge.unmerged_at).toBeTruthy()
    expect(store.find((r: any) => r.id === source.id).status).toBe("active")
    expect(relationships.filter((r: any) => r.contact_id === source.id)).toHaveLength(1)
    expect(channels.filter((c: any) => c.contact_id === source.id)).toHaveLength(1)
    expect(relationships.filter((r: any) => r.contact_id === canonical.id)).toHaveLength(0)
  })

  it("REH-047: merge snapshots canonical fields and unmerge reverts them exactly; person link never merges", async () => {
    const { svc, txManager, store, merges } = makeService()
    const adapter = jest.fn(async () => ({
      organizationId: "daorg_1",
      personId: "daprs_owner",
      actorType: "user" as const,
      actorId: "usr_owner",
      role: "owner" as const,
    }))
    const canonical = await svc.createContact(
      "daorg_1",
      { display_name: "Kanonik", contact_type: "customer", business_email: "kanonik@firma.tr" },
      adapter,
      { transactionManager: txManager } as any
    )
    const source = await svc.createContact(
      "daorg_1",
      { display_name: "Kaynak", contact_type: "customer", person_id: "daprs_src" },
      adapter,
      { transactionManager: txManager } as any
    )
    const merged = await svc.mergeContacts(
      "daorg_1",
      canonical.id,
      source.id,
      { reason: "tekrar", preserved_fields: { business_email: "ortak@firma.tr" } },
      adapter,
      { transactionManager: txManager } as any
    )
    expect(store.find((r: any) => r.id === canonical.id).business_email).toBe("ortak@firma.tr")
    expect(merged.merge.canonical_before.fields.business_email).toBe("kanonik@firma.tr")
    // Person binding is never merged into the canonical card.
    expect(store.find((r: any) => r.id === canonical.id).person_id).toBeFalsy()

    await svc.unmergeContacts("daorg_1", merged.merge.id, adapter, { transactionManager: txManager } as any)
    expect(store.find((r: any) => r.id === canonical.id).business_email).toBe("kanonik@firma.tr")
    expect(merges).toHaveLength(1)
  })

  it("REH-047: post-merge canonical edit blocks unmerge (409 conflict) until explicit keep_canonical resolution", async () => {
    const { svc, txManager, store } = makeService()
    const adapter = jest.fn(async () => ({
      organizationId: "daorg_1",
      personId: "daprs_owner",
      actorType: "user" as const,
      actorId: "usr_owner",
      role: "owner" as const,
    }))
    const canonical = await svc.createContact(
      "daorg_1",
      { display_name: "Kanonik", contact_type: "customer", business_email: "a@firma.tr" },
      adapter,
      { transactionManager: txManager } as any
    )
    const source = await svc.createContact(
      "daorg_1",
      { display_name: "Kaynak", contact_type: "customer" },
      adapter,
      { transactionManager: txManager } as any
    )
    const merged = await svc.mergeContacts(
      "daorg_1",
      canonical.id,
      source.id,
      { preserved_fields: { business_email: "b@firma.tr" } },
      adapter,
      { transactionManager: txManager } as any
    )
    // User edits canonical after merge: silent revert would destroy data.
    store.find((r: any) => r.id === canonical.id).business_email = "c@firma.tr"
    await expect(
      svc.unmergeContacts("daorg_1", merged.merge.id, adapter, { transactionManager: txManager } as any)
    ).rejects.toThrow("REHBER_UNMERGE_CONFLICT")
    expect(store.find((r: any) => r.id === canonical.id).business_email).toBe("c@firma.tr")
    expect(store.find((r: any) => r.id === source.id).status).toBe("archived")

    const resolved = await svc.unmergeContacts(
      "daorg_1",
      merged.merge.id,
      adapter,
      { transactionManager: txManager } as any,
      { conflict_resolution: "keep_canonical" }
    )
    expect(resolved.merge.unmerged_at).toBeTruthy()
    expect(store.find((r: any) => r.id === canonical.id).business_email).toBe("c@firma.tr")
    expect(store.find((r: any) => r.id === source.id).status).toBe("active")
  })

  it("REH-047: missing moved provenance fails closed, double merge is idempotent, archived source merge is controlled", async () => {
    const { svc, txManager, store, channels, merges, audits } = makeService()
    const adapter = jest.fn(async () => ({
      organizationId: "daorg_1",
      personId: "daprs_owner",
      actorType: "user" as const,
      actorId: "usr_owner",
      role: "owner" as const,
    }))
    const canonical = await svc.createContact(
      "daorg_1",
      { display_name: "Kanonik", contact_type: "customer" },
      adapter,
      { transactionManager: txManager } as any
    )
    const source = await svc.createContact(
      "daorg_1",
      {
        display_name: "Kaynak",
        contact_type: "customer",
        channels: [{ channel_kind: "phone", purpose: "general", value: "0212 000 00 00", is_default: true }],
      },
      adapter,
      { transactionManager: txManager } as any
    )
    const merged = await svc.mergeContacts(
      "daorg_1",
      canonical.id,
      source.id,
      { preserved_fields: {} },
      adapter,
      { transactionManager: txManager } as any
    )
    const auditCount = audits.length
    // Repeat same merge: idempotent, no second merge row or audit.
    const repeated = await svc.mergeContacts(
      "daorg_1",
      canonical.id,
      source.id,
      { preserved_fields: {} },
      adapter,
      { transactionManager: txManager } as any
    )
    expect(repeated.merge.id).toBe(merged.merge.id)
    expect(merges).toHaveLength(1)
    expect(audits).toHaveLength(auditCount)

    // Denetci B: repeat with DIFFERENT preserved_fields is a 409 conflict,
    // never a silent replay of the old provenance.
    await expect(
      svc.mergeContacts(
        "daorg_1",
        canonical.id,
        source.id,
        { preserved_fields: { business_email: "farkli@firma.tr" } },
        adapter,
        { transactionManager: txManager } as any
      )
    ).rejects.toThrow("REHBER_MERGE_ALREADY_EXISTS")
    expect(merges).toHaveLength(1)

    // Simulate lost provenance row on canonical: unmerge must fail, not skip.
    const movedId = merged.merge.moved_channel_ids[0]
    const idx = channels.findIndex((c: any) => c.id === movedId)
    channels.splice(idx, 1)
    await expect(
      svc.unmergeContacts("daorg_1", merged.merge.id, adapter, { transactionManager: txManager } as any)
    ).rejects.toThrow("REHBER_UNMERGE_PROVENANCE_MISSING")

    // Archived card cannot be merged as source.
    const archived = await svc.createContact(
      "daorg_1",
      { display_name: "Arşivli Kaynak", contact_type: "customer" },
      adapter,
      { transactionManager: txManager } as any
    )
    await svc.archiveContact("daorg_1", archived.id, adapter, { transactionManager: txManager } as any)
    await expect(
      svc.mergeContacts(
        "daorg_1",
        canonical.id,
        archived.id,
        { preserved_fields: {} },
        adapter,
        { transactionManager: txManager } as any
      )
    ).rejects.toThrow("REHBER_MERGE_INVALID_STATE")
    expect(store.find((r: any) => r.id === archived.id).status).toBe("archived")
  })

  it("lists duplicate candidates within the same organization only", async () => {
    const { svc, txManager } = makeService()
    const adapter = jest.fn(async () => ({
      organizationId: "daorg_1",
      personId: "daprs_owner",
      actorType: "user" as const,
      actorId: "usr_owner",
      role: "owner" as const,
    }))
    await svc.createContact(
      "daorg_1",
      { display_name: "Aynı Kişi", business_email: "ayni@firma.tr" },
      adapter,
      { transactionManager: txManager } as any
    )
    await svc.createContact(
      "daorg_1",
      { display_name: "Aynı Kişi", business_email: "ayni@firma.tr" },
      adapter,
      { transactionManager: txManager } as any
    )
    const otherAdapter = jest.fn(async () => ({
      organizationId: "daorg_2",
      personId: "daprs_owner2",
      actorType: "user" as const,
      actorId: "usr_owner2",
      role: "owner" as const,
    }))
    await svc.createContact(
      "daorg_2",
      { display_name: "Aynı Kişi", business_email: "ayni@firma.tr" },
      otherAdapter,
      { transactionManager: txManager } as any
    )
    const groups = await svc.listDuplicateCandidates("daorg_1", {} as any)
    expect(groups).toHaveLength(1)
    expect(groups[0]).toHaveLength(2)
    expect(groups[0].every((r: any) => r.organization_id === "daorg_1")).toBe(true)
  })

  it("refuses plain mutationActor contexts without an adapter function (INT-05 seam closure, #761)", async () => {
    const { svc, txManager, store, audits, outboxes } = makeService()
    const forged = {
      organizationId: "daorg_1",
      personId: "daprs_forged",
      actorType: "user" as const,
      actorId: "usr_forged",
      role: "owner" as const,
    }
    await expect(
      svc.createContact(
        "daorg_1",
        { display_name: "Sahte", contact_type: "customer" },
        undefined,
        { transactionManager: txManager, mutationActor: forged } as any
      )
    ).rejects.toThrow("REHBER_AUTHORIZATION_ADAPTER_NOT_IMPLEMENTED")
    expect(store).toHaveLength(0)
    expect(audits).toHaveLength(0)
    expect(outboxes).toHaveLength(0)
  })

  it("resolves the raw Rehber page executor through each supported Medusa connection seam", async () => {
    const txExecute = jest.fn(async () => [{ id: "tx" }])
    expect(await resolveRehberPageExecutor_({ transactionManager: { execute: txExecute } }, undefined, undefined).execute("select 1", [])).toEqual([{ id: "tx" }])
    expect(txExecute).toHaveBeenCalledWith("select 1", [])

    const raw = jest.fn(async () => ({ rows: [{ id: "raw" }] }))
    expect(await resolveRehberPageExecutor_({}, { raw }, undefined).execute("select 2", [])).toEqual([{ id: "raw" }])
    expect(raw).toHaveBeenCalledWith("select 2", [])

    // The real Organization contacts route supplies its request-scoped PG
    // connection explicitly when the generated module service has no local
    // __pg_connection__/baseRepository executor to fall back to.
    const requestRaw = jest.fn(async () => ({ rows: [{ id: "request-scope" }] }))
    // listContactsPage forwards its request-scoped connection through the
    // helper's module-connection seam when its generated service has no local
    // PostgreSQL connection.
    expect(await resolveRehberPageExecutor_(
      {}, { raw: requestRaw }, undefined
    ).execute("select 2-request", [])).toEqual([{ id: "request-scope" }])
    expect(requestRaw).toHaveBeenCalledWith("select 2-request", [])

    // Some supported connection adapters return a row array directly instead
    // of wrapping it in { rows }. Cover the fallback side of rows ?? result.
    const rawDirect = jest.fn(async () => [{ id: "raw-direct" }])
    expect(await resolveRehberPageExecutor_({}, { raw: rawDirect }, undefined).execute("select 2b", [])).toEqual([{ id: "raw-direct" }])

    const entityExecute = jest.fn(async () => [{ id: "entity" }])
    const entityConn = { execute: entityExecute }
    expect(await resolveRehberPageExecutor_({}, undefined, { __em__: { getConnection: () => entityConn } }).execute("select 3", [])).toEqual([{ id: "entity" }])

    const repositoryExecute = jest.fn(async () => [{ id: "repository" }])
    expect(await resolveRehberPageExecutor_({}, undefined, { getConnection: () => ({ execute: repositoryExecute }) }).execute("select 4", [])).toEqual([{ id: "repository" }])

    await expect(resolveRehberPageExecutor_({}, undefined, {}).execute("select 5", [])).rejects.toThrow("REHBER_CURSOR_PG_UNAVAILABLE")
  })

  it("REH-049 preserves PostgreSQL microseconds when decoding an opaque cursor", () => {
    const timestamp = "2026-12-25T12:00:00.123456Z"
    const cursor = encodeRehberCursor({ t: timestamp, id: "dacnt_micro_01" })
    expect(decodeRehberCursor(cursor)).toEqual({ t: timestamp, id: "dacnt_micro_01" })
  })

  it("REH-049: keyset pagination walks pages without overlap, clamps limit, rejects bad cursor", async () => {
    const { svc, txManager, store } = makeService()
    const adapter = async () => ({
      organizationId: "daorg_1",
      personId: "daprs_owner",
      actorType: "user" as const,
      actorId: "usr_owner",
      role: "owner" as const,
    })
    const ids: string[] = []
    for (let i = 0; i < 5; i++) {
      const c = await svc.createContact(
        "daorg_1",
        { display_name: `Kart ${i}`, contact_type: "customer" },
        adapter as any,
        { transactionManager: txManager } as any
      )
      ids.push(c.id)
      store.find((r: any) => r.id === c.id).created_at = new Date(Date.UTC(2026, 0, i + 1))
    }
    // Foreign-org card must never leak into any page.
    const foreign = await svc.createContact(
      "daorg_2",
      { display_name: "Yabancı Kart", contact_type: "customer" },
      (async () => ({ organizationId: "daorg_2", personId: "daprs_o2", actorType: "user" as const, actorId: "usr_o2", role: "owner" as const })) as any,
      { transactionManager: txManager } as any
    )
    store.find((r: any) => r.id === foreign.id).created_at = new Date(Date.UTC(2026, 0, 3))

    const seen: string[] = []
    let cursor: string | null = null
    let pageCount = 0
    for (;;) {
      const page = await svc.listContactsPage("daorg_1", { limit: 2, cursor }, {} as any)
      pageCount++
      seen.push(...page.contacts.map((c: any) => c.id))
      if (!page.has_more) {
        expect(page.next_cursor).toBeNull()
        break
      }
      expect(page.next_cursor).toBeTruthy()
      cursor = page.next_cursor
      if (pageCount > 10) throw new Error("pagination did not terminate")
    }
    expect(pageCount).toBe(3)
    expect(seen).toEqual(ids)
    expect(seen).not.toContain(foreign.id)
    const firstPageSql = (svc.rehberPageExecute_ as jest.Mock).mock.calls[0][0]
    expect(firstPageSql).toContain('WHERE c."organization_id" = ?')
    expect(firstPageSql).toContain('HH24:MI:SS.US')

    // Multiple committed rows inside one millisecond must remain reachable.
    const microIds = ["dacnt_micro_a", "dacnt_micro_b", "dacnt_micro_c"]
    const microTimes = [
      "2026-12-25T12:00:00.123456Z",
      "2026-12-25T12:00:00.123789Z",
      "2026-12-25T12:00:00.124000Z",
    ]
    microIds.forEach((id, index) => store.push({
      id, organization_id: "daorg_1", display_name: "Mikrosaniye Fixture " + index,
      contact_type: "customer", status: "active", deleted_at: null, created_at: microTimes[index],
    }))
    const microSeen: string[] = []
    let microCursor: string | null = null
    for (let pageNo = 0; pageNo < 5; pageNo++) {
      const page = await svc.listContactsPage("daorg_1", { limit: 1, q: "mikrosaniye fixture", cursor: microCursor }, {} as any)
      microSeen.push(...page.contacts.map((row: any) => row.id))
      if (!page.has_more) {
        microCursor = null
        break
      }
      microCursor = page.next_cursor
    }
    expect(microSeen).toEqual(microIds)
    expect(microCursor).toBeNull()

    // Restore the valid query adapter after testing a malformed database row.
    const validPageExecutor = svc.rehberPageExecute_
    svc.rehberPageExecute_ = async () => [
      { id: "dacnt_bad_cursor_1" },
      { id: "dacnt_bad_cursor_2" },
    ]
    await expect(svc.listContactsPage("daorg_1", { limit: 1 }, {} as any)).rejects.toThrow("REHBER_CURSOR_ROW_INVALID")
    svc.rehberPageExecute_ = validPageExecutor

    const clamped = await svc.listContactsPage("daorg_1", { limit: 500 }, {} as any)
    expect(clamped.limit).toBe(100)
    await expect(svc.listContactsPage("daorg_1", { cursor: "not-a-cursor!!" }, {} as any)).rejects.toThrow(
      "REHBER_CURSOR_INVALID"
    )
  })

  it("REH-049 forwards optional contact type and lifecycle status into the canonical model lookup", async () => {
    const { svc } = makeService()
    const row = {
      id: "dacnt_filtered_page",
      _cursor_created_at: "2026-12-25T12:00:00.123456Z",
    }
    const contact = {
      id: "dacnt_filtered_page",
      organization_id: "daorg_1",
      display_name: "Filtered Contact",
      contact_type: "customer",
      status: "active",
      deleted_at: null,
    }
    const modelLookup = jest.fn(async () => [contact])
    svc.rehberPageExecute_ = jest.fn(async (query: string) => {
      expect(query).toContain('c."contact_type" = ?::text')
      expect(query).toContain('c."status" = ?::text')
      return [row]
    })
    svc.listOrgContacts = modelLookup
    // Include one ordinary relationship before an ended employee relation.
    // This exercises both outcomes of the employee/ends_at predicate.
    svc.listOrgContactRelationships = jest.fn(async () => [
      { contact_id: "dacnt_filtered_page", relationship_type: "customer", ends_at: null },
      { contact_id: "dacnt_filtered_page", relationship_type: "employee", ends_at: new Date("2026-12-01T00:00:00.000Z") },
    ])

    // Omitting Medusa context intentionally exercises the real default
    // parameter path (and keeps the generated-service adapter optional).
    const page = await svc.listContactsPage(
      "daorg_1",
      { limit: 10, contact_type: "customer", status: "active" }
    )
    expect(page.contacts.map((item: any) => item.id)).toEqual(["dacnt_filtered_page"])
    expect(page.contacts[0].active_relationship_types).toEqual(["customer"])
    expect(page.contacts[0].employee_relationship_ended).toBe(true)
    expect(modelLookup).toHaveBeenCalledWith(
      expect.objectContaining({
        organization_id: "daorg_1",
        deleted_at: null,
        id: { $in: ["dacnt_filtered_page"] },
        contact_type: "customer",
        status: "active",
      }),
      { take: 1 },
      {}
    )
  })

  it("REH-049 normalizes each PostgreSQL row-result shape and empty model lookups", async () => {
    const { svc } = makeService()
    const cursorRow = {
      id: "dacnt_raw_page",
      _cursor_created_at: "2026-12-25T12:00:00.123456Z",
    }
    const contact = {
      id: "dacnt_raw_page",
      organization_id: "daorg_1",
      display_name: "Raw Pagination Contact",
      contact_type: "customer",
      status: "active",
      deleted_at: null,
      created_at: new Date("2026-12-25T12:00:00.123Z"),
    }

    // Exercise the three supported PG driver result envelopes:
    // { rows }, [[rows]], and a direct row array.
    const rowResults = [
      { rows: [cursorRow] },
      [[cursorRow]],
      [cursorRow],
    ]
    for (const result of rowResults) {
      svc.rehberPageExecute_ = async () => result
      svc.listOrgContacts = jest.fn(async () => [contact])
      const page = await svc.listContactsPage("daorg_1", { limit: 1 }, {} as any)
      expect(page.contacts.map((row: any) => row.id)).toEqual(["dacnt_raw_page"])
      expect(page.has_more).toBe(false)
    }

    // A non-array driver result must fail closed to an empty page, not throw.
    svc.rehberPageExecute_ = async () => null
    const emptySqlPage = await svc.listContactsPage("daorg_1", { limit: 1 }, {} as any)
    expect(emptySqlPage.contacts).toEqual([])
    expect(emptySqlPage.has_more).toBe(false)

    // A raw SQL key can exist while the generated model lookup returns no
    // row (e.g. concurrent archival). The response must not fabricate a card.
    svc.rehberPageExecute_ = async () => [cursorRow]
    svc.listOrgContacts = jest.fn(async () => undefined)
    const missingModelPage = await svc.listContactsPage("daorg_1", { limit: 1 }, {} as any)
    expect(missingModelPage.contacts).toEqual([])
    expect(missingModelPage.has_more).toBe(false)

    // Exercise MikroORM's nested [rows] result shape from generated CRUD.
    svc.listOrgContacts = jest.fn(async () => [[contact]])
    const nestedModelPage = await svc.listContactsPage("daorg_1", { limit: 1 }, {} as any)
    expect(nestedModelPage.contacts.map((row: any) => row.id)).toEqual(["dacnt_raw_page"])
  })

  it("S6a/A2-residual: upsertContactChannels rejects duplicate defaults", async () => {
    const { svc, txManager } = makeService()
    const adapter = async () => ({
      organizationId: "daorg_1",
      personId: "daprs_owner",
      actorType: "user" as const,
      actorId: "usr_owner",
      role: "owner" as const,
    })
    const card = await svc.createContact(
      "daorg_1",
      { display_name: "Kanal Test", contact_type: "customer" },
      adapter as any,
      { transactionManager: txManager } as any
    )
    await expect(
      svc.upsertContactChannels(
        "daorg_1",
        card.id,
        [
          { channel_kind: "email", purpose: "general", value: "a@firma.tr", is_default: true },
          { channel_kind: "email", purpose: "general", value: "b@firma.tr", is_default: true },
        ] as any,
        adapter as any,
        { transactionManager: txManager } as any
      )
    ).rejects.toThrow()
  })

  it("F5 (#770): restoreDeletedContact reverses a soft delete; live card is not-found", async () => {
    const { svc, txManager, store, audits } = makeService()
    const adapter = async () => ({
      organizationId: "daorg_1",
      personId: "daprs_owner",
      actorType: "user" as const,
      actorId: "usr_owner",
      role: "owner" as const,
    })
    const card = await svc.createContact(
      "daorg_1",
      { display_name: "Silinecek Kart", contact_type: "customer" },
      adapter as any,
      { transactionManager: txManager } as any
    )
    await svc.deleteContact("daorg_1", card.id, adapter as any, { transactionManager: txManager } as any)
    expect(store.find((r: any) => r.id === card.id).deleted_at).toBeTruthy()

    // A1: restore_deleted loads/clears via raw SQL on the tx manager
    // (generated list/update filter soft-deleted rows out on real PG16).
    ;(txManager.execute as jest.Mock).mockImplementation(async (sql: string, params?: any[]) => {
      if (sql.includes("SELECT * FROM da_org_contact")) {
        const row = store.find((r: any) => r.id === params?.[0])
        return row ? [{ ...row }] : []
      }
      if (sql.includes("UPDATE da_org_contact")) {
        const row = store.find((r: any) => r.id === params?.[1])
        if (row) {
          row.deleted_at = null
          row.status = "active"
        }
        return []
      }
      return []
    })

    const restored = await svc.restoreDeletedContact(
      "daorg_1",
      card.id,
      adapter as any,
      { transactionManager: txManager } as any
    )
    expect(restored.deleted_at).toBeFalsy()
    expect(restored.status).toBe("active")
    expect(audits[audits.length - 1].action).toBe("contact.restored")

    // Live card: explicit not-found (no existence leak, no write).
    await expect(
      svc.restoreDeletedContact("daorg_1", card.id, adapter as any, { transactionManager: txManager } as any)
    ).rejects.toThrow("REHBER_CONTACT_NOT_FOUND")
  })

  it("REH-049: org-scoped search matches name, channel value and relationship role; resolveActiveContact is single-card", async () => {
    const { svc, txManager, store } = makeService()
    const adapter = async () => ({
      organizationId: "daorg_1",
      personId: "daprs_owner",
      actorType: "user" as const,
      actorId: "usr_owner",
      role: "owner" as const,
    })
    const target = await svc.createContact(
      "daorg_1",
      {
        display_name: "Yedek Parça A.Ş.",
        contact_type: "supplier",
        relationships: [{ relationship_type: "supplier", role_label: "Fren Balata Tedarikçisi" }],
        channels: [{ channel_kind: "phone", purpose: "general", value: "+90 212 555 01 01" }],
      },
      adapter as any,
      { transactionManager: txManager } as any
    )
    const other = await svc.createContact(
      "daorg_1",
      { display_name: "Alakasız Kart", contact_type: "customer" },
      adapter as any,
      { transactionManager: txManager } as any
    )
    // Name (case-insensitive), channel digits, and relationship role searches.
    for (const q of ["parça", "555 01", "balata"]) {
      const page = await svc.listContactsPage("daorg_1", { q }, {} as any)
      expect(page.contacts.map((c: any) => c.id)).toEqual([target.id])
    }
    const none = await svc.listContactsPage("daorg_1", { q: "yok-boyle" }, {} as any)
    expect(none.contacts).toHaveLength(0)
    void other

    // Wildcard characters in q are literal text, never pattern wideners.
    const wildcard = await svc.listContactsPage("daorg_1", { q: "%" }, {} as any)
    expect(wildcard.contacts).toHaveLength(0)

    // Single-card resolver: active only, org-scoped.
    expect((await svc.resolveActiveContact("daorg_1", target.id, {} as any))?.id).toBe(target.id)
    expect(await svc.resolveActiveContact("daorg_2", target.id, {} as any)).toBeNull()
    await svc.archiveContact("daorg_1", target.id, adapter as any, { transactionManager: txManager } as any)
    expect(await svc.resolveActiveContact("daorg_1", target.id, {} as any)).toBeNull()
    expect(store.find((r: any) => r.id === target.id).status).toBe("archived")
  })
})
