import {runInNewContext} from "node:vm"
import {scriptPlatformExtras} from "../console/scripts/platform-extras"
import {scriptApiClient} from "../console/scripts/api-client"

describe("Name transfer panel request ownership (client unit, not runtime proof)",()=>{
  function fixture(){
    const prefix="platform-store-name-transfer-"
    const panel={hidden:true},workspace={hidden:false},status={textContent:""},launcherStatus={textContent:""}
    const preview:any={disabled:false},submit:any={disabled:false}
    const values:Record<string,string>={source_application_id:"source",source_seller_id:"s1",
      target_application_id:"target",target_seller_id:"s2",expected_name:"Name",expected_handle:"name",reason:"fixture reason"}
    const form:any={elements:{expected_name:{value:""},expected_handle:{value:""}},reset:jest.fn()}
    const api=jest.fn(async(_path:string,_options?:any):Promise<any>=>({available_ids:["store-name-transfers"]}))
    const nodes:Record<string,any>={workspace,"platform-launcher-status":launcherStatus,
      [prefix+"panel"]:panel,[prefix+"status"]:status,[prefix+"form"]:form,[prefix+"preview"]:preview,[prefix+"submit"]:submit}
    const ctx:any={el:(id:string)=>nodes[id],currentPersonId:"A",viewEpoch:1,document:{hidden:false},api,
      validPlatformLauncherResponse:(x:any)=>Array.isArray(x?.available_ids),
      FormData:class{get(k:string){return values[k]??""}},URLSearchParams,
      crypto:{getRandomValues:(a:Uint8Array)=>a.fill(1)},Uint8Array}
    const start=scriptPlatformExtras.indexOf("  let transferRequest=")
    expect(start).toBeGreaterThanOrEqual(0)
    const end=scriptPlatformExtras.lastIndexOf("  }")
    expect(end).toBeGreaterThan(start)
    const funcs=runInNewContext(scriptPlatformExtras.slice(start)+";({openNameTransfer,clearNameTransfer})",ctx)
    const open=()=>funcs.openNameTransfer()
    const read=()=>preview.onclick()
    const write=()=>form.onsubmit({target:form,preventDefault:()=>{}})
    const pending=()=>{
      let resolve!:(v:any)=>void,reject!:(e:any)=>void
      api.mockImplementationOnce(()=>new Promise((a,b)=>{resolve=a;reject=b}))
      return {resolve:(v:any)=>resolve(v),reject:(e:any)=>reject(e)}
    }
    const assigned={status:"assigned",transfer_id:"dastr_"+"01".repeat(16),native_status:"suspended",awaiting_source_rename:true}
    return {ctx,api,panel,status,launcherStatus,preview,submit,form,open,read,write,pending,assigned,clear:funcs.clearNameTransfer}
  }
  it("duplicate opening keeps the original live grant read as owner",async()=>{
    const f=fixture(),p=f.pending(),first=f.open()
    expect(await f.open()).toBe(false);expect(f.api).toHaveBeenCalledTimes(1)
    p.resolve({available_ids:["store-name-transfers"]});expect(await first).toBe(true)
    expect(f.panel.hidden).toBe(false);expect(f.submit.disabled).toBe(false)
  })
  it.each([true,false])("pending preview survives launcher re-entry; successful=%s",async success=>{
    const f=fixture();await f.open()
    const p=f.pending(),first=f.read()
    expect(f.preview.disabled).toBe(true);expect(f.submit.disabled).toBe(true)
    expect(await f.open()).toBe(false);await f.write()
    expect(f.api).toHaveBeenCalledTimes(2);expect(f.panel.hidden).toBe(false)
    if(success)p.resolve({source:{name:"Name",handle:"name"},target:{name:"Target"},warning:"Warning"})
    else p.reject(Object.assign(Error("preview rejected"),{httpStatus:409}))
    await first
    expect(f.preview.disabled).toBe(false);expect(f.submit.disabled).toBe(false)
    expect(f.status.textContent).toContain(success?"Uygun:":"preview rejected")
  })
  it.each(["assigned","rejected","uncertain","malformed"] as const)("pending POST survives re-entry: %s",async kind=>{
    const f=fixture();await f.open()
    const p=f.pending(),first=f.write()
    expect(f.submit.disabled).toBe(true);expect(await f.open()).toBe(false)
    await f.write();await f.read();expect(f.api).toHaveBeenCalledTimes(2)
    if(kind==="assigned")p.resolve(f.assigned)
    else if(kind==="rejected")p.reject(Object.assign(Error("rejected"),{httpStatus:409}))
    else if(kind==="uncertain")p.reject(Object.assign(Error("lost"),{uncertain:true}))
    else p.resolve({status:"assigned",transfer_id:"different"})
    await first
    const unresolved=kind==="uncertain"||kind==="malformed"
    expect(f.submit.disabled).toBe(unresolved)
    if(unresolved){
      expect(f.status.textContent).toContain("Denetim kaydını")
      expect(await f.open()).toBe(true)
      await f.write();expect(f.api.mock.calls.filter(x=>x[1]?.method==="POST")).toHaveLength(1)
      expect(f.submit.disabled).toBe(true)
    }
    if(kind==="assigned")expect(f.form.reset).toHaveBeenCalledTimes(1)
  })
  it("late preview cannot publish to another Person's form or unlock its pending read",async()=>{
    const f=fixture();await f.open();const p=f.pending(),old=f.read()
    f.clear();f.ctx.currentPersonId="B";f.ctx.viewEpoch++
    const n=f.pending(),opening=f.open()
    p.resolve({source:{name:"old secret",handle:"old"},target:{name:"old"}});await old
    expect(f.status.textContent).toBe("");expect(f.submit.disabled).toBe(true)
    n.resolve({available_ids:["store-name-transfers"]});expect(await opening).toBe(true)
    expect(f.form.elements.expected_name.value).toBe("");expect(f.submit.disabled).toBe(false)
  })
  it("concealment cannot admit a second POST before the old result is known",async()=>{
    const f=fixture();await f.open();const p=f.pending(),old=f.write()
    f.clear();f.ctx.viewEpoch++;f.ctx.currentPersonId="B"
    expect(await f.open()).toBe(false);await f.write()
    p.reject(Error("view changed"));await old
    expect(f.status.textContent).toBe("");expect(f.panel.hidden).toBe(true)
    expect(await f.open()).toBe(true);expect(f.status.textContent).not.toContain("dastr_")
    expect(f.submit.disabled).toBe(true);await f.write()
    expect(f.api.mock.calls.filter(x=>x[1]?.method==="POST")).toHaveLength(1)
  })
  it("malformed HTTP write body is uncertain at the shared API boundary",async()=>{
    const start=scriptApiClient.indexOf("  async function api(")
    const end=scriptApiClient.indexOf("  // Hash fragments",start)
    expect(start).toBeGreaterThanOrEqual(0);expect(end).toBeGreaterThan(start)
    const call=runInNewContext(scriptApiClient.slice(start,end)+";api",{viewEpoch:1,csrf:"fixture",fetch:async()=>({status:201,ok:true,json:async()=>null})})
    await expect(call("/platform/store-name-transfers",{method:"POST"})).rejects.toMatchObject({uncertain:true})
  })
})
