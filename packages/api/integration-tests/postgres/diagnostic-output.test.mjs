import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'
import { splitB06Diagnostic } from './diagnostic-output.mjs'
const prefix='B06 organization-select diagnostic: '
const valid=prefix+'{"documentVisible":true,"workspaceVisible":false,"listPresent":true,"listVisible":false,"buttonsPresent":true,"matchingButton":false,"matchingVisible":false}'
test('validated diagnostic survives a long stdout without losing original error',()=>{
  const result=splitB06Diagnostic('original error\n'+valid+'\n'+'x'.repeat(3000))
  assert.equal(result.diagnostic,valid)
  assert.ok(result.remainder.startsWith('original error\n'))
  assert.equal(result.remainder.slice(-2500),'x'.repeat(2500))
})
test('invalid fields and arbitrary prefixes never enter forwarded diagnostic or remainder',()=>{
  const bad=[valid+' secret',valid.replace('false','"secret"'),valid.slice(0,-1)+',"token":"secret"}','extra '+valid,prefix+'unavailable secret']
  const result=splitB06Diagnostic([valid,...bad,'original failure'].join('\n'))
  assert.equal(result.diagnostic,valid)
  assert.equal(result.remainder,'original failure')
})
test('unavailable and CRLF accepted; only the latest exact record retained',()=>{
  assert.deepEqual(splitB06Diagnostic(valid+'\r\n'+prefix+'unavailable\r\nerror'),{diagnostic:prefix+'unavailable',remainder:'error'})
  assert.deepEqual(splitB06Diagnostic('ordinary error'),{diagnostic:'',remainder:'ordinary error'})
})

test('B06 organization selection transports exact names and roles only as CDP data (source contract)',()=>{
  const source=readFileSync(new URL('./mfa-enrollment-ui-browser.ts',import.meta.url),'utf8')
  const start=source.indexOf('  async select(name:string,role:string){')
  const end=source.indexOf('  async ready(){',start)
  assert.ok(start>=0&&end>start)
  const select=source.slice(start,end)
  assert.doesNotMatch(select,/JSON\.stringify\((?:name|role)|\$\{(?:label|name|role)\}/)
  assert.match(select,/\.some\(b=>b\.textContent===expected\)/)
  assert.match(select,/\.findIndex\(b=>b\.textContent===expected\)/)
  assert.match(select,/!location\.pathname\.startsWith\(\x27\/organization\x27\)/)
  assert.match(select,/d\.role===expectedRole&&d\.name===expectedName/)
  assert.match(select,/role,name\)===true\}catch\(error\)\{.+?\},35000,\x27B06 selected organization document\x27/)
  assert.match(source,/arguments:values\.map\(value=>\(\{value\}\)\)/)
  assert.match(select,/await this\.click\(/)
})


test('B06 re-enters concealed or wrong workspace via one real document navigation (source contract)',()=>{
  const source=readFileSync(new URL('./mfa-enrollment-ui-browser.ts',import.meta.url),'utf8')
  const start=source.indexOf("  async openWorkspace(path:")
  const end=source.indexOf("  async select(name:",start)
  assert.ok(start>=0&&end>start)
  const open=source.slice(start,end)
  assert.match(open,/Page\.bringToFront/)
  assert.match(open,/workspace:not\(\[hidden\]\)/)
  assert.match(open,/if\(await ready\(\)===true\)return/)
  assert.equal(open.split("Page.navigate").length-1,1)
  assert.match(open,/__b06PreviousWorkspace!==true/)
  assert.doesNotMatch(open,/\.hidden\s*=/)
  assert.match(open,/35000,'B06 fresh workspace document'/)
  const select=source.slice(end,source.indexOf("  async ready(){",end))
  assert.match(select,/Page\.bringToFront/)
  assert.match(select,/await this\.openWorkspace\('\/personal'\)/)
})


test('B06 Platform refresh callers use one guarded CDP pointer path (source contract)',async()=>{
  const source=readFileSync(new URL('./mfa-enrollment-ui-browser.ts',import.meta.url),'utf8')
  const start=source.indexOf('  async clickPlatformControlWhenReady(selector:string){')
  const end=source.indexOf('  async input(',start)
  assert.ok(start>=0&&end>start)
  const method=source.slice(start,end)
  assert.match(method,/clickPlatformPointer/)
  assert.match(method,/person:this.expectedPlatformPerson,selector/)
  assert.match(source,/this.expectedPlatformPerson=person/)
  for(const [file,expected] of [['store-rename-lifecycle.accept.ts',9],['store-draft-lifecycle.accept.ts',2],['store-name-transfer.accept.ts',3]]){
    let callers=readFileSync(new URL('./'+file,import.meta.url),'utf8')
    if(file==='store-rename-lifecycle.accept.ts'){
      const modDir=new URL('./store-rename-lifecycle-mods/',import.meta.url)
      const {readdirSync}=await import('node:fs')
      callers+='\n'+readdirSync(modDir).filter(f=>f.endsWith('.ts')).map(f=>readFileSync(new URL(f,modDir),'utf8')).join('\n')
    }
    assert.equal((callers.match(/reviewer\.clickPlatformControlWhenReady\("#store-(?:rename-review|approval)-refresh"\)/g)??[]).length,expected)
    assert.doesNotMatch(callers,/reviewer\.click\("#store-(?:rename-review|approval)-refresh"\)/)
  }
})

// Execute the actual serialized probe and dispatch orchestration against a
// deterministic CDP/DOM double. This is behavior coverage, not Chrome E2E.
import {platformPointerProbe,clickPlatformPointer} from './platform-pointer.mjs'
function platformHarness(){
  let clock=0,visible=true,disabled=false,covered=false,detached=false,wrongPerson=false,
    wrongOrigin=false,wrongPath=false,hiddenDocument=false,workspaceHidden=false,
    afterReady=()=>{},onScroll=()=>{},dispatchFailure=false,documentLost=false,replaced=false
  const events=[]
  const rect={x:10,y:20,width:30,height:40}
  const win={location:{origin:'https://fixture.invalid',pathname:'/platform'},innerWidth:800,innerHeight:600,
    getComputedStyle:()=>({visibility:'visible'})}
  const workspace={isConnected:true,get hidden(){return workspaceHidden},
    getClientRects:()=>workspaceHidden?[]:[rect],contains:e=>e===target||e===replacement}
  const person={get textContent(){return wrongPerson?'Person: different':'Person: expected'}}
  const doc={defaultView:win,get hidden(){return hiddenDocument},
    get visibilityState(){return hiddenDocument?'hidden':'visible'},
    querySelector:s=>s==='#person'?person:s==='#workspace:not([hidden])'?(workspaceHidden?null:workspace):s==='#store-approval-refresh'?(replaced?replacement:target):null,
    elementFromPoint:()=>covered?{}:replaced?replacement:target}
  win.document=doc
  const target={ownerDocument:doc,get isConnected(){return !detached},
    closest:()=>visible?null:{},matches:()=>disabled,getAttribute:()=>null,
    getClientRects:()=>visible?[rect]:[],getBoundingClientRect:()=>rect,
    scrollIntoView:()=>onScroll(),contains:()=>false}
  const replacement={...target}
  const send=async(method,params)=>{
    if(method==='Runtime.evaluate')return {result:{objectId:'doc'}}
    if(method==='Runtime.releaseObjectGroup')return {}
    if(method==='Runtime.callFunctionOn'){
      assert.equal(params.functionDeclaration,platformPointerProbe.toString())
      if(documentLost)return {exceptionDetails:{}}
      const args=params.arguments.map(x=>x.value)
      const result=platformPointerProbe.call(params.objectId==='doc'?win:target,...args)
      if(args[3]==='ready'&&result){afterReady();return {result:{objectId:'target'}}}
      return {result:result===null?{subtype:'null',value:null}:{value:result}}
    }
    assert.equal(method,'Input.dispatchMouseEvent')
    events.push(params)
    if(dispatchFailure)throw Error('synthetic uncertain dispatch')
    return {}
  }
  const run=()=>clickPlatformPointer({send,origin:'https://fixture.invalid',person:'expected',
    selector:'#store-approval-refresh',timeoutMs:250,now:()=>clock,pause:async ms=>{clock+=ms;if(clock>=100&&delayed)visible=true}})
  let delayed=false
  return {events,run,delay(){visible=false;delayed=true},hide(){visible=false},
    disable(){disabled=true},cover(){covered=true},detach(){detached=true},
    wrongPerson(){wrongPerson=true},wrongOrigin(){wrongOrigin=true;win.location.origin='https://other.invalid'},
    wrongPath(){wrongPath=true;win.location.pathname='/personal'},hideDocument(){hiddenDocument=true},
    hideWorkspace(){workspaceHidden=true},afterReady(fn){afterReady=fn},
    onScroll(fn){onScroll=fn},loseDocument(){documentLost=true},replace(){replaced=true},
    failDispatch(){dispatchFailure=true}}
}
test('B06 delayed Platform control sends exactly one real-CDP command pair in the model',async()=>{
  const h=platformHarness();h.delay();await h.run()
  assert.deepEqual(h.events.map(e=>[e.type,e.x,e.y]),[['mousePressed',25,40],['mouseReleased',25,40]])
})
for(const state of ['hide','disable','wrongPerson','wrongOrigin','wrongPath','hideDocument','hideWorkspace']){
  test('B06 rejects '+state+' before dispatch',async()=>{
    const h=platformHarness();h[state]();await assert.rejects(h.run());assert.equal(h.events.length,0)
  })
}
for(const state of ['hide','disable','cover','detach','wrongPerson','wrongOrigin','wrongPath','hideDocument','hideWorkspace','loseDocument','replace']){
  test('B06 rejects '+state+' after readiness without reselection',async()=>{
    const h=platformHarness();h.afterReady(()=>h[state]());await assert.rejects(h.run());assert.equal(h.events.length,0)
  })
}
test('B06 revalidates the hit target after scrolling',async()=>{
  const h=platformHarness();h.onScroll(()=>h.cover());await assert.rejects(h.run());assert.equal(h.events.length,0)
})
test('B06 never retries an uncertain press',async()=>{
  const h=platformHarness();h.failDispatch();await assert.rejects(h.run());assert.deepEqual(h.events.map(e=>e.type),['mousePressed'])
})
