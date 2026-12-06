import { GET } from "../../../api/personal/route"
import { GET as orgGET } from "../../../api/organization/route"
import { runInNewContext, createContext, runInContext } from "node:vm"
import { readFileSync } from "node:fs"
import path from "node:path"
jest.mock("../../../infrastructure/http/security", () => ({ enabled: () => true }))
import { trustedInlineScripts } from "./trusted-inline-scripts"
async function page() {
  const res: any = { setHeader: jest.fn(), type: jest.fn().mockReturnThis(), send: jest.fn() }
  await GET({} as any, res)
  return { res, html: res.send.mock.calls[0][0] as string }
}
describe("bearer URL privacy (executed page scripts, not backend/browser acceptance)", () => {
  it("sets the personal HTML policy and scrubs once before any fetch without losing the invitation", async () => {
    const { res, html } = await page()
    expect(res.setHeader).toHaveBeenCalledWith("Referrer-Policy", "no-referrer")
    const scripts = trustedInlineScripts(html)
    expect(scripts).toHaveLength(2)
    const token = "synthetic-invitation/?secret"
    const url = new URL("https://app.example.invalid/personal?organization=synthetic&invitation_token="+encodeURIComponent(token)+"#section")
    const history = { replaceState: jest.fn((_state, _title, next) => { url.href = new URL(next, url).href }) }
    const context = createContext({ URL, location: url, history })
    runInContext(scripts[0], context)
    expect(url.searchParams.has("invitation_token")).toBe(false)
    expect(url.searchParams.get("organization")).toBe("synthetic")
    expect(url.hash).toBe("#section")
    expect(runInContext("invitationToken", context)).toBe(token)
    expect(history.replaceState).toHaveBeenCalledTimes(1)
    expect(html.indexOf(scripts[0])).toBeLessThan(html.indexOf("async function api"))
    // URL reads may not be reintroduced after login/MFA/load/selectOrg changes.
    expect(scripts[1]).not.toMatch(/get\('invitation_token'\)/)
    expect(scripts[1]).toContain("const inviteToken=invitationToken")
    const accept = scripts[1].match(/el\('accept-invitation-btn'\)\.onclick=(async\(\)=>\{[\s\S]*?\n  \});/)![1]
    const nodes = new Map<string, any>()
    const el = (id: string) => { if (!nodes.has(id)) nodes.set(id, {}); return nodes.get(id) }
    const api = jest.fn().mockResolvedValue({})
    const status = jest.fn(), load = jest.fn()
    Object.assign(context, { api, el, status, load })
    const click = runInContext("("+accept+")", context)
    // Legitimate in-page password/MFA transitions and unrelated URL edits do not reread/drop the secret.
    url.search = "?organization=other"
    await click()
    expect(api).toHaveBeenCalledWith("/organization/invitations", { method: "POST", body: JSON.stringify({ action: "accept", token }) })
    expect(runInContext("invitationToken", context)).toBeNull()
    await click()
    expect(api).toHaveBeenCalledTimes(1)
    expect(JSON.stringify([status.mock.calls, [...nodes.values()]])).not.toContain(token)
  })
  it.each(["mismatch", "replay"])("keeps %s denials generic and never navigates with the secret", async () => {
    const { html } = await page()
    const code = trustedInlineScripts(html)[1]
    const accept = code.match(/el\('accept-invitation-btn'\)\.onclick=(async\(\)=>\{[\s\S]*?\n  \});/)![1]
    const nodes: Record<string, any> = {}
    const token = "synthetic-private-invitation"
    const status = jest.fn()
    const api = jest.fn().mockRejectedValue(new Error(token+" recipient@example.invalid"))
    const click = runInNewContext("("+accept+")", { invitationToken: token, el: (id: string) => nodes[id] ||= {}, status, api, load: jest.fn() })
    await click()
    expect(nodes['invitation-card'].hidden).toBe(true)
    expect(JSON.stringify([nodes, status.mock.calls])).not.toMatch(/synthetic-private|recipient@example/)
  })
  it("does not render the retired personal launcher or embed its Storefront URL", async () => {
    const previous = process.env.DOGRUADRES_STOREFRONT_URL
    const configured = "https://x'+console.log(123)+'z"
    process.env.DOGRUADRES_STOREFRONT_URL = configured
    try {
      const { html } = await page()
      expect(html).not.toContain('id="launcher-section"')
      expect(html).not.toContain('const APP_URLS=')
      expect(html).not.toContain("api('launcher')")
      expect(html).not.toContain(configured)
    } finally {
      if (previous === undefined) delete process.env.DOGRUADRES_STOREFRONT_URL
      else process.env.DOGRUADRES_STOREFRONT_URL = previous
    }
  })
  it("describes protected Owner inherent commerce rights without suggesting Member access", async () => {
    const res: any = { setHeader: jest.fn(), type: jest.fn().mockReturnThis(), send: jest.fn() }
    await orgGET({} as any, res)
    const html = res.send.mock.calls[0][0] as string
    expect(html).toContain("Korunmuş Owner, kendi aktif kuruluşu için ayrıca satın alma izni almaz.")
    expect(html).toContain("Diğer aktif üyeler için satın alma iznini Owner verir veya iptal eder.")
    expect(html).toContain("Mağazanın alıcı kuruluş engeli herkese uygulanır.")
    expect(html).toContain("Korunan Owner grubunun izinleri sabittir; bu ekrandan değiştirilemez.")
    expect(html).toContain("Grup Yetkisi henüz uygulanmadığından miras seçeneği gösterilmez.")
    expect(html).toContain('value="grant">Yetkili — açık izin ver')
    expect(html).toContain('value="revoke">Yetkisiz — açık izni geri al')
    expect(html).toContain('id="product-grants-effective"')
    expect(html).not.toContain("Owner rolü veya kişisel müşteri hesabı kendiliğinden satın alma yetkisi vermez.")
    expect(html).not.toContain("Yalnız ayrıca ürün düzenleme izniniz bulunan")
  })
  it("storefront captures the token in component memory and scrubs before inspection, with fixed response policies", () => {
    const root=path.resolve(__dirname,"../../../../../..")
    const source=readFileSync(path.join(root,"apps/storefront/src/app/[locale]/auth/verify-email/page.tsx"),"utf8")
    const middleware=readFileSync(path.join(root,"apps/storefront/src/middleware.ts"),"utf8")
    expect(source).toContain('const [token] = useState(() => searchParams.get("token") || "")')
    expect(source.indexOf('url.searchParams.delete("token")')).toBeLessThan(source.indexOf('async function checkTokenStatus'))
    expect(source.match(/referrerPolicy: "no-referrer"/g)).toHaveLength(2)
    // Keep both verification headers, while allowing additional protected auth routes.
    expect((middleware.match(/response.headers.set\('Referrer-Policy', 'no-referrer'\)/g) || []).length).toBeGreaterThanOrEqual(2)
    const resetStart = middleware.indexOf("if (pathname === '/reset-password'")
    const resetEnd = middleware.indexOf("const cacheIdCookie", resetStart)
    expect(resetStart).toBeGreaterThanOrEqual(0)
    expect(resetEnd).toBeGreaterThan(resetStart)
    const resetGuard = middleware.slice(resetStart, resetEnd)
    const directPage = readFileSync(path.join(root, "apps/storefront/src/app/reset-password/page.tsx"), "utf8")
    expect(directPage).toContain('export { default, metadata } from "../[locale]/(reset-password)/reset-password/page"')
    expect(resetGuard).toContain("const response = NextResponse.next()")
    expect(resetGuard).not.toContain("NextResponse.rewrite(")
    expect(resetGuard).toContain("response.headers.set('Referrer-Policy', 'no-referrer')")
    expect(resetGuard).toContain("response.headers.set('Cache-Control', 'no-store')")
  })
})
