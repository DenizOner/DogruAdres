import { GET, POST } from "../../../../api/organization/launcher/route"
import { scriptLaunchers } from "../script"
import { scriptInvitations } from "../../invitations/script"
import { runInNewContext } from "node:vm"
import { access, csrf, enabled, sessionToken } from "../../../../infrastructure/http/security"
import { CompanyLauncherConflict, CompanyLauncherInvalid, companyLauncherAvailable, companyLauncherProject, companyLauncherValidate } from "../../../../modules/dogruadres-access/launchers/company-launcher"

jest.mock("../../../../infrastructure/http/security", () => ({
  access: jest.fn(), csrf: jest.fn(), enabled: jest.fn(), sessionToken: jest.fn(),
}))

describe("B20 company launcher current Person x Organization HTTP contract", () => {
  const service = {
    personalCompanyLauncher: jest.fn(),
    personalSaveCompanyLauncher: jest.fn(),
  }
  const org = "daorg_TEST_A"
  const ownerApps=companyLauncherAvailable("owner")
  const entry = { organization_id: org, ...companyLauncherProject({app_ids:ownerApps,collapsed_ids:[],version:1},ownerApps) }
  const request = (query: unknown = {organization:org},body: unknown = {}) => ({
    query,body,headers:{},scope:{resolve:jest.fn()},
  }) as any
  const response = () => {
    const res: any = {}
    res.setHeader=jest.fn().mockReturnValue(res)
    res.status=jest.fn().mockReturnValue(res)
    res.json=jest.fn().mockReturnValue(res)
    return res
  }
  beforeEach(() => {
    jest.resetAllMocks()
    ;(enabled as jest.Mock).mockReturnValue(true)
    ;(csrf as jest.Mock).mockResolvedValue(true)
    ;(sessionToken as jest.Mock).mockReturnValue("t".repeat(43))
    ;(access as jest.Mock).mockReturnValue(service)
    service.personalCompanyLauncher.mockResolvedValue(entry)
    service.personalSaveCompanyLauncher.mockResolvedValue({...entry,version:2})
  })

  it("exposes the Job Board destination only from the server-derived permission projection", () => {
    expect(companyLauncherAvailable("member")).not.toContain("job-board")
    expect(companyLauncherAvailable("member", true)).toContain("job-board")
    expect(scriptInvitations).toContain("'job-board':{label:'İş ilanları',target:'company-job-board-panel'}")
    expect(scriptLaunchers).toContain("data.available_ids.length<=9")
    expect(scriptLaunchers).toContain("await loadJobBoardOrganization(scope.org,scope.organizationRequest)")
  })

  it("rejects a forged Organization selector or Seller selector without touching persistence",async()=>{
    const invalid = request({organization:"../../foreign"})
    const res=response()
    await GET(invalid,res)
    expect(res.status).toHaveBeenCalledWith(400)
    expect(service.personalCompanyLauncher).not.toHaveBeenCalled()
    const seller=request()
    seller.headers["x-seller-id"]="sel_foreign"
    await GET(seller,res)
    expect(res.status).toHaveBeenCalledWith(400)
    expect(service.personalCompanyLauncher).not.toHaveBeenCalled()
  })

  it("GET returns scoped existing functions from the verified service, no-store",async()=>{
    const res=response()
    await GET(request(),res)
    expect(service.personalCompanyLauncher).toHaveBeenCalledWith("t".repeat(43),org)
    expect(res.setHeader).toHaveBeenCalledWith("Cache-Control","no-store")
    expect(res.status).toHaveBeenCalledWith(200)
    expect(res.json).toHaveBeenCalledWith(entry)
    expect(res.json).not.toHaveBeenCalledWith(expect.objectContaining({password:"secret"}))
  })

  it("does not disclose any private navigation to a revoked or foreign Person",async()=>{
    const res=response()
    service.personalCompanyLauncher.mockResolvedValue(null)
    await GET(request(),res)
    expect(res.status).toHaveBeenCalledWith(403)
    expect(res.json).toHaveBeenCalledWith({message:"Access denied"})
  })

  it("CSRF and unknown apps fail without entering a writable service",async()=>{
    const data={organization:org,app_ids:entry.app_ids,collapsed_ids:[],expected_version:0}
    const res=response()
    ;(csrf as jest.Mock).mockResolvedValue(false)
    await POST(request({},data),res)
    expect(res.status).toHaveBeenCalledWith(403)
    expect(service.personalSaveCompanyLauncher).not.toHaveBeenCalled()
    ;(csrf as jest.Mock).mockResolvedValue(true)
    await POST(request({}, {...data,app_ids:["organization","vendor"]}),res)
    expect(res.status).toHaveBeenCalledWith(400)
    expect(service.personalSaveCompanyLauncher).not.toHaveBeenCalled()
  })

  it("saves only explicit typed Person x Organization preference and returns the new version",async()=>{
    const data={organization:org,app_ids:entry.app_ids,collapsed_ids:["organization"],expected_version:1}
    const res=response()
    await POST(request({},data),res)
    expect(service.personalSaveCompanyLauncher).toHaveBeenCalledWith("t".repeat(43),data)
    expect(res.status).toHaveBeenCalledWith(200)
    expect(res.json).toHaveBeenCalledWith({...entry,version:2})
  })

  it("CAS conflict 409 and disallowed live role 400 are safe and never return secrets",async()=>{
    const data={organization:org,app_ids:entry.app_ids,collapsed_ids:[],expected_version:1}
    const res=response()
    service.personalSaveCompanyLauncher.mockRejectedValueOnce(new CompanyLauncherConflict())
    await POST(request({},data),res)
    expect(res.status).toHaveBeenCalledWith(409)
    expect(res.json).toHaveBeenCalledWith({message:"Launcher changed; reload before saving"})
    service.personalSaveCompanyLauncher.mockRejectedValueOnce(new CompanyLauncherInvalid())
    await POST(request({},data),res)
    expect(res.status).toHaveBeenCalledWith(400)
    expect(res.json).toHaveBeenCalledWith({message:"Invalid preference"})
  })

  it.each([["owner",9],["member",6],["member with a Job Board grant",7]] as const)("round trips real %s projection and live-role validator (%i apps)",async(role,count)=>{
    const allowed=companyLauncherAvailable(role,role==="member with a Job Board grant")
    expect(allowed).toHaveLength(count)
    service.personalCompanyLauncher.mockResolvedValue({organization_id:org,...companyLauncherProject(null,allowed)})
    service.personalSaveCompanyLauncher.mockImplementation(async(_token,data)=>{
      const checked=companyLauncherValidate(data.app_ids,data.collapsed_ids,data.expected_version,allowed)
      return {organization_id:org,...companyLauncherProject({...checked,version:1},allowed)}
    })
    const read=response();await GET(request(),read)
    const projected=read.json.mock.calls[0][0]
    const data={organization:org,app_ids:[...projected.app_ids].reverse(),collapsed_ids:[projected.app_ids[0]],expected_version:projected.version}
    const saved=response();await POST(request({},data),saved)
    expect(saved.status).toHaveBeenCalledWith(200)
    expect(saved.json).toHaveBeenCalledWith({organization_id:org,app_ids:data.app_ids,collapsed_ids:data.collapsed_ids,available_ids:allowed,version:1})
    const denied=response();await POST(request({}, {...data,app_ids:role==="member"?ownerApps:data.app_ids.slice(1)}),denied)
    expect(denied.status).toHaveBeenCalledWith(400)
    expect(denied.json).toHaveBeenCalledWith({message:"Invalid preference"})
  })

  it("unavailable service never claims a successful save",async()=>{
    const res=response()
    const data={organization:org,app_ids:entry.app_ids,collapsed_ids:[],expected_version:0}
    service.personalSaveCompanyLauncher.mockRejectedValueOnce(new Error("private-database-error"))
    await POST(request({},data),res)
    expect(res.status).toHaveBeenCalledWith(503)
    expect(res.json).toHaveBeenCalledWith({
      message:"Outcome uncertain; read current launcher before retrying",
    })
  })
})


describe("Company drag proposal order",()=>{
  const start=scriptLaunchers.indexOf("  function companyOrderAt(")
  const end=scriptLaunchers.indexOf("  function beginCompanyMove(",start)
  const order=runInNewContext(scriptLaunchers.slice(start,end)+";companyOrderAt") as
    (ids:string[],id:string,to:number)=>string[]|null
  it("moves in both directions without changing the saved response",()=>{
    const initial=Object.freeze(["organization","vehicles","memberships"])
    expect(order([...initial],"organization",2)).toEqual(["vehicles","memberships","organization"])
    expect(order([...initial],"memberships",0)).toEqual(["memberships","organization","vehicles"])
    const saved=[...initial];order(saved,"vehicles",0);expect(saved).toEqual(initial)
  })
  it.each([["vehicles",1],["foreign",0],["vehicles",-1],["vehicles",3],["vehicles",0.5]])("rejects unchanged or invalid proposal %s/%s",(id,to)=>{
    expect(order(["organization","vehicles","memberships"],id as string,to as number)).toBeNull()
  })
})


describe("Company gesture scope and cancellation (client unit, not Chrome acceptance)",()=>{
  function fixture(){
    const ids=["organization","vehicles","memberships"]
    const cards=ids.map(id=>{
      const classes=new Set<string>()
      const card={dataset:{companyApp:id},classList:{
        add:(v:string)=>classes.add(v),remove:(v:string)=>classes.delete(v),contains:(v:string)=>classes.has(v)
      }}
      return {...card,closest:()=>card}
    })
    const fields=new Map<string,string>()
    const capture=new Set<number>()
    const handle:any={
      isConnected:true,closest:()=>cards[1],focus:jest.fn(),
      setAttribute:(k:string,v:string)=>fields.set(k,v),
      setPointerCapture:(id:number)=>capture.add(id),
      hasPointerCapture:(id:number)=>capture.has(id),
      releasePointerCapture:(id:number)=>capture.delete(id),
    }
    const status={textContent:""}
    const panel={hidden:false},workspace={hidden:false}
    const data={organization_id:"daorg_A",app_ids:ids,collapsed_ids:["memberships"],version:2}
    const save=jest.fn()
    const document={hidden:false,elementFromPoint:jest.fn(()=>cards[0])}
    const context:any={
      companyLauncherData:data,companyLauncherBusy:false,companyLauncherRequest:3,organizationRequest:4,
      currentOrg:"daorg_A",currentPersonId:"daprs_A",viewEpoch:5,
      document,companyLauncherTargets:Object.fromEntries(ids.map(id=>[id,{label:id}])),
      el:(id:string)=>({"company-launcher-list":{children:cards},"company-launcher-status":status,
        "company-launcher-panel":panel,workspace} as Record<string,unknown>)[id],
      saveCompanyLauncher:save,
    }
    const start=scriptLaunchers.indexOf("  function companyMoveCurrent(")
    const end=scriptLaunchers.indexOf("  function renderCompanyLauncher(",start)
    expect(start).toBeGreaterThanOrEqual(0);expect(end).toBeGreaterThan(start)
    const wire=runInNewContext("let companyMove=null;"+scriptLaunchers.slice(start,end)+";wireCompanyHandle",context)
    wire(handle,data,"vehicles")
    const click=()=>handle.onclick({detail:0})
    const key=(name:string,repeat=false)=>handle.onkeydown({key:name,repeat,preventDefault:jest.fn()})
    const pointer={pointerId:7,clientX:1,clientY:1,button:0,isPrimary:true}
    return {data,handle,fields,context,cards,status,save,capture,click,key,pointer}
  }
  it("only a completed keyboard proposal saves once, retaining collapse",()=>{
    const f=fixture();f.click();f.key("ArrowUp")
    expect(f.fields.get("aria-pressed")).toBe("true")
    expect(f.cards[0].classList.contains("da-company-drop-target")).toBe(true)
    expect(f.save).not.toHaveBeenCalled()
    f.click()
    expect(f.save).toHaveBeenCalledTimes(1)
    expect(f.save.mock.calls[0].slice(0,2)).toEqual([["vehicles","organization","memberships"],["memberships"]])
    expect(f.fields.get("aria-pressed")).toBe("false")
    expect(f.data.app_ids).toEqual(["organization","vehicles","memberships"])
  })
  it("Escape and keyboard blur discard a local proposal",()=>{
    const f=fixture();f.click();f.key("ArrowUp");f.key("Escape")
    expect(f.fields.get("aria-pressed")).toBe("false")
    expect(f.cards[0].classList.contains("da-company-drop-target")).toBe(false)
    f.click();f.key("ArrowUp");f.handle.onblur()
    expect(f.save).not.toHaveBeenCalled()
  })
  it("pointer cancellation or lost capture cannot commit on a late pointerup",()=>{
    const f=fixture()
    for(const cancel of ["onpointercancel","onlostpointercapture"]){
      f.handle.onpointerdown(f.pointer);f.handle.onpointermove(f.pointer)
      expect(f.capture.has(7)).toBe(true)
      f.handle[cancel](f.pointer);f.handle.onpointerup(f.pointer)
      expect(f.capture.has(7)).toBe(false)
    }
    expect(f.save).not.toHaveBeenCalled()
  })
  it.each(["currentOrg","currentPersonId","viewEpoch","organizationRequest","companyLauncherRequest"] as const)(
    "late pointer release after %s changes never saves or publishes stale status",key=>{
      const f=fixture();f.handle.onpointerdown(f.pointer);f.handle.onpointermove(f.pointer)
      f.status.textContent="new scope"
      f.context[key]=typeof f.context[key]==="number"?99:"other"
      f.handle.onpointerup(f.pointer)
      expect(f.save).not.toHaveBeenCalled()
      expect(f.status.textContent).toBe("new scope")
      expect(f.capture.size).toBe(0)
    })
  it("a real pointer completion saves once; following physical click does not save or grab",()=>{
    const f=fixture();f.handle.onpointerdown(f.pointer);f.handle.onpointermove(f.pointer)
    f.handle.onpointerup(f.pointer);f.handle.onclick({detail:1})
    expect(f.save).toHaveBeenCalledTimes(1)
    expect(f.fields.get("aria-pressed")).toBe("false")
    expect(f.capture.size).toBe(0)
  })
  it("release outside the launcher is a cancellation",()=>{
    const f=fixture();f.handle.onpointerdown(f.pointer);f.handle.onpointermove(f.pointer)
    f.context.document.elementFromPoint.mockReturnValue(null)
    f.handle.onpointerup(f.pointer)
    expect(f.save).not.toHaveBeenCalled();expect(f.capture.size).toBe(0)
  })
})


describe("Company launcher write outcome ownership (client unit, not runtime proof)",()=>{
  function fixture(reply:()=>Promise<unknown>){
    const current={organization_id:"daorg_A",app_ids:["organization","vehicles"],collapsed_ids:[],version:3}
    const reset={disabled:false},panel={hidden:false},workspace={hidden:false},notice={textContent:""}
    const render=jest.fn(),clear=jest.fn(),status=jest.fn(),api=jest.fn(reply)
    const ctx:any={companyLauncherData:current,currentOrg:"daorg_A",organizationRequest:1,
      viewEpoch:2,currentPersonId:"daprs_A",companyLauncherRequest:3,companyLauncherBusy:false,
      document:{hidden:false},cancelCompanyMove:jest.fn(),renderCompanyLauncher:render,
      clearCompanyLauncher:clear,status,api,validCompanyLauncherResponse:(v:any,org:string)=>!!v&&v.organization_id===org,
      el:(id:string)=>({"company-launcher-reset":reset,"company-launcher-panel":panel,
        workspace,"company-launcher-status":notice} as Record<string,unknown>)[id]}
    const start=scriptLaunchers.indexOf("  async function saveCompanyLauncher(")
    const end=scriptLaunchers.indexOf("  // A gesture is a local proposal only.",start)
    expect(start).toBeGreaterThanOrEqual(0);expect(end).toBeGreaterThan(start)
    const save=runInNewContext(scriptLaunchers.slice(start,end)+";saveCompanyLauncher",ctx)
    const write=()=>save(["vehicles","organization"],[],"saved")
    return {ctx,current,notice,api,render,clear,status,write}
  }
  it.each(["uncertain","conflict","malformed"] as const)("%s requires a new authorized read before another POST",async kind=>{
    const f=fixture(async()=>{
      if(kind==="malformed")return {organization_id:"daorg_A",app_ids:["vehicles","organization"],collapsed_ids:[],version:3}
      throw Object.assign(Error("fault"),kind==="uncertain"?{uncertain:true}:{httpStatus:409})
    })
    await f.write()
    expect(f.ctx.companyLauncherBusy).toBe(true)
    expect(f.ctx.companyLauncherData).toBe(f.current)
    expect(f.notice.textContent).toContain("yeniley")
    await f.write()
    expect(f.api).toHaveBeenCalledTimes(1)
  })
  it("an exact valid acknowledgement unlocks and updates only the saved layout",async()=>{
    const saved={organization_id:"daorg_A",app_ids:["vehicles","organization"],collapsed_ids:[],version:4}
    const f=fixture(async()=>saved);await f.write()
    expect(f.ctx.companyLauncherBusy).toBe(false)
    expect(f.ctx.companyLauncherData).toBe(saved)
    expect(f.notice.textContent).toBe("saved")
  })
  it("denied write clears private launcher and does not repaint old data",async()=>{
    const f=fixture(async()=>{throw Object.assign(Error("denied"),{httpStatus:403})})
    f.clear.mockImplementation(()=>{f.ctx.companyLauncherRequest++;f.ctx.companyLauncherData=null})
    await f.write()
    expect(f.clear).toHaveBeenCalledTimes(1);expect(f.render).not.toHaveBeenCalled()
    expect(f.ctx.companyLauncherData).toBeNull()
  })
  it("a response from a previous Person cannot paint or unlock the next view",async()=>{
    let resolve!: (v:unknown)=>void
    const f=fixture(()=>new Promise(r=>{resolve=r}))
    const pending=f.write();f.ctx.currentPersonId="daprs_B";f.notice.textContent="other"
    resolve({organization_id:"daorg_A",app_ids:["vehicles","organization"],collapsed_ids:[],version:4})
    await pending
    expect(f.render).not.toHaveBeenCalled();expect(f.notice.textContent).toBe("other")
  })
})


describe("Company discrete position selection (WCAG 2.5.7 source regression)",()=>{
  function fixture(){
    const attrs=new Map<string,string>();
    const make=()=>({isConnected:true,disabled:false,hidden:false,dataset:{},textContent:"",
      focus:jest.fn(),setAttribute:jest.fn()}) as any;
    const open=make(),group=make(),buttons:any[]=[];
    open.setAttribute=(k:string,v:string)=>attrs.set(k,v);
    group.hidden=true;group.append=(button:any)=>buttons.push(button);
    group.querySelector=()=>buttons.find(b=>!b.disabled);
    group.contains=(node:any)=>buttons.includes(node);
    group.addEventListener=(event:string,handler:any)=>{if(event==='focusout')group.onfocusout=handler;};
    const data={app_ids:["organization","vehicles","memberships"],collapsed_ids:["memberships"],version:2};
    const panel={hidden:false},workspace={hidden:false};
    const save=jest.fn(),cancel=jest.fn();
    const ctx:any={companyLauncherData:data,companyLauncherRequest:3,organizationRequest:4,
      viewEpoch:5,currentPersonId:"daprs_A",currentOrg:"daorg_A",companyLauncherBusy:false,companyMove:null,
      companyLauncherTargets:{vehicles:{label:"Vehicles"}},
      document:{hidden:false,createElement:make},
      el:(id:string)=>({"company-launcher-panel":panel,workspace} as Record<string,unknown>)[id],
      cancelCompanyMove:cancel,saveCompanyLauncher:save,
    };
    const orderStart=scriptLaunchers.indexOf("  function companyOrderAt(");
    const orderEnd=scriptLaunchers.indexOf("  function beginCompanyMove(",orderStart);
    const start=scriptLaunchers.indexOf("  function wireCompanyPosition(");
    const end=scriptLaunchers.indexOf("  function renderCompanyLauncher(",start);
    expect(orderStart).toBeGreaterThanOrEqual(0);expect(orderEnd).toBeGreaterThan(orderStart);
    expect(start).toBeGreaterThanOrEqual(0);expect(end).toBeGreaterThan(start);
    const wire=runInNewContext(scriptLaunchers.slice(orderStart,orderEnd)+scriptLaunchers.slice(start,end)+";wireCompanyPosition",ctx);
    wire(open,group,data,"vehicles");
    return {open,group,buttons,attrs,ctx,data,save,cancel,panel,workspace};
  }
  it("opening, current position and closing do not write; explicit target saves once and restores opener focus",()=>{
    const f=fixture();f.open.onclick();
    expect(f.group.hidden).toBe(false);expect(f.attrs.get("aria-expanded")).toBe("true");
    expect(f.buttons[0].focus).toHaveBeenCalled();expect(f.buttons[1].disabled).toBe(true);
    f.buttons[1].onclick();expect(f.save).not.toHaveBeenCalled();
    f.open.onclick();expect(f.group.hidden).toBe(true);expect(f.save).not.toHaveBeenCalled();
    f.open.onclick();f.buttons[2].onclick();f.buttons[2].onclick();
    expect(f.save).toHaveBeenCalledTimes(1);
    expect(f.save.mock.calls[0].slice(0,2)).toEqual([["organization","memberships","vehicles"],["memberships"]]);
    expect(f.data.app_ids).toEqual(["organization","vehicles","memberships"]);
    expect(f.group.hidden).toBe(true);expect(f.open.focus).toHaveBeenCalled();
  });
  it("Escape and focus leaving cancel without writing",()=>{
    const f=fixture();f.open.onclick();
    f.group.onkeydown({key:"Escape",preventDefault:jest.fn()});
    expect(f.group.hidden).toBe(true);expect(f.open.focus).toHaveBeenCalled();
    f.open.onclick();f.group.onfocusout({relatedTarget:f.buttons[2]});
    expect(f.group.hidden).toBe(false);
    f.group.onfocusout({relatedTarget:null});
    expect(f.group.hidden).toBe(true);f.buttons[0].onclick();
    expect(f.save).not.toHaveBeenCalled();
  });
  it.each(["currentOrg","currentPersonId","viewEpoch","organizationRequest","companyLauncherRequest","companyLauncherData","companyLauncherBusy","companyMove"] as const)(
    "late selection after %s changes cannot write",key=>{
      const f=fixture();f.open.onclick();f.ctx[key]=typeof f.ctx[key]==="number"?99:key==="companyLauncherBusy"?true:"new";
      f.buttons[0].onclick();expect(f.save).not.toHaveBeenCalled();
    });
  it.each(["hiddenDocument","hiddenWorkspace","hiddenPanel","detached","disabled"] as const)(
    "rejects %s position activation",kind=>{
      const f=fixture();f.open.onclick();
      if(kind==="hiddenDocument")f.ctx.document.hidden=true;
      if(kind==="hiddenWorkspace")f.workspace.hidden=true;
      if(kind==="hiddenPanel")f.panel.hidden=true;
      if(kind==="detached")f.open.isConnected=false;
      if(kind==="disabled")f.open.disabled=true;
      f.buttons[0].onclick();expect(f.save).not.toHaveBeenCalled();
    });
});


describe("Company Job Board launcher target loading", () => {
  function fixture(loader: () => Promise<void>) {
    const target = {
      hidden: true,
      closest: jest.fn(() => null),
      classList: { contains: jest.fn(() => false) },
      setAttribute: jest.fn(),
      scrollIntoView: jest.fn(),
      focus: jest.fn(),
    }
    const workspace = { hidden: false }
    const launcherPanel = { hidden: false }
    const boardStatus = { textContent: "" }
    const launcherStatus = { textContent: "" }
    const data = { app_ids: ["job-board"], version: 1 }
    const scope = {
      request: 3,
      organizationRequest: 4,
      epoch: 5,
      person: "daprs_A",
      org: "daorg_A",
    }
    const context: any = {
      companyLauncherData: data,
      companyLauncherRequest: 3,
      organizationRequest: 4,
      viewEpoch: 5,
      currentPersonId: "daprs_A",
      currentOrg: "daorg_A",
      companyLauncherBusy: false,
      document: { hidden: false, getElementById: jest.fn(() => target) },
      el: (id: string) => ({
        workspace,
        "company-launcher-panel": launcherPanel,
        "company-launcher-status": launcherStatus,
        "company-job-board-status": boardStatus,
      } as Record<string, unknown>)[id],
      loadJobBoardOrganization: jest.fn(loader),
    }
    const start = scriptLaunchers.indexOf("  async function openCompanyLauncherTarget(")
    const end = scriptLaunchers.indexOf("  function clearCompanyLauncher()", start)
    expect(start).toBeGreaterThanOrEqual(0)
    expect(end).toBeGreaterThan(start)
    const open = runInNewContext(
      scriptLaunchers.slice(start, end) + ";openCompanyLauncherTarget",
      context,
    )
    const link = { hidden: false, disabled: false, isConnected: true }
    return { open, context, target, data, scope, link, boardStatus, launcherStatus }
  }

  it("loads and opens the Company panel only after the scoped Organization read succeeds", async () => {
    const f = fixture(async () => {
      f.target.hidden = false
    })
    await f.open("job-board", { target: "company-job-board-panel" }, f.link, f.data, f.scope)
    expect(f.context.loadJobBoardOrganization).toHaveBeenCalledWith("daorg_A", 4)
    expect(f.target.scrollIntoView).toHaveBeenCalledWith({ block: "start" })
    expect(f.target.focus).toHaveBeenCalledTimes(1)
  })

  it("keeps a denied panel closed and preserves the Job Board's own error status", async () => {
    const f = fixture(async () => {
      f.boardStatus.textContent = "Access denied"
    })
    await f.open("job-board", { target: "company-job-board-panel" }, f.link, f.data, f.scope)
    expect(f.target.focus).not.toHaveBeenCalled()
    expect(f.boardStatus.textContent).toBe("Access denied")
    expect(f.launcherStatus.textContent).toBe("")
  })

  it("does not open a stale response after the selected Organization changes during loading", async () => {
    const f = fixture(async () => {
      f.target.hidden = false
      f.context.currentOrg = "daorg_B"
    })
    await f.open("job-board", { target: "company-job-board-panel" }, f.link, f.data, f.scope)
    expect(f.target.focus).not.toHaveBeenCalled()
  })
})
