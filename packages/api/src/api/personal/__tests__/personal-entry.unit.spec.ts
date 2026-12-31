import { GET } from "../route"
import { enabled } from "../../../infrastructure/http/security"

// Reuse the exact existing Jest security mock shape; no real auth is replaced in
// the browser/PG16 acceptance path.
jest.mock("../../../infrastructure/http/security", () => ({
  access: jest.fn(), csrf: jest.fn(), enabled: jest.fn(), sessionToken: jest.fn(),
}))

const response = () => {
  const res: any = {}
  for (const method of ["setHeader","status","type","send"])
    res[method] = jest.fn().mockReturnValue(res)
  return res
}

type TestScenarioContext = {
  scenario: { name: string; contract: string }
  initialState: Record<string, unknown>
  inputData: Record<string, unknown>
  intermediateGateResults: Array<{
    gate: string
    expected: unknown
    actual: unknown
    status: "PASS" | "FAIL"
  }>
  expected: Record<string, unknown>
  actual: Record<string, unknown>
}

// The API Jest setup installs the shared diagnostics adapter before each test.
const reportTestContext = (
  globalThis as typeof globalThis & {
    __DA_TEST_DIAGNOSTICS__: {
      reportTestContext: (testContext: unknown, details: TestScenarioContext) => void
    }
  }
).__DA_TEST_DIAGNOSTICS__.reportTestContext

describe("B20 personal workspace first-entry navigation", () => {
  beforeEach(() => {
    jest.resetAllMocks()
    ;(enabled as jest.Mock).mockReturnValue(true)
  })

  it("shows two real existing same-page destinations only inside hidden-until-login workspace", async () => {
    const res = response()
    await GET({} as any, res)
    const html = String(res.send.mock.calls[0]?.[0] ?? "")
    const workspace = html.indexOf('<section id="workspace" hidden>')
    const nav = html.indexOf('<nav id="personal-entry"')
    expect(workspace).toBeGreaterThan(-1)
    expect(nav).toBeGreaterThan(workspace)
    expect(html).toContain('href="#organizations-title"')
    expect(html).toContain('href="#organization-draft-title"')
    expect(html).toContain('id="organizations-title" tabindex="-1"')
    expect(html).toContain('id="organization-draft-title" tabindex="-1"')
    expect(html).toContain("el('personal-entry').onclick=event=>")
    expect(html).toContain("hash!=='#organizations-title'&&hash!=='#organization-draft-title'")
    expect(html).toContain('event.preventDefault()')
    expect(html).toContain("heading.scrollIntoView({block:'start'})")
    expect(html).toContain('heading.focus({preventScroll:true})')
    expect(html).not.toContain('if(location.hash!==hash)location.hash=hash')
    // The authenticated workspace now owns the real candidate surface; it is
    // not a disabled placeholder and does not add a separate navigation route.
    expect(html).toContain('id="personal-job-board-panel"')
    expect(html).not.toContain('id="personal-job-profile-form"')
    expect(html).toContain("merkezi kişisel veri saklama/silme politikası (#589)")
    expect(html).toContain('id="personal-job-search-form"')
    expect(html).not.toContain('İş İlanları Panosu — henüz kullanıma açık değil.')
    expect(html).toContain('href="#bindings"')
    expect(html).toContain('href="#personal-appearance-panel"')
    expect(html).toContain('id="bindings" tabindex="-1"')
    expect(html).toContain('id="personal-appearance-panel" tabindex="-1"')
    expect(html).toContain("location.assign('/personal?section=notification-preferences')")
    expect(html).toContain("if(ok&&epoch===viewEpoch&&new URLSearchParams(location.search).get('section')==='notification-preferences')focusNotificationPreferences()")
    expect(html).toContain('id="platform-closing-email-link-open"')
    expect(html).toContain("if(isPersRoute&&platformMailLinkToken&&!document.hidden&&")
    expect(html).not.toContain('id="company-vehicles-panel"')
    expect(html).not.toContain('id="company-launcher-panel"')
    expect(html).not.toContain('id="platform-launcher-panel"')
    expect(html).not.toContain('id="mfa-platform"')
    expect(html).toContain('href="#personal-job-board-panel"')
    expect(html).toContain("hash!=='#personal-appearance-panel'&&hash!=='#personal-job-board-panel'")
    expect(res.setHeader).toHaveBeenCalledWith("Cache-Control","no-store")
    expect(res.setHeader).toHaveBeenCalledWith("Referrer-Policy","no-referrer")
    expect(res.setHeader).toHaveBeenCalledWith("X-Content-Type-Options","nosniff")
    expect(html).not.toContain('id="personal-entry" hidden="false"')
    // No credential-form flash: login/register start hidden behind the
    // session-checking placeholder until the server session decision lands.
    expect(html).toContain('<form id="login" method="post" hidden')
    expect(html).toContain('<details id="register-details" hidden')
    expect(html).toContain('id="da-session-loading"')
    expect(html.indexOf('id="da-session-loading"')).toBeLessThan(html.indexOf('<form id="login"'))
    // Real three-step wizard: exactly one step panel visible per step;
    // step 3 carries the review summary and the submit action.
    expect(html).toContain('id="organization-step-panel-1"')
    expect(html).toContain('id="organization-step-to-document"')
    expect(html).toContain('id="organization-step-to-review"')
    expect(html).toContain('id="organization-step-panel-3" hidden')
    expect(html).toContain('id="organization-review-summary"')
    expect(html.indexOf('id="organization-step-panel-3"')).toBeLessThan(html.indexOf('id="organization-application-submit"'))
    expect(html).toContain("panel1.hidden=n!==1")
    expect(html).toContain("panel3.hidden=n!==3")
    // Form localization: static texts carry data-i18n keys and the script
    // ships EN/AR dictionaries including dynamic tax messages.
    expect(html).toContain('data-i18n="orgTaxIndiv"')
    expect(html).toContain('data-i18n="orgStep2"')
    expect(html).toContain("orgTaxInvalidLegal:'Enter a 10-digit VKN for a legal company.'")
    expect(html).toContain('orgTaxInvalidIndiv:')
    expect(html).toContain("panel.dir=orgLang==='ar'?'rtl':'ltr'")
  })

  it("uses explicit POST fallback for all credential and MFA forms",async()=>{
    // Jest's shared diagnostics resolver supplies the actual current test identity.
    // Jest does not pass Node's TestContext callback parameter.
    const t: unknown = null
    const res=response()
    await GET({} as any,res)
    const html=String(res.send.mock.calls[0]?.[0]??'')
    const formIds=["login","register","challenge","mfa-enroll-start","mfa-enroll-verify"]
    const observed=formIds.map(id=>{
      const start=html.indexOf('<form id="'+id+'"')
      const end=start<0?-1:html.indexOf('>',start)
      const tag=start>=0&&end>start?html.slice(start,end+1):""
      return {id,method:tag.includes('method="post"')?"post":null}
    })
    reportTestContext(t,{
      scenario:{
        name:"Credential and MFA forms use POST as their browser-native fallback",
        contract:"Credential and verification fields must not enter the URL when JavaScript is unavailable."
      },
      initialState:{
        request:"GET /personal",
        browserJavaScript:"not assumed",
        responseRendered:true
      },
      inputData:{
        checkedFormIds:formIds,
        requiredMethod:"post",
        formCount:formIds.length
      },
      intermediateGateResults:observed.map(({id,method})=>({
        gate:"native-form-method:"+id,
        expected:"post",
        actual:method,
        status:method==="post"?"PASS":"FAIL"
      })),
      expected:{
        formCount:5,
        allFormsExplicitlyPost:true
      },
      actual:{
        formCount:observed.length,
        forms:observed,
        allFormsExplicitlyPost:observed.length===5&&observed.every(item=>item.method==="post")
      }
    })
    for(const form of observed){
      expect(form.method).toBe("post")
    }
  })

  it("keeps appearance preferences server-authoritative and language metadata truthful",async()=>{
    const res=response()
    await GET({} as any,res)
    const html=String(res.send.mock.calls[0]?.[0]??'')
    expect(html).toContain("document.documentElement.lang='tr-TR'")
    expect(html).toContain("document.documentElement.dir=loc==='ar'?'rtl':'ltr'")
    expect(html).toContain("form.elements.navigation_country")
    expect(html).toContain("isCompletePersonalAppearance(d.preferences)")
    expect(html).toContain("applyPersonalAppearance(lastAcceptedPersonalAppearance)")
    const start=html.indexOf("el('personal-appearance-panel').onsubmit=async e=>")
    expect(start).toBeGreaterThan(-1)
    const submit=html.slice(start)
    const post=submit.indexOf("method:'POST'")
    const cookie=submit.indexOf("writeAppearanceCookie(applied)")
    expect(post).toBeGreaterThan(-1)
    expect(cookie).toBeGreaterThan(post)
    expect(submit.slice(0,post)).not.toContain("document.cookie")
  })
  it("does not render personal navigation when the existing workspace feature is disabled",async()=>{
    ;(enabled as jest.Mock).mockReturnValue(false)
    const res=response()
    await GET({} as any,res)
    expect(res.status).toHaveBeenCalledWith(503)
    expect(res.send).toHaveBeenCalledWith("Kişisel çalışma alanı etkin değil")
    expect(res.type).not.toHaveBeenCalled()
  })
})
