import assert from "node:assert/strict"
import type {B06Chrome} from "./b06-ui-browser"
import {until} from "./native-verification-browser"

// Real keyboard activation from the shared header of each separate document.
// Only initial focus is placed by the test; activation uses Chrome input.
export async function notificationSettingsJourney(client:B06Chrome,source:"/organization"|"/platform",person:string){
  await until(async()=>await client.callFunction(
    "function(source){return location.pathname===source&&!!document.querySelector('#workspace:not([hidden])')&&!!document.querySelector('#notification-bell:not([hidden])')&&!document.getElementById('notification-preferences-section')}",source)===true,
    35000,"F17 source workspace visible")
  assert.equal(await client.eval("document.getElementById('notification-panel').hidden"),true)
  await client.eval("document.getElementById('notification-bell').focus()")
  assert.equal(await client.eval("document.activeElement.id"),"notification-bell")
  const key=async(key:"Enter"|"Tab")=>{
    const code=key==="Enter"?13:9
    await client.send("Input.dispatchKeyEvent",{type:"keyDown",key,code:key,windowsVirtualKeyCode:code,nativeVirtualKeyCode:code})
    await client.send("Input.dispatchKeyEvent",{type:"keyUp",key,code:key,windowsVirtualKeyCode:code,nativeVirtualKeyCode:code})
  }
  await key("Enter")
  await client.wait("!document.getElementById('notification-panel').hidden&&document.activeElement.id==='notification-heading'")
  await key("Tab")
  assert.equal(await client.eval("document.activeElement.id"),"notification-settings-link")
  await client.eval("window.__b22NotificationSourceDocument=true")
  const start=client.http.length
  await key("Enter")
  await client.wait("window.__b22NotificationSourceDocument!==true&&location.pathname==='/personal'&&new URLSearchParams(location.search).get('section')==='notification-preferences'&&!!document.querySelector('#workspace:not([hidden]) #notification-preferences-section:not([hidden])')?.getClientRects().length&&document.getElementById('notif-pref-advanced').open&&document.activeElement.id==='notification-preferences-section'")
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
