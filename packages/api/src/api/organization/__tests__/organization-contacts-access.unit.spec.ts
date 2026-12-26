jest.mock("../../../infrastructure/http/security", () => ({
  access: jest.fn(),
  sessionToken: jest.fn(),
  enabled: jest.fn(() => true),
  csrf: jest.fn(),
}))

import { GET, POST } from "../contacts/route"
import { GET as GET_ONE, POST as POST_ONE, DELETE } from "../contacts/[id]/route"
import { access, sessionToken, enabled, csrf } from "../../../infrastructure/http/security"
import { DOGRUADRES_REHBER_MODULE } from "../../../modules/dogruadres-rehber"
import { RehberInputError } from "../../../modules/dogruadres-rehber/validation"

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

describe("/organization/contacts routes", () => {
  beforeEach(() => {
    jest.clearAllMocks()
    ;(enabled as jest.Mock).mockReturnValue(true)
    ;(csrf as jest.Mock).mockResolvedValue(true)
    ;(sessionToken as jest.Mock).mockReturnValue("tok_valid")
  })

  it("S6a/A2: relationships subresource POST is reachable (strict schema accepts discriminator)", async () => {
    const upsertContactRelationships = jest.fn(async () => [{}])
    const listContactRelationships = jest.fn(async () => [
      { id: "dacrel_1", relationship_type: "supplier", related_contact_id: null, role_label: null, starts_at: null, ends_at: null, notes: null },
    ])
    ;(access as jest.Mock).mockReturnValue({
      personalAuthorizedRehberDecision: jest.fn(async () => ({
        person_id: "daprs_owner",
        organization_id: "daorg_1",
        actor_type: "user",
        actor_id: "usr_owner",
        role: "owner",
      })),
    })
    const res = makeRes()
    await POST_ONE(
      {
        params: { id: "dacnt_1" },
        body: {
          organization_id: "daorg_1",
          subresource: "relationships",
          relationships: [{ relationship_type: "supplier", role_label: "Fren" }],
        },
        scope: {
          resolve: (k: string) =>
            k === DOGRUADRES_REHBER_MODULE ? { upsertContactRelationships, listContactRelationships } : null,
        },
      } as any,
      res
    )
    expect(res._status).toBe(200)
    expect(upsertContactRelationships).toHaveBeenCalledTimes(1)
  })

  it("denies cross-organization GET access (403)", async () => {
    ;(access as jest.Mock).mockReturnValue({
      personalAuthorizedRehberDecision: jest.fn(async () => null),
    })

    const res = makeRes()
    await GET(
      { query: { organization_id: "daorg_foreign" }, scope: { resolve: jest.fn() } } as any,
      res
    )
    expect(res._status).toBe(403)
  })

  it("denies ordinary member or legacy admin without audited grant (403)", async () => {
    for (const role of ["member", "admin"]) {
      ;(access as jest.Mock).mockReturnValue({
        personalAuthorizedRehberDecision: jest.fn(async (_t: any, org: string, action: string) => {
          expect(org).toBe("daorg_1")
          expect(action).toBe("contacts.read")
          void role
          return null
        }),
      })

      const res = makeRes()
      await GET(
        { query: { organization_id: "daorg_1" }, scope: { resolve: jest.fn() } } as any,
        res
      )
      expect(res._status).toBe(403)
    }
  })

  it("lists contacts for authorized organization member", async () => {
    ;(access as jest.Mock).mockReturnValue({
      personalAuthorizedRehberDecision: jest.fn(async () => ({
        person_id: "daprs_1",
        organization_id: "daorg_1",
        actor_type: "user",
        actor_id: "usr_1",
        role: "owner",
      })),
    })

    const listLiveContacts = jest.fn(async () => [
      {
        id: "dacnt_1",
        organization_id: "daorg_1",
        person_id: null,
        linked_membership_id: null,
        contact_type: "supplier",
        display_name: "Yedek Parça A.Ş.",
        business_email: "satis@yedek.tr",
        business_phone: null,
        tax_office: null,
        tax_number: null,
        notes: null,
        status: "active",
        departed_at: null,
        created_at: "2026-12-02T10:00:00Z",
        updated_at: "2026-12-02T10:00:00Z",
      },
    ])

    const pgConnection = { raw: jest.fn(async () => ({ rows: [] })) }
    const listContactsPage = jest.fn(async () => ({
      contacts: await listLiveContacts(), has_more: false, next_cursor: null, limit: 50,
    }))
    const res = makeRes()
    await GET(
      {
        query: { organization_id: "daorg_1" },
        scope: {
          resolve: (k: string) => k === DOGRUADRES_REHBER_MODULE
            ? { listContactsPage }
            : k === "__pg_connection__" ? pgConnection : null,
        },
      } as any,
      res
    )

    expect(res._status).toBe(200)
    expect(listContactsPage).toHaveBeenCalledWith(
      "daorg_1",
      expect.objectContaining({ limit: undefined, cursor: null, q: null }),
      { rehberPageConnection: pgConnection },
    )
    expect(res._body.contacts).toHaveLength(1)
    expect(res._body.contacts[0].display_name).toBe("Yedek Parça A.Ş.")
  })

  it("returns 503 for both Rehber keyset database failure modes instead of an empty page", async () => {
    for (const errorCode of ["REHBER_CURSOR_PG_UNAVAILABLE", "REHBER_CURSOR_ROW_INVALID"]) {
      ;(access as jest.Mock).mockReturnValue({
        personalAuthorizedRehberDecision: jest.fn(async () => ({
          person_id: "daprs_1",
          organization_id: "daorg_1",
          actor_type: "user",
          actor_id: "usr_1",
          role: "owner",
        })),
      })
      const res = makeRes()
      await GET(
        {
          query: { organization_id: "daorg_1", limit: "50" },
          scope: {
            resolve: (key: string) => {
              if (key === DOGRUADRES_REHBER_MODULE) {
                return { listContactsPage: async () => { throw new Error(errorCode) } }
              }
              // Exercise both the unavailable service-container seam (the
              // request-scope resolver throws) and the valid-but-absent
              // connection case without bypassing the fail-closed 503.
              if (errorCode === "REHBER_CURSOR_PG_UNAVAILABLE" && key === "__pg_connection__") {
                throw new Error("PG connection is not registered in this route test")
              }
              return null
            },
          },
        } as any,
        res
      )
      expect(res._status).toBe(503)
      expect(res._body.message).toContain("pagination")
    }
  })

  it("REH-042: non-protected-owner contacts.read never receives canonical Person fields", async () => {
    const personalPersonDisplayFields = jest.fn(async () => [
      { id: "daprs_emp", display_name: "Gizli İsim", mobile_phone: "+905551234567" },
    ])
    ;(access as jest.Mock).mockReturnValue({
      personalAuthorizedRehberDecision: jest.fn(async () => ({
        person_id: "daprs_member",
        organization_id: "daorg_1",
        actor_type: "user",
        actor_id: "usr_member",
        role: "member",
        is_protected_owner: false,
      })),
      personalPersonDisplayFields,
    })
    const listLiveContacts = jest.fn(async () => [
      {
        id: "dacnt_linked",
        organization_id: "daorg_1",
        person_id: "daprs_emp",
        linked_membership_id: "daomem_emp",
        contact_type: "employee",
        display_name: "Şirket Kart Adı",
        business_email: null,
        business_phone: null,
        tax_office: null,
        tax_number: null,
        notes: null,
        status: "active",
        departed_at: null,
        created_at: "2026-12-02T10:00:00Z",
        updated_at: "2026-12-02T10:00:00Z",
      },
    ])
    const res = makeRes()
    await GET(
      {
        query: { organization_id: "daorg_1" },
        scope: { resolve: (k: string) => (k === DOGRUADRES_REHBER_MODULE ? { listContactsPage: async () => ({ contacts: await listLiveContacts(), has_more: false, next_cursor: null, limit: 50 }) } : null) },
      } as any,
      res
    )
    expect(res._status).toBe(200)
    expect(res._body.contacts[0].canonical_display_name).toBeNull()
    expect(res._body.contacts[0].canonical_mobile_phone).toBeNull()
    expect(personalPersonDisplayFields).not.toHaveBeenCalled()
  })

  it("REH-042: protected owner receives canonical Person fields", async () => {
    const personalPersonDisplayFields = jest.fn(async () => [
      { id: "daprs_emp", display_name: "Gizli İsim", mobile_phone: "+905551234567" },
    ])
    ;(access as jest.Mock).mockReturnValue({
      personalAuthorizedRehberDecision: jest.fn(async () => ({
        person_id: "daprs_owner",
        organization_id: "daorg_1",
        actor_type: "user",
        actor_id: "usr_owner",
        role: "owner",
        is_protected_owner: true,
      })),
      personalPersonDisplayFields,
    })
    const listLiveContacts = jest.fn(async () => [
      {
        id: "dacnt_linked",
        organization_id: "daorg_1",
        person_id: "daprs_emp",
        linked_membership_id: "daomem_emp",
        contact_type: "employee",
        display_name: "Şirket Kart Adı",
        business_email: null,
        business_phone: null,
        tax_office: null,
        tax_number: null,
        notes: null,
        status: "active",
        departed_at: null,
        created_at: "2026-12-02T10:00:00Z",
        updated_at: "2026-12-02T10:00:00Z",
      },
    ])
    const res = makeRes()
    await GET(
      {
        query: { organization_id: "daorg_1" },
        scope: { resolve: (k: string) => (k === DOGRUADRES_REHBER_MODULE ? { listContactsPage: async () => ({ contacts: await listLiveContacts(), has_more: false, next_cursor: null, limit: 50 }) } : null) },
      } as any,
      res
    )
    expect(res._status).toBe(200)
    expect(res._body.contacts[0].canonical_display_name).toBe("Gizli İsim")
    expect(res._body.contacts[0].canonical_mobile_phone).toBe("+905551234567")
  })

  it("denies linking a person_id who is not an active member of the organization", async () => {
    ;(access as jest.Mock).mockReturnValue({
      personalMemberships: jest.fn(async () => [
        { id: "daom_1", person_id: "daprs_other", status: "active" },
      ]),
      personalAuthorizedRehberDecision: jest.fn(async () => ({
        person_id: "daprs_owner",
        organization_id: "daorg_1",
        actor_type: "user",
        actor_id: "usr_owner",
        role: "owner",
      })),
    })

    const res = makeRes()
    await POST(
      {
        body: {
          organization_id: "daorg_1",
          display_name: "Yabancı Kişi",
          person_id: "daprs_foreign",
        },
        scope: { resolve: jest.fn() },
      } as any,
      res
    )
    expect(res._status).toBe(403)
  })

  it("returns 409 when same person_id is already linked in the organization", async () => {
    ;(access as jest.Mock).mockReturnValue({
      personalMemberships: jest.fn(async () => [
        { id: "daom_1", person_id: "daprs_emp1", status: "active" },
      ]),
      personalAuthorizedRehberDecision: jest.fn(async () => ({
        person_id: "daprs_owner",
        organization_id: "daorg_1",
        actor_type: "user",
        actor_id: "usr_owner",
        role: "owner",
      })),
    })

    const createContact = jest.fn(async () => {
      throw new Error("REHBER_PERSON_ALREADY_LINKED")
    })

    const res = makeRes()
    await POST(
      {
        body: {
          organization_id: "daorg_1",
          display_name: "Çalışan 1",
          contact_type: "employee",
          person_id: "daprs_emp1",
        },
        scope: { resolve: () => ({ createContact }) },
      } as any,
      res
    )
    expect(res._status).toBe(409)
  })

  it("handles GET_ONE, POST_ONE (depart), and DELETE cleanly", async () => {
    ;(access as jest.Mock).mockReturnValue({
      personalAuthorizedRehberDecision: jest.fn(async () => ({
        person_id: "daprs_owner",
        organization_id: "daorg_1",
        actor_type: "user",
        actor_id: "usr_owner",
        role: "owner",
      })),
    })

    const svc = {
      getLiveContact: jest.fn(async () => null),
      markContactDeparted: jest.fn(async () => ({
        id: "dacnt_1",
        organization_id: "daorg_1",
        contact_type: "employee",
        display_name: "Eski Çalışan",
        status: "active",
        departed_at: "2026-12-02T12:00:00Z",
      })),
      deleteContact: jest.fn(async () => ({ id: "dacnt_1" })),
      updateContact: jest.fn(async () => {
        throw new RehberInputError("Geçersiz")
      }),
    }

    const r404 = makeRes()
    await GET_ONE(
      { params: { id: "dacnt_1" }, query: { organization_id: "daorg_1" }, scope: { resolve: () => svc } } as any,
      r404
    )
    expect(r404._status).toBe(404)

    const rDepart = makeRes()
    await POST_ONE(
      {
        params: { id: "dacnt_1" },
        body: { organization_id: "daorg_1", action: "depart" },
        scope: { resolve: () => svc },
      } as any,
      rDepart
    )
    expect(rDepart._status).toBe(200)
    expect(rDepart._body.contact.departed_at).toBe("2026-12-02T12:00:00Z")

    const rDel = makeRes()
    await DELETE(
      { params: { id: "dacnt_1" }, query: { organization_id: "daorg_1" }, scope: { resolve: () => svc } } as any,
      rDel
    )
    expect(rDel._status).toBe(200)
    expect(rDel._body.deleted).toBe(true)
  })

  it("rejects linked_membership_id without person_id (400)", async () => {
    ;(access as jest.Mock).mockReturnValue({
      personalMemberships: jest.fn(async () => []),
      personalAuthorizedRehberDecision: jest.fn(async () => ({
        person_id: "daprs_owner",
        organization_id: "daorg_1",
        actor_type: "user",
        actor_id: "usr_owner",
        role: "owner",
      })),
    })

    const res = makeRes()
    await POST(
      {
        body: {
          organization_id: "daorg_1",
          display_name: "Sahte Bağ",
          linked_membership_id: "daomem_fabricated",
        },
        scope: { resolve: jest.fn() },
      } as any,
      res
    )
    expect(res._status).toBe(400)
  })

  it("denies create when member lacks the granular contacts.create grant (403)", async () => {
    ;(access as jest.Mock).mockReturnValue({
      personalMemberships: jest.fn(async () => []),
      personalAuthorizedRehberDecision: jest.fn(async (_t: any, _org: string, action: string) =>
        action === "contacts.update"
          ? {
              person_id: "daprs_member",
              organization_id: "daorg_1",
              actor_type: "user",
              actor_id: "usr_member",
              role: "member",
            }
          : null
      ),
    })
    const createContact = jest.fn(async (orgId: string, _payload: any, adapter: any) => {
      await adapter("create", orgId)
      return { id: "dacnt_1" }
    })
    const res = makeRes()
    await POST(
      {
        body: { organization_id: "daorg_1", display_name: "Granüler Deneme" },
        headers: {},
        scope: { resolve: jest.fn(() => ({ createContact })) },
      } as any,
      res
    )
    expect(res._status).toBe(403)
  })
})
