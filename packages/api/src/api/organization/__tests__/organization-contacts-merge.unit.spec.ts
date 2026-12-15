jest.mock("../../../infrastructure/http/security", () => ({
  access: jest.fn(),
  sessionToken: jest.fn(),
  enabled: jest.fn(() => true),
  csrf: jest.fn(),
}))

import { POST } from "../contacts/merge/route"
import { access, sessionToken, enabled, csrf } from "../../../infrastructure/http/security"
import { DOGRUADRES_REHBER_MODULE } from "../../../modules/dogruadres-rehber"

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

const ORG = "daorg_1"

function setup(rehberMock: any) {
  ;(access as jest.Mock).mockReturnValue({
    personalAuthorizedRehberDecision: jest.fn(async (_t: any, org: string) => ({
      person_id: "daprs_owner",
      organization_id: org,
      actor_type: "user",
      actor_id: "usr_owner",
      role: "owner",
    })),
  })
  return {
    body: {} as any,
    scope: { resolve: (k: string) => (k === DOGRUADRES_REHBER_MODULE ? rehberMock : null) },
  }
}

describe("/organization/contacts/merge route (REH-047)", () => {
  beforeEach(() => {
    jest.clearAllMocks()
    ;(enabled as jest.Mock).mockReturnValue(true)
    ;(csrf as jest.Mock).mockResolvedValue(true)
    ;(sessionToken as jest.Mock).mockReturnValue("tok_valid")
  })

  it("unmerge branch is reachable over HTTP and forwards keep_canonical resolution", async () => {
    const unmergeContacts = jest.fn(async (..._args: any[]) => ({ merge: { id: "dacmrg_1", unmerged_at: "2026-12-15T00:00:00Z" } }))
    const req: any = setup({ unmergeContacts })
    req.body = { action: "unmerge", organization_id: ORG, merge_id: "dacmrg_1", conflict_resolution: "keep_canonical" }
    const res = makeRes()
    await POST(req, res)
    expect(res._status).toBe(200)
    expect(unmergeContacts).toHaveBeenCalledTimes(1)
    const args = unmergeContacts.mock.calls[0]
    expect(args[0]).toBe(ORG)
    expect(args[1]).toBe("dacmrg_1")
    expect(args[4]).toEqual({ conflict_resolution: "keep_canonical" })
  })

  it("maps REHBER_UNMERGE_CONFLICT to 409", async () => {
    const unmergeContacts = jest.fn(async () => {
      throw new Error("REHBER_UNMERGE_CONFLICT")
    })
    const req: any = setup({ unmergeContacts })
    req.body = { action: "unmerge", organization_id: ORG, merge_id: "dacmrg_1" }
    const res = makeRes()
    await POST(req, res)
    expect(res._status).toBe(409)
  })

  it("body without action never reaches unmerge (strict merge schema 400)", async () => {
    const unmergeContacts = jest.fn(async () => ({ merge: { id: "dacmrg_1" } }))
    const req: any = setup({ unmergeContacts, mergeContacts: jest.fn() })
    req.body = { organization_id: ORG, merge_id: "dacmrg_1" }
    const res = makeRes()
    await POST(req, res)
    expect(res._status).toBe(400)
    expect(unmergeContacts).not.toHaveBeenCalled()
  })

  it("S6a/A1: merge branch is reachable with action discriminator", async () => {
    const mergeContacts = jest.fn(async (..._args: any[]) => ({
      merge: { id: "dacmrg_9" },
      canonical: { id: "dacnt_1" },
      source: { id: "dacnt_2" },
    }))
    const req: any = setup({ mergeContacts })
    req.body = {
      action: "merge",
      organization_id: ORG,
      canonical_contact_id: "dacnt_1",
      source_contact_id: "dacnt_2",
      preserved_fields: {},
    }
    const res = makeRes()
    await POST(req, res)
    expect(res._status).toBe(200)
    expect(mergeContacts).toHaveBeenCalledTimes(1)
  })
})
