import { readFileSync } from "node:fs"
import { join } from "node:path"
import { GET, POST, DELETE } from "../vehicles/contacts/route"
import { access, csrf, enabled, sessionToken } from "../../personal/security"
import { DOGRUADRES_VEHICLE_MODULE } from "../../../modules/dogruadres-vehicle"
import { DOGRUADRES_REHBER_MODULE } from "../../../modules/dogruadres-rehber"

jest.mock("../../personal/security", () => ({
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
    const linkContactToVehicle = jest.fn().mockResolvedValue({
      id: "davcl_1",
      organization_id: "daorg_1",
      vehicle_id: "daveh_1",
      contact_id: "dacnt_1",
      role_label: "driver",
      unlinked_at: null,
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
      personalOrganizations: jest.fn().mockResolvedValue({
        person_id: "daprs_1",
        actor_type: "user",
        actor_id: "usr_1",
        organizations: [{ id: "daorg_1", role: "owner" }],
      }),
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
      personalOrganizations: jest.fn().mockResolvedValue({
        person_id: "daprs_1",
        actor_type: "user",
        actor_id: "usr_1",
        organizations: [{ id: "daorg_1", role: "owner" }],
      }),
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
      personalOrganizations: jest.fn().mockResolvedValue({
        person_id: "daprs_2",
        actor_type: "member",
        actor_id: "mem_2",
        organizations: [{ id: "daorg_1", role: "member" }],
      }),
    })
    const getRes = makeRes()
    await GET({ query: { organization: "daorg_1", vehicle_id: "daveh_1" }, scope: { resolve: jest.fn() } } as any, getRes)
    expect(getRes.status).toHaveBeenCalledWith(403)
  })

  it("compensates with unlink and returns 409 if contact is archived/deleted concurrently", async () => {
    ;(access as jest.Mock).mockReturnValue({
      personalOrganizations: jest.fn().mockResolvedValue({
        person_id: "daprs_1",
        actor_type: "user",
        actor_id: "usr_1",
        organizations: [{ id: "daorg_1", role: "owner" }],
      }),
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
  })

  it("preserves history on DELETE (unlink) and rejects missing CSRF", async () => {
    const unlinkContactFromVehicle = jest.fn().mockResolvedValue({
      id: "davcl_1",
      unlinked_at: "2026-12-04T01:00:00.000Z",
    })
    ;(access as jest.Mock).mockReturnValue({
      personalOrganizations: jest.fn().mockResolvedValue({
        person_id: "daprs_1",
        actor_type: "user",
        actor_id: "usr_1",
        organizations: [{ id: "daorg_1", role: "owner" }],
      }),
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
})
