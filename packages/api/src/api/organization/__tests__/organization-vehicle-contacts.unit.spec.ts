/* eslint-disable @typescript-eslint/no-explicit-any */
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { GET, POST, DELETE } from "../vehicles/contacts/route"
import { access, csrf, enabled, sessionToken } from "../../../infrastructure/http/security"
import { DOGRUADRES_VEHICLE_MODULE } from "../../../modules/dogruadres-vehicle"
import { DOGRUADRES_REHBER_MODULE } from "../../../modules/dogruadres-rehber"

jest.mock("../../../infrastructure/http/security", () => ({
  access: jest.fn(),
  csrf: jest.fn(),
  enabled: jest.fn(),
  sessionToken: jest.fn(),
}))

function makeRes() {
  const res: any = {}
  for (const m of ["setHeader", "status", "json"]) {
    res[m] = jest.fn().mockReturnValue(res)
  }
  return res
}

describe("Organization Vehicle-Rehber Contact Linking (#591, #633)", () => {
  beforeEach(() => {
    jest.resetAllMocks()
    ;(enabled as jest.Mock).mockReturnValue(true)
    ;(csrf as jest.Mock).mockResolvedValue(true)
    ;(sessionToken as jest.Mock).mockReturnValue("tok_valid")
  })

  it("allows /organization/vehicles/contacts GET/POST/DELETE on frontdoor", () => {
    const src = readFileSync(join(__dirname, "../../../../scripts/personal-frontdoor.mjs"), "utf8")
    expect(src).toContain("'/organization/vehicles/contacts':['GET','POST','DELETE']")
  })

  it("links an active same-org Rehber contact to a vehicle and hydrates GET", async () => {
    const linkContactToVehicle = jest.fn().mockImplementation(async (...args: any[]) => {
      await args[5]("update", "daorg_1")
      return {
        id: "davcl_1",
        organization_id: "daorg_1",
        vehicle_id: "daveh_1",
        contact_id: "dacnt_1",
        role_label: "driver",
        unlinked_at: null,
      }
    })
    const listVehicleContactLinks = jest.fn().mockResolvedValue([
      {
        id: "davcl_1",
        vehicle_id: "daveh_1",
        contact_id: "dacnt_1",
        role_label: "driver",
        notes: null,
        unlinked_at: null,
        created_at: "2026-12-04T00:00:00.000Z",
      },
    ])
    const getLiveVehicle = jest.fn().mockResolvedValue({ id: "daveh_1", organization_id: "daorg_1" })
    const listOrgContacts = jest.fn().mockResolvedValue([
      {
        id: "dacnt_1",
        organization_id: "daorg_1",
        display_name: "Ahmet Yılmaz",
        contact_type: "employee",
        business_email: "ahmet@firma.invalid",
        business_phone: "+905551112233",
        status: "active",
      },
    ])
    ;(access as jest.Mock).mockReturnValue({
      personalAuthorizedRehberDecision: jest.fn().mockResolvedValue({ person_id: "daprs_1", organization_id: "daorg_1", actor_type: "user", actor_id: "usr_1", role: "owner" }),
      personalOrganizations: jest.fn().mockResolvedValue({
        person_id: "daprs_1",
        actor_type: "user",
        actor_id: "usr_1",
        organizations: [{ id: "daorg_1", membership_id: "damem_vehicle_test", role: "owner", protected_owner: true }],
      }),
      personalEffectivePermission: jest.fn().mockResolvedValue(true),
    })
    const scope = {
      resolve: (key: string) =>
        key === DOGRUADRES_VEHICLE_MODULE
          ? { linkContactToVehicle, listVehicleContactLinks, getLiveVehicle }
          : key === DOGRUADRES_REHBER_MODULE
            ? { listOrgContacts }
            : null,
    }

    const postRes = makeRes()
    await POST(
      {
        body: {
          organization_id: "daorg_1",
          vehicle_id: "daveh_1",
          contact_id: "dacnt_1",
          role_label: "driver",
        },
        scope,
      } as any,
      postRes
    )
    expect(postRes.status).toHaveBeenCalledWith(201)
    expect(linkContactToVehicle).toHaveBeenCalledTimes(1)

    const getRes = makeRes()
    await GET(
      {
        query: { organization: "daorg_1", vehicle_id: "daveh_1" },
        scope,
      } as any,
      getRes
    )
    expect(getRes.status).toHaveBeenCalledWith(200)
    expect(listVehicleContactLinks).toHaveBeenCalledWith("daorg_1", "daveh_1", false)
    expect(listOrgContacts).toHaveBeenCalledWith(
      { id: ["dacnt_1"], organization_id: "daorg_1" },
      { take: 1 }
    )
    const payload = getRes.json.mock.calls[0][0]
    expect(payload.contacts).toHaveLength(1)
    expect(payload.contacts[0].contact.display_name).toBe("Ahmet Yılmaz")
    expect(payload.contacts[0].role_label).toBe("driver")
    expect(payload.permissions).toEqual({ contacts_update: true })

    const histRes = makeRes()
    await GET(
      {
        query: { organization: "daorg_1", vehicle_id: "daveh_1", include_history: "true" },
        scope,
      } as any,
      histRes
    )
    expect(histRes.status).toHaveBeenCalledWith(200)
    expect(listVehicleContactLinks).toHaveBeenCalledWith("daorg_1", "daveh_1", true)

    // Archived vehicle: 404 without include_history, 200 with include_history=true
    const archScope = {
      resolve: (key: string) =>
        key === DOGRUADRES_VEHICLE_MODULE
          ? {
              getLiveVehicle: jest.fn().mockResolvedValue(null),
              listVehicles: jest.fn().mockResolvedValue([{ id: "daveh_arch", organization_id: "daorg_1", deleted_at: new Date() }]),
              listVehicleContactLinks,
            }
          : key === DOGRUADRES_REHBER_MODULE
            ? { listOrgContacts }
            : null,
    }
    const archDeniedRes = makeRes()
    await GET({ query: { organization: "daorg_1", vehicle_id: "daveh_arch" }, scope: archScope } as any, archDeniedRes)
    expect(archDeniedRes.status).toHaveBeenCalledWith(404)
    const archHistRes = makeRes()
    await GET(
      { query: { organization: "daorg_1", vehicle_id: "daveh_arch", include_history: "true" }, scope: archScope } as any,
      archHistRes
    )
    expect(archHistRes.status).toHaveBeenCalledWith(200)
  })

  it("projects contacts as read-only when contacts.update belongs to another actor", async () => {
    const readDecision = {
      person_id: "daprs_1",
      organization_id: "daorg_1",
      actor_type: "user",
      actor_id: "usr_1",
      role: "member",
    }
    const updateDecision = { ...readDecision, actor_id: "usr_other" }
    const permissionDecision = jest.fn(async (_token: string, _org: string, action: string) => {
      if (action === "contacts.read") return readDecision
      if (action === "contacts.update") return updateDecision
      return null
    })
    ;(access as jest.Mock).mockReturnValue({
      personalAuthorizedRehberDecision: permissionDecision,
      personalOrganizations: jest.fn().mockResolvedValue({
        person_id: "daprs_1",
        actor_type: "user",
        actor_id: "usr_1",
        organizations: [{
          id: "daorg_1",
          membership_id: "damem_1",
          role: "member",
          protected_owner: false,
        }],
      }),
      personalEffectivePermission: jest.fn().mockResolvedValue(true),
    })
    const scope = {
      resolve: (key: string) => key === DOGRUADRES_VEHICLE_MODULE
        ? {
            getLiveVehicle: jest.fn().mockResolvedValue({ id: "daveh_1", organization_id: "daorg_1" }),
            listVehicleContactLinks: jest.fn().mockResolvedValue([]),
          }
        : key === DOGRUADRES_REHBER_MODULE
          ? { listOrgContacts: jest.fn() }
          : null,
    }
    const res = makeRes()
    await GET({
      query: { organization: "daorg_1", vehicle_id: "daveh_1" },
      scope,
    } as any, res)

    expect(permissionDecision).toHaveBeenCalledWith("tok_valid", "daorg_1", "contacts.update")
    expect(res.status).toHaveBeenCalledWith(200)
    expect(res.json.mock.calls[0][0].contacts).toEqual([])
    expect(res.json.mock.calls[0][0].permissions).toEqual({ contacts_update: false })

    // A Rehber permission-store failure must not break history reads or
    // accidentally project a writable contact capability.
    permissionDecision.mockImplementation(async (_token: string, _org: string, action: string) => {
      if (action === "contacts.read") return readDecision
      throw new Error("Rehber permission store unavailable")
    })
    const unavailableRes = makeRes()
    await GET({
      query: { organization: "daorg_1", vehicle_id: "daveh_1" },
      scope,
    } as any, unavailableRes)
    expect(unavailableRes.status).toHaveBeenCalledWith(200)
    expect(unavailableRes.json.mock.calls[0][0].permissions).toEqual({ contacts_update: false })
  })

  it("rejects POST without valid CSRF token (403)", async () => {
    ;(csrf as jest.Mock).mockResolvedValueOnce(false)
    const res = makeRes()
    await POST(
      {
        body: {
          organization_id: "daorg_1",
          vehicle_id: "daveh_1",
          contact_id: "dacnt_1",
          role_label: "driver",
        },
      } as any,
      res
    )
    expect(res.status).toHaveBeenCalledWith(403)
  })

  it("rejects cross-org or missing contacts (404) and archived contacts (409) after Policy A L-point", async () => {
    ;(access as jest.Mock).mockReturnValue({
      personalAuthorizedRehberDecision: jest.fn().mockResolvedValue({ person_id: "daprs_1", organization_id: "daorg_1", actor_type: "user", actor_id: "usr_1", role: "owner" }),
      personalOrganizations: jest.fn().mockResolvedValue({
        person_id: "daprs_1",
        actor_type: "user",
        actor_id: "usr_1",
        organizations: [{ id: "daorg_1", membership_id: "damem_vehicle_test", role: "owner", protected_owner: true }],
      }),
      personalEffectivePermission: jest.fn().mockResolvedValue(true),
    })

    const crossOrgRes = makeRes()
    await POST(
      {
        body: {
          organization_id: "daorg_1",
          vehicle_id: "daveh_1",
          contact_id: "dacnt_other",
          role_label: "contact",
        },
        scope: {
          resolve: () => ({ listOrgContacts: jest.fn().mockResolvedValue([]) }),
        },
      } as any,
      crossOrgRes
    )
    expect(crossOrgRes.status).toHaveBeenCalledWith(404)

    const archivedRes = makeRes()
    await POST(
      {
        body: {
          organization_id: "daorg_1",
          vehicle_id: "daveh_1",
          contact_id: "dacnt_arch",
          role_label: "contact",
        },
        scope: {
          resolve: () => ({
            listOrgContacts: jest.fn().mockResolvedValue([{ id: "dacnt_arch", status: "archived" }]),
          }),
        },
      } as any,
      archivedRes
    )
    expect(archivedRes.status).toHaveBeenCalledWith(409)
  })

  it("denies member without contacts.read/contacts.manage grant (403)", async () => {
    ;(access as jest.Mock).mockReturnValue({
      personalAuthorizedRehberDecision: jest.fn().mockResolvedValue(null),
    })
    const getRes = makeRes()
    await GET({ query: { organization: "daorg_1", vehicle_id: "daveh_1" }, scope: { resolve: jest.fn() } } as any, getRes)
    expect(getRes.status).toHaveBeenCalledWith(403)
  })

  it("compensates with unlink and returns 409 if contact is archived/deleted concurrently", async () => {
    ;(access as jest.Mock).mockReturnValue({
      personalAuthorizedRehberDecision: jest.fn().mockResolvedValue({ person_id: "daprs_1", organization_id: "daorg_1", actor_type: "user", actor_id: "usr_1", role: "owner" }),
      personalOrganizations: jest.fn().mockResolvedValue({
        person_id: "daprs_1",
        actor_type: "user",
        actor_id: "usr_1",
        organizations: [{ id: "daorg_1", membership_id: "damem_vehicle_test", role: "owner", protected_owner: true }],
      }),
      personalEffectivePermission: jest.fn().mockResolvedValue(true),
    })
    const linkContactToVehicle = jest.fn().mockResolvedValue({ id: "davcl_race" })
    const unlinkContactFromVehicle = jest.fn().mockResolvedValue({ id: "davcl_race", unlinked_at: "2026-12-04T01:00:00Z" })
    const listOrgContacts = jest
      .fn()
      .mockResolvedValueOnce([{ id: "dacnt_1", status: "active" }])
      .mockResolvedValueOnce([{ id: "dacnt_1", status: "archived" }])
    const res = makeRes()
    await POST(
      {
        body: {
          organization_id: "daorg_1",
          vehicle_id: "daveh_1",
          contact_id: "dacnt_1",
          role_label: "driver",
        },
        scope: {
          resolve: (key: string) =>
            key === DOGRUADRES_VEHICLE_MODULE
              ? { linkContactToVehicle, unlinkContactFromVehicle }
              : { listOrgContacts },
        },
      } as any,
      res
    )
    expect(unlinkContactFromVehicle).toHaveBeenCalledWith(
      "daorg_1",
      "daveh_1",
      "dacnt_1",
      expect.any(Function),
      {},
      "davcl_race"
    )
    expect(res.status).toHaveBeenCalledWith(409)
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({ compensation_status: "reverted", compensated: true, link_id: "davcl_race" })
    )
  })

  it("F24: reports failed/unverified compensation distinctly and never claims 409/201 when rollback or post-check fails", async () => {
    ;(access as jest.Mock).mockReturnValue({
      personalAuthorizedRehberDecision: jest.fn().mockResolvedValue({ person_id: "daprs_1", organization_id: "daorg_1", actor_type: "user", actor_id: "usr_1", role: "owner" }),
      personalOrganizations: jest.fn().mockResolvedValue({
        person_id: "daprs_1",
        actor_type: "user",
        actor_id: "usr_1",
        organizations: [{ id: "daorg_1", membership_id: "damem_vehicle_test", role: "owner", protected_owner: true }],
      }),
      personalEffectivePermission: jest.fn().mockResolvedValue(true),
    })

    // Case 1: Compensation throws (e.g. concurrent role change VEHICLE_ACCESS_DENIED or DB error)
    const link1 = jest.fn().mockResolvedValue({ id: "davcl_fail" })
    const unlinkFail = jest.fn().mockRejectedValue(new Error("VEHICLE_ACCESS_DENIED"))
    const contacts1 = jest
      .fn()
      .mockResolvedValueOnce([{ id: "dacnt_1", status: "active" }])
      .mockResolvedValueOnce([{ id: "dacnt_1", status: "archived" }])
    const res1 = makeRes()
    await POST(
      {
        body: { organization_id: "daorg_1", vehicle_id: "daveh_1", contact_id: "dacnt_1", role_label: "driver" },
        scope: {
          resolve: (key: string) =>
            key === DOGRUADRES_VEHICLE_MODULE
              ? { linkContactToVehicle: link1, unlinkContactFromVehicle: unlinkFail }
              : { listOrgContacts: contacts1 },
        },
      } as any,
      res1
    )
    expect(res1.status).toHaveBeenCalledWith(500)
    expect(res1.json).toHaveBeenCalledWith(
      expect.objectContaining({
        compensation_status: "failed",
        compensated: false,
        live_link_present: "unknown",
        link_id: "davcl_fail",
      })
    )

    // Case 2: Compensation returns null (unverified link mismatch / missing unlinked_at)
    const unlinkNull = jest.fn().mockResolvedValue(null)
    const contacts2 = jest
      .fn()
      .mockResolvedValueOnce([{ id: "dacnt_1", status: "active" }])
      .mockResolvedValueOnce([{ id: "dacnt_1", status: "archived" }])
    const res2 = makeRes()
    await POST(
      {
        body: { organization_id: "daorg_1", vehicle_id: "daveh_1", contact_id: "dacnt_1", role_label: "driver" },
        scope: {
          resolve: (key: string) =>
            key === DOGRUADRES_VEHICLE_MODULE
              ? { linkContactToVehicle: link1, unlinkContactFromVehicle: unlinkNull }
              : { listOrgContacts: contacts2 },
        },
      } as any,
      res2
    )
    expect(res2.status).toHaveBeenCalledWith(500)
    expect(res2.json).toHaveBeenCalledWith(
      expect.objectContaining({ compensation_status: "unverified", compensated: false })
    )

    // Case 3: Post-link contact verification throws -> attempts compensation and returns 503 reverted
    const unlinkOk = jest.fn().mockResolvedValue({ id: "davcl_fail", unlinked_at: "2026-12-04T02:00:00Z" })
    const contactsErr = jest
      .fn()
      .mockResolvedValueOnce([{ id: "dacnt_1", status: "active" }])
      .mockRejectedValueOnce(new Error("DB_READ_TIMEOUT"))
    const res3 = makeRes()
    await POST(
      {
        body: { organization_id: "daorg_1", vehicle_id: "daveh_1", contact_id: "dacnt_1", role_label: "driver" },
        scope: {
          resolve: (key: string) =>
            key === DOGRUADRES_VEHICLE_MODULE
              ? { linkContactToVehicle: link1, unlinkContactFromVehicle: unlinkOk }
              : { listOrgContacts: contactsErr },
        },
      } as any,
      res3
    )
    expect(res3.status).toHaveBeenCalledWith(503)
    expect(res3.json).toHaveBeenCalledWith(
      expect.objectContaining({ compensation_status: "reverted", compensated: true })
    )
  })

  it("preserves history on DELETE (unlink) and rejects missing CSRF", async () => {
    const unlinkContactFromVehicle = jest.fn().mockImplementation(async (_org: string, _vehicle: string, _contact: string, adapter: any) => {
      await adapter("update", "daorg_1")
      return { id: "davcl_1", unlinked_at: "2026-12-04T01:00:00.000Z" }
    })
    ;(access as jest.Mock).mockReturnValue({
      personalAuthorizedRehberDecision: jest.fn().mockResolvedValue({ person_id: "daprs_1", organization_id: "daorg_1", actor_type: "user", actor_id: "usr_1", role: "owner" }),
      personalOrganizations: jest.fn().mockResolvedValue({
        person_id: "daprs_1",
        actor_type: "user",
        actor_id: "usr_1",
        organizations: [{ id: "daorg_1", membership_id: "damem_vehicle_test", role: "owner", protected_owner: true }],
      }),
      personalEffectivePermission: jest.fn().mockResolvedValue(true),
    })
    const delRes = makeRes()
    await DELETE(
      {
        query: { organization: "daorg_1", vehicle_id: "daveh_1", contact_id: "dacnt_1" },
        scope: { resolve: () => ({ unlinkContactFromVehicle }) },
      } as any,
      delRes
    )
    expect(delRes.status).toHaveBeenCalledWith(200)
    expect(delRes.json.mock.calls[0][0].unlinked).toBe(true)

    ;(csrf as jest.Mock).mockResolvedValueOnce(false)
    const noCsrfRes = makeRes()
    await DELETE(
      { query: { organization: "daorg_1", vehicle_id: "daveh_1", contact_id: "dacnt_1" } } as any,
      noCsrfRes
    )
    expect(noCsrfRes.status).toHaveBeenCalledWith(403)
  })


describe("Vehicle-Rehber permission alignment", () => {
  const validDecision = {
    person_id: "daprs_1",
    organization_id: "daorg_1",
    actor_type: "user",
    actor_id: "usr_1",
    role: "owner",
  }
  const orgDecision = {
    person_id: "daprs_1",
    actor_type: "user",
    actor_id: "usr_1",
    organizations: [{ id: "daorg_1", membership_id: "damem_vehicle_test", role: "owner", protected_owner: true }],
  }

  it("denies contact linking when Vehicle update permission is not granted", async () => {
    ;(access as jest.Mock).mockReturnValue({
      personalAuthorizedRehberDecision: jest.fn().mockResolvedValue(validDecision),
      personalOrganizations: jest.fn().mockResolvedValue(orgDecision),
      personalEffectivePermission: jest.fn().mockResolvedValue(false),
    })
    const link = jest.fn(async (...args: any[]) => args[5]("update", "daorg_1"))
    const res = makeRes()
    await POST({
      body: { organization_id: "daorg_1", vehicle_id: "daveh_1", contact_id: "dacnt_1", role_label: "driver" },
      scope: {
        resolve: (key: string) => key === DOGRUADRES_VEHICLE_MODULE
          ? { linkContactToVehicle: link }
          : { listOrgContacts: jest.fn().mockResolvedValue([{ id: "dacnt_1", status: "active" }]) },
      },
    } as any, res)
    expect(res.status).toHaveBeenCalledWith(403)
  })

  it("denies contact listing when Vehicle read permission is not granted", async () => {
    const permission = jest.fn().mockResolvedValue(false)
    ;(access as jest.Mock).mockReturnValue({
      personalAuthorizedRehberDecision: jest.fn().mockResolvedValue(validDecision),
      personalOrganizations: jest.fn().mockResolvedValue(orgDecision),
      personalEffectivePermission: permission,
    })
    const res = makeRes()
    await GET({
      query: { organization: "daorg_1", vehicle_id: "daveh_1" },
      scope: { resolve: jest.fn() },
    } as any, res)
    expect(permission).toHaveBeenCalledWith("damem_vehicle_test", "vehicle.read")
    expect(res.status).toHaveBeenCalledWith(403)
  })
})


describe("Vehicle-Rehber cross-module authorization failure coverage", () => {
  const decision = { person_id: "daprs_1", organization_id: "daorg_1", actor_type: "user", actor_id: "usr_1", role: "owner" }
  const organization = (overrides: Record<string, unknown> = {}) => ({
    person_id: "daprs_1", actor_type: "user", actor_id: "usr_1",
    organizations: [{ id: "daorg_1", membership_id: "damem_vehicle_test", role: "owner", protected_owner: true }],
    ...overrides,
  })
  const post = async (personalOrganizations: any, permission = jest.fn().mockResolvedValue(true)) => {
    ;(access as jest.Mock).mockReturnValue({
      personalAuthorizedRehberDecision: jest.fn().mockResolvedValue(decision),
      personalOrganizations,
      personalEffectivePermission: permission,
    })
    const link = jest.fn(async (...args: any[]) => args[5]("update", "daorg_1"))
    const res = makeRes()
    await POST({
      body: { organization_id: "daorg_1", vehicle_id: "daveh_1", contact_id: "dacnt_1", role_label: "driver" },
      scope: {
        resolve: (key: string) => key === DOGRUADRES_VEHICLE_MODULE
          ? { linkContactToVehicle: link }
          : { listOrgContacts: jest.fn().mockResolvedValue([{ id: "dacnt_1", status: "active" }]) },
      },
    } as any, res)
    expect(res.status).toHaveBeenCalledWith(403)
  }

  it("rejects mismatched identity at the post-lock Policy A point", async () => {
    await post(jest.fn().mockResolvedValue(organization({ actor_id: "usr_other" })))
  })
  it("fails closed when the post-lock Organization has no membership identifier", async () => {
    await post(jest.fn().mockResolvedValue(organization({
      organizations: [{ id: "daorg_1", role: "owner", protected_owner: true }],
    })))
  })
  it("fails closed when organization identity lookup fails at the L-point", async () => {
    await post(jest.fn().mockRejectedValue(new Error("identity store unavailable")))
  })
  it("fails closed when Vehicle update permission lookup throws", async () => {
    await post(jest.fn().mockResolvedValue(organization()), jest.fn().mockRejectedValue(new Error("permission store unavailable")))
  })

  it("rejects GET when Rehber and Organization identity observations differ", async () => {
    ;(access as jest.Mock).mockReturnValue({
      personalAuthorizedRehberDecision: jest.fn().mockResolvedValue(decision),
      personalOrganizations: jest.fn().mockResolvedValue(organization({ person_id: "daper_other" })),
      personalEffectivePermission: jest.fn().mockResolvedValue(true),
    })
    const res = makeRes()
    await GET({ query: { organization: "daorg_1", vehicle_id: "daveh_1" }, scope: { resolve: jest.fn() } } as any, res)
    expect(res.status).toHaveBeenCalledWith(403)
  })
  it("fails closed when GET cannot read Organization identity", async () => {
    ;(access as jest.Mock).mockReturnValue({
      personalAuthorizedRehberDecision: jest.fn().mockResolvedValue(decision),
      personalOrganizations: jest.fn().mockRejectedValue(new Error("identity store unavailable")),
      personalEffectivePermission: jest.fn().mockResolvedValue(true),
    })
    const res = makeRes()
    await GET({ query: { organization: "daorg_1", vehicle_id: "daveh_1" }, scope: { resolve: jest.fn() } } as any, res)
    expect(res.status).toHaveBeenCalledWith(403)
  })
  it("fails closed when GET Vehicle read permission lookup throws", async () => {
    ;(access as jest.Mock).mockReturnValue({
      personalAuthorizedRehberDecision: jest.fn().mockResolvedValue(decision),
      personalOrganizations: jest.fn().mockResolvedValue(organization()),
      personalEffectivePermission: jest.fn().mockRejectedValue(new Error("permission store unavailable")),
    })
    const res = makeRes()
    await GET({ query: { organization: "daorg_1", vehicle_id: "daveh_1" }, scope: { resolve: jest.fn() } } as any, res)
    expect(res.status).toHaveBeenCalledWith(403)
  })
})

})
