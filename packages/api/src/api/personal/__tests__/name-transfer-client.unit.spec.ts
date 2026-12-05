import {runInNewContext} from "node:vm"
import {scriptPlatformExtras} from "../console/scripts/platform-extras"
import {scriptApiClient} from "../console/scripts/api-client"
import {scriptPlatformStoreReviews} from "../console/scripts/platform-store-reviews"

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
    const reviewPanel={hidden:false},rows:any[]=[]
    nodes["store-approval-panel"]=reviewPanel
    const element=(tag:string):any=>({tag,hidden:false,disabled:false,isConnected:true,dataset:{},children:[],value:"",
      textContent:"",setAttribute(){},append(...v:any[]){this.children.push(...v)},prepend(...v:any[]){this.children.unshift(...v)},
      focus(){},checkValidity(){return true},contains(v:any){return this.children.includes(v)}})
    const ctx:any={el:(id:string)=>nodes[id],currentPersonId:"A",viewEpoch:1,
      document:{hidden:false,createElement:element,querySelectorAll:()=>rows.filter(x=>x.isConnected)},api,
      validPlatformLauncherResponse:(x:any)=>Array.isArray(x?.available_ids),
      FormData:class{get(k:string){return values[k]??""}},URLSearchParams,
      crypto:{getRandomValues:(a:Uint8Array)=>a.fill(1),randomUUID:()=>"01010101-0101-0101-0101-010101010101"},Uint8Array,
      window:{confirm:()=>true},storeApprovalRequest:1,clearStoreApprovals:jest.fn(),refreshStoreApprovals:jest.fn()}
    const start=scriptPlatformExtras.indexOf("  let transferRequest=")
    expect(start).toBeGreaterThanOrEqual(0)
    const end=scriptPlatformExtras.lastIndexOf("  }")
    expect(end).toBeGreaterThan(start)
    const rowStart=scriptPlatformStoreReviews.indexOf("  function addExceptionalNameTransfer(")
    const rowEnd=scriptPlatformStoreReviews.indexOf("  async function refreshStoreApprovals(",rowStart)
    expect(rowStart).toBeGreaterThanOrEqual(0);expect(rowEnd).toBeGreaterThan(rowStart)
    const funcs=runInNewContext(scriptPlatformExtras.slice(start)+scriptPlatformStoreReviews.slice(rowStart,rowEnd)+
      ";({openNameTransfer,clearNameTransfer,addExceptionalNameTransfer})",ctx)
    const row=()=>{
      const line=element("p"),list=element("div"),message=element("p")
      funcs.addExceptionalNameTransfer({application_id:"source",seller_id:"s1"},line,message,list)
      const box=list.children[0];rows.push(box)
      const reveal=line.children[0];reveal.onclick()
      const targetApp=box.children[1].children[0],targetSeller=box.children[2].children[0],reason=box.children[3].children[0]
      targetApp.value="target";targetSeller.value="s2";reason.value="fixture reason"
      return {box,preview:box.children[4],submit:box.children[5],status:box.children[6],targetApp,targetSeller,reason,message,reveal}
    }
    const open=()=>funcs.openNameTransfer()
    const read=()=>preview.onclick()
    const write=()=>form.onsubmit({target:form,preventDefault:()=>{}})
    const pending=()=>{
      let resolve!:(v:any)=>void,reject!:(e:any)=>void
      api.mockImplementationOnce(()=>new Promise((a,b)=>{resolve=a;reject=b}))
      return {resolve:(v:any)=>resolve(v),reject:(e:any)=>reject(e)}
    }
    const assigned={status:"assigned",transfer_id:"dastr_"+"01".repeat(16),native_status:"suspended",awaiting_source_rename:true}
    const verified={source:{seller_id:"s1",application_id:"source",status:"suspended",name:"Name",handle:"name",organization_name:"Source"},
      target:{seller_id:"s2",application_id:"target",name:"Target",organization_name:"Target org"}}
    return {ctx,api,panel,status,launcherStatus,preview,submit,form,open,read,write,pending,assigned,verified,row,clear:funcs.clearNameTransfer}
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
  it.each(["panel","row"] as const)("shared pending and uncertain fence prevents another surface from writing: %s",async origin=>{
    const f=fixture();await f.open();const row=f.row()
    f.api.mockResolvedValueOnce(f.verified);await row.preview.onclick()
    expect(row.submit.disabled).toBe(false)
    const p=f.pending(),first=origin==="panel"?f.write():row.submit.onclick()
    expect(f.submit.disabled).toBe(true);expect(row.submit.disabled).toBe(true)
    await f.write();await row.submit.onclick()
    p.reject(Object.assign(Error("lost"),{uncertain:true}));await first
    expect(f.submit.disabled).toBe(true);expect(row.submit.disabled).toBe(true)
    f.api.mockResolvedValueOnce(f.verified);await row.preview.onclick()
    expect(row.submit.disabled).toBe(true)
    expect(row.status.textContent).toContain("Devir sonucu belirsiz")
    const replacement=f.row()
    f.api.mockResolvedValueOnce(f.verified);await replacement.preview.onclick()
    expect(replacement.submit.disabled).toBe(true)
    await replacement.submit.onclick();await f.write()
    expect(f.api.mock.calls.filter(x=>x[1]?.method==="POST")).toHaveLength(1)
  })
  it("successful panel write invalidates earlier row verification without blocking fresh preview",async()=>{
    const f=fixture();await f.open();const row=f.row()
    f.api.mockResolvedValueOnce(f.verified);await row.preview.onclick()
    f.api.mockResolvedValueOnce(f.assigned);await f.write()
    expect(row.submit.disabled).toBe(true)
    f.api.mockResolvedValueOnce(f.verified);await row.preview.onclick()
    expect(row.submit.disabled).toBe(false)
    f.api.mockResolvedValueOnce(f.assigned);await row.submit.onclick()
    expect(f.ctx.refreshStoreApprovals).toHaveBeenCalledTimes(1)
    expect(f.api.mock.calls.filter(x=>x[1]?.method==="POST")).toHaveLength(2)
  })
  it("stale row write cannot publish after Person change; shared uncertainty remains",async()=>{
    const f=fixture();await f.open();const row=f.row()
    f.api.mockResolvedValueOnce(f.verified);await row.preview.onclick()
    const p=f.pending(),old=row.submit.onclick()
    f.clear();f.ctx.currentPersonId="B";f.ctx.viewEpoch++;f.ctx.storeApprovalRequest++;row.box.isConnected=false
    row.message.textContent="new view"
    p.reject(Error("view changed"));await old
    expect(row.message.textContent).toBe("new view")
    expect(f.ctx.refreshStoreApprovals).not.toHaveBeenCalled()
    expect(await f.open()).toBe(true);expect(f.submit.disabled).toBe(true)
  })
  it("edited target and detached preview cannot authorize a stale row decision",async()=>{
    const f=fixture();await f.open();const row=f.row()
    const p=f.pending(),old=row.preview.onclick()
    row.targetSeller.value="changed";row.targetSeller.oninput()
    p.resolve(f.verified);await old
    expect(row.submit.disabled).toBe(true)
    await row.submit.onclick();expect(f.api.mock.calls.filter(x=>x[1]?.method==="POST")).toHaveLength(0)
    row.box.isConnected=false;await row.preview.onclick()
    expect(f.api).toHaveBeenCalledTimes(2)
  })

})
