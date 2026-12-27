import { GET } from "../../../../api/platform/route"
import { enabled } from "../../../../infrastructure/http/security"
import { scriptLaunchers } from "../script"
import { platformConsoleHtml } from "../../../shared/composition/html"
import { runInNewContext } from "node:vm"

jest.mock("../../../../infrastructure/http/security", () => ({
  access: jest.fn(),
  csrf: jest.fn(),
  enabled: jest.fn(),
  sessionToken: jest.fn(),
}))

const htmlReq = { headers: { accept: "text/html" } } as any

const response = () => {
  const res: any = {}
  for (const method of ["setHeader", "status", "type", "send", "json"]) {
    res[method] = jest.fn().mockReturnValue(res)
  }
  return res
}

describe("Platform admin launcher frontdoor UI contract", () => {
  beforeEach(() => {
    jest.resetAllMocks()
    ;(enabled as jest.Mock).mockReturnValue(true)
  })

  it("renders platform launcher panel inside workspace, initially hidden", async () => {
    const res = response()
    await GET(htmlReq, res)
    const html = String(res.send.mock.calls[0]?.[0] ?? "")

    // The production renderer composes this exact HTML fragment between its
    // style and script blocks. Check that it is actually in the HTTP response;
    // inspect its structure directly instead of attempting HTML sanitization.
    const markup = platformConsoleHtml
    expect(html).toContain('\n  </style>\n'+markup+'\n  <script nonce="')
    const sections: string[] = []
    let panel = ""
    let panelOffset = -1
    let panelCount = 0
    for (const match of markup.matchAll(/<\/?section\b[^>]*>/gi)) {
      const tag = match[0]
      if (tag.startsWith("</")) {
        sections.pop()
        continue
      }
      const id = /\bid="([^"]+)"/.exec(tag)?.[1] ?? ""
      if (id === "workspace") expect(tag).toMatch(/\shidden(?:\s|>)/)
      if (id === "platform-launcher-panel") {
        panelCount++
        expect(sections).toContain("workspace")
        expect(tag).toMatch(/\shidden(?:\s|>)/)
        expect(tag).toContain('aria-labelledby="platform-launcher-title"')
        panelOffset = match.index! + tag.length
        panel = markup.slice(panelOffset, markup.indexOf("</section>", panelOffset))
      }
      sections.push(id)
    }
    expect(panelCount).toBe(1)
    expect(panelOffset).toBeGreaterThan(-1)
    expect(panel).toMatch(/<h2\b[^>]*\bid="platform-launcher-title"[^>]*>Platform çalışma alanı başlatıcısı<\/h2>/)
    const status = panel.match(/<p\b[^>]*\bid="platform-launcher-status"[^>]*><\/p>/)?.[0]
    expect(status).toBeDefined()
    expect(status).toContain('role="status"')
    expect(status).toContain('aria-live="polite"')
    expect(panel).toMatch(/<ol\b[^>]*\bid="platform-launcher-list"[^>]*><\/ol>/)
    const reset = panel.match(/<button\b[^>]*\bid="platform-launcher-reset"[^>]*>Standart düzeni geri yükle<\/button>/)?.[0]
    expect(reset).toBeDefined()
    expect(reset).toContain('type="button"')
    expect(html).toContain("#platform-launcher-panel{grid-column:1/-1;")
  })

  it("wires platform launcher script handlers, target mappings, and lifecycle calls", async () => {
    const res = response()
    await GET(htmlReq, res)
    const html = String(res.send.mock.calls[0]?.[0] ?? "")

    expect(html).toContain("platformLauncherTargets={")
    expect(html).toContain("'organization-review':{label:'İşletme başvuruları incelemesi',target:'organization-review-panel'}")
    expect(html).toContain("'organization-provision':{label:'Kuruluş oluşturma',target:'provision'}")
    expect(html).toContain("'store-approvals':{label:'Platform mağaza onayları',target:'store-approval-panel'}")
    expect(html).toContain("'store-renames':{label:'Mağaza ad/bağlantı değişiklikleri',target:'store-rename-review-panel'}")
    expect(html).toContain("'store-name-transfers':{label:'Mağaza ad/bağlantı hakkı devri',target:'platform-store-name-transfer-panel'}")
    expect(html).toContain("'store-closings':{label:'Platform mağaza kapatma süreci',target:'platform-closing-panel'}")
    expect(html).toContain("'store-closing-reviews':{label:'Bağımsız mağaza kapatma incelemesi',target:'platform-closing-review-panel'}")
    expect(html).toContain("'platform-mfa':{label:'Platform için MFA politikası',target:'mfa-platform'}")
    expect(html).toContain("'session-policy':{label:'Oturum zaman aşımı politikası',target:'platform-session-policy-panel'}")
    expect(html).toContain("'platform-smtp':{label:'Platform SMTP ve bildirim ayarları',target:'smtp-platform'}")
    expect(html).toContain("'store-policy':{label:'Şirket mağaza başvuru hakkı yönetimi',target:'platform-store-policy-panel'}")
    expect(html).toContain("'job-moderation':{label:'İş ilanları moderasyonu',target:'platform-job-board-panel'}")
    expect(html).toContain("data.available_ids.length<=13")
    expect(html).toContain("await loadPlatformJobBoard()")

    for (const targetId of [
      "organization-review-panel",
      "provision",
      "store-approval-panel",
      "store-rename-review-panel",
      "platform-store-name-transfer-panel",
      "platform-closing-panel",
      "platform-closing-review-panel",
      "mfa-platform",
      "platform-session-policy-panel",
      "smtp-platform",
      "platform-store-policy-panel",
    ]) {
      expect(html).toContain(`id="${targetId}"`)
    }

    expect(html).toContain("function clearPlatformLauncher()")
    expect(html).toContain("function validPlatformLauncherResponse(data)")
    expect(html).toContain("async function loadPlatformLauncher()")
    expect(html).toContain("async function savePlatformLauncher(apps,collapsed,notice)")
    expect(html).toContain("function renderPlatformLauncher(restore=null)")

    expect(html).toContain("void loadPlatformLauncher()")
    expect(html).toContain("clearPlatformLauncher()")
  })

  it("does not render page when disabled", async () => {
    ;(enabled as jest.Mock).mockReturnValue(false)
    const res = response()
    await GET(htmlReq, res)
    expect(res.status).toHaveBeenCalledWith(503)
  })
})

describe("Platform launcher write ownership and readback (VM client tests)",()=>{
  const ids=["organization-review","store-approvals"]
  const initial={available_ids:ids,app_ids:ids,collapsed_ids:[],version:3}
  const saved={...initial,app_ids:[...ids].reverse(),collapsed_ids:[ids[0]],version:4}
  function fixture(){
    const reset={disabled:false},panel={hidden:true},workspace={hidden:false}
    const notice={textContent:""},list={replaceChildren:jest.fn()},render=jest.fn()
    const api=jest.fn().mockResolvedValueOnce(initial)
    const ctx:any={viewEpoch:1,currentPersonId:"person_A",document:{hidden:false,getElementById:()=>null},
      el:(id:string)=>({"platform-launcher-panel":panel,"platform-launcher-list":list,
        "platform-launcher-reset":reset,"platform-launcher-status":notice,workspace} as Record<string,unknown>)[id],
      api,status:jest.fn(),renderPlatformLauncher:render}
    const start=scriptLaunchers.indexOf("  // Platform admin launcher:")
    const end=scriptLaunchers.indexOf("  function renderPlatformLauncher(",start)
    expect(start).toBeGreaterThanOrEqual(0);expect(end).toBeGreaterThan(start)
    const client=runInNewContext(scriptLaunchers.slice(start,end)+
      ";({load:loadPlatformLauncher,clear:clearPlatformLauncher,save:savePlatformLauncher,"+
      "state:()=>({data:platformLauncherData,busy:platformLauncherBusy,pending:platformLauncherPending})})",ctx)
    return {ctx,client,api,notice,reset,panel,render,write:()=>client.save(saved.app_ids,saved.collapsed_ids,"saved")}
  }
  it.each(["uncertain","conflict","version","order","collapse","malformed"])(
    "%s blocks repeat POST until a valid fresh GET",async kind=>{
      const f=fixture();await f.client.load()
      if(kind==="uncertain"||kind==="conflict")f.api.mockRejectedValueOnce(Object.assign(Error("fault"),
        kind==="uncertain"?{uncertain:true}:{httpStatus:409}))
      else f.api.mockResolvedValueOnce(kind==="version"?{...saved,version:3}:kind==="order"?
        {...saved,app_ids:ids}:kind==="collapse"?{...saved,collapsed_ids:[]}:null)
      await f.write();expect(f.client.state().busy).toBe(true)
      expect(f.client.state().data).toBe(initial);await f.write();expect(f.api).toHaveBeenCalledTimes(2)
      f.api.mockRejectedValueOnce(Error("read failure"));await f.client.load()
      expect(f.client.state().data).toBeNull();await f.write();expect(f.api).toHaveBeenCalledTimes(3)
      f.api.mockResolvedValueOnce(saved);await f.client.load()
      expect(f.client.state()).toEqual({data:saved,busy:false,pending:false})
    })
  it("exact acknowledgement updates the layout; concurrent read and write do not supersede pending POST",async()=>{
    const f=fixture();await f.client.load()
    let resolve!: (v:unknown)=>void
    f.api.mockImplementationOnce(()=>new Promise(r=>{resolve=r}))
    const pending=f.write();await f.client.load();await f.write()
    expect(f.api).toHaveBeenCalledTimes(2);expect(f.reset.disabled).toBe(true)
    resolve(saved);await pending
    expect(f.client.state()).toEqual({data:saved,busy:false,pending:false})
    expect(f.notice.textContent).toBe("saved")
  })
  it.each([401,403])("HTTP %i clears private launcher state",async code=>{
    const f=fixture();await f.client.load()
    f.api.mockRejectedValueOnce(Object.assign(Error("denied"),{httpStatus:code}))
    await f.write();expect(f.client.state().data).toBeNull();expect(f.panel.hidden).toBe(true)
    expect(f.reset.disabled).toBe(true)
  })
  it.each(["success","failure"])("old Person %s cannot repaint or unlock a new pending write",async outcome=>{
    const f=fixture();await f.client.load()
    let settle!: ()=>void
    f.api.mockImplementationOnce(()=>new Promise((resolve,reject)=>{
      settle=()=>outcome==="success"?resolve(saved):reject(Error("old failure"))
    }))
    const old=f.write();f.client.clear();f.ctx.viewEpoch++;f.ctx.currentPersonId="person_B"
    f.api.mockResolvedValueOnce(initial);await f.client.load()
    let resolve!: (v:unknown)=>void
    f.api.mockImplementationOnce(()=>new Promise(r=>{resolve=r}))
    const next=f.write();f.notice.textContent="new pending";settle();await old
    expect(f.notice.textContent).toBe("new pending");expect(f.client.state().pending).toBe(true)
    resolve(saved);await next;expect(f.client.state().busy).toBe(false)
  })
})

describe("Platform launcher focus ownership through real render and save (DOM double)",()=>{
  const ids=["organization-review","store-approvals"]
  const initial={available_ids:ids,app_ids:ids,collapsed_ids:[],version:3}
  function fixture(){
    const doc:any={hidden:false,activeElement:null}
    const make=(tag:string):any=>{
      const n:any={tag,dataset:{},children:[],parent:null,disabled:false,hidden:false,
        textContent:"",setAttribute:jest.fn(),classList:{toggle:jest.fn()},
        append(...children:any[]){for(const c of children){c.parent=n;n.children.push(c)}},
        contains(c:any):boolean{return c===n||n.children.some((x:any)=>x.contains(c))},
        replaceChildren(){if(n.contains(doc.activeElement))doc.activeElement=body;n.children=[]},
        closest(){return n.tag==="li"?n:n.parent?.closest()??null},
        querySelectorAll(tag:string):any[]{return n.children.flatMap((c:any)=>[...(c.tag===tag?[c]:[]),...c.querySelectorAll(tag)])},
        focus(){if(!n.disabled&&!n.hidden)doc.activeElement=n}
      };return n
    }
    const body=make("body"),reset=make("button"),panel=make("section"),workspace=make("section")
    const notice=make("p"),list=make("ol"),other=make("button"),publicStatus=make("p")
    panel.append(notice,list,reset);workspace.append(panel,other);body.append(workspace,publicStatus)
    doc.activeElement=body;doc.createElement=make;doc.getElementById=()=>null
    const api=jest.fn().mockResolvedValueOnce(initial)
    const ctx:any={viewEpoch:1,currentPersonId:"person_A",document:doc,
      el:(id:string)=>({"platform-launcher-panel":panel,"platform-launcher-list":list,
        "platform-launcher-reset":reset,"platform-launcher-status":notice,workspace,status:publicStatus} as Record<string,unknown>)[id],
      api,status:(text:string)=>{publicStatus.textContent=text}}
    const start=scriptLaunchers.indexOf("  // Platform admin launcher:")
    expect(start).toBeGreaterThanOrEqual(0)
    const client=runInNewContext(scriptLaunchers.slice(start)+
      ";({load:loadPlatformLauncher,clear:clearPlatformLauncher,save:savePlatformLauncher})",ctx)
    const control=(id:string,action:string)=>list.children.find((c:any)=>c.dataset.platformApp===id)
      .querySelectorAll("button").find((c:any)=>c.dataset.platformAction===action)
    return {doc,api,ctx,client,control,reset,notice,list,other,publicStatus,panel}
  }
  it.each(["toggle","down","reset"])("restores %s focus after a valid write with real render",async action=>{
    const f=fixture();await f.client.load()
    const original=action==="reset"?f.reset:f.control(ids[0],action)
    original.focus()
    let resolve!: (v:unknown)=>void
    f.api.mockImplementationOnce(()=>new Promise(r=>{resolve=r}))
    const apps=action==="down"?[...ids].reverse():ids
    const collapsed=action==="toggle"?[ids[0]]:[]
    const pending=f.client.save(apps,collapsed,"saved")
    expect(f.doc.activeElement).toBe(f.notice)
    expect(f.reset.disabled).toBe(true)
    expect(f.list.querySelectorAll("button").every((b:any)=>b.disabled)).toBe(true)
    await f.client.save(apps,collapsed,"repeat");expect(f.api).toHaveBeenCalledTimes(2)
    resolve({...initial,app_ids:apps,collapsed_ids:collapsed,version:4});await pending
    // After moving to the bottom, Down is unavailable: use the same card's toggle.
    expect(f.doc.activeElement).toBe(action==="reset"?f.reset:f.control(ids[0],"toggle"))
    expect(f.notice.textContent).toBe("saved")
  })
  it.each(["uncertain","conflict","denied","definite"])("safe accessible focus on %s",async kind=>{
    const f=fixture();await f.client.load();f.control(ids[0],"toggle").focus()
    f.api.mockRejectedValueOnce(Object.assign(Error("fault"),kind==="uncertain"?{uncertain:true}:
      {httpStatus:kind==="conflict"?409:kind==="denied"?403:400}))
    await f.client.save(ids,[ids[0]],"saved")
    expect(f.doc.activeElement).toBe(kind==="denied"?f.publicStatus:kind==="definite"?f.control(ids[0],"toggle"):f.notice)
    expect(f.reset.disabled).toBe(kind!=="definite")
  })
  it.each(["move elsewhere","new Person"])("does not steal focus after %s",async mode=>{
    const f=fixture();await f.client.load();f.control(ids[0],"toggle").focus()
    let resolve!: (v:unknown)=>void
    f.api.mockImplementationOnce(()=>new Promise(r=>{resolve=r}))
    const pending=f.client.save(ids,[ids[0]],"saved")
    if(mode==="new Person"){
      f.client.clear();f.ctx.viewEpoch++;f.ctx.currentPersonId="person_B"
      f.api.mockResolvedValueOnce(initial);await f.client.load()
    }
    f.other.focus();resolve({...initial,collapsed_ids:[ids[0]],version:4});await pending
    expect(f.doc.activeElement).toBe(f.other)
  })
})


describe("Platform Job Board moderation launcher target loading", () => {
  function fixture(loader: () => Promise<void>) {
    const target = {
      hidden: true,
      setAttribute: jest.fn(),
      scrollIntoView: jest.fn(),
      focus: jest.fn(),
    }
    const status = { textContent: "" }
    const context: any = {
      document: { getElementById: jest.fn(() => target) },
      window: { location: { assign: jest.fn() } },
      el: (id: string) => ({ "platform-launcher-status": status } as Record<string, unknown>)[id],
      openNameTransfer: jest.fn().mockResolvedValue(true),
      loadPlatformJobBoard: jest.fn(loader),
    }
    const start = scriptLaunchers.indexOf("  async function openPlatformLauncherTarget(")
    const end = scriptLaunchers.indexOf("  function clearPlatformLauncher()", start)
    expect(start).toBeGreaterThanOrEqual(0)
    expect(end).toBeGreaterThan(start)
    const open = runInNewContext(
      scriptLaunchers.slice(start, end) + ";openPlatformLauncherTarget",
      context,
    )
    const live = jest.fn(() => true)
    const data = { available_ids: ["job-moderation"] }
    const link = { disabled: false, hidden: false }
    const meta = { target: "platform-job-board-panel" }
    return { open, context, target, status, live, data, link, meta }
  }

  it("loads the moderation queue after the platform task projection grants access", async () => {
    const f = fixture(async () => { f.target.hidden = false })
    await f.open("job-moderation", f.meta, f.link, f.live, f.data)
    expect(f.context.loadPlatformJobBoard).toHaveBeenCalledTimes(1)
    expect(f.target.scrollIntoView).toHaveBeenCalledWith({ block: "start" })
    expect(f.target.focus).toHaveBeenCalledTimes(1)
  })

  it("does not expose a moderation panel when the permissioned load fails", async () => {
    const f = fixture(async () => { f.status.textContent = "Access denied" })
    await f.open("job-moderation", f.meta, f.link, f.live, f.data)
    expect(f.target.focus).not.toHaveBeenCalled()
    expect(f.status.textContent).toBe("Access denied")
  })

  it("does not start a moderation load when the platform permission is stale", async () => {
    const f = fixture(async () => { f.target.hidden = false })
    f.live.mockReturnValue(false)
    await f.open("job-moderation", f.meta, f.link, f.live, f.data)
    expect(f.context.loadPlatformJobBoard).not.toHaveBeenCalled()
  })
})
