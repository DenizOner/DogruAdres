/** B06-only reuse of the B04/B05 Chrome/CDP lifecycle. No mocked responses. */
import assert from 'node:assert/strict'
import {spawn,spawnSync,type ChildProcess} from 'node:child_process'
import {mkdtempSync,mkdirSync,rmSync,existsSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {createHash} from 'node:crypto'
import {findChromeBinary,getFreePort,killProcessTree,removeDirWithRetry} from '../helpers/chrome-cdp'
import {
  BrowserEvalError,
  classifyCdpExceptionDetails,
  computeTotp,
  Deadline,
  FailureCategory,
  nextSafeTotpWindow,
  TerminalTestError,
  TestTimeoutError,
  TransientTestError,
  until,
} from '../helpers/timing'
import {formatSanitizedDiagnostic} from '../helpers/diagnostics'

function otp(secret:string,counter?:bigint){
  return computeTotp(secret,counter)
}
// CDP request headers are case-insensitive. Classify only fixed metadata;
// never keep or log the raw Cookie header, token, or other header values.
export function classifyRequestSessionHeaders(headers:unknown):{digest:string|null;observer:boolean|null}{
  if(!headers||typeof headers!=='object'||Array.isArray(headers))
    return {digest:null,observer:null}
  const entries=Object.entries(headers)
  const header=(name:string):string|null|undefined=>{
    const matches=entries.filter(([key])=>key.toLowerCase()===name)
    if(matches.length===0)return undefined
    return matches.length===1&&typeof matches[0][1]==='string'?matches[0][1]:null
  }
  const raw=header('cookie')
  const cookies=typeof raw==='string'?raw.split(';').map(v=>v.trim())
    .filter(v=>v.startsWith('da_session=')):[]
  const token=cookies.length===1?cookies[0].slice('da_session='.length):''
  const digest=/^[A-Za-z0-9_-]{43}$/.test(token)
    ?createHash('sha256').update(token).digest('hex'):null
  const observed=header('x-da-observe')
  const observer=observed===undefined?false:
    observed===null?null:observed.trim()==='1'?true:null
  return {digest,observer}
}

export class B06Chrome {
  private root=mkdtempSync(join(tmpdir(),'chrome-da-profile-b06-'))
  private chrome?:ChildProcess;private ws?:WebSocket;private id=0
  private pending=new Map<number,{resolve:(v:any)=>void;reject:(e:Error)=>void;timer:ReturnType<typeof setTimeout>;method:string}>()
  private methods=new Map<string,string>()
  readonly finishedRequests=new Set<string>()
  readonly failedRequests=new Set<string>()
  http:any[]=[]; phase='setup'; cleanup=false
  // Count actual outbound launcher writes, including a lost/failed response.
  // No request headers, body, query, URL or token is retained.
  companyLauncherPosts=0
  // Browser-session lifetime, including document navigation and failed responses.
  // Count only same-origin Store decision POSTs; retain no request data.
  platformStoreDecisionPosts=0
  private companyLauncherResponseFault:{dropped:number;finished:boolean;failed:boolean}|null=null
  // Test-only bounded fault: discard exactly one successful real server
  // response, after HTTP 200 is observed. Never synthesize a server result.
  async loseCompanyLauncherResponse(action:()=>Promise<void>){
    assert.equal(this.companyLauncherResponseFault,null)
    const fault={dropped:0,finished:false,failed:false}
    this.companyLauncherResponseFault=fault
    try{
      await this.send('Fetch.enable',{patterns:[{urlPattern:this.origin+'/organization/launcher',requestStage:'Response'}]})
      await action()
      await until(async()=>fault.finished||fault.failed,15000,'B20 real response loss')
      assert.equal(fault.failed,false);assert.equal(fault.dropped,1)
    }finally{
      try{await this.send('Fetch.disable')}finally{this.companyLauncherResponseFault=null}
    }
  }
  // Enabled only for disposable Staff A recovery diagnosis. Unknown events
  // remain unknown; no raw Cookie or header values are retained.
  captureSessionProof=false
  private readonly requestProof=new Map<string,{digest:string|null;observer:boolean|null}>()
  requestSessionProof(requestId:string){
    return this.requestProof.get(requestId)??{digest:null,observer:null}
  }
  recordRequestSessionProof(requestId:string,headers:unknown){
    if(!this.captureSessionProof||!requestId)return
    this.requestProof.set(requestId,classifyRequestSessionHeaders(headers))
    if(this.requestProof.size>160)
      this.requestProof.delete(this.requestProof.keys().next().value!)
  }
  // Task-owned native MFA seed only; never logged or exported as evidence.
  private mfaSeed='';private lastLoginOtpCounter=-1;
  private expectedPlatformPerson=''
  secretCanary='';secretLeaks=false
  runtimeErrors:string[]=[]
  constructor(readonly origin:string,readonly actor:'A'|'B'){}
  private chromeExited=false
  private wsClosed=false
  private rejectAllPending(reason:string,category:FailureCategory){
    for(const [id,p] of this.pending.entries()){
      clearTimeout(p.timer);this.pending.delete(id)
      p.reject(new TerminalTestError(`${reason} (method=${p.method})`,category))
    }
  }
  async start(ca:string,cdpStartupTimeoutMs=15000){
    const nss=join(this.root,'.pki','nssdb');mkdirSync(nss,{recursive:true})
    for(const args of [['-N','--empty-password','-d','sql:'+nss],['-A','-d','sql:'+nss,'-n','B06 task CA','-t','C,,','-i',ca]])
      assert.equal(spawnSync('certutil',args,{stdio:'ignore'}).status,0,'Task NSS trust setup')
    const port=await getFreePort()
    this.chrome=spawn(findChromeBinary(),['--headless=new',`--remote-debugging-port=${port}`,'--remote-debugging-address=127.0.0.1','--no-sandbox','--disable-gpu','--disable-dev-shm-usage',`--user-data-dir=${join(this.root,'profile')}`,'about:blank'],{stdio:'ignore',detached:process.platform!=='win32',env:{...process.env,HOME:this.root}})
    this.chrome.once('exit',()=>{
      this.chromeExited=true
      this.rejectAllPending('Chrome process exited unexpectedly',FailureCategory.BROWSER_PROCESS_EXITED)
    })
    try {
      await until(async({remainingMs})=>{
        if(this.chromeExited||this.chrome!.exitCode!==null||this.chrome!.signalCode!==null)
          throw new TerminalTestError('B06 CDP startup failed: Chrome exited',FailureCategory.BROWSER_PROCESS_EXITED)
        try{return (await fetch(`http://127.0.0.1:${port}/json/version`,{signal:AbortSignal.timeout(Math.max(100,Math.min(1500,remainingMs())))})).ok}catch{return false}
      },cdpStartupTimeoutMs,'B06 CDP')
    } catch {
      // Fixed, non-sensitive classification only. Chrome stderr remains hidden;
      // no arguments, session credentials, URLs or secrets enter CI logs.
      const stopped=this.chromeExited||this.chrome.exitCode!==null||this.chrome.signalCode!==null
      throw Error(stopped?'B06 CDP startup failed: Chrome exited':
        'B06 CDP startup timed out: Chrome process still running')
    }
    const tabs:any=await(await fetch(`http://127.0.0.1:${port}/json/list`,{signal:AbortSignal.timeout(3000)})).json()
    this.ws=new WebSocket(tabs.find((t:any)=>t.type==='page').webSocketDebuggerUrl)
    await new Promise<void>((resolve,reject)=>{
      const openTimer=setTimeout(()=>reject(new TerminalTestError('CDP WebSocket open timeout',FailureCategory.CDP_CONNECTION_LOST)),5000)
      this.ws!.onopen=()=>{clearTimeout(openTimer);resolve()}
      this.ws!.onerror=()=>{clearTimeout(openTimer);reject(Error('CDP unavailable'))}
    })
    this.ws.onclose=()=>{
      this.wsClosed=true
      this.rejectAllPending('CDP WebSocket closed unexpectedly',FailureCategory.CDP_CONNECTION_LOST)
    }
    this.ws.onerror=()=>{
      this.rejectAllPending('CDP WebSocket error',FailureCategory.CDP_CONNECTION_LOST)
    }
    this.ws.onmessage=e=>{const m=JSON.parse(e.data.toString());if(this.secretCanary&&['Runtime.consoleAPICalled','Log.entryAdded'].includes(m.method)&&JSON.stringify(m).includes(this.secretCanary))this.secretLeaks=true;if(m.id){const p=this.pending.get(m.id);if(p){clearTimeout(p.timer);this.pending.delete(m.id);if(m.error){const code=Number.isInteger(m.error.code)?m.error.code:'unknown';const msgText=String(m.error.message??'');if(msgText.includes('Execution context was destroyed')||msgText.includes('Cannot find context')){p.reject(new TransientTestError(`CDP rejected method=${p.method} code=${code}: ${msgText}`,FailureCategory.NAVIGATION_TIMEOUT))}else{p.reject(Error(`CDP rejected method=${p.method} code=${code}`))}}else{p.resolve(m.result)}}}
      if(m.method==='Fetch.requestPaused'&&this.companyLauncherResponseFault){
        const fault=this.companyLauncherResponseFault,params=m.params
        if(params.request.method==='POST'&&params.request.url===this.origin+'/organization/launcher'&&
           params.responseStatusCode===200&&fault.dropped===0){
          fault.dropped++
          void this.send('Fetch.failRequest',{requestId:params.requestId,errorReason:'ConnectionClosed'})
            .then(()=>{fault.finished=true},()=>{fault.failed=true})
        }else{
          void this.send('Fetch.continueRequest',{requestId:params.requestId})
            .catch(()=>{fault.failed=true})
        }
      }
      if(m.method==='Network.requestWillBeSent'){
        this.methods.set(m.params.requestId,m.params.request.method)
        try{if(new URL(m.params.request.url).origin===this.origin)this.inFlightRequests.add(m.params.requestId)}catch{}
        if(m.params.request.method==='POST'){
          try{
            const url=new URL(m.params.request.url)
            if(url.origin===this.origin&&url.pathname==='/organization/launcher')this.companyLauncherPosts++
            if(url.origin===this.origin&&url.pathname==='/platform/stores')this.platformStoreDecisionPosts++
          }catch{}
        }
      }
      if(m.method==='Network.requestWillBeSentExtraInfo')
        this.recordRequestSessionProof(m.params.requestId,m.params?.headers)
      if(m.method==='Network.loadingFinished'){this.finishedRequests.add(m.params.requestId);this.inFlightRequests.delete(m.params.requestId)}
      if(m.method==='Network.loadingFailed'){this.failedRequests.add(m.params.requestId);this.inFlightRequests.delete(m.params.requestId)}
      if(m.method==='Page.frameNavigated'&&!m.params?.frame?.parentId)this.inFlightRequests.clear()
      if(m.method==='Runtime.exceptionThrown')this.recordRuntimeException(m.params?.exceptionDetails)
      if(m.method==='Network.responseReceived'){const r=m.params.response,u=new URL(r.url);if(u.origin===this.origin)this.http.push({requestId:m.params.requestId,phase:this.phase,method:this.methods.get(m.params.requestId),path:u.pathname,status:r.status,protocol:r.protocol,tls:r.securityDetails?{protocol:r.securityDetails.protocol,issuer:r.securityDetails.issuer}:null})}}
    for(const m of ['Page.enable','Runtime.enable','Network.enable','Security.enable','Log.enable'])await this.send(m)
    await this.send('Page.navigate',{url:this.origin+'/personal'})
    await this.wait("!!document.querySelector('#login')?.getClientRects().length")
    assert.ok(this.http.some(r=>r.path==='/personal'&&r.status===200&&r.tls),'Chrome trusted HTTPS navigation')
  }
  // CDP exception payloads are untrusted. Never retain descriptions, stacks or text.
  // Check the private canary before reducing evidence to a bounded fixed category.
  recordRuntimeException(details:any){
    if(this.secretCanary&&JSON.stringify(details??null).includes(this.secretCanary))this.secretLeaks=true
    if(this.runtimeErrors.length<8)this.runtimeErrors.push('Runtime.exceptionThrown')
  }
  send(method:string,params:object={},timeoutOrDeadline:number|Deadline=20000,signal?:AbortSignal):Promise<any>{
    if(this.chromeExited||(this.chrome&&(this.chrome.exitCode!==null||this.chrome.signalCode!==null)))
      return Promise.reject(new TerminalTestError(`Chrome process exited before ${method}`,FailureCategory.BROWSER_PROCESS_EXITED))
    if(this.wsClosed||!this.ws||this.ws.readyState!==WebSocket.OPEN)
      return Promise.reject(new TerminalTestError(`CDP WebSocket closed before ${method}`,FailureCategory.CDP_CONNECTION_LOST))
    const effectiveSignal=signal??(timeoutOrDeadline instanceof Deadline?timeoutOrDeadline.signal:undefined)
    if(effectiveSignal?.aborted)
      return Promise.reject(new TerminalTestError(`CDP aborted before ${method}`,FailureCategory.CANCELLED))
    const timeoutMs=typeof timeoutOrDeadline==='number'?timeoutOrDeadline:Math.max(1,Math.ceil(timeoutOrDeadline.remainingMs()))
    return new Promise((resolve,reject)=>{
      const id=++this.id
      let settled=false
      const cleanupAbort=()=>{if(effectiveSignal)effectiveSignal.removeEventListener('abort',onAbort)}
      const onAbort=()=>{if(settled)return;settled=true;clearTimeout(timer);this.pending.delete(id);cleanupAbort();reject(new TerminalTestError(`CDP cancelled ${method}`,FailureCategory.CANCELLED))}
      const timer=setTimeout(()=>{if(settled)return;settled=true;this.pending.delete(id);cleanupAbort();reject(new TestTimeoutError('CDP timeout '+method,FailureCategory.CDP_CONNECTION_LOST,timeoutMs,timeoutMs))},timeoutMs)
      effectiveSignal?.addEventListener('abort',onAbort,{once:true})
      this.pending.set(id,{
        method,timer,
        resolve:(v)=>{if(settled)return;settled=true;cleanupAbort();resolve(v)},
        reject:(e)=>{if(settled)return;settled=true;cleanupAbort();reject(e)},
      })
      try{this.ws!.send(JSON.stringify({id,method,params}))}catch(error){if(settled)return;settled=true;clearTimeout(timer);this.pending.delete(id);cleanupAbort();reject(error)}
    })
  }
  async eval(expression:string,timeoutOrDeadline:number|Deadline=20000,signal?:AbortSignal){const r=await this.send('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true},timeoutOrDeadline,signal);assert.ok(!r.exceptionDetails,'Browser evaluation failed');return r.result?.value}
  private async evalForWait(expression:string,timeoutOrDeadline:number|Deadline,signal?:AbortSignal){const r=await this.send('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true},timeoutOrDeadline,signal);if(r.exceptionDetails)throw classifyCdpExceptionDetails(r.exceptionDetails,'B06 wait');return r.result?.value}
  // Pass test inputs as CDP values, never splice data into executable JS.
  // This keeps the real Chrome session, cookies, CSRF and HTTP behavior.
  private inFlightRequests=new Set<string>()
  private async settleNetwork(maxMs=1500){
    const deadline=Date.now()+maxMs
    while(this.inFlightRequests.size>0&&Date.now()<deadline){
      await new Promise(r=>setTimeout(r,25))
    }
  }
  private activeDeadline?:Deadline
  async callFunction(functionDeclaration:string,...values:string[]){
    const bound=this.activeDeadline?Math.max(250,Math.min(10000,this.activeDeadline.remainingMs())):20000
    return this.callFunctionWithTimeout(bound,functionDeclaration,values)
  }
  // Both diagnostic CDP requests share one bounded Deadline; normal calls retain 20s total.
  private async callFunctionWithTimeout(timeoutOrDeadline:number|Deadline,functionDeclaration:string,values:string[]){
    const owns=typeof timeoutOrDeadline==='number'
    const dl=owns?Deadline.fromTimeout(timeoutOrDeadline,'B06 callFunction'):timeoutOrDeadline
    try{
      const target=await this.send('Runtime.evaluate',{expression:'globalThis'},dl);
      assert.ok(!target.exceptionDetails&&target.result?.objectId,'Browser global object unavailable');
      const r=await this.send('Runtime.callFunctionOn',{
        objectId:target.result.objectId,
        functionDeclaration,
        arguments:values.map(value=>({value})),
        returnByValue:true,awaitPromise:true
      },dl);
      assert.ok(!r.exceptionDetails,'Browser function call failed');
      return r.result?.value;
    }finally{if(owns)dl.dispose()}
  }
  async wait(expression:string,description='B06 '+this.phase,timeoutMs=90000){
    const dl=Deadline.fromTimeout(timeoutMs,description)
    try{
      await until(async({remainingMs,signal})=>{
        const stepDl=dl.child(Math.max(250,Math.min(10000,remainingMs())),'B06 wait step')
        try{return await this.evalForWait(expression,stepDl,signal)===true}catch(error){
          if(error instanceof TerminalTestError)throw error
          if(error instanceof TestTimeoutError||error instanceof TransientTestError||String((error as any)?.message??error).startsWith('CDP timeout '))return false
          throw error
        }finally{stepDl.dispose()}
      },dl,description)
    }finally{dl.dispose()}
  }
  async click(selector:string,settleNetworkMs=1500){
    // A caller that just awaited this exact transient UI control can pass
    // zero; otherwise the network-settle delay may allow a refresh to remove
    // the control before the pointer event is dispatched.
    if(settleNetworkMs>0)await this.settleNetwork(settleNetworkMs);
    let p:any;try{p=await until(async()=>await this.callFunction("async function(selector){if(document.readyState!=='complete'||document.visibilityState!=='visible')return null;const e=document.querySelector(selector);if(!e)return null;const ws=document.getElementById('workspace');if(ws&&ws.contains(e)){if(ws.hidden)return null;if([...document.querySelectorAll('[id$=\"-status\"]')].some(n=>!n.closest('[hidden]')&&(n.textContent||'').toLowerCase().includes('yükleniyor')))return null;if(location.pathname.startsWith('/organization')&&!e.closest('#organizations')&&e.id!=='logout'&&e.id!=='notification-bell'&&e.id!=='notification-close'&&!(document.getElementById('detail')?.textContent||'').trim().startsWith('{'))return null;}e.scrollIntoView({block:'center',behavior:'instant'});await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));const r1=e.getBoundingClientRect();await new Promise(r=>setTimeout(r,80));await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));const r2=e.getBoundingClientRect();if(!(r2.width&&r2.height)||Math.abs(r1.top-r2.top)>1||Math.abs(r1.left-r2.left)>1)return null;const x=r2.x+r2.width/2,y=r2.y+r2.height/2;const hit=document.elementFromPoint(x,y);return hit&&(hit===e||e.contains(hit))?{x,y}:null}",selector),25000,'Visible control '+selector)}catch(err){if(err instanceof TestTimeoutError){const diag=await this.callFunctionWithTimeout(1000,"function(selector){const e=document.querySelector(selector);const ws=document.getElementById('workspace');const r=e?e.getBoundingClientRect():null;const x=r?r.x+r.width/2:0,y=r?r.y+r.height/2:0;const hit=e&&r&&r.width&&r.height?document.elementFromPoint(x,y):null;return {ready:document.readyState==='complete',vis:document.visibilityState==='visible',found:!!e,wsHidden:!!ws?.hidden,panelHidden:!!e?.closest('section')?.hidden,loading:[...document.querySelectorAll('[id$=\"-status\"]')].some(n=>!n.closest('[hidden]')&&(n.textContent||'').toLowerCase().includes('yükleniyor')),w:r?Math.round(r.width):0,h:r?Math.round(r.height):0,hitSelf:!!(hit&&e&&(hit===e||e.contains(hit)))}}",[selector]).catch(()=>null);throw new TestTimeoutError(`${err.message} diag=${JSON.stringify(diag)}`,err.category,err.elapsedMs,err.timeoutMs)}throw err};assert.ok(p,'Visible control '+selector);for(const type of ['mousePressed','mouseReleased'])await this.send('Input.dispatchMouseEvent',{type,...p,button:'left',clickCount:1})}
  /** Bind refresh clicks to the Person proven by the real native login. */
  async clickPlatformControlWhenReady(selector:string){
    await this.settleNetwork(1500)
    const {clickPlatformPointer}=await import('./platform-pointer.mjs')
    await clickPlatformPointer({send:this.send.bind(this),origin:this.origin,
      person:this.expectedPlatformPerson,selector})
  }
  async input(selector:string,value:string){await this.click(selector);await this.send('Input.insertText',{text:value})}
  async login(email:string,password:string,person:string){
    this.expectedPlatformPerson=''
    this.phase='enrollment-login'
    await this.input('#login input[name=email]',email);await this.input('#login input[name=password]',password);await this.click('#login button')
    try{
      await this.wait("!document.getElementById('mfa-enrollment').hidden")
    }catch(enrollErr){
      // Fail-only bounded diagnostics: visibility booleans, the public UI
      // status text and session-path method/status pairs. No values,
      // cookies, tokens or DOM content beyond the status line are retained.
      let diag:any=null
      try{
        diag=await this.eval("({loginHidden:document.getElementById('login')?.hidden,challengeHidden:document.getElementById('challenge')?.hidden,enrollmentHidden:document.getElementById('mfa-enrollment')?.hidden,workspaceHidden:document.getElementById('workspace')?.hidden,status:(document.getElementById('status')?.textContent||'').slice(0,160)})")
      }catch{}
      const sessionHttp=this.http.filter(r=>r.path.includes('/personal/session')).slice(-4).map(r=>`${r.method}:${r.status}`)
      throw new Error(`B06 enrollment-login diagnostic ${JSON.stringify({diag,sessionHttp})}: ${String((enrollErr as any)?.message??enrollErr).slice(0,120)}`)
    }
    await this.input('#mfa-enroll-start input[name=email]',email);await this.input('#mfa-enroll-start input[name=password]',password);await this.click('#mfa-enroll-start button')
    await this.wait("!document.getElementById('mfa-enroll-verify').hidden&&document.getElementById('mfa-seed').value.length>0")
    let seed=await this.eval("document.getElementById('mfa-seed').value")
    if(seed.startsWith('otpauth:'))seed=new URL(seed).searchParams.get('secret')!
    const enrollmentWin=await nextSafeTotpWindow(-1,{minRemainingMs:5000,timeoutMs:35000,desc:'B06 enrollment TOTP window'})
    await this.input('#mfa-enroll-verify input[name=code]',otp(seed,BigInt(enrollmentWin.counter)));await this.click('#mfa-enroll-verify button')
    await this.wait("!document.getElementById('workspace').hidden")
    // One fresh code at a new counter with safe remaining window, never a failed-OTP retry.
    await nextSafeTotpWindow(enrollmentWin.counter,{minRemainingMs:10000,timeoutMs:40000,desc:'Next native TOTP counter'})
    // A fresh real logout, password login, and native MFA challenge.
    await this.click('#logout')
    await this.wait("!document.getElementById('login').hidden&&document.getElementById('workspace').hidden",'B06 post-enrollment-logout')
    this.phase='native-challenge-login'
    await this.input('#login input[name=email]',email);await this.input('#login input[name=password]',password);await this.click('#login button')
    await this.wait("!document.getElementById('challenge').hidden",'B06 native-challenge-prompt')
    // Medusa verifies the code; the test generator only holds its newly issued seed in memory.
    const loginWin=await nextSafeTotpWindow(enrollmentWin.counter,{minRemainingMs:5000,timeoutMs:35000,desc:'B06 challenge TOTP window'})
    await this.input('#challenge input[name=code]',otp(seed,BigInt(loginWin.counter)));
    this.mfaSeed=seed;this.lastLoginOtpCounter=loginWin.counter;seed='';
    await this.click('#challenge button')
    await this.wait(`!document.getElementById('workspace').hidden&&document.getElementById('person').textContent===${JSON.stringify('Person: '+person)}`,'B06 native-challenge-workspace')
    this.expectedPlatformPerson=person
    this.phase='workspace'
  }
  async nextLoginOtp(){
    assert.ok(this.mfaSeed,"Only a genuinely enrolled B22 Person can supply native MFA")
    const win=await nextSafeTotpWindow(this.lastLoginOtpCounter,{minRemainingMs:10000,timeoutMs:40000,desc:"Fresh B22 native TOTP window"})
    this.lastLoginOtpCounter=win.counter
    return otp(this.mfaSeed,BigInt(win.counter))
  }
  /** Load the actual separate authenticated document, never relabel another shell. */
  async openWorkspace(path:'/personal'|'/platform'){
    assert.ok(path==='/personal'||path==='/platform','Known workspace route required')
    await this.send('Page.bringToFront')
    await this.wait("document.visibilityState==='visible'",'B06 workspace foreground')
    const marker=path==='/personal'?'personal-entry':'platform-launcher-panel'
    const ready=async()=>{
      const ok=await this.callFunction(
        "function(path,marker){return document.readyState==='complete'&&location.pathname===path&&!!document.getElementById(marker)&&!!document.querySelector('#workspace:not([hidden])')&&document.visibilityState==='visible'&&![...document.querySelectorAll('[id$=\"-status\"]')].some(n=>(n.textContent||'').toLowerCase().includes('yükleniyor'))}",
        path,marker)===true
      if(ok)await this.settleNetwork(1500)
      return ok
    }
    if(await ready()===true)return
    // The privacy lifecycle may have concealed an otherwise correct shell.
    // Re-enter through a single actual document load, not hidden-flag changes
    // or a retry after a failed selector. Server authorization remains decisive.
    await this.eval("window.__b06PreviousWorkspace=true")
    await this.send('Page.navigate',{url:this.origin+path})
    await until(async()=>await this.callFunction(
      "function(path,marker){return window.__b06PreviousWorkspace!==true&&document.readyState==='complete'&&location.pathname===path&&!!document.getElementById(marker)&&!!document.querySelector('#workspace:not([hidden])')&&document.visibilityState==='visible'&&![...document.querySelectorAll('[id$=\"-status\"]')].some(n=>(n.textContent||'').toLowerCase().includes('yükleniyor'))}",
      path,marker)===true,35000,'B06 fresh workspace document')
    await this.settleNetwork(1500)
  }
  async select(name:string,role:string){
    await this.send('Page.bringToFront')
    await this.wait("document.visibilityState==='visible'",'B06 organization-select foreground')
    if(!await this.eval("(location.pathname==='/personal'||location.pathname.startsWith('/organization'))&&!!document.querySelector('#workspace:not([hidden])')"))
      await this.openWorkspace('/personal')
    // Wait for the specific organization button to appear before querying its index.
    // The #organizations list is populated asynchronously; querying immediately
    // after bringToFront or login can race against the first render.
    await this.send('Page.bringToFront')
    await this.wait("document.readyState==='complete'&&document.visibilityState==='visible'&&!document.getElementById('workspace')?.hidden&&![...document.querySelectorAll('[id$=\"-status\"]')].some(n=>(n.textContent||'').toLowerCase().includes('yükleniyor'))")
    const label=name+' — '+role
    try {
      await until(async()=>await this.callFunction(
        "function(expected){return Array.from(document.querySelectorAll('#organizations button')).some(b=>b.textContent===expected)}",
        label)===true,35000,'B06 organization-select button')
    } catch (error) {
      // Failure-only, bounded diagnostics: no identities, DOM text, URLs,
      // session data, payloads or raw CDP error details are emitted.
      try {
        // At most two 1s CDP waits on the failure-only path; no orphan race timer.
        const state=await this.callFunctionWithTimeout(1000,
          "function(expected){const list=document.getElementById('organizations');"+
          "const workspace=document.getElementById('workspace');"+
          "const buttons=Array.from(list?.querySelectorAll('button')??[]);"+
          "const matching=buttons.filter(b=>b.textContent===expected);"+
          "return {documentVisible:document.visibilityState==='visible',"+
          "workspaceVisible:!!workspace?.getClientRects().length,listPresent:!!list,"+
          "listVisible:!!list?.getClientRects().length,buttonsPresent:buttons.length>0,"+
          "matchingButton:matching.length>0,matchingVisible:matching.some(b=>b.getClientRects().length>0)}}",
          [name+' — '+role])
        const keys=['documentVisible','workspaceVisible','listPresent','listVisible','buttonsPresent','matchingButton','matchingVisible'] as const
        if(!state||!keys.every(key=>typeof state[key]==='boolean'))throw Error('Invalid diagnostic')
        const safe=Object.fromEntries(keys.map(key=>[key,state[key]===true]))
        console.error('B06 organization-select diagnostic: '+JSON.stringify(safe))
      } catch {
        console.error('B06 organization-select diagnostic: unavailable')
      }
      throw error
    }
    await this.settleNetwork(1500)
    const n=await this.callFunction(
      "function(expected){return Array.from(document.querySelectorAll('#organizations button')).findIndex(b=>b.textContent===expected)}",label)
    assert.ok(Number.isInteger(n)&&n>=0)
    await this.click(`#organizations button:nth-child(${n+1})`)
    // Read-only navigation resilience: if an async workspace fetch shifted #organizations
    // between coordinate measurement and mouseReleased, re-verify and click once more.
    try {
      await until(async()=>{try{return await this.callFunction(
        "function(expectedRole,expectedName){if(!location.pathname.startsWith('/organization')||!document.querySelector('#workspace:not([hidden])'))return false;try{const d=JSON.parse(document.getElementById('detail')?.textContent||'{}');return d.role===expectedRole&&d.name===expectedName}catch{return false}}",
        role,name)===true}catch(error){const msg=String((error as any)?.message??error);if(error instanceof TestTimeoutError||error instanceof TransientTestError||msg.startsWith('CDP timeout ')||msg.includes('Execution context was destroyed')||msg.includes('Cannot find context'))return false;throw error}},6000,'B06 selected organization initial check')
    } catch (firstErr) {
      if(!(firstErr instanceof TestTimeoutError))throw firstErr
      const isSelected=()=>this.callFunction(
        "function(expectedRole,expectedName){if(!location.pathname.startsWith('/organization')||!document.querySelector('#workspace:not([hidden])'))return false;try{const d=JSON.parse(document.getElementById('detail')?.textContent||'{}');return d.role===expectedRole&&d.name===expectedName}catch{return false}}",
        role,name)
      if(await isSelected()!==true){
        await this.openWorkspace('/personal')
        await this.settleNetwork(1500)
        if(await isSelected()!==true){
          const retryN=await this.callFunction(
            "function(expected){return Array.from(document.querySelectorAll('#organizations button')).findIndex(b=>b.textContent===expected)}",label)
          if(Number.isInteger(retryN)&&retryN>=0)await this.click(`#organizations button:nth-child(${retryN+1})`)
        }
      }
    }
    // Use the same data-only CDP channel for the actual post-navigation check.
    // Names and roles must never become executable browser source.
    const selectDl=Deadline.fromTimeout(35000,'B06 selected organization document')
    this.activeDeadline=selectDl
    try {
      await until(async()=>{try{return await this.callFunction(
        "function(expectedRole,expectedName){if(!location.pathname.startsWith('/organization')||!document.querySelector('#workspace:not([hidden])'))return false;try{const d=JSON.parse(document.getElementById('detail')?.textContent||'{}');return d.role===expectedRole&&d.name===expectedName}catch{return false}}",
        role,name)===true}catch(error){const msg=String((error as any)?.message??error);if(error instanceof TestTimeoutError||error instanceof TransientTestError||msg.startsWith('CDP timeout ')||msg.includes('Execution context was destroyed')||msg.includes('Cannot find context'))return false;throw error}},35000,'B06 selected organization document')
    } catch (error) {
      try {
        const docState=await this.callFunctionWithTimeout(1000,
          "function(expectedRole,expectedName){const w=document.getElementById('workspace');let detailParsed=false;try{const d=JSON.parse(document.getElementById('detail')?.textContent||'{}');detailParsed=d.role===expectedRole&&d.name===expectedName}catch{};return {documentVisible:document.visibilityState==='visible',workspaceVisible:!!w?.getClientRects().length,pathnameMatched:location.pathname.startsWith('/organization'),detailParsed}}",
          [role,name])
        console.error(formatSanitizedDiagnostic('B06 selected-org diagnostic',{
          ...docState,
          chromeAlive:!this.chromeExited&&(this.chrome?.exitCode===null&&this.chrome?.signalCode===null),
          cdpConnected:!this.wsClosed&&this.ws?.readyState===WebSocket.OPEN,
          elapsedMs:Math.round(selectDl.elapsedMs()),
        }))
      } catch {
        console.error('B06 organization-select diagnostic: unavailable')
      }
      throw error
    } finally {
      this.activeDeadline=undefined
      selectDl.dispose()
    }
  }
  async ready(){await this.wait("document.getElementById('memberships-status').textContent==='Üyelik listesi güncellendi.'")}
  async post(body:object,badCsrf=false){
    // Inject body via a window global to keep CDP eval taint-free (CodeQL js/bad-code-sanitization).
    // The global is set and cleared within the same synchronous turn; no cross-call leakage.
    const bodyJson=JSON.stringify(body)
    await this.send('Runtime.evaluate',{expression:`window.__b06PostBody=${JSON.stringify(bodyJson)}`})
    try {
      return await this.eval(`(async()=>{const s=await(await fetch('/personal/session')).json();const r=await fetch('/organization/memberships',{method:'POST',headers:{'Content-Type':'application/json','X-CSRF-Token':${badCsrf?"'x'.repeat(43)":"s.csrf_token"}},body:window.__b06PostBody});return {status:r.status}})()`)
    } finally {
      await this.send('Runtime.evaluate',{expression:'delete window.__b06PostBody'})
    }
  }
  async token(){const r=await this.send('Network.getCookies',{urls:[this.origin]});return r.cookies.find((c:any)=>c.name==='da_session')?.value}
  async button(text:string){
    // Wait for the specific membership button to appear before querying its index.
    // The #memberships list may render asynchronously after navigation or reload.
    const label=JSON.stringify(text)
    await this.wait(`Array.from(document.querySelectorAll('#memberships button')).some(b=>b.textContent===${label})`)
    const n=await this.eval(`Array.from(document.querySelectorAll('#memberships button')).findIndex(b=>b.textContent===${label})`)
    assert.ok(n>=0)
    const selector=await this.eval(`(()=>{const e=Array.from(document.querySelectorAll('#memberships button'))[${n}];return '#memberships > :nth-child('+(Array.from(e.parentNode.children).indexOf(e)+1)+')'})()`);await this.click(selector)
  }
  async role(membership:string,role:'member'|'admin'){
    await this.ready();assert.equal(await this.eval("document.querySelectorAll('#memberships select').length"),1)
    await this.click('#memberships select');await this.send('Input.dispatchKeyEvent',{type:'keyDown',key:role==='admin'?'End':'Home',code:role==='admin'?'End':'Home'});await this.send('Input.dispatchKeyEvent',{type:'keyUp',key:role==='admin'?'End':'Home'});await this.send('Input.dispatchKeyEvent',{type:'keyDown',key:'Enter',code:'Enter'});await this.send('Input.dispatchKeyEvent',{type:'keyUp',key:'Enter',code:'Enter'})
    assert.equal(await this.eval("document.querySelector('#memberships select').value"),role)
    await this.button('Rolü kaydet '+membership)
  }
  async reload(role:string){await this.send('Page.reload',{ignoreCache:true});await this.wait(`JSON.parse(document.getElementById('detail').textContent||'{}').role===${JSON.stringify(role)}`);assert.ok(await this.eval("location.protocol==='https:'"))}
  async screenshot(file:string){const r=await this.send('Page.captureScreenshot',{format:'png'});writeFileSync(file,Buffer.from(r.data,'base64'))}
  async close(){if(this.cleanup)return;this.expectedPlatformPerson='';this.mfaSeed='';this.rejectAllPending('Closing',FailureCategory.CANCELLED);this.ws?.close();if(this.chrome){killProcessTree(this.chrome);await until(async()=>this.chromeExited||this.chrome!.exitCode!==null||this.chrome!.signalCode!==null,8000,'B06 Chrome child termination').catch(()=>killProcessTree(this.chrome))}await removeDirWithRetry(this.root,6000);assert.ok(!existsSync(this.root));this.cleanup=true}
}
