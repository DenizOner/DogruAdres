jest.mock("../../../infrastructure/http/security", () => ({
  access: jest.fn(),
  sessionToken: jest.fn(),
  enabled: jest.fn(() => true),
  csrf: jest.fn(),
}))

import { POST } from "../contacts/import/route"
import { access, sessionToken, enabled, csrf } from "../../../infrastructure/http/security"
import { deflateRawSync } from "node:zlib"
import { createHash } from "node:crypto"

/** Minimal stored-entry ZIP builder for XLSX fixtures. */
function buildZip(entries: Array<{ name: string; data: string }>): Buffer {
  const localChunks: Buffer[] = []
  const centralChunks: Buffer[] = []
  let offset = 0
  for (const e of entries) {
    const data = Buffer.from(e.data, "utf8")
    const payload = deflateRawSync(data)
    const nameBuf = Buffer.from(e.name, "utf8")
    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(20, 4)
    local.writeUInt16LE(8, 8)
    local.writeUInt32LE(payload.length, 18)
    local.writeUInt32LE(data.length, 22)
    local.writeUInt16LE(nameBuf.length, 26)
    localChunks.push(local, nameBuf, payload)
    const central = Buffer.alloc(46)
    central.writeUInt32LE(0x02014b50, 0)
    central.writeUInt16LE(8, 10)
    central.writeUInt32LE(payload.length, 20)
    central.writeUInt32LE(data.length, 24)
    central.writeUInt16LE(nameBuf.length, 28)
    central.writeUInt32LE(offset, 42)
    centralChunks.push(central, nameBuf)
    offset += local.length + nameBuf.length + payload.length
  }
  const cd = Buffer.concat(centralChunks)
  const eocd = Buffer.alloc(22)
  eocd.writeUInt32LE(0x06054b50, 0)
  eocd.writeUInt16LE(entries.length, 8)
  eocd.writeUInt16LE(entries.length, 10)
  eocd.writeUInt32LE(cd.length, 12)
  eocd.writeUInt32LE(offset, 16)
  return Buffer.concat([...localChunks, cd, eocd])
}

function xlsxFixture(): Buffer {
  const sheet = `<?xml version="1.0"?><worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>Ad</t></is></c><c r="B1" t="inlineStr"><is><t>Eposta</t></is></c></row><row r="2"><c r="A2" t="inlineStr"><is><t>Ali</t></is></c><c r="B2" t="inlineStr"><is><t>ali@firma.tr</t></is></c></row></sheetData></worksheet>`
  return buildZip([{ name: "xl/worksheets/sheet1.xml", data: sheet }])
}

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

  function authorizeOwner() {
    ;(access as jest.Mock).mockReturnValue({
      personalAuthorizedRehberDecision: jest.fn(async () => ({
        person_id: "daprs_owner",
        organization_id: "daorg_1",
        actor_type: "user",
        actor_id: "usr_owner",
        role: "owner",
      })),
    })
  }

  it("REH-050: previews a real XLSX payload and binds content_hash", async () => {
    authorizeOwner()
    const listLiveContacts = jest.fn(async () => [])
    const buf = xlsxFixture()
    const res = makeRes()
    await POST(
      {
        body: {
          organization_id: "daorg_1",
          format: "xlsx",
          content_base64: buf.toString("base64"),
          column_map: { display_name: "Ad", business_email: "Eposta" },
        },
        headers: {},
        scope: { resolve: jest.fn(() => ({ listLiveContacts })) },
      } as any,
      res
    )
    expect(res._status).toBe(200)
    expect(res._body.rows[0].status).toBe("valid")
    expect(res._body.content_hash).toBe(createHash("sha256").update(buf).digest("hex"))
  })

  it("REH-050: confirm with mismatched content_hash fails 409 and creates nothing", async () => {
    authorizeOwner()
    const createContact = jest.fn(async () => ({ id: "dacnt_new" }))
    const listLiveContacts = jest.fn(async () => [])
    const res = makeRes()
    await POST(
      {
        body: {
          action: "confirm",
          organization_id: "daorg_1",
          format: "xlsx",
          content_base64: xlsxFixture().toString("base64"),
          column_map: { display_name: "Ad", business_email: "Eposta" },
          import_id: "imp-1",
          content_hash: "0".repeat(64),
        },
        headers: {},
        scope: { resolve: jest.fn(() => ({ listLiveContacts, createContact })) },
      } as any,
      res
    )
    expect(res._status).toBe(409)
    expect(createContact).not.toHaveBeenCalled()
  })

  it("REH-050: confirm maps payload-hash idempotency conflict to an explicit skipped row", async () => {
    authorizeOwner()
    const createContact = jest.fn(async () => {
      throw new Error("REHBER_IDEMPOTENCY_CONFLICT")
    })
    const listLiveContacts = jest.fn(async () => [])
    const csv = "Ad,Eposta\nAli,ali@firma.tr"
    const res = makeRes()
    await POST(
      {
        body: {
          action: "confirm",
          organization_id: "daorg_1",
          format: "csv",
          content_text: csv,
          column_map: { display_name: "Ad", business_email: "Eposta" },
          import_id: "imp-1",
          content_hash: createHash("sha256").update(Buffer.from(csv, "utf8")).digest("hex"),
        },
        headers: {},
        scope: { resolve: jest.fn(() => ({ listLiveContacts, createContact })) },
      } as any,
      res
    )
    expect(res._status).toBe(200)
    expect(res._body.created).toHaveLength(0)
    expect(res._body.skipped[0].reason).toBe("idempotency_conflict")
  })

  it("REH-050/A1: confirm without content_hash is rejected (400) before any create", async () => {
    authorizeOwner()
    const createContact = jest.fn(async () => ({ id: "dacnt_new" }))
    const listLiveContacts = jest.fn(async () => [])
    const res = makeRes()
    await POST(
      {
        body: {
          action: "confirm",
          organization_id: "daorg_1",
          format: "csv",
          content_text: "Ad,Eposta\nAli,ali@firma.tr",
          column_map: { display_name: "Ad", business_email: "Eposta" },
          import_id: "imp-1",
        },
        headers: {},
        scope: { resolve: jest.fn(() => ({ listLiveContacts, createContact })) },
      } as any,
      res
    )
    expect(res._status).toBe(400)
    expect(createContact).not.toHaveBeenCalled()
  })
})
