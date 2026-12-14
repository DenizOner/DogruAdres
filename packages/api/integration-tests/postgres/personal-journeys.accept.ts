import assert from "node:assert/strict"
import {request as tlsRequest} from "node:https"
import {readFileSync} from "node:fs"
import type {B06Chrome} from "./mfa-enrollment-ui-browser"
import {until} from "./native-verification-browser"

// Real keyboard activation from the shared header of each separate document.
// Only initial focus is placed by the test; activation uses Chrome input.
export async function notificationSettingsJourney(client:B06Chrome,source:"/organization"|"/platform",person:string){
  await until(async()=>await client.callFunction(
    "function(source){return (location.pathname===source||(source==='/organization'&&location.pathname.startsWith('/organization/')))&&!!document.querySelector('#workspace:not([hidden])')&&!!document.querySelector('#notification-bell:not([hidden])')&&!document.getElementById('notification-preferences-section')}",source)===true,
    35000,"F17 source workspace visible")
  assert.equal(await client.eval("document.getElementById('notification-panel').hidden"),true)
  await client.eval("document.getElementById('notification-bell').focus()")
  assert.equal(await client.eval("document.activeElement.id"),"notification-bell")
  const key=async(key:"Enter"|"Tab")=>{
    const code=key==="Enter"?13:9
    // Chromium native Enter activation needs the character event generated
    // by keyDown text. Without it CDP emits keydown/up but no button click.
    // Tab remains a non-printing key; never inject text into the focused field.
    await client.send("Input.dispatchKeyEvent",{type:"keyDown",key,code:key,windowsVirtualKeyCode:code,nativeVirtualKeyCode:code,
      ...(key==="Enter"?{text:"\r",unmodifiedText:"\r"}:{})})
    await client.send("Input.dispatchKeyEvent",{type:"keyUp",key,code:key,windowsVirtualKeyCode:code,nativeVirtualKeyCode:code})
  }
  await key("Enter")
  await client.wait("!document.getElementById('notification-panel').hidden&&document.activeElement.id==='notification-heading'","F17 notification bell keyboard activation and heading focus")
  await key("Tab")
  assert.equal(await client.eval("document.activeElement.id"),"notification-settings-link")
  await client.eval("window.__b22NotificationSourceDocument=true")
  const start=client.http.length
  await key("Enter")
  await client.wait("window.__b22NotificationSourceDocument!==true&&location.pathname==='/personal'&&new URLSearchParams(location.search).get('section')==='notification-preferences'&&!!document.querySelector('#workspace:not([hidden]) #notification-preferences-section:not([hidden])')?.getClientRects().length&&document.getElementById('notif-pref-advanced').open&&document.activeElement.id==='notification-preferences-section'","F17 separate personal document and preference target focus")
  await until(async()=>["/personal","/personal/notification-preferences"].every(path=>
    client.http.slice(start).some(r=>r.method==="GET"&&r.path===path&&r.status===200&&r.tls&&
      client.finishedRequests.has(r.requestId)&&!client.failedRequests.has(r.requestId))),
    35000,"F17 actual HTTPS document and preferences GET")
  assert.equal(await client.eval("document.getElementById('person').textContent"),"Person: "+person)
  assert.equal(await client.eval("new URLSearchParams(location.search).has('organization')"),false)
}

export async function verifySecondaryCustomerUnlink(client:B06Chrome,bindingId:string){
  const label="Bağı kaldır "+bindingId
  await until(async()=>await client.callFunction(
    "function(label){const buttons=Array.from(document.querySelectorAll('#bindings button'));return buttons.filter(b=>b.textContent===label&&!b.disabled&&b.getClientRects().length>0).length===1}",label)===true,
    35000,"F17 removable secondary Customer control")
  // Pass the binding label as data. No computed selector or executable source.
  const point=await client.callFunction(
    "function(label){const buttons=Array.from(document.querySelectorAll('#bindings button')).filter(b=>b.textContent===label&&!b.disabled&&b.getClientRects().length>0);if(buttons.length!==1)return null;const b=buttons[0];b.scrollIntoView();const r=b.getBoundingClientRect();const x=r.x+r.width/2,y=r.y+r.height/2;return r.width>0&&r.height>0&&b.contains(document.elementFromPoint(x,y))?{x,y}:null}",label)
  assert.ok(point&&Number.isFinite(point.x)&&Number.isFinite(point.y),"F17 actual visible unlink control")
  const readStart=client.http.length
  for(const type of ["mousePressed","mouseReleased"])
    await client.send("Input.dispatchMouseEvent",{type,x:point.x,y:point.y,button:"left",clickCount:1})
  await client.wait("document.getElementById('status').textContent==='Hesap bağı kaldırıldı'")
  assert.equal(await client.callFunction(
    "function(label){return Array.from(document.querySelectorAll('#bindings button')).some(b=>b.textContent===label)}",label),false)
  await until(async()=>["POST","GET"].every(method=>client.http.slice(readStart).some(r=>
    r.method===method&&r.path==="/personal/links"&&r.status===200&&r.tls&&
    client.finishedRequests.has(r.requestId)&&!client.failedRequests.has(r.requestId))),
    35000,"F17 real secondary unlink and refreshed HTTPS binding list")
}


export async function verifyCustomerUnlinkRace({reviewer,q,person,host,crt,privateOrigin,publishableToken}:{
  reviewer:B06Chrome;q:(sql:string,args?:unknown[])=>Promise<any[]>;person:string;
  host:string;crt:string;privateOrigin:string;publishableToken:string
}){
  // F-02: an actual native Medusa Customer GET completes, but its HTTP
  // response is held while a supported Customer unlink commits to PG16.
  // No fake upstream actor response, production hook or external service.
  // The native Store Customer endpoint requires Medusa's publishable token.
  // Reuse the existing disposable B22 key; never log or persist it.
  await reviewer.openWorkspace("/personal")
  const previousCustomerPublishable=process.env.DOGRUADRES_STORE_PUBLISHABLE_KEY
  try{
    process.env.DOGRUADRES_STORE_PUBLISHABLE_KEY=publishableToken
    const customerBeforeRace=await reviewer.eval("(async()=>{const r=await fetch('/personal/contexts?type=customer');return r.status})()")
    assert.equal(customerBeforeRace,200,"Valid Customer stays available before unlink")
    const customerBindingRows=await q(
      "select id from da_verified_actor_binding where person_id=$1 and actor_type='customer' and revoked_at is null",
      [person])
    assert.equal(customerBindingRows.length,1)
    const raceCookie=await reviewer.token()
    assert.match(raceCookie??"",/^[A-Za-z0-9_-]{43}$/)
    const nativeCustomerTarget=privateOrigin+"/store/customers/me"
    const realNodeFetch=globalThis.fetch
    let nativeResponseReceived=false,gateReleased=false
    let releaseNative!:()=>void
    const nativeGate=new Promise<void>(resolve=>{releaseNative=()=>{gateReleased=true;resolve()}})
    let intercepted=false
    globalThis.fetch=async(...args:Parameters<typeof fetch>):Promise<Response>=>{
      const response=await realNodeFetch(...args)
      const target=typeof args[0]==="string"?args[0]:
        args[0] instanceof URL?args[0].toString():args[0].url
      if(!intercepted&&target===nativeCustomerTarget&&response.status===200){
        intercepted=true
        // Read the real native body before waiting. Only delivery to the
        // public response is paused; the upstream Customer GET already passed.
        await response.clone().arrayBuffer()
        nativeResponseReceived=true
        await nativeGate
      }
      return response
    }
    let inFlightCustomer:Promise<{status:number;body:any}>|undefined
    try{
      inFlightCustomer=new Promise((resolve,reject)=>{
        const request=tlsRequest(host+"/personal/contexts?type=customer",{
          method:"GET",ca:readFileSync(crt),
          headers:{Cookie:"da_session="+raceCookie}
        },response=>{
          let body=""
          response.setEncoding("utf8")
          response.on("data",chunk=>{body+=chunk})
          response.on("end",()=>{
            try{resolve({status:response.statusCode??0,body:JSON.parse(body)})}
            catch(error){reject(error)}
          })
        })
        request.on("error",reject)
        request.setTimeout(14000,()=>request.destroy(Error("F-02 Customer GET timed out")))
        request.end()
      })
      await until(async()=>nativeResponseReceived,10000,
        "F-02 actual Medusa Customer HTTP response held before public reply")
      await verifySecondaryCustomerUnlink(reviewer,customerBindingRows[0].id)
      const revokedBinding=await q(
        "select revoked_at from da_verified_actor_binding where id=$1",
        [customerBindingRows[0].id])
      assert.equal(revokedBinding.length,1)
      assert.ok(revokedBinding[0].revoked_at,
        "Independent PG16 readback confirms Customer unlink was committed")
      assert.equal((await q(
        "select count(*)::int n from da_actor_credential where binding_id=$1 and retired_at is null",
        [customerBindingRows[0].id]))[0].n,0,
        "Revoked Customer leaves no live native credential")
      releaseNative()
      const outcome=await inFlightCustomer
      assert.equal(outcome.status,403,
        "F-02: a native response completed before committed unlink must not expose stale Customer context")
      assert.deepEqual(outcome.body,{message:"Access denied"})
      assert.equal(await reviewer.eval("document.getElementById('person').textContent"),"Person: "+person)
      assert.equal(await reviewer.eval("!document.getElementById('workspace').hidden"),true)
      process.stdout.write("\nPASS B22 Chrome: real secondary Customer unlink control, authorized POST and refreshed GET, PG16 revocation and retired credential, stale native GET denied\n")
      process.stdout.write("PASS F-02 actual native Customer GET held: supported unlink committed PG16; stale public context denied and credentials retired\n")
    }finally{
      if(!gateReleased)releaseNative()
      globalThis.fetch=realNodeFetch
      if(previousCustomerPublishable===undefined)delete process.env.DOGRUADRES_STORE_PUBLISHABLE_KEY
      else process.env.DOGRUADRES_STORE_PUBLISHABLE_KEY=previousCustomerPublishable
      if(inFlightCustomer)await inFlightCustomer.catch(()=>{})
    }
  }finally{
    if(previousCustomerPublishable===undefined)delete process.env.DOGRUADRES_STORE_PUBLISHABLE_KEY
    else process.env.DOGRUADRES_STORE_PUBLISHABLE_KEY=previousCustomerPublishable
  }
}
