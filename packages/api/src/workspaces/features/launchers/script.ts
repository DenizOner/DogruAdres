// Kişisel konsol istemci betiği: launchers.ts
export const scriptLaunchers: string = `  let companyMove=null;
  async function openCompanyLauncherTarget(id,meta,link,data,scope){
    const live=()=>companyLauncherData===data&&
      companyLauncherRequest===scope.request&&
      organizationRequest===scope.organizationRequest&&
      viewEpoch===scope.epoch&&currentPersonId===scope.person&&
      currentOrg===scope.org&&!!scope.person&&!!scope.org&&
      !companyLauncherBusy&&!document.hidden&&
      !el('workspace').hidden&&!el('company-launcher-panel').hidden;
    if(!live()||link.hidden||link.disabled||!link.isConnected)return;
    if(id==='job-board'){
      await loadJobBoardOrganization(scope.org,scope.organizationRequest);
      if(!live()||link.hidden||link.disabled||!link.isConnected)return;
    }
    const target=document.getElementById(meta.target);
    if(!target||target.hidden||target.closest('[hidden]')||
       target.classList.contains('da-collapsed-section')){
      // The Job Board loader writes its own permission/availability status.
      if(id!=='job-board')el('company-launcher-status').textContent=
        'Bu işlem şu anda kullanılamıyor. Güncel yetkinizi ve sayfayı yenileyin.';
      return;
    }
    target.setAttribute('tabindex','-1');
    if(typeof target.scrollIntoView==='function')target.scrollIntoView({block:'start'});
    if(typeof target.focus==='function')target.focus();
  }

  function clearCompanyLauncher(){
    cancelCompanyMove();
    ++companyLauncherRequest;companyLauncherData=null;companyLauncherBusy=false;
    if(el('company-launcher-panel'))el('company-launcher-panel').hidden=true;
    if(el('company-launcher-list'))el('company-launcher-list').replaceChildren();
    if(el('company-launcher-status'))el('company-launcher-status').textContent='';
    if(el('company-launcher-reset'))el('company-launcher-reset').disabled=true;
  }
  function validCompanyLauncherResponse(data,org){
    return data && data.organization_id===org &&
      Number.isSafeInteger(data.version) && data.version>=0 &&
      Array.isArray(data.available_ids) && data.available_ids.length>=1 &&
      data.available_ids.length<=9 &&
      Array.isArray(data.app_ids) &&
      data.app_ids.length===data.available_ids.length &&
      Array.isArray(data.collapsed_ids) &&
      data.collapsed_ids.length<=data.app_ids.length &&
      new Set(data.available_ids).size===data.available_ids.length &&
      data.available_ids.every(id=>Object.hasOwn(companyLauncherTargets,id)) &&
      new Set(data.app_ids).size===data.app_ids.length &&
      data.app_ids.every(id=>data.available_ids.includes(id)) &&
      new Set(data.collapsed_ids).size===data.collapsed_ids.length &&
      data.collapsed_ids.every(id=>data.app_ids.includes(id));
  }
  async function loadCompanyLauncher(org,orgRequest){
    // Older isolated UI harnesses exercise Organization selection without the
    // full personal page's viewEpoch; only the real full page has B20 context.
    if(typeof viewEpoch!=='number'||typeof currentPersonId!=='string')return;
    cancelCompanyMove();
    const seq=++companyLauncherRequest,epoch=viewEpoch,person=currentPersonId;
    companyLauncherData=null;companyLauncherBusy=false;
    el('company-launcher-panel').hidden=true;
    el('company-launcher-list').replaceChildren();
    if(!person||!org||document.hidden)return;
    try{
      const data=await api('/organization/launcher?organization='+encodeURIComponent(org));
      if(seq!==companyLauncherRequest||orgRequest!==organizationRequest||
         epoch!==viewEpoch||person!==currentPersonId||currentOrg!==org||
         document.hidden||el('workspace').hidden)return;
      if(!validCompanyLauncherResponse(data,org))throw Error('Geçersiz şirket başlatıcısı');
      companyLauncherData=data;el('company-launcher-panel').hidden=false;
      el('company-launcher-status').textContent='Yalnız bu şirket için kayıtlı düzen.';
      renderCompanyLauncher();
    }catch{
      if(seq!==companyLauncherRequest||orgRequest!==organizationRequest||
         epoch!==viewEpoch||person!==currentPersonId||currentOrg!==org)return;
      companyLauncherData=null;el('company-launcher-panel').hidden=true;
      el('company-launcher-list').replaceChildren();
    }
  }
  async function saveCompanyLauncher(apps,collapsed,notice){
    const current=companyLauncherData,org=currentOrg,orgRequest=organizationRequest;
    const epoch=viewEpoch,person=currentPersonId,seq=companyLauncherRequest;
    if(!current||companyLauncherBusy||!org||!person||document.hidden||
       el('workspace').hidden||el('company-launcher-panel').hidden)return;
    const ownsView=()=>seq===companyLauncherRequest&&epoch===viewEpoch&&
      orgRequest===organizationRequest&&currentOrg===org&&person===currentPersonId&&
      !document.hidden&&!el('workspace').hidden&&!el('company-launcher-panel').hidden;
    cancelCompanyMove();
    companyLauncherBusy=true;
    el('company-launcher-reset').disabled=true;
    let needsRead=false;
    try{
      const saved=await api('/organization/launcher',{method:'POST',body:JSON.stringify({
        organization:org,app_ids:apps,collapsed_ids:collapsed,
        expected_version:current.version
      })});
      if(!ownsView())return;
      // A malformed success body cannot prove what was committed.
      if(!validCompanyLauncherResponse(saved,org)||saved.version!==current.version+1||
         JSON.stringify(saved.app_ids)!==JSON.stringify(apps)||
         saved.collapsed_ids.length!==collapsed.length||
         !collapsed.every(id=>saved.collapsed_ids.includes(id))){
        const error=Error('Geçersiz kayıt yanıtı');error.uncertain=true;throw error;
      }
      companyLauncherData=saved;
      el('company-launcher-status').textContent=notice;
    }catch(error){
      if(!ownsView())return;
      if(error.httpStatus===401||error.httpStatus===403){
        clearCompanyLauncher();
        status('Şirket düzenine erişim yeniden doğrulanmalı.');
        return;
      }
      // Neither a lost response nor a conflict permits an optimistic retry
      // using the previous version. Keep the visible controls disabled
      // until a real authorized GET through page/Organization re-entry.
      needsRead=error.uncertain===true||error.httpStatus===409;
      el('company-launcher-status').textContent=error.uncertain
        ?'Kayıt sonucu belirsiz. Yeniden göndermeden önce sayfayı yenileyip güncel düzeni okuyun.'
        :error.httpStatus===409?'Düzen değişti. Yeniden kaydetmeden önce sayfayı yenileyin.'
        :'Düzen kaydedilemedi: '+error.message;
    }finally{
      if(ownsView()){
        companyLauncherBusy=needsRead;renderCompanyLauncher();
      }
    }
  }
  // A gesture is a local proposal only. Every event is owned by the
  // exact response, Person, Organization and view/request epoch it began in.
  function companyMoveCurrent(move){
    return !!move&&companyMove===move&&companyLauncherData===move.data&&
      companyLauncherRequest===move.seq&&organizationRequest===move.orgRequest&&
      viewEpoch===move.epoch&&currentPersonId===move.person&&currentOrg===move.org&&
      !companyLauncherBusy&&!document.hidden&&!el('workspace').hidden&&
      !el('company-launcher-panel').hidden&&move.handle.isConnected;
  }
  function cancelCompanyMove(announce=false){
    const move=companyMove;companyMove=null;
    if(!move)return;
    move.handle.setAttribute('aria-pressed','false');
    move.handle.closest('li')?.classList.remove('da-company-moving');
    move.target?.classList.remove('da-company-drop-target');
    if(move.pointer!==null){
      // Native capture can already be gone (pointercancel, navigation or
      // detached node). Local gesture ownership is cleared before releasing.
      try{if(move.handle.hasPointerCapture(move.pointer))move.handle.releasePointerCapture(move.pointer);}catch{}
    }
    if(announce&&companyLauncherData===move.data&&
       currentOrg===move.org&&currentPersonId===move.person&&
       companyLauncherRequest===move.seq&&organizationRequest===move.orgRequest&&
       viewEpoch===move.epoch&&!document.hidden&&!el('workspace').hidden&&
       !el('company-launcher-panel').hidden)
      el('company-launcher-status').textContent='Taşıma iptal edildi. Kayıt değiştirilmedi.';
  }
  function companyOrderAt(ids,id,to){
    const from=ids.indexOf(id);
    if(from<0||!Number.isInteger(to)||to<0||to>=ids.length||to===from)return null;
    const next=ids.slice();next.splice(from,1);next.splice(to,0,id);return next;
  }
  function beginCompanyMove(handle,data,id,pointer){
    if(companyMove||companyLauncherBusy||companyLauncherData!==data||
       !currentPersonId||!currentOrg||document.hidden||el('workspace').hidden||
       el('company-launcher-panel').hidden||!handle.isConnected)return null;
    const from=data.app_ids.indexOf(id);
    if(from<0)return null;
    const move={handle,data,id,pointer,to:from,target:null,seq:companyLauncherRequest,
      orgRequest:organizationRequest,epoch:viewEpoch,person:currentPersonId,org:currentOrg};
    companyMove=move;
    handle.setAttribute('aria-pressed','true');
    handle.closest('li').classList.add('da-company-moving');
    el('company-launcher-status').textContent=companyLauncherTargets[id].label+
      ' tutuldu. Ok tuşlarıyla taşıyın, Space veya Enter ile bırakın, Escape ile iptal edin.';
    return move;
  }
  function previewCompanyMove(move,to){
    if(!companyMoveCurrent(move))return;
    if(!Number.isInteger(to)||to<0||to>=move.data.app_ids.length)return;
    move.target?.classList.remove('da-company-drop-target');
    move.to=to;
    const list=el('company-launcher-list');
    move.target=list.children[to];
    if(to!==move.data.app_ids.indexOf(move.id))move.target.classList.add('da-company-drop-target');
    el('company-launcher-status').textContent=companyLauncherTargets[move.id].label+
      ' — hedef sıra '+(to+1)+' / '+move.data.app_ids.length+'.';
  }
  function finishCompanyMove(move){
    if(!companyMoveCurrent(move)){if(companyMove===move)cancelCompanyMove();return;}
    const next=companyOrderAt(move.data.app_ids,move.id,move.to);
    if(!next){cancelCompanyMove(true);return;}
    const collapsed=move.data.collapsed_ids.slice();
    cancelCompanyMove();
    void saveCompanyLauncher(next,collapsed,'Sıra bu şirkette kaydedildi.');
  }
  function companyPointerTarget(move,event){
    if(!companyMoveCurrent(move))return -1;
    const card=document.elementFromPoint(event.clientX,event.clientY)?.closest('#company-launcher-list > li');
    return card?move.data.app_ids.indexOf(card.dataset.companyApp):-1;
  }
  function wireCompanyHandle(handle,data,id){
    handle.onclick=event=>{
      // Native button activation also serves assistive technology. Physical
      // pointer drops are handled once by pointerup, never again by click.
      if(event.detail!==0)return;
      if(companyMove?.handle===handle&&companyMove.pointer===null)finishCompanyMove(companyMove);
      else if(!companyMove)beginCompanyMove(handle,data,id,null);
    };
    handle.onkeydown=event=>{
      if(event.repeat&&(event.key==='Enter'||event.key===' ')){
        event.preventDefault();return;
      }
      const move=companyMove;
      if(!move||move.handle!==handle)return;
      if(event.key==='Escape'){event.preventDefault();cancelCompanyMove(true);return;}
      if(move.pointer!==null||!companyMoveCurrent(move))return;
      if(event.key==='ArrowUp'||event.key==='ArrowDown'){
        event.preventDefault();
        previewCompanyMove(move,Math.max(0,Math.min(data.app_ids.length-1,
          move.to+(event.key==='ArrowUp'?-1:1))));
      }
      // The ordered list is vertical in both LTR and RTL.
    };
    handle.onblur=()=>{if(companyMove?.handle===handle&&companyMove.pointer===null)cancelCompanyMove(true);};
    handle.onpointerdown=event=>{
      if(event.button!==0||!event.isPrimary)return;
      if(companyMove?.pointer===null)cancelCompanyMove(true);
      handle.focus();
      const move=beginCompanyMove(handle,data,id,event.pointerId);
      if(!move)return;
      try{handle.setPointerCapture(event.pointerId);}catch{cancelCompanyMove(true);}
    };
    handle.onpointermove=event=>{
      const move=companyMove;
      if(!move||move.handle!==handle||move.pointer!==event.pointerId)return;
      const to=companyPointerTarget(move,event);
      if(to>=0)previewCompanyMove(move,to);
    };
    handle.onpointerup=event=>{
      const move=companyMove;
      if(!move||move.handle!==handle||move.pointer!==event.pointerId)return;
      const to=companyPointerTarget(move,event);
      if(to<0){cancelCompanyMove(true);return;}
      previewCompanyMove(move,to);finishCompanyMove(move);
    };
    handle.onpointercancel=handle.onlostpointercapture=event=>{
      if(companyMove?.handle===handle&&companyMove.pointer===event.pointerId)cancelCompanyMove(true);
    };
  }
  // WCAG 2.5.7: discrete native button activations, no drag or keyboard required.
  function wireCompanyPosition(open,group,data,id){
    const seq=companyLauncherRequest,orgRequest=organizationRequest,
      epoch=viewEpoch,person=currentPersonId,org=currentOrg;
    const live=()=>companyLauncherData===data&&companyLauncherRequest===seq&&
      organizationRequest===orgRequest&&viewEpoch===epoch&&currentPersonId===person&&
      currentOrg===org&&!!person&&!!org&&!companyLauncherBusy&&!document.hidden&&
      !el('workspace').hidden&&!el('company-launcher-panel').hidden&&
      open.isConnected&&group.isConnected&&!open.disabled;
    const close=()=>{
      group.hidden=true;open.setAttribute('aria-expanded','false');
    };
    const cancel=event=>{
      if(event.key==='Escape'&&!group.hidden){event.preventDefault();close();if(live())open.focus();}
    };
    open.onclick=()=>{
      if(!live())return;
      if(!group.hidden){close();return;}
      cancelCompanyMove(true);
      group.hidden=false;open.setAttribute('aria-expanded','true');
      group.querySelector('button:not(:disabled)')?.focus();
    };
    open.onkeydown=group.onkeydown=cancel;
    group.addEventListener('focusout',event=>{
      if(event.relatedTarget!==open&&!group.contains(event.relatedTarget))close();
    });
    for(let to=0;to<data.app_ids.length;to++){
      const button=document.createElement('button');
      button.type='button';button.dataset.companyPosition=String(to);
      button.textContent=String(to+1)+'. sıra';
      button.setAttribute('aria-label',companyLauncherTargets[id].label+' — '+button.textContent);
      const unchanged=data.app_ids[to]===id;
      button.disabled=companyLauncherBusy||unchanged;
      if(unchanged)button.setAttribute('aria-current','true');
      button.onclick=()=>{
        if(!live()||group.hidden||button.disabled||!button.isConnected||companyMove)return;
        const next=companyOrderAt(data.app_ids,id,to);
        if(!next)return;
        close();open.focus();
        void saveCompanyLauncher(next,data.collapsed_ids.slice(),'Sıra bu şirkette kaydedildi.');
      };
      group.append(button);
    }
  }
  function renderCompanyLauncher(){
    cancelCompanyMove();
    const list=el('company-launcher-list');
    // Re-rendering after a keyboard action must not drop focus into <body>.
    const active=document.activeElement;
    const oldCard=active&&typeof active.closest==='function'?
      active.closest('#company-launcher-list > li'):null;
    const focusApp=oldCard&&oldCard.dataset.companyApp;
    const focusAction=active&&active.dataset&&active.dataset.companyAction;
    list.replaceChildren();
    const data=companyLauncherData;
    if(!data)return;
    const launcherScope={
      request:companyLauncherRequest,organizationRequest,epoch:viewEpoch,
      person:currentPersonId,org:currentOrg,
    };
    el('company-launcher-reset').disabled=companyLauncherBusy;
    for(let idx=0;idx<data.app_ids.length;idx++){
      const id=data.app_ids[idx],meta=companyLauncherTargets[id];
      if(!meta)continue;
      const card=document.createElement('li'),row=document.createElement('div');
      card.dataset.companyApp=id;
      card.setAttribute('aria-label',meta.label);
      const heading=document.createElement('strong');
      heading.textContent=meta.label;
      row.append(heading);
      const handle=document.createElement('button');
      handle.type='button';handle.dataset.companyAction='move';
      handle.className='da-company-drag-handle';handle.textContent='Sırala ↕';
      handle.setAttribute('aria-label',meta.label+' — sırala');
      handle.setAttribute('aria-describedby','company-launcher-move-help');
      handle.setAttribute('aria-pressed','false');
      handle.disabled=companyLauncherBusy;
      wireCompanyHandle(handle,data,id);
      row.append(handle);
      const position=document.createElement('button'),choices=document.createElement('div');
      position.type='button';position.dataset.companyAction='position';
      position.textContent='Konum seç';position.className='da-company-position';
      position.setAttribute('aria-label',meta.label+' — Konum seç');
      choices.id='company-position-'+id;choices.className='da-company-position-choices';
      choices.setAttribute('role','group');choices.setAttribute('aria-label',meta.label+' — hedef sıra');
      choices.hidden=true;position.setAttribute('aria-controls',choices.id);
      position.setAttribute('aria-expanded','false');
      position.disabled=companyLauncherBusy||data.app_ids.length<2;
      wireCompanyPosition(position,choices,data,id);
      row.append(position);
      const toggle=document.createElement('button');
      toggle.type='button';
      toggle.dataset.companyAction='toggle';
      const hidden=data.collapsed_ids.includes(id);
      const sectionEl=document.getElementById(meta.target);
      if(sectionEl&&sectionEl.classList)sectionEl.classList.toggle('da-collapsed-section',hidden);
      toggle.textContent=hidden?'Bölümü aç':'Bölümü katla';
      toggle.setAttribute('aria-expanded',String(!hidden));
      toggle.setAttribute('aria-label',meta.label+' — '+toggle.textContent);
      toggle.disabled=companyLauncherBusy;
      toggle.onclick=()=>{
        const next=hidden?data.collapsed_ids.filter(item=>item!==id):
          [...data.collapsed_ids,id];
        void saveCompanyLauncher(data.app_ids,next,'Görünüm bu şirkette kaydedildi.');
      };
      row.append(toggle);card.append(row,choices);
      const link=document.createElement('button');
      link.type='button';link.dataset.companyAction='open';
      link.textContent=meta.label+' bölümüne git';
      link.hidden=hidden;link.disabled=companyLauncherBusy;
      link.onclick=()=>void openCompanyLauncherTarget(id,meta,link,data,launcherScope);
      card.append(link);
      list.append(card);
    }
    if(focusApp&&focusAction){
      const matching=Array.from(list.children).find(item=>
        item.dataset.companyApp===focusApp);
      const buttons=matching&&Array.from(matching.querySelectorAll('button'));
      const intended=buttons&&buttons.find(button=>
        button.dataset.companyAction===focusAction && !button.disabled && !button.hidden);
      const fallback=buttons&&buttons.find(button=>
        button.dataset.companyAction==='toggle' && !button.disabled);
      const target=intended||fallback;
      if(target&&typeof target.focus==='function')target.focus();
    }
  }
  if(el('company-launcher-reset'))el('company-launcher-reset').onclick=()=>{
    const data=companyLauncherData;
    if(!data||companyLauncherBusy)return;
    void saveCompanyLauncher(data.available_ids.slice(),[],
      'Standart düzen yalnız bu şirkette kaydedildi.');
  };
  // Platform admin launcher: navigation only among server-verified platform functions
  let platformLauncherData=null,platformLauncherRequest=0,platformLauncherBusy=false,platformLauncherPending=false;
  const platformLauncherTargets={
    'organization-review':{label:'İşletme başvuruları incelemesi',target:'organization-review-panel'},
    'organization-provision':{label:'Kuruluş oluşturma',target:'provision'},
    'store-approvals':{label:'Platform mağaza onayları',target:'store-approval-panel'},
    'store-renames':{label:'Mağaza ad/bağlantı değişiklikleri',target:'store-rename-review-panel'},
    'store-name-transfers':{label:'Mağaza ad/bağlantı hakkı devri',target:'platform-store-name-transfer-panel'},
    'store-closings':{label:'Platform mağaza kapatma süreci',target:'platform-closing-panel'},
    'store-closing-reviews':{label:'Bağımsız mağaza kapatma incelemesi',target:'platform-closing-review-panel'},
    'platform-mfa':{label:'Platform için MFA politikası',target:'mfa-platform'},
    'session-policy':{label:'Oturum zaman aşımı politikası',target:'platform-session-policy-panel'},
    'platform-smtp':{label:'Platform SMTP ve bildirim ayarları',target:'smtp-platform'},
    'store-policy':{label:'Şirket mağaza başvuru hakkı yönetimi',target:'platform-store-policy-panel'},
    'catalog-merges':{label:'Kanonik ürün eşleme',target:'catalog-merges-panel',href:'/dashboard/catalog-merges'},
    'job-moderation':{label:'İş ilanları moderasyonu',target:'platform-job-board-panel'}
  };
  async function openPlatformLauncherTarget(id,meta,link,live,data){
    if(!live()||link.disabled||link.hidden||!data.available_ids.includes(id))return;
    if(id==='store-name-transfers'&&!await openNameTransfer())return;
    if(!live())return;
    if(id==='job-moderation'){
      await loadPlatformJobBoard();
      if(!live())return;
    }
    if(meta.href){
      window.location.assign(meta.href);
      return;
    }
    if(id==='store-policy'&&el('platform-store-policy-panel')?.hidden){
      el('platform-store-policy-open')?.click();
    }
    const target=document.getElementById(meta.target);
    if(!target||target.hidden){
      // The moderation loader already explains access failures in its own panel.
      if(id!=='job-moderation')el('platform-launcher-status').textContent=
        'Bu işlem şu anda kullanılamıyor. Güncel yetkinizi ve sayfayı yenileyin.';
      return;
    }
    target.setAttribute('tabindex','-1');
    if(typeof target.scrollIntoView==='function')target.scrollIntoView({block:'start'});
    if(typeof target.focus==='function')target.focus();
  }

  function clearPlatformLauncher(){
    if(typeof clearNameTransfer==='function')clearNameTransfer();
    ++platformLauncherRequest;platformLauncherData=null;platformLauncherBusy=false;platformLauncherPending=false;
    if(el('platform-launcher-panel'))el('platform-launcher-panel').hidden=true;
    if(el('platform-launcher-list'))el('platform-launcher-list').replaceChildren();
    if(el('platform-launcher-status'))el('platform-launcher-status').textContent='';
    if(el('platform-launcher-reset'))el('platform-launcher-reset').disabled=true;
    const existingPlatBtn=document.getElementById('org-platform-launcher-btn');
    if(existingPlatBtn && typeof existingPlatBtn.remove === 'function')existingPlatBtn.remove();
  }
  function validPlatformLauncherResponse(data){
    return data &&
      Number.isSafeInteger(data.version) && data.version>=0 &&
      Array.isArray(data.available_ids) && data.available_ids.length>=1 &&
      data.available_ids.length<=13 &&
      Array.isArray(data.app_ids) &&
      data.app_ids.length===data.available_ids.length &&
      Array.isArray(data.collapsed_ids) &&
      data.collapsed_ids.length<=data.app_ids.length &&
      new Set(data.available_ids).size===data.available_ids.length &&
      data.available_ids.every(id=>Object.hasOwn(platformLauncherTargets,id)) &&
      new Set(data.app_ids).size===data.app_ids.length &&
      data.app_ids.every(id=>data.available_ids.includes(id)) &&
      new Set(data.collapsed_ids).size===data.collapsed_ids.length &&
      data.collapsed_ids.every(id=>data.app_ids.includes(id));
  }
  async function loadPlatformLauncherEntry(){
    if(typeof viewEpoch!=='number'||typeof currentPersonId!=='string'||!currentPersonId||document.hidden)return;
    const existingPlatBtn=document.getElementById('org-platform-launcher-btn');
    if(existingPlatBtn && typeof existingPlatBtn.remove === 'function')existingPlatBtn.remove();
    try{
      const data=await api('/platform/launcher');
      if(!validPlatformLauncherResponse(data))return;
      const orgRoot=el('organizations');if(!orgRoot)return;
      const platBtn=document.createElement('button');
      platBtn.type='button';platBtn.id='org-platform-launcher-btn';
      platBtn.textContent='★ DogruAdres — Platform Yönetimi';
      platBtn.style.fontWeight='bold';platBtn.style.borderColor='#1d4ed8';platBtn.style.color='#1d4ed8';
      platBtn.onclick=()=>location.assign('/platform');
      orgRoot.prepend(platBtn);
    }catch{}
  }
  async function loadPlatformLauncher(){
    if(typeof viewEpoch!=='number'||typeof currentPersonId!=='string'||platformLauncherPending)return;
    const seq=++platformLauncherRequest,epoch=viewEpoch,person=currentPersonId;
    platformLauncherData=null;platformLauncherBusy=false;
    if(el('platform-launcher-panel'))el('platform-launcher-panel').hidden=true;
    if(el('platform-launcher-list'))el('platform-launcher-list').replaceChildren();
    if(el('platform-launcher-reset'))el('platform-launcher-reset').disabled=true;
    if(!person||document.hidden)return;
    try{
      const data=await api('/platform/launcher');
      if(seq!==platformLauncherRequest||epoch!==viewEpoch||person!==currentPersonId||
         document.hidden||el('workspace').hidden)return;
      if(!validPlatformLauncherResponse(data))throw Error('Geçersiz platform başlatıcısı');
      platformLauncherData=data;if(!data.available_ids.includes('store-name-transfers')&&typeof clearNameTransfer==='function')clearNameTransfer();if(el('platform-launcher-panel'))el('platform-launcher-panel').hidden=false;
      if(el('platform-launcher-status'))el('platform-launcher-status').textContent='Yalnız bu platform yöneticisi için kayıtlı düzen.';
      renderPlatformLauncher();
    }catch{
      if(seq!==platformLauncherRequest||epoch!==viewEpoch||person!==currentPersonId)return;
      if(typeof clearNameTransfer==='function')clearNameTransfer();
      platformLauncherData=null;if(el('platform-launcher-panel'))el('platform-launcher-panel').hidden=true;
      if(el('platform-launcher-list'))el('platform-launcher-list').replaceChildren();
    }
  }
  function platformLauncherFocus(){
    const active=document.activeElement;
    if(!active)return null;
    if(active===el('platform-launcher-reset'))return {reset:true};
    const card=typeof active.closest==='function'?active.closest('#platform-launcher-list > li'):null;
    return card&&active.dataset?.platformAction?
      {app:card.dataset.platformApp,action:active.dataset.platformAction}:null;
  }
  function focusPlatformLauncherNotice(){
    const message=el('platform-launcher-status');
    if(message&&typeof message.focus==='function'){
      message.setAttribute('tabindex','-1');message.focus();
    }
  }
  async function savePlatformLauncher(apps,collapsed,notice){
    const current=platformLauncherData;
    const epoch=viewEpoch,person=currentPersonId,seq=platformLauncherRequest;
    if(!current||!person||platformLauncherBusy||platformLauncherPending||
       document.hidden||el('workspace').hidden||el('platform-launcher-panel').hidden)return;
    const ownsView=()=>seq===platformLauncherRequest&&epoch===viewEpoch&&
      person===currentPersonId&&!document.hidden&&!el('workspace').hidden&&
      !el('platform-launcher-panel').hidden;
    // Hold focus on the persistent live status before disabling/removing its
    // original control. Restore only if the user has not moved focus elsewhere.
    const focus=platformLauncherFocus(),message=el('platform-launcher-status');
    platformLauncherBusy=true;platformLauncherPending=true;
    message.textContent='Düzen kaydediliyor…';
    if(focus)focusPlatformLauncherNotice();
    el('platform-launcher-reset').disabled=true;renderPlatformLauncher();
    let needsRead=false;
    try{
      const saved=await api('/platform/launcher',{method:'POST',body:JSON.stringify({
        app_ids:apps,collapsed_ids:collapsed,expected_version:current.version
      })});
      if(!ownsView())return;
      if(!validPlatformLauncherResponse(saved)||saved.version!==current.version+1||
         JSON.stringify(saved.app_ids)!==JSON.stringify(apps)||
         saved.collapsed_ids.length!==collapsed.length||
         !collapsed.every(id=>saved.collapsed_ids.includes(id))){
        const error=Error('Geçersiz kayıt yanıtı');error.uncertain=true;throw error;
      }
      platformLauncherData=saved;
      if(!saved.available_ids.includes('store-name-transfers')&&typeof clearNameTransfer==='function')clearNameTransfer();
      el('platform-launcher-status').textContent=notice;
    }catch(error){
      if(!ownsView())return;
      if(error.httpStatus===401||error.httpStatus===403){
        const ownedFocus=!!focus&&document.activeElement===message;
        clearPlatformLauncher();status('Platform düzenine erişim yeniden doğrulanmalı.');
        const publicStatus=el('status');
        if(ownedFocus&&publicStatus&&typeof publicStatus.focus==='function'){
          publicStatus.setAttribute('tabindex','-1');publicStatus.focus();
        }
        return;
      }
      needsRead=error.uncertain===true||error.httpStatus===409;
      el('platform-launcher-status').textContent=error.uncertain
        ?'Kayıt sonucu belirsiz. Yeniden göndermeden önce sayfayı yenileyip güncel düzeni okuyun.'
        :error.httpStatus===409?'Düzen değişti. Yeniden kaydetmeden önce sayfayı yenileyin.'
        :'Düzen kaydedilemedi: '+error.message;
    }finally{
      if(ownsView()){
        platformLauncherPending=false;platformLauncherBusy=needsRead;
        const restore=focus&&document.activeElement===message?focus:null;
        renderPlatformLauncher(needsRead?null:restore);
      }
    }
  }
  function renderPlatformLauncher(restore=null){
    const list=el('platform-launcher-list');
    const focus=restore||platformLauncherFocus();
    const focusApp=focus?.app,focusAction=focus?.action;
    list.replaceChildren();
    const data=platformLauncherData;
    if(!data)return;
    const live=()=>platformLauncherData===data&&!platformLauncherBusy&&!!currentPersonId&&
      !document.hidden&&!el('workspace').hidden&&!el('platform-launcher-panel').hidden;
    el('platform-launcher-reset').disabled=platformLauncherBusy;
    for(let idx=0;idx<data.app_ids.length;idx++){
      const id=data.app_ids[idx],meta=platformLauncherTargets[id];
      if(!meta)continue;
      const card=document.createElement('li'),row=document.createElement('div');
      card.draggable=!platformLauncherBusy;
      card.dataset.platformApp=id;
      card.setAttribute('aria-label',meta.label);
      const heading=document.createElement('strong');
      heading.textContent=meta.label;
      row.append(heading);
      for(const direction of [-1,1]){
        const control=document.createElement('button');
        control.type='button';
        control.dataset.platformAction=direction<0?'up':'down';
        control.textContent=direction<0?'Yukarı':'Aşağı';
        control.setAttribute('aria-label',meta.label+' — '+control.textContent);
        control.disabled=platformLauncherBusy||idx+direction<0||
          idx+direction>=data.app_ids.length;
        control.onclick=()=>{
          if(!live()||control.disabled)return;
          const next=data.app_ids.slice(),other=idx+direction;
          [next[idx],next[other]]=[next[other],next[idx]];
          void savePlatformLauncher(next,data.collapsed_ids,'Sıra platform yöneticisinde kaydedildi.');
        };
        row.append(control);
      }
      const toggle=document.createElement('button');
      toggle.type='button';
      toggle.dataset.platformAction='toggle';
      const hidden=data.collapsed_ids.includes(id);
      const platSectionEl=document.getElementById(meta.target);
      if(platSectionEl&&platSectionEl.classList)platSectionEl.classList.toggle('da-collapsed-section',hidden);
      toggle.textContent=hidden?'Bölümü aç':'Bölümü katla';
      toggle.setAttribute('aria-expanded',String(!hidden));
      toggle.setAttribute('aria-label',meta.label+' — '+toggle.textContent);
      toggle.disabled=platformLauncherBusy;
      toggle.onclick=()=>{
         if(!live()||toggle.disabled)return;
        const next=hidden?data.collapsed_ids.filter(item=>item!==id):
          [...data.collapsed_ids,id];
        void savePlatformLauncher(data.app_ids,next,'Görünüm platform yöneticisinde kaydedildi.');
      };
      row.append(toggle);card.append(row);
      const link=document.createElement('button');
      link.type='button';link.dataset.platformAction='open';
      link.textContent=meta.label+' bölümüne git';
      link.hidden=hidden;link.disabled=platformLauncherBusy;
      link.onclick=()=>void openPlatformLauncherTarget(id,meta,link,live,data);
      card.append(link);
      card.ondragstart=event=>{
        if(!live()||!event.dataTransfer){event.preventDefault();return}
        event.dataTransfer.setData('text/plain',id);
        event.dataTransfer.effectAllowed='move';
      };
      card.ondragover=event=>{if(live())event.preventDefault()};
      card.ondrop=event=>{
        event.preventDefault();
        if(!live()||!event.dataTransfer)return;
        const moving=event.dataTransfer.getData('text/plain');
        if(!data.app_ids.includes(moving)||moving===id)return;
        const next=data.app_ids.filter(item=>item!==moving);
        next.splice(next.indexOf(id),0,moving);
        void savePlatformLauncher(next,data.collapsed_ids,
          'Sürükle-bırak sırası platform yöneticisinde kaydedildi.');
      };
      list.append(card);
    }
    if(focusApp&&focusAction){
      const matching=Array.from(list.children).find(item=>
        item.dataset.platformApp===focusApp);
      const buttons=matching&&Array.from(matching.querySelectorAll('button'));
      const intended=buttons&&buttons.find(button=>
        button.dataset.platformAction===focusAction && !button.disabled && !button.hidden);
      const fallback=buttons&&buttons.find(button=>
        button.dataset.platformAction==='toggle' && !button.disabled);
      const target=intended||fallback;
      if(target&&typeof target.focus==='function')target.focus();
      else if(restore)focusPlatformLauncherNotice();
    }else if(focus?.reset&&!platformLauncherBusy){
      el('platform-launcher-reset').focus();
    }
  }
  if(el('platform-launcher-reset'))el('platform-launcher-reset').onclick=()=>{
    const data=platformLauncherData;
    if(!data||platformLauncherBusy)return;
    void savePlatformLauncher(data.available_ids.slice(),[],
      'Standart düzen platform yöneticisinde kaydedildi.');
  };
`;

