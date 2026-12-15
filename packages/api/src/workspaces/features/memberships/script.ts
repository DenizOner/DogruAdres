// Kişisel konsol istemci betiği: memberships.ts
export const scriptMemberships: string = `  function clearMemberships(){
    currentMemberships=[];
    el('memberships').replaceChildren();el('memberships').ariaBusy='false';el('memberships-status').textContent='';
    el('memberships-refresh').hidden=true;el('memberships-refresh').disabled=true;
    if(el('employees')){el('employees').replaceChildren();el('employees').ariaBusy='false';}
    if(el('employees-status'))el('employees-status').textContent='';
    if(el('employee-alias-form'))el('employee-alias-form').hidden=true;
    if(el('employees-panel'))el('employees-panel').hidden=true;
    clearOwnerRemovals();
    employeesState={currentCursor:null,nextCursor:null,search:'',hasMore:false,stack:[]};
  }
  // currentCursor = cursor used to fetch the visible page (null = first page);
  // stack holds the fetch cursors of previously visited pages for prev-nav.
  let employeesState={currentCursor:null,nextCursor:null,search:'',hasMore:false,stack:[]};
  let aliasBusy=false,aliasTarget=null;
  function employeeLabel(e){
    const name=e.display_name||e.contact_display_name||'İsimsiz çalışan';
    const parts=[name];
    if(e.company_alias)parts.push('Mahlas: '+e.company_alias);
    const contact=e.current_email||e.invitation_email||e.contact_business_email||(e.mobile_phone?'Telefon kayıtlı':'');
    if(contact)parts.push(contact);
    parts.push(e.role==='owner'?'Owner':e.role==='admin'?'Eski Admin':'Üye');
    if(e.status!=='active')parts.push(e.status==='revoked'?'Ayrıldı':'');
    return parts.filter(Boolean).join(' — ');
  }
  async function loadEmployees(org,request,opts){
    if(request!==organizationRequest||currentOrg!==org)return;
    const panel=el('employees-panel');if(!panel)return;
    panel.hidden=false;
    el('employees').replaceChildren();el('employees').ariaBusy='true';
    el('employees-status').textContent='Çalışanlar yükleniyor…';
    el('employees-prev').disabled=true;el('employees-next').disabled=true;
    try{
      const query='/organization/memberships?organization='+encodeURIComponent(org)+'&mode=employees&limit=30&emails=current'
        +((opts&&opts.search)?'&search='+encodeURIComponent(opts.search):'')
        +((opts&&opts.cursor)?'&cursor='+encodeURIComponent(opts.cursor):'');
      const data=await api(query);
      if(request!==organizationRequest||currentOrg!==org)return;
      if(!Array.isArray(data.employees))throw new Error('Invalid employees response');
      employeesState.hasMore=!!data.has_more;
      employeesState.currentCursor=(opts&&opts.cursor)||null;
      employeesState.nextCursor=data.next_cursor||null;
      for(const e of data.employees){
        const row=document.createElement('div');
        row.style.cssText='display:flex;gap:.5rem;flex-wrap:wrap;align-items:center;padding:.5rem 0;border-bottom:1px solid var(--da-line-light)';
        const label=document.createElement('span');label.textContent=employeeLabel(e);label.style.flex='1 1 14rem';
        row.append(label);
        const aliasBtn=document.createElement('button');aliasBtn.type='button';aliasBtn.textContent=e.company_alias?'Mahlası düzenle':'Mahlas ekle';
        aliasBtn.onclick=()=>{
          if(request!==organizationRequest||currentOrg!==org)return;
          aliasTarget=e.membership_id;
          el('employee-alias-label').firstChild.textContent='Mahlas ('+employeeLabel(e)+')';
          el('employee-alias-input').value=e.company_alias||'';
          el('employee-alias-form').hidden=false;
          el('employee-alias-result').textContent='';
          el('employee-alias-input').focus();
        };
        row.append(aliasBtn);
        el('employees').append(row);
      }
      el('employees-status').textContent=data.employees.length?'Çalışan listesi güncellendi.':'Gösterilecek çalışan bulunmuyor.';
      el('employees-prev').disabled=!(employeesState.stack&&employeesState.stack.length);
      el('employees-next').disabled=!data.has_more;
    }catch(err){
      if(request!==organizationRequest||currentOrg!==org)return;
      el('employees').replaceChildren();
      el('employees-status').textContent=[401,403,404].includes(err.httpStatus)?'Çalışan listesini görüntüleme izniniz yok.':'Çalışan listesi yüklenemedi. Yeniden deneyin.';
    }finally{
      if(request===organizationRequest&&currentOrg===org){el('employees').ariaBusy='false';}
    }
  }
  if(el('employees-search-form'))el('employees-search-form').onsubmit=async e=>{
    e.preventDefault();
    if(!currentOrg)return;
    employeesState={currentCursor:null,nextCursor:null,search:el('employees-search').value.trim(),hasMore:false,stack:[]};
    await loadEmployees(currentOrg,organizationRequest,{search:employeesState.search||null});
  };
  if(el('employees-search-clear'))el('employees-search-clear').onclick=async()=>{
    if(!currentOrg)return;
    el('employees-search').value='';
    employeesState={currentCursor:null,nextCursor:null,search:'',hasMore:false,stack:[]};
    await loadEmployees(currentOrg,organizationRequest,{});
  };
  if(el('employees-next'))el('employees-next').onclick=async()=>{
    if(!currentOrg||!employeesState.hasMore||!employeesState.nextCursor)return;
    employeesState.stack.push(employeesState.currentCursor);
    await loadEmployees(currentOrg,organizationRequest,{search:employeesState.search||null,cursor:employeesState.nextCursor});
  };
  if(el('employees-prev'))el('employees-prev').onclick=async()=>{
    if(!currentOrg||!employeesState.stack.length)return;
    const target=employeesState.stack.pop();
    await loadEmployees(currentOrg,organizationRequest,{search:employeesState.search||null,cursor:target});
  };
  if(el('employee-alias-form'))el('employee-alias-form').onsubmit=async e=>{
    e.preventDefault();
    if(!currentOrg||!aliasTarget||aliasBusy)return;
    aliasBusy=true;
    const orgId=currentOrg,request=organizationRequest,epoch=viewEpoch,targetId=aliasTarget;
    const value=el('employee-alias-input').value.trim();
    const submitBtn=e.target.querySelector('button[type=submit]');if(submitBtn)submitBtn.disabled=true;
    el('employee-alias-result').textContent='Mahlas kaydediliyor…';
    try{
      await api('/organization/memberships',{method:'POST',body:JSON.stringify({action:'alias',organization_id:orgId,membership_id:targetId,company_alias:value||null})});
      if(request!==organizationRequest||epoch!==viewEpoch||orgId!==currentOrg)return;
      el('employee-alias-result').textContent='Mahlas kaydedildi.';
      el('employee-alias-form').hidden=true;
      await loadEmployees(orgId,request,{search:employeesState.search||null,cursor:employeesState.currentCursor});
    }catch(err){
      if(request!==organizationRequest||epoch!==viewEpoch||orgId!==currentOrg)return;
      el('employee-alias-result').textContent='Mahlas kaydedilemedi: '+err.message;
    }finally{
      aliasBusy=false;const b2=el('employee-alias-form')?.querySelector('button[type=submit]');if(b2)b2.disabled=false;
    }
  };
  if(el('employee-alias-clear'))el('employee-alias-clear').onclick=async()=>{
    if(!currentOrg||!aliasTarget||aliasBusy)return;
    aliasBusy=true;
    const orgId=currentOrg,request=organizationRequest,epoch=viewEpoch,targetId=aliasTarget;
    el('employee-alias-result').textContent='Mahlas kaldırılıyor…';
    try{
      await api('/organization/memberships',{method:'POST',body:JSON.stringify({action:'alias',organization_id:orgId,membership_id:targetId,company_alias:null})});
      if(request!==organizationRequest||epoch!==viewEpoch||orgId!==currentOrg)return;
      el('employee-alias-result').textContent='Mahlas kaldırıldı.';
      el('employee-alias-form').hidden=true;
      await loadEmployees(orgId,request,{search:employeesState.search||null,cursor:employeesState.currentCursor});
    }catch(err){
      if(request!==organizationRequest||epoch!==viewEpoch||orgId!==currentOrg)return;
      el('employee-alias-result').textContent='Mahlas kaldırılamadı: '+err.message;
    }finally{aliasBusy=false;}
  };
  if(el('employee-alias-cancel'))el('employee-alias-cancel').onclick=()=>{el('employee-alias-form').hidden=true;aliasTarget=null;};

  // DR-01 (#780) owner-removal process UI. Server enforces every
  // transition (seniority, last-owner, 10+20 windows, staff review);
  // the buttons below are navigation only.
  let ownerRemovalSeq=0,ownerRemovalTarget=null;
  function clearOwnerRemovals(){
    ownerRemovalSeq++;ownerRemovalTarget=null;
    if(el('owner-removals')){el('owner-removals').replaceChildren();el('owner-removals').ariaBusy='false';}
    if(el('owner-removals-status'))el('owner-removals-status').textContent='';
    if(el('owner-removals-panel'))el('owner-removals-panel').hidden=true;
    if(el('owner-removal-initiate-form'))el('owner-removal-initiate-form').hidden=true;
    if(el('owner-removal-review-form'))el('owner-removal-review-form').hidden=true;
  }
  globalThis.clearOwnerRemovals=clearOwnerRemovals;
  async function actOnOwnerRemoval(action,removalId,extra){
    const org=currentOrg,orgRequest=organizationRequest,epoch=viewEpoch,person=currentPersonId;
    if(!org||!person||document.hidden||el('workspace').hidden)return null;
    const seq=++ownerRemovalSeq;
    const current=()=>seq===ownerRemovalSeq&&epoch===viewEpoch&&person===currentPersonId&&org===currentOrg&&!document.hidden&&!el('workspace').hidden;
    el('owner-removals-status').textContent='İşlem gönderiliyor…';
    try{
      const body=Object.assign({action,removal_id:removalId},extra||{});
      const res=await api('/organization/owner-removals',{method:'POST',body:JSON.stringify(body)});
      if(!current())return null;
      el('owner-removals-status').textContent='İşlem tamamlandı.';
      await loadOwnerRemovals(org,orgRequest);
      return res;
    }catch(err){
      if(!current())return null;
      el('owner-removals-status').textContent='İşlem tamamlanamadı: '+err.message;
      return null;
    }
  }
  globalThis.actOnOwnerRemoval=actOnOwnerRemoval;
  async function loadOwnerRemovals(org,request){
    if(request!==organizationRequest||currentOrg!==org)return;
    const panel=el('owner-removals-panel');if(!panel)return;
    let epoch=0,person='';
    try{epoch=viewEpoch;person=currentPersonId;}catch{return;}
    if(!person)return;
    const seq=++ownerRemovalSeq;
    const current=()=>seq===ownerRemovalSeq&&epoch===viewEpoch&&person===currentPersonId&&org===currentOrg&&!document.hidden&&!el('workspace').hidden;
    panel.hidden=false;
    el('owner-removals').replaceChildren();el('owner-removals').ariaBusy='true';
    el('owner-removals-status').textContent='Kaldırma süreçleri yükleniyor…';
    try{
      const data=await api('/organization/owner-removals?organization='+encodeURIComponent(org));
      if(!current())return;
      if(!Array.isArray(data.removals))throw new Error('Invalid owner-removal response');
      el('owner-removals').replaceChildren();
      if(!data.removals.length){
        const p=document.createElement('p');p.textContent='Bu kuruluşta yürüyen kaldırma süreci yok.';el('owner-removals').append(p);
      }
      for(const r of data.removals){
        const row=document.createElement('div');
        row.style.cssText='display:flex;gap:.5rem;flex-wrap:wrap;align-items:center;padding:.5rem 0;border-bottom:1px solid var(--da-line-light)';
        const label=document.createElement('span');
        const when=r.notice_at?'Bildirim: '+String(r.notice_at):'';
        label.textContent='Kaldırma '+r.state+(when?' — '+when:'')+(r.reason?' — Gerekçe: '+r.reason:'');
        label.style.flex='1 1 14rem';
        row.append(label);
        const mine=r.target_person_id===currentPersonId;
        const addBtn=(text,fn)=>{
          const b=document.createElement('button');b.type='button';b.textContent=text;
          b.onclick=async()=>{b.disabled=true;await fn();};
          row.append(b);return b;
        };
        // Canonical server states (models/owner-removal.ts):
        // pending_objection -> objected | executed -> review_*
        if(mine&&r.state==='pending_objection')addBtn('İtiraz et',async()=>{await actOnOwnerRemoval('object',r.id,{})});
        if(r.state==='pending_objection')addBtn('Yürüt (10. gün)',async()=>{await actOnOwnerRemoval('execute',r.id,{})});
        if(mine&&r.state==='executed')addBtn('İnceleme iste',async()=>{ownerRemovalTarget=r.id;el('owner-removal-review-form').hidden=false;el('owner-removal-review-reason').focus();});
        el('owner-removals').append(row);
      }
      el('owner-removals-status').textContent=data.removals.length?'Kaldırma süreçleri güncellendi.':'Gösterilecek süreç bulunmuyor.';
    }catch(err){
      if(!current())return;
      el('owner-removals').replaceChildren();
      el('owner-removals-status').textContent=[401,403,404].includes(err.httpStatus)?'Kaldırma süreçlerini görüntüleme izniniz yok.':'Kaldırma süreçleri yüklenemedi. Yeniden deneyin.';
    }finally{
      if(seq===ownerRemovalSeq&&epoch===viewEpoch&&person===currentPersonId){el('owner-removals').ariaBusy='false';}
    }
  }
  globalThis.loadOwnerRemovals=loadOwnerRemovals;
  if(el('owner-removal-initiate-form'))el('owner-removal-initiate-form').onsubmit=async e=>{
    e.preventDefault();
    const org=currentOrg,orgRequest=organizationRequest,epoch=viewEpoch,person=currentPersonId;
    if(!org||!person||document.hidden||el('workspace').hidden)return;
    const membershipId=el('owner-removal-membership-id').value.trim();
    const reason=el('owner-removal-reason').value.trim();
    if(!membershipId||!reason)return;
    const btn=e.target.querySelector('button[type=submit]');if(btn&&btn.disabled)return;if(btn)btn.disabled=true;
    try{
      const res=await api('/organization/owner-removals',{method:'POST',body:JSON.stringify({action:'initiate',organization_id:org,membership_id:membershipId,reason})});
      if(epoch!==viewEpoch||person!==currentPersonId||org!==currentOrg)return;
      el('owner-removal-initiate-form').hidden=true;
      el('owner-removal-membership-id').value='';el('owner-removal-reason').value='';
      el('owner-removals-status').textContent='Süreç başlatıldı.';
      await loadOwnerRemovals(org,orgRequest);
    }catch(err){
      if(epoch===viewEpoch&&person===currentPersonId&&org===currentOrg)el('owner-removals-status').textContent='Süreç başlatılamadı: '+err.message;
    }finally{if(btn)btn.disabled=false;}
  };
  if(el('owner-removal-initiate-cancel'))el('owner-removal-initiate-cancel').onclick=()=>{el('owner-removal-initiate-form').hidden=true;};
  if(el('owner-removal-review-form'))el('owner-removal-review-form').onsubmit=async e=>{
    e.preventDefault();
    const target=ownerRemovalTarget;if(!target)return;
    const reason=el('owner-removal-review-reason').value.trim();
    const btn=e.target.querySelector('button[type=submit]');if(btn&&btn.disabled)return;if(btn)btn.disabled=true;
    try{
      await actOnOwnerRemoval('request_review',target,reason?{reason}:{});
      el('owner-removal-review-form').hidden=true;el('owner-removal-review-reason').value='';
      ownerRemovalTarget=null;
    }finally{if(btn)btn.disabled=false;}
  };
  if(el('owner-removal-review-cancel'))el('owner-removal-review-cancel').onclick=()=>{el('owner-removal-review-form').hidden=true;ownerRemovalTarget=null;};

  function membershipError(e){return [401,403,404].includes(e.httpStatus)?'Üyelik listesini görüntüleme izniniz yok.':'Üyelik listesi yüklenemedi. Yeniden deneyin.'}
  async function memberships(org,request){
    if(request!==organizationRequest||currentOrg!==org)return;el('memberships').replaceChildren();
    el('memberships').ariaBusy='true';el('memberships-status').textContent='Üyelikler yükleniyor…';el('memberships-refresh').disabled=true;
    try{const data=await api('/organization/memberships?organization='+encodeURIComponent(org));if(request!==organizationRequest||currentOrg!==org)return;
      if(!Array.isArray(data.memberships))throw new Error('Invalid membership response');
      currentMemberships=data.memberships.map(m=>({id:m.id,person_id:m.person_id,role:m.role,status:m.status,protected_owner:m.protected_owner===true?true:m.protected_owner===false?false:null}));
      const canManageOwners=data.memberships.some(m=>m.person_id===currentPersonId&&m.role==='owner'&&m.protected_owner===true&&m.status==='active');
      if(canManageOwners){employeesState={currentCursor:null,nextCursor:null,search:'',hasMore:false,stack:[]};}
      for(const m of data.memberships){const p=document.createElement('p');
        // #778 Slice 5: human-readable label (name/alias/contact) instead of raw Person ID.
        const parts=[];
        parts.push(m.display_name||m.contact_display_name||'İsimsiz çalışan');
        if(m.invitation_email)parts.push(m.invitation_email);
        else if(m.contact_business_email)parts.push(m.contact_business_email);
        if(m.mobile_phone)parts.push(m.mobile_phone);
        parts.push(m.role==='owner'?'Owner':m.role==='admin'?'Eski Admin':'Üye');
        if(m.status!=='active')parts.push(m.status);
        p.textContent=parts.filter(Boolean).join(' — ');el('memberships').append(p);
        if(m.status==='active'){
          // Old company Admin records remain intact. Only a current,
          // protected Owner may reduce one to an ordinary Member.
          if(canManageOwners && m.protected_owner===false && m.role==='admin'){
            const rb=document.createElement('button');rb.textContent='Eski şirket Admin kaydını Üye yap '+m.id;
            rb.onclick=async()=>{
              if(request!==organizationRequest||currentOrg!==org)return;rb.disabled=true;
              try{await api('/organization/memberships',{method:'POST',body:JSON.stringify({organization_id:org,membership_id:m.id,role:'member'})});if(request!==organizationRequest)return;await selectOrg(org);status('Eski Admin kaydı Üye olarak güncellendi')}
              catch(e){if(request!==organizationRequest)return;status(e.message);if(!e.uncertain)rb.disabled=false}
            };
            el('memberships').append(rb);
          }
          if(canManageOwners && !m.protected_owner && m.role!=='owner'){
            const ob=document.createElement('button');ob.textContent='Korumalı Owner yap '+m.id;
            ob.onclick=async()=>{
              if(request!==organizationRequest||currentOrg!==org)return;ob.disabled=true;
              try{await api('/organization/memberships',{method:'POST',body:JSON.stringify({action:'protected_owner',organization_id:org,membership_id:m.id,role:'owner'})});if(request!==organizationRequest)return;await selectOrg(org);status('Owner üyeliği güncellendi')}
              catch(e){if(request!==organizationRequest)return;status(e.message);if(!e.uncertain)ob.disabled=false}
            };
            el('memberships').append(ob);
          }
          // Protected Owner removal/reduction is NOT an ordinary member action.
          // It needs the approved notice/appeal workflow (panel above).
          if(m.protected_owner || m.role==='owner'){
            const note=document.createElement('span');
            note.textContent=' Korunan Owner: kaldırma veya rol düşürme için güvenli inceleme süreci gereklidir.';
            el('memberships').append(note);
            if(canManageOwners && m.person_id!==currentPersonId){
              const ib=document.createElement('button');ib.type='button';ib.textContent='Kaldırma süreci başlat';
              ib.onclick=()=>{
                if(request!==organizationRequest||currentOrg!==org)return;
                el('owner-removal-membership-id').value=m.id;
                el('owner-removal-initiate-form').hidden=false;
                el('owner-removal-reason').focus();
              };
              el('memberships').append(ib);
            }
          }else{
            const b=document.createElement('button');b.textContent='Üyeliği iptal et '+m.id;b.onclick=async()=>{
              if(request!==organizationRequest||currentOrg!==org)return;b.disabled=true;
              try{await api('/organization/memberships',{method:'POST',body:JSON.stringify({organization_id:org,membership_id:m.id})});if(request!==organizationRequest)return;await selectOrg(org)}
              catch(e){if(request!==organizationRequest)return;status(e.message);if(!e.uncertain)b.disabled=false}
            };el('memberships').append(b);
          }}
      }
      el('memberships-status').textContent=data.memberships.length?'Üyelik listesi güncellendi.':'Gösterilecek üyelik bulunmuyor.';
      if(canManageOwners)await loadEmployees(org,request,{});
      // Owner-removal panel is additive: its failure must never clear
      // the memberships list rendered above. Load for ANY active member
      // (server scopes: protected Owner sees all, target sees own rows
      // only — a demoted target must discover their +20d review window).
      try{await loadOwnerRemovals(org,request);}catch{clearOwnerRemovals();}
    }catch(e){
      if(request!==organizationRequest||currentOrg!==org)return;
      el('memberships').replaceChildren();
      el('memberships-status').textContent=membershipError(e);
    }finally{
      if(request===organizationRequest&&currentOrg===org){el('memberships').ariaBusy='false';el('memberships-refresh').disabled=false;}
    }
  }
  let invitationWrite=0,invitationBusy=false;
  function clearInvitationForm(){
    ++invitationWrite;invitationBusy=false;
    const form=el('invite-member');
    if(form){
      if(typeof form.reset==='function')form.reset();
      const button=form.querySelector?.('button');if(button)button.disabled=false;
      form.hidden=true;
    }
    el('invite-result').textContent='';
  }
  if(el('invite-member'))el('invite-member').onsubmit=async e=>{
    e.preventDefault();
    const orgId=currentOrg,orgRequest=organizationRequest,epoch=viewEpoch,person=currentPersonId;
    if(!orgId||!person||document.hidden||el('workspace').hidden||el('invite-member').hidden||invitationBusy)return;
    const seq=++invitationWrite;invitationBusy=true;
    const current=()=>seq===invitationWrite&&orgRequest===organizationRequest&&epoch===viewEpoch&&person===currentPersonId&&orgId===currentOrg&&!document.hidden&&!el('workspace').hidden&&!el('invite-member').hidden;
    const b=e.target.querySelector('button');b.disabled=true;
    el('invite-result').textContent='Davet oluşturuluyor ve e-posta iletiliyor...';
    try{
      const inviteData=new FormData(e.target);
      const email=inviteData.get('email');
      const role=inviteData.get('role');
      const res=await api('/organization/invitations',{method:'POST',body:JSON.stringify({action:'create',organization_id:orgId,email,role})});
      if(!current())return;
      if(res.delivery?.status==='sent'){
        el('invite-result').textContent='Davet oluşturuldu. E-posta gönderim için kabul edildi.';
        status('Davet e-postası gönderim için kabul edildi');
      }else if(res.delivery?.status==='failed'){
        el('invite-result').textContent='Davet oluşturuldu ancak e-posta gönderilemedi. Lütfen platform yöneticisine bildirin.';
        status('Davet oluşturuldu (e-posta teslimi başarısız)');
      }else{
        el('invite-result').textContent='Davet oluşturuldu.';
        status('Kuruluş üyelik daveti oluşturuldu');
      }
      e.target.reset();
      await pendingInvitations(orgId,orgRequest);
    }catch(err){
      if(!current())return;
      el('invite-result').textContent='Davet oluşturulamadı: '+err.message;
      status(err.message);
    }finally{if(current()){invitationBusy=false;b.disabled=false;}}
  };
  el('memberships-refresh').onclick=async()=>{if(currentOrg)await selectOrg(currentOrg)};
  el('org-stores-refresh').onclick=()=>{if(currentOrg)void organizationStores(currentOrg,organizationRequest)};
`;

