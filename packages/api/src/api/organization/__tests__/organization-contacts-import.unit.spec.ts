jest.mock("../../../infrastructure/http/security", () => ({
  access: jest.fn(),
  sessionToken: jest.fn(),
  enabled: jest.fn(() => true),
  csrf: jest.fn(),
}))

import { POST } from "../contacts/import/route"
import { access, sessionToken, enabled, csrf } from "../../../infrastructure/http/security"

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

const previewBody = {
  organization_id: "daorg_1",
  format: "csv",
  content_text: "Ad,Eposta\nAli,ali@firma.tr",
  column_map: { display_name: "Ad", business_email: "Eposta" },
}

describe("POST /organization/contacts/import", () => {
  beforeEach(() => {
    jest.clearAllMocks()
    ;(enabled as jest.Mock).mockReturnValue(true)
    ;(csrf as jest.Mock).mockResolvedValue(true)
    ;(sessionToken as jest.Mock).mockReturnValue("tok_valid")
  })

  it("denies preview without contacts.import decision and never reads org contacts (403)", async () => {
    const listLiveContacts = jest.fn(async () => [])
    ;(access as jest.Mock).mockReturnValue({
      personalAuthorizedRehberDecision: jest.fn(async () => null),
    })
    const res = makeRes()
    await POST(
      {
        body: previewBody,
        headers: {},
        scope: { resolve: jest.fn(() => ({ listLiveContacts })) },
      } as any,
      res
    )
    expect(res._status).toBe(403)
    expect(listLiveContacts).not.toHaveBeenCalled()
  })

  it("marks preview rows that match existing org contacts as duplicate candidates", async () => {
    const listLiveContacts = jest.fn(async () => [
      { id: "dacnt_1", organization_id: "daorg_1", display_name: "Ali", business_email: "ali@firma.tr", business_phone: null },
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
    await POST(
      {
        body: previewBody,
        headers: {},
        scope: { resolve: jest.fn(() => ({ listLiveContacts })) },
      } as any,
      res
    )
    expect(res._status).toBe(200)
    expect(res._body.rows[0].status).toBe("duplicate_candidate")
  })
})
