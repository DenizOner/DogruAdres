/**
 * Ingress access control tests for /organization/vehicles route.
 *
 * Foundation Policy A entegrasyonu sonrası (#35, #221):
 *  - GET /organization/vehicles passes through nativeIngress (session-scoped, no native JWT)
 *  - POST/PATCH/DELETE /organization/vehicles PASS through nativeIngress (Policy A kapısı açıldı)
 *    — route handler'da personalOrganizations() ile tam Foundation yetkilendirmesi yapılır
 *  - GET /personal/vehicles is a #482 legacy stub: anonymous ingress passes
 *    it to the stub handler, which answers 410 Gone (no data surface);
 *    credentialed native requests stay denied at ingress
 *  - Native JWT bearer tokens at ingress: session guard is in route handler
 */
import { nativeIngress } from "../../../infrastructure/http/security"
import { GET as legacyVehiclesGet } from "../../personal/vehicles/route"

describe("organization/vehicles — ingress access control", () => {
  beforeEach(() => {
    process.env.DOGRUADRES_IDENTITY_ENABLED = "true"
    process.env.DOGRUADRES_PUBLIC_ORIGIN = "https://example.invalid"
  })
  afterEach(() => {
    delete process.env.DOGRUADRES_IDENTITY_ENABLED
    delete process.env.DOGRUADRES_PUBLIC_ORIGIN
  })

  async function probe(
    path: string,
    method = "GET",
    authorization?: string,
    bound = false,
  ) {
    const next = jest.fn()
    const res: any = { status: jest.fn().mockReturnThis(), json: jest.fn() }
    await nativeIngress(
      {
        originalUrl: path,
        method,
        headers: { authorization },
        ...(authorization?.startsWith("Basic ")
          ? { auth_context: { actor_type: "api-key", actor_id: "key" } }
          : {}),
        scope: {
          resolve: () => ({
            personalNativeCredential: async () => (bound ? {} : null),
            personalMachineGrant: async () => true,
          }),
        },
      } as any,
      res,
      next,
    )
    return { next, res }
  }

  it("passes GET /organization/vehicles through ingress (session-scoped allow-list)", async () => {
    const { next, res } = await probe("/organization/vehicles", "GET")
    expect(next).toHaveBeenCalledTimes(1)
    expect(res.status).not.toHaveBeenCalled()
  })

  it("passes POST /organization/vehicles through ingress — Policy A entegrasyon sonrası (#35, #221)", async () => {
    // POST/PATCH/DELETE artık nativeIngress allowlist'inde; route handler personalOrganizations() ile korur.
    const { next, res } = await probe("/organization/vehicles", "POST")
    expect(next).toHaveBeenCalledTimes(1)
    expect(res.status).not.toHaveBeenCalled()
  })

  it("passes PATCH /organization/vehicles through ingress — Policy A entegrasyon sonrası (#35, #221)", async () => {
    const { next, res } = await probe("/organization/vehicles", "PATCH")
    expect(next).toHaveBeenCalledTimes(1)
    expect(res.status).not.toHaveBeenCalled()
  })

  it("passes DELETE /organization/vehicles through ingress — Policy A entegrasyon sonrası (#35, #221)", async () => {
    const { next, res } = await probe("/organization/vehicles", "DELETE")
    expect(next).toHaveBeenCalledTimes(1)
    expect(res.status).not.toHaveBeenCalled()
  })

  it("passes GET /organization/vehicles through ingress even with a Bearer token header (session guard is in route handler, not ingress)", async () => {
    // Architecture note: nativeIngress allow-list passes the request through regardless
    // of Bearer token presence for session-scoped routes. The route handler's sessionToken()
    // call is the actual guard — if no valid session cookie is present, the handler returns 401.
    // This matches the existing pattern for all other /personal/* session routes (e.g. /personal/order-groups).
    // See: packages/api/src/infrastructure/http/__tests__/ingress.unit.spec.ts line 11.
    const { next } = await probe(
      "/organization/vehicles",
      "GET",
      "Bearer some-token",
    )
    // Ingress passes through; route handler is responsible for session validation.
    expect(next).toHaveBeenCalledTimes(1)
  })

  it("admits anonymous /personal/vehicles to the #482 stub, which answers 410 Gone", async () => {
    const { next, res } = await probe("/personal/vehicles", "GET")
    expect(next).toHaveBeenCalledTimes(1)
    expect(res.status).not.toHaveBeenCalled()
    const stubRes: any = {}
    for (const m of ["setHeader", "status", "json"]) stubRes[m] = jest.fn().mockReturnValue(stubRes)
    await legacyVehiclesGet({} as any, stubRes)
    expect(stubRes.status).toHaveBeenCalledWith(410)
    expect(stubRes.json).toHaveBeenCalledWith({ message: "Moved to /organization/vehicles" })
  })

  it("keeps credentialed native requests to /personal/vehicles denied at ingress", async () => {
    const { next, res } = await probe("/personal/vehicles", "GET", "Bearer some-token")
    expect(next).not.toHaveBeenCalled()
    expect(res.status).toHaveBeenCalledWith(401)
  })
})
