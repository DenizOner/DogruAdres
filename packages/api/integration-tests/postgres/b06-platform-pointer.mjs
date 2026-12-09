/** Narrow B22 test-only CDP pointer path. No product DOM/authority mutation. */
import assert from 'node:assert/strict'

/** Serialized only from this checked-in function; all inputs are CDP data.
 * The ready stage is bound to a captured document global. The target stage
 * is bound to the exact element returned by that document, not a new match.
 */
export function platformPointerProbe(selector, origin, person, stage){
  const win=stage==='target'?this.ownerDocument?.defaultView:this
  const doc=win?.document
  const workspace=doc?.querySelector('#workspace:not([hidden])')
  const e=doc?.querySelector(selector)
  const valid=()=>!!win&&!!doc&&win.document===doc&&
    win.location.origin===origin&&win.location.pathname==='/platform'&&
    doc.visibilityState==='visible'&&!doc.hidden&&
    doc.querySelector('#person')?.textContent==='Person: '+person&&
    !!workspace&&workspace.isConnected&&!workspace.hidden&&
    workspace.getClientRects().length>0&&!!e&&e.ownerDocument===doc&&
    e.isConnected&&workspace.contains(e)&&doc.querySelector(selector)===e&&
    !e.closest('[hidden],[inert]')&&!e.matches(':disabled')&&
    e.getAttribute('aria-disabled')!=='true'&&
    win.getComputedStyle(e).visibility==='visible'&&
    Array.from(e.getClientRects()).some(r=>r.width>0&&r.height>0)
  if(!valid())return null
  if(stage==='ready')return e
  if(stage!=='target'||e!==this)return null
  e.scrollIntoView({block:'center',inline:'center',behavior:'instant'})
  if(!valid())return null
  const r=e.getBoundingClientRect()
  if(!(r.width>0&&r.height>0))return null
  const x=r.x+r.width/2,y=r.y+r.height/2
  if(!Number.isFinite(x)||!Number.isFinite(y)||x<0||y<0||
    x>=win.innerWidth||y>=win.innerHeight)return null
  const hit=doc.elementFromPoint(x,y)
  return hit&&(hit===e||e.contains(hit))?{x,y}:null
}

/** Readiness uses one pinned global and one pinned element. If the document
 * or target changes after readiness, stop before dispatch, never reselect.
 * CDP input is not atomic with DOM inspection; no retry once dispatch starts.
 * A visible retry control is not proof of a successful authorized panel GET.
 */
export async function clickPlatformPointer({send,origin,person,selector,
  timeoutMs=35000,now=()=>performance.now(),pause=ms=>new Promise(r=>setTimeout(r,ms))}){
  assert.ok(typeof person==='string'&&person.length>0,'Verified B06 login Person required')
  assert.ok(['#store-approval-refresh','#store-rename-review-refresh','#platform-store-policy-open'].includes(selector),
    'Known Platform control required')
  origin=new URL(origin).origin
  const deadline=now()+timeoutMs
  const remaining=()=>Math.max(0,Math.floor(deadline-now()))
  const group='b06-platform-pointer'
  const request=async(method,params)=>{
    const budget=remaining()
    assert.ok(budget>0,'B06 Platform readiness timeout')
    const r=await send(method,params,Math.min(20000,budget))
    assert.ok(!r.exceptionDetails,'B06 Platform document or target unavailable')
    return r.result
  }
  try{
    const global=await request('Runtime.evaluate',{expression:'globalThis',objectGroup:group})
    assert.ok(global?.objectId,'B06 Platform document unavailable')
    const probe=(objectId,stage,returnByValue)=>request('Runtime.callFunctionOn',{
      objectId,functionDeclaration:platformPointerProbe.toString(),
      arguments:[selector,origin,person,stage].map(value=>({value})),
      objectGroup:group,returnByValue,awaitPromise:false
    })
    let target
    while(remaining()>0){
      const candidate=await probe(global.objectId,'ready',false)
      if(candidate?.objectId){target=candidate.objectId;break}
      assert.ok(candidate?.subtype==='null'||candidate?.value===null,'Invalid readiness result')
      if(remaining()>0)await pause(Math.min(100,remaining()))
    }
    assert.ok(target,'B06 visible enabled Platform control timed out')
    const result=await probe(target,'target',true)
    const point=result?.value
    assert.ok(point&&Number.isFinite(point.x)&&Number.isFinite(point.y)&&
      point.x>=0&&point.y>=0,'B06 Platform target changed or obscured before dispatch')
    assert.ok(remaining()>0,'B06 Platform readiness timeout')
    // One press and release; no retry on a failed or uncertain dispatch.
    await send('Input.dispatchMouseEvent',{type:'mousePressed',x:point.x,y:point.y,button:'left',clickCount:1})
    await send('Input.dispatchMouseEvent',{type:'mouseReleased',x:point.x,y:point.y,button:'left',clickCount:1})
  }finally{
    await send('Runtime.releaseObjectGroup',{objectGroup:group},1000)
  }
}
