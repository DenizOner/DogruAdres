// Kişisel konsol istemci betiği: memberships.ts
export const scriptMemberships: string = `  function clearMemberships(){
    currentMemberships=[];
    el('memberships').replaceChildren();el('memberships').ariaBusy='false';el('memberships-status').textContent='';
    el('memberships-refresh').hidden=true;el('memberships-refresh').disabled=true;
    if(el('employees')){el('employees').replaceChildren();el('employees').ariaBusy='false';}
    if(el('employees-status'))el('employees-status').textContent='';
    if(el('employee-alias-form'))el('employee-alias-form').hidden=true;
    if(el('employees-panel'))el('employees-panel').hidden=true;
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
          // It needs the approved notice/appeal workflow; no unsafe button.
          if(m.protected_owner || m.role==='owner'){
            const note=document.createElement('span');
            note.textContent=' Korunan Owner: kaldırma veya rol düşürme için güvenli inceleme süreci gereklidir.';
            el('memberships').append(note);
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

