import {GET} from "../../../api/personal/route"
import {GET as orgGET} from "../../../api/organization/route"
import {GET as platformGET} from "../../../api/platform/route"
import {enabled} from "../../../infrastructure/http/security"
import {trustedInlineScripts} from "./trusted-inline-scripts"
import {createContext,runInContext} from "node:vm"
import {readFileSync} from "node:fs"
import {join} from "node:path"
import {transpileModule,ModuleKind,ScriptTarget} from "typescript"
import {renderPersonalConsole,renderOrganizationConsole,renderPlatformConsole} from "../composition/console-view"
import {personalConsoleHtml,organizationConsoleHtml,platformConsoleHtml} from "../composition/html"
// This fixture is exercised via the existing Foundation Jest entry point.
import "../../../api/platform/__tests__/platform-closing-mail-stale.unit.spec"
jest.mock("../../../infrastructure/http/security",()=>({access:jest.fn(),csrf:jest.fn(),enabled:jest.fn(()=>true),sessionToken:jest.fn()}))
describe('MFA settings shell contract (not browser acceptance)',()=>{
 it('renders accessible controls, masks TOTP and keeps secrets out of storage',async()=>{
   const res:any={setHeader:jest.fn(),type:jest.fn().mockReturnThis(),send:jest.fn()};(enabled as jest.Mock).mockReturnValue(true)
   await GET({} as any,res);const html=res.send.mock.calls[0][0] as string
   const orgRes:any={setHeader:jest.fn(),type:jest.fn().mockReturnThis(),send:jest.fn()}
   await orgGET({} as any,orgRes);const orgHtml=orgRes.send.mock.calls[0][0] as string
   const platRes:any={setHeader:jest.fn(),type:jest.fn().mockReturnThis(),send:jest.fn()}
   await platformGET({headers:{accept:'text/html'}} as any,platRes);const platHtml=platRes.send.mock.calls[0][0] as string
   expect(platHtml).toContain('role="radiogroup"');expect(html).toContain('role="switch"')
   expect(html).toContain('id="mfa-seed" type="password"');expect(html).toContain('id="mfa-codes-value" hidden')
   for(const name of ['required','optional','disabled'])expect(platHtml).toContain('type="radio" name="platform_mode" value="'+name+'"')
   expect(orgHtml).toContain('<option value="member">Üye</option>')
   expect(orgHtml).not.toContain('<option value="admin">Yönetici</option>')
   expect(orgHtml).toContain('const role=inviteData.get(\'role\')');expect(platHtml).not.toContain('const role=inviteData.get(\'role\')')
   expect(html).not.toMatch(/localStorage|sessionStorage|console\.log/)
   const code=trustedInlineScripts(html).join('\n')
   expect(()=>new Function(code)).not.toThrow()
   expect(code).not.toContain("'+(data.secret||data.otpauth_url)")
 })
  it('rejects scripts without a nonce or a closing tag in the trusted fixture',()=>{
    expect(()=>trustedInlineScripts('<script>alert(1)</script>')).toThrow('Unexpected script tag')
    expect(()=>trustedInlineScripts('<script nonce="test">')).toThrow('Unterminated trusted script body')
  })
  it('rejects empty nonces, external scripts and unexpected script attributes',()=>{
    for(const html of [
      '<script nonce="">invalid()</script>',
      '<script nonce="test" src="/unexpected.js">invalid()</script>',
      '<script nonce="test" type="module">invalid()</script>',
      '<script nonce="test" defer>invalid()</script>',
      '<script nonce="test" onload="invalid()">invalid()</script>',
    ])expect(()=>trustedInlineScripts(html)).toThrow('Unexpected script tag')
    expect(trustedInlineScripts('<script nonce="YWI=">safe()</script>')).toEqual(['safe()'])
    expect(trustedInlineScripts('<script nonce="${nonce}">source()</script>')).toEqual(['source()'])
  })
 it('conceals the prior actor on both successful and uncertain logout',async()=>{
   const res:any={setHeader:jest.fn(),type:jest.fn().mockReturnThis(),send:jest.fn()};
   (enabled as jest.Mock).mockReturnValue(true);
   await GET({} as any,res);
   const html=res.send.mock.calls[0][0] as string;
   const code=trustedInlineScripts(html).join('\n')
   const logoutStart=code.indexOf('async function logout(all){');
   const logoutEnd=logoutStart>=0?code.indexOf('\n  }',logoutStart):-1;
   const logoutSource=logoutStart>=0&&logoutEnd>logoutStart?code.slice(logoutStart,logoutEnd+4):'';
   expect(logoutSource).not.toBe('');
   expect(code).toContain("for(const form of el('workspace').querySelectorAll('form'))form.reset()");
   const makeLogout=(api:any,conceal:any,history:any,load:any,status:any,location:any)=>
     new Function('api','concealPrivateView','history','load','status','location',logoutSource+';return logout')(api,conceal,history,load,status,location) as (all:boolean)=>Promise<void>;
   const sequence:string[]=[];
   const api=jest.fn(async()=>{sequence.push('request')});
   const conceal=jest.fn(()=>sequence.push('conceal'));
   const history={replaceState:jest.fn(()=>sequence.push('history'))};
   const load=jest.fn(async()=>{sequence.push('load')});
   const status=jest.fn(()=>sequence.push('status'));
   const location={pathname:'/personal',assign:jest.fn(()=>sequence.push('navigate'))};
   await makeLogout(api,conceal,history,load,status,location)(true);
   expect(api).toHaveBeenCalledWith('session?all=true',{method:'DELETE'});
   expect(history.replaceState).toHaveBeenCalledWith(null,'','/personal');
   expect(sequence).toEqual(['request','conceal','history','load']);
   sequence.length=0;api.mockClear();conceal.mockClear();load.mockClear();status.mockClear();
   api.mockImplementationOnce(async()=>{sequence.push('request');throw new Error('network')});
   location.pathname='/organization';
   await makeLogout(api,conceal,history,load,status,location)(false);
   expect(api).toHaveBeenCalledWith('session',{method:'DELETE'});
   expect(sequence).toEqual(['request','conceal','status']);
   expect(load).not.toHaveBeenCalled();
   expect(status).toHaveBeenCalledWith(expect.stringContaining('Çıkış doğrulanamadı'));
   sequence.length=0;
   for(const pathname of ['/organization','/platform']){
     location.pathname=pathname;
     await makeLogout(api,conceal,history,load,status,location)(false);
     expect(location.assign).toHaveBeenLastCalledWith('/personal');
   }
   expect(sequence).toEqual(['request','conceal','navigate','request','conceal','navigate']);
   expect(load).not.toHaveBeenCalled();
 })
 it('renders a current-session lock without treating uncertain responses as successful',async()=>{
   const res:any={setHeader:jest.fn(),type:jest.fn().mockReturnThis(),send:jest.fn()};
   (enabled as jest.Mock).mockReturnValue(true);
   await GET({} as any,res);
   const html=res.send.mock.calls[0][0] as string;
   expect(html).toContain('<header id="personal-header">');
   expect(html).toContain('id="session-lock" type="button" hidden');
   expect(html).toContain("el('session-lock').onclick=lockCurrentSession");
   expect(html).toContain("method:'DELETE',credentials:'same-origin'");
   expect(html).toContain("'x-csrf-token':requestCsrf");
   expect(html).toContain('locked=result&&result.success===true');
   expect(html).toContain('Kilitleme doğrulanamadı.');
   expect(html).toContain('id="notification-bell"');
   expect(html).toContain('aria-controls="notification-panel"');
   expect(html).toContain("fetch('/personal/session?action=lock'");
 })

})

// Unlike the older scenario harness, this fixture never invents a DOM node
// for an ID absent from the actual rendered shell. It exercises shipped
// initialization and concealment, not a browser or backend authorization.
describe('split workspace shell startup (script regression only)',()=>{
  const cases=[
    {path:'/personal',html:personalConsoleHtml,render:renderPersonalConsole,handlers:['mfa-person','link-account','notif-pref-save'],absent:['smtp-form','invite-member','store-approval-refresh','organization-review-refresh']},
    {path:'/organization',html:organizationConsoleHtml,render:renderOrganizationConsole,handlers:['invite-member','seller','store-platform-appeal-form'],absent:['mfa-person','link-account','smtp-form','store-approval-refresh']},
    {path:'/platform',html:platformConsoleHtml,render:renderPlatformConsole,handlers:['smtp-form','store-approval-refresh','organization-review-refresh'],absent:['mfa-person','link-account','invite-member','store-platform-appeal-form']},
  ]
  const makeNode=()=>{
    const fields=new Map<string,any>()
    const field=(name:string)=>{
      if(!fields.has(name))fields.set(name,{value:'',checked:false,disabled:false,options:[],dataset:{}})
      return fields.get(name)
    }
    const button={disabled:false,hidden:false,focus(){}}
    return {
      hidden:false,disabled:false,value:'',textContent:'',children:[] as any[],dataset:{},style:{},
      elements:new Proxy({namedItem:field},{get:(target:any,key:string)=>key in target?target[key]:field(key)}),
      setAttribute(){},removeAttribute(){},getAttribute(){return null},focus(){},
      replaceChildren(){this.children=[];this.textContent=''},append(...items:any[]){this.children.push(...items)},
      prepend(...items:any[]){this.children.unshift(...items)},reset(){for(const f of fields.values()){f.value='';f.checked=false;}},
      querySelectorAll(){return []},querySelector(){return button},
    }
  }
  for(const item of cases){
    it('initializes, rejects anonymous access, binds scoped controls and conceals '+item.path,async()=>{
      const nodes=new Map<string,ReturnType<typeof makeNode>>()
      for(const match of item.html.matchAll(/<[a-z][a-z0-9-]*\b[^>]*\sid="([^"]+)"[^>]*>/gi)){
        const node=makeNode();node.hidden=/\shidden(?:\s|>)/.test(match[0]);nodes.set(match[1],node)
      }
      const el=(id:string)=>nodes.get(id)??null
      const requests:{path:string,method:string}[]=[]
      const listeners=new Map<string,Function>()
      const context=createContext({
        document:{hidden:false,cookie:'',getElementById:el,createElement:makeNode,addEventListener:(n:string,f:Function)=>listeners.set(n,f)},
        window:{addEventListener:(n:string,f:Function)=>listeners.set(n,f)},
        location:new URL('https://app.example.invalid'+item.path),URL,URLSearchParams,
        history:{replaceState(){}},setInterval:()=>1,setTimeout:()=>1,clearTimeout(){},
        fetch:async(path:string,options:any)=>{
          requests.push({path,method:options?.method??'GET'})
          return {ok:false,status:403,json:async()=>({message:'Denied fixture'})}
        },
      })
      for(const script of trustedInlineScripts(item.render('dGVzdC1ub25jZQ==')))await runInContext(script,context)
      expect(requests.some(x=>x.path==='/personal/session')).toBe(true)
      expect(requests.every(x=>x.method==='GET')).toBe(true)
      expect(el('login')?.hidden).toBe(false)
      expect(el('workspace')?.hidden).toBe(true)
      for(const id of item.handlers){
        const node=el(id) as any
        expect(node).not.toBeNull()
        expect(typeof (node.onsubmit??node.onclick)).toBe('function')
      }
      for(const id of item.absent)expect(el(id)).toBeNull()
      runInContext("csrf='synthetic';currentPersonId='synthetic';recoveryCodes=['synthetic'];el('workspace').hidden=false",context)
      if(item.path==='/organization'){
        runInContext("vehicleItems=[{id:'synthetic-private'}];detailVehicleId='synthetic-private';el('company-vehicles-panel').hidden=false;el('company-vehicles-list').append({textContent:'synthetic-private'})",context)
      }
      expect(()=>listeners.get('pagehide')!()).not.toThrow()
      expect(runInContext("csrf===''&&currentPersonId===''&&recoveryCodes.length===0",context)).toBe(true)
      if(item.path==='/organization'){
        expect(runInContext("vehicleItems.length===0&&detailVehicleId===''",context)).toBe(true)
        expect(el('company-vehicles-list')?.children).toHaveLength(0)
        expect(el('company-vehicles-panel')?.hidden).toBe(true)
      }
      expect(el('workspace')?.hidden).toBe(true)
      if(item.path==='/platform'){
        runInContext("currentPersonId='synthetic';csrf='synthetic';smtpSettings={version:1};platformClosingRows=[{seller_id:'synthetic-private'}];platformStorePolicy={organization_id:'synthetic-private'};platformSessionPolicyVersion=9;el('platform-session-policy-panel').hidden=false;el('platform-session-policy-idle').value='999';el('platform-session-policy-status').textContent='synthetic-private';el('workspace').hidden=false;el('smtp-platform').hidden=false;el('smtp-form').elements.password.value='synthetic-private';el('smtp-test-form').elements.target_recipient.value='synthetic-private'",context)
        await runInContext('load()',context)
        expect(runInContext("smtpSettings===null&&platformClosingRows.length===0&&platformStorePolicy===null&&platformSessionPolicyVersion===null&&csrf===''",context)).toBe(true)
        expect((el('smtp-form') as any).elements.password.value).toBe('')
        expect((el('smtp-test-form') as any).elements.target_recipient.value).toBe('')
        expect(el('smtp-platform')?.hidden).toBe(true)
        expect(el('workspace')?.hidden).toBe(true)
        expect(el('platform-session-policy-panel')?.hidden).toBe(true)
        expect(el('platform-session-policy-idle')?.value).toBe('')
        expect(el('platform-session-policy-status')?.textContent).toBe('')
        expect(el('platform-session-policy-save')?.disabled).toBe(true)
        runInContext("currentPersonId='synthetic';csrf='synthetic';smtpSettings={version:1};el('workspace').hidden=false;el('smtp-platform').hidden=false;el('smtp-form').elements.password.value='synthetic-private';el('smtp-test-form').elements.target_recipient.value='synthetic-private'",context)
        await runInContext('refreshSmtp()',context)
        expect(runInContext('smtpSettings===null',context)).toBe(true)
        expect((el('smtp-form') as any).elements.password.value).toBe('')
        expect((el('smtp-test-form') as any).elements.target_recipient.value).toBe('')
        expect(el('smtp-platform')?.hidden).toBe(true)
        const grant=runInContext("api=async()=>({version:0,app_ids:['store-name-transfers'],available_ids:['store-name-transfers'],collapsed_ids:[]});openNameTransfer()",context)
        expect(await grant).toBe(true)
        expect(el('platform-store-name-transfer-panel')?.hidden).toBe(false)
        runInContext("el('platform-store-name-transfer-form').elements.reason.value='synthetic-private';api=async()=>{throw Object.assign(Error('Denied'),{httpStatus:403})}",context)
        expect(await runInContext('openNameTransfer()',context)).toBe(false)
        expect(el('platform-store-name-transfer-panel')?.hidden).toBe(true)
        expect((el('platform-store-name-transfer-form') as any).elements.reason.value).toBe('')
      }
    })
  }
})

describe('lock screen workspace return destination',()=>{
  // Execute the real storefront source without importing another package's
  // TypeScript into the API compiler's rootDir.
  const source=readFileSync(join(__dirname,"../../../../../../apps/storefront/src/lib/auth/safe-workspace-return.ts"),"utf8")
  const compiled=transpileModule(source,{compilerOptions:{module:ModuleKind.CommonJS,target:ScriptTarget.ES2021},reportDiagnostics:true})
  expect(compiled.diagnostics??[]).toHaveLength(0)
  const exported:Record<string,unknown>={}
  new Function("exports",compiled.outputText)(exported)
  const safeWorkspaceReturnTo=exported.safeWorkspaceReturnTo as (raw:string|null)=>string

  it.each(['/personal','/organization?organization=daorg_a','/organization/atlas-lojistik','/platform','/platform/','/personal?section=notification-preferences'])('preserves %s',path=>{
    expect(safeWorkspaceReturnTo(path)).toBe(path)
  })
  it.each([null,'//foreign.invalid','/organization/../../outside','/organization/memberships','/organization/store-applications','/platform/smtp','/personalized','/organization%2f..','/platform\\outside','https://foreign.invalid','/personal/\n'])('rejects non-document or unsafe return %s',path=>{
    expect(safeWorkspaceReturnTo(path)).toBe('/personal')
  })
})
