import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createContext, runInContext } from 'node:vm'
import { renderOrganizationConsole } from '../../shared/composition/console-view'

// Execute the shipped UI functions, with controlled response scheduling only.
// This is a UI race regression, not browser/HTTP/database authorization proof.
function harness() {
  const source = renderOrganizationConsole('${nonce}')
  const begin=source.indexOf("let currentOrg=''")
  const end=source.indexOf('  async function load()',begin)
  const nodes=new Map<string,any>()
  const el=(id:string)=>{
    if(!nodes.has(id)){
      const appealButton={disabled:false},sellerChoice={value:'sel_A'}
      nodes.set(id,{
        ...(['store-platform-appeal-form','store-platform-final-review-form','invite-member'].includes(id)
          ? {value:'',elements:{namedItem:()=>({value:'synthetic valid appeal reason'})},reset(){this.value=''},querySelector(selector:string){return selector==='button'?appealButton:null}}
          : {}),
        ...(id==='store-owner-pause-form'?{elements:{namedItem:()=>sellerChoice}}:{}),
        textContent:'',children:[],replaceChildren(){this.children=[]},append(x:any){this.children.push(x)}
      })
    }
    return nodes.get(id)
  }
  const pending:Array<{path:string;resolve:(x:any)=>void;reject:(e:Error)=>void}>=[]
  const state={status:'',url:'/organization',pending,el}
  const document={
    hidden:false,
    querySelectorAll:(selector:string)=>{
      if(selector!=='[id$="-status"]')return []
      return [...nodes.entries()]
        .filter(([id])=>id.endsWith('-status'))
        .map(([id,node])=>{
          node.id=id
          node.closest=(ancestor:string)=>{
            if(ancestor!=='[hidden]')return null
            let current:any=node
            while(current){
              if(current.hidden)return current
              current=current.parentElement??null
            }
            return null
          }
          return node
        })
    },
    createElement:(tag:string)=>({
      tag,
      textContent:'',
      children:[],
      style:{},
      className:'',
      name:'',
      value:'',
      disabled:false,
      hidden:false,
      selected:false,
      append(...items:any[]){this.children.push(...items)},
      focus(){},
      setAttribute(){},
    }),
  }
  const context=createContext({el,clearNotifications:()=>{el('notification-list').replaceChildren();el('notification-bell').hidden=true},notifications:async()=>{},status:(s:string)=>{state.status=s},history:{replaceState:(_:unknown,__:unknown,url:string)=>{state.url=url}},document,crypto:{randomUUID:()=> '00000000-0000-4000-8000-000000000000'},FormData:class{constructor(private form:any){}get(key:string){return key==='email'?this.form.value:'member'}},api:(path:string)=>new Promise((resolve,reject)=>pending.push({path,resolve,reject}))})
  const privateStart=source.indexOf("  function clearPrivateClosingEmailLink(")
  const privateEnd=privateStart>=0?source.indexOf("  const hashMatch",privateStart):-1
  if(privateStart>=0&&privateEnd>privateStart){
    runInContext("let platformMailLinkToken='',platformMailLinkRequest=0,platformMailLinkOpened=false,platformMailLinkPreservedPerson='';\n"+
      source.slice(privateStart,privateEnd),context)
  }
  runInContext("let viewEpoch=0;\n"+source.slice(begin,end),context)
  return {...state,context,state,select:(id:string)=>runInContext(`selectOrg(${JSON.stringify(id)})`,context)}
}
const settle=()=>new Promise<void>(resolve=>setImmediate(resolve))
const org=(id:string)=>({organizations:[{id,slug:`slug-${id.toLowerCase()}`,name:id,role:'owner'}]})

describe('Organization selection response ordering (UI-only)',()=>{
  it('clears only visible loading status nodes when store applications load',async()=>{
    const h=harness()
    const visible=h.el('memberships-status')
    visible.textContent='Üyelikler yükleniyor…'
    const hidden=h.el('private-hidden-status')
    hidden.hidden=true
    hidden.textContent='Gizli alan yükleniyor…'
    const completed=h.el('other-feature-status')
    completed.textContent='Tamamlandı.'
    const selection=h.select('A')
    h.pending[0].resolve(org('A'))
    await settle()
    h.pending.find(p=>p.path==='/organization/memberships?organization=A')!.resolve({memberships:[]})
    await selection
    expect(visible.textContent).toBe('Gösterilecek üyelik bulunmuyor.')
    expect(hidden.textContent).toBe('Gizli alan yükleniyor…')
    expect(completed.textContent).toBe('Tamamlandı.')
  })
  it('keeps the latest selection when an older read resolves last',async()=>{
    const h=harness(),a=h.select('A'),b=h.select('B')
    h.pending[1].resolve(org('B'));await settle()
    h.pending.find(p=>p.path==='/organization/memberships?organization=B')!.resolve({memberships:[]});await b
    h.pending[0].resolve(org('A'));await settle()
    h.pending.find(p=>p.path==='/organization/memberships?organization=A')?.resolve({memberships:[]});await a
    expect(h.state.url).toBe('/organization/slug-b')
    expect(JSON.parse(h.el('detail').textContent).id).toBe('B')
  })
  it('does not restore a previous scope after the new selection is denied',async()=>{
    const h=harness(),a=h.select('A'),b=h.select('foreign')
    h.pending[1].reject(new Error('Access denied'));await b
    h.pending[0].resolve(org('A'));await settle()
    h.pending.find(p=>p.path==='/organization/memberships?organization=A')?.resolve({memberships:[]});await a
    expect(h.el('detail').textContent).toBe('')
    expect(h.state.url).toBe('/organization')
    expect(h.state.status).toBe('Access denied')
  })
  it('hides the previous invitation controls before a denied selection',async()=>{
    const h=harness(),a=h.select('A')
    h.pending[0].resolve(org('A'));await settle();h.pending.find(p=>p.path==='/organization/memberships?organization=A')!.resolve({memberships:[]});await a
    expect(h.el('invite-member').hidden).toBe(false)
    h.el('invite-result').textContent='old recipient context'
    h.el('invite-member').value='old private recipient'
    // Verify the restored Owner appeal cleanup is exercised on scope loss.
    const appeal=h.el('store-platform-appeal-form'),final=h.el('store-platform-final-review-form')
    appeal.value='old private appeal';final.value='old private final review'
    appeal.querySelector('button').disabled=false;final.querySelector('button').disabled=false
    h.el('store-platform-appeal-panel').hidden=false;final.hidden=false
    const b=h.select('foreign')
    expect(appeal.value).toBe('');expect(final.value).toBe('')
    expect(appeal.querySelector('button').disabled).toBe(true)
    expect(final.querySelector('button').disabled).toBe(true)
    expect(h.el('store-platform-appeal-panel').hidden).toBe(true)
    expect(final.hidden).toBe(true)
    expect(h.el('invite-member').hidden).toBe(true)
    expect(h.el('invite-result').textContent).toBe('')
    expect(h.el('invite-member').value).toBe('')
    h.pending.find(p=>p.path==='organizations?id=foreign')!.reject(new Error('Access denied'));await b
    expect(h.el('invite-member').hidden).toBe(true)
  })
  it('ignores late membership data from a superseded Organization',async()=>{
    const h=harness(),a=h.select('A')
    h.pending[0].resolve(org('A'));await settle()
    const b=h.select('B');h.pending.find(p=>p.path==='organizations?id=B')!.resolve(org('B'));await settle()
    h.pending.find(p=>p.path==='/organization/memberships?organization=B')!.resolve({memberships:[]});await b
    h.pending.find(p=>p.path==='/organization/memberships?organization=A')!.resolve({memberships:[{person_id:'old-person',role:'member',status:'active',id:'old-member'}]});await a
    expect(h.el('memberships').children).toHaveLength(0)
    expect(h.state.url).toBe('/organization/slug-b')
  })
})

describe('selected Organization Store presentation (UI scheduling, not API authority)',()=>{
  const finishSelection=async(h:ReturnType<typeof harness>,id:string,call:Promise<unknown>)=>{
    h.pending.find(p=>p.path==='organizations?id='+id)!.resolve(org(id))
    await settle()
    h.pending.find(p=>p.path==='/organization/memberships?organization='+id)!.resolve({memberships:[]})
    await call
  }

  it('shows only the selected Organization response and ignores an earlier Organization response',async()=>{
    const h=harness()
    const a=h.select('A');await finishSelection(h,'A',a)
    const pendingA=h.pending.find(p=>p.path==='/organization/stores?organization=A')!
    const b=h.select('B')
    expect(h.el('org-stores-panel').hidden).toBe(true)
    expect(h.el('org-stores').children).toHaveLength(0)
    await finishSelection(h,'B',b)
    const pendingB=h.pending.find(p=>p.path==='/organization/stores?organization=B')!
    pendingB.resolve({organization_id:'B',stores:[{id:'sel_B',name:'B Mağazası'}]})
    await settle()
    pendingA.resolve({organization_id:'A',stores:[{id:'sel_A',name:'A Özel Mağazası'}]})
    await settle()
    expect(h.el('org-stores').children).toHaveLength(1)
    expect(h.el('org-stores').children[0].textContent).toContain('B Mağazası')
    expect(h.el('org-stores').children[0].textContent).not.toContain('A Özel')
  })

  it('clears a prior private closing email explanation and capability on Organization switch',async()=>{
    const h=harness(),a=h.select('A');await finishSelection(h,'A',a)
    h.el('platform-closing-email-link-status').textContent='PRIVATE CLOSING A'
    h.el('platform-closing-email-link-panel').hidden=false
    runInContext("platformMailLinkToken='synthetic-only'",h.context)
    const denied=h.select('foreign')
    expect(h.el('platform-closing-email-link-status').textContent).toBe('')
    expect(h.el('platform-closing-email-link-panel').hidden).toBe(true)
    expect(runInContext('platformMailLinkToken',h.context)).toBe('')
    h.pending.find(p=>p.path==='organizations?id=foreign')!.reject(new Error('Access denied'))
    await denied
    expect(h.el('platform-closing-email-link-status').textContent).toBe('')
  })

  it('preserves only an unopened email link across a hidden-tab clear, never the old private reason',()=>{
    const h=harness()
    runInContext("currentPersonId='owner-A';platformMailLinkToken='synthetic-unopened'",h.context)
    runInContext("clearPrivateClosingEmailLink(true)",h.context)
    expect(runInContext('platformMailLinkToken',h.context)).toBe('synthetic-unopened')
    expect(runInContext('platformMailLinkPreservedPerson',h.context)).toBe('owner-A')
    expect(h.el('platform-closing-email-link-status').textContent).toBe('')
    expect(h.el('platform-closing-email-link-panel').hidden).toBe(true)
    runInContext("currentPersonId='';clearPrivateClosingEmailLink(true)",h.context)
    expect(runInContext('platformMailLinkPreservedPerson',h.context)).toBe('owner-A')
    runInContext("clearPrivateClosingEmailLink()",h.context)
    expect(runInContext('platformMailLinkToken',h.context)).toBe('')
    expect(runInContext('platformMailLinkPreservedPerson',h.context)).toBe('')
  })

  it('never interprets a pagehide event object as permission to keep an unopened private link',()=>{
    const h=harness()
    runInContext("currentPersonId='owner-A';platformMailLinkToken='unopened';clearPrivateClosingEmailLink({type:'pagehide'})",h.context)
    expect(runInContext('platformMailLinkToken',h.context)).toBe('')
    expect(runInContext('platformMailLinkPreservedPerson',h.context)).toBe('')
  })

  it('drops an attempted or already displayed email-link reason on a hidden-tab clear',()=>{
    const h=harness()
    runInContext("currentPersonId='owner-A';platformMailLinkToken='synthetic-attempted';platformMailLinkOpened=true",h.context)
    runInContext("clearPrivateClosingEmailLink(true)",h.context)
    expect(runInContext('platformMailLinkToken',h.context)).toBe('')
    runInContext("platformMailLinkToken='synthetic-displayed';platformMailLinkOpened=false",h.context)
    h.el('platform-closing-email-link-status').textContent='OLD PRIVATE REASON'
    runInContext("clearPrivateClosingEmailLink(true)",h.context)
    expect(runInContext('platformMailLinkToken',h.context)).toBe('')
    expect(h.el('platform-closing-email-link-status').textContent).toBe('')
  })

  it('discards a displayed private email-link reason even before first Organization selection',async()=>{
    const h=harness()
    h.el('platform-closing-email-link-status').textContent='OLD PRIVATE REASON'
    h.el('platform-closing-email-link-panel').hidden=false
    runInContext("platformMailLinkToken='synthetic-only'",h.context)
    const request=h.select('foreign')
    expect(h.el('platform-closing-email-link-status').textContent).toBe('')
    expect(h.el('platform-closing-email-link-panel').hidden).toBe(true)
    expect(runInContext('platformMailLinkToken',h.context)).toBe('')
    h.pending.find(p=>p.path==='organizations?id=foreign')!.reject(new Error('Access denied'))
    await request
  })

  it('clears the previous Store view immediately on a denied Organization switch',async()=>{
    const h=harness(),a=h.select('A')
    await finishSelection(h,'A',a)
    h.pending.find(p=>p.path==='/organization/stores?organization=A')!.resolve({organization_id:'A',stores:[{id:'sel_A',name:'Özel A'}]})
    await settle()
    expect(h.el('org-stores').children).toHaveLength(1)
    const failed=h.select('foreign')
    expect(h.el('org-stores').children).toHaveLength(0)
    expect(h.el('org-stores-panel').hidden).toBe(true)
    h.pending.find(p=>p.path==='organizations?id=foreign')!.reject(new Error('Access denied'))
    await failed
    expect(h.el('org-stores').children).toHaveLength(0)
  })

  it('fails closed on malformed Store response and never renders private fields',async()=>{
    const h=harness(),a=h.select('A');await finishSelection(h,'A',a)
    const pending=h.pending.find(p=>p.path==='/organization/stores?organization=A')!
    pending.resolve({organization_id:'A',stores:[{id:'sel_A',name:'A',privateEmail:'hidden@example.invalid'},{id:'sel_A',name:'duplicate'}]})
    await settle()
    expect(h.el('org-stores').children).toHaveLength(0)
    expect(h.el('org-stores-status').textContent).toContain('doğrulanamadı')
  })
})


describe('F13 invitation scope ownership',()=>{
  it.each(['success','failure'])('ignores late %s from A while B has a pending invitation',async outcome=>{
    const h=harness()
    const form=h.el('invite-member'),button=form.querySelector('button')
    runInContext("currentPersonId='person';currentOrg='A';organizationRequest=1",h.context)
    h.el('workspace').hidden=false;form.hidden=false;form.value='a@example.invalid'
    const old=form.onsubmit({preventDefault(){},target:form})
    const oldCall=h.pending.find(p=>p.path==='/organization/invitations')!
    runInContext("clearInvitationForm();currentOrg='B';organizationRequest++",h.context)
    form.hidden=false;form.value='b@example.invalid'
    const fresh=form.onsubmit({preventDefault(){},target:form})
    const newCall=h.pending.filter(p=>p.path==='/organization/invitations')[1]
    const expected=h.el('invite-result').textContent
    if(outcome==='success')oldCall.resolve({delivery:{status:'sent'}})
    else oldCall.reject(Error('old private error'))
    await old
    expect(form.value).toBe('b@example.invalid')
    expect(button.disabled).toBe(true)
    expect(h.el('invite-result').textContent).toBe(expected)
    newCall.reject(Error('current failure'));await fresh
    expect(button.disabled).toBe(false)
    expect(h.el('invite-result').textContent).toContain('current failure')
  })
})


describe('F14 Owner appeal seller ownership',()=>{
  it.each(['first','final'].flatMap(stage=>['success','failure'].map(outcome=>[stage,outcome])))('ignores stale %s appeal %s for another seller',async(stage,outcome)=>{
    const h=harness(),choice=h.el('store-owner-pause-form').elements.namedItem('seller_id')
    const form=h.el(stage==='first'?'store-platform-appeal-form':'store-platform-final-review-form')
    const button=form.querySelector('button')
    h.el('workspace').hidden=false
    runInContext("currentPersonId='person';currentOrg='A';organizationRequest=1;selectedStoreOwner=true;platformOwnerSeller='sel_A';platformOwnerState={seller_id:'sel_A',state:'notification_unverified',first_appeal_open:true,final_review_open:true}",h.context)
    const old=form.onsubmit({preventDefault(){},currentTarget:form})
    const path=stage==='first'?'/organization/store-platform-closing':'/organization/store-platform-closing-final-review'
    const previous=h.pending.find(p=>p.path===path)!
    choice.value='sel_B'
    runInContext("clearPlatformClosingOwner();platformOwnerSeller='sel_B';platformOwnerState={seller_id:'sel_B',state:'notification_unverified',first_appeal_open:true,final_review_open:true}",h.context)
    form.value='B private draft'
    const fresh=form.onsubmit({preventDefault(){},currentTarget:form})
    const next=h.pending.filter(p=>p.path===path)[1]
    const expected=h.el('store-platform-appeal-status').textContent
    if(outcome==='success')previous.resolve(stage==='first'?{status:'appealed',version:2,organization_id:'A',seller_id:'sel_A',deadline_started:true}:{status:'review_requested',final_review_requested:true,permanent_finalization_enabled:false,organization_id:'A',seller_id:'sel_A'})
    else previous.reject(Error('old private failure'))
    await old
    expect(form.value).toBe('B private draft')
    expect(button.disabled).toBe(true)
    expect(h.el('store-platform-appeal-status').textContent).toBe(expected)
    next.reject(Error('current failure'));await fresh
    expect(button.disabled).toBe(false)
  })
})
