import { GET } from "../[slug]/route"

jest.mock("../../../infrastructure/http/security", () => ({ enabled: () => true }))

function response() {
  const res: any = {
    statusCode: 200,
    body: undefined,
    setHeader: jest.fn(),
    status: jest.fn(function (this: any, code: number) { this.statusCode = code; return this }),
    json: jest.fn(function (this: any, body: unknown) { this.body = body; return this }),
    type: jest.fn(function () { return this }),
    send: jest.fn(function (this: any, body: unknown) { this.body = body; return this }),
  }
  return res
}

describe("GET /organization/<slug> workspace page route", () => {
  it.each(["atlas-lojistik", "daorg_01JBMX1234567890ABCDEFGH0"])("serves the console for %s", async (slug) => {
    const res = response()
    await GET({ params: { slug } } as any, res)
    expect(res.status).not.toHaveBeenCalledWith(404)
    expect(res.send).toHaveBeenCalledWith(expect.stringContaining("<!doctype html"))
  })

  it.each(["memberships", "stores", "vehicles", "store-rename-requests", "Atlas_X", "a/b", ""])(
    "rejects non-workspace segment %j",
    async (slug) => {
      const res = response()
      await GET({ params: { slug } } as any, res)
      expect(res.status).toHaveBeenCalledWith(404)
      expect(res.send).not.toHaveBeenCalled()
    },
  )
})
