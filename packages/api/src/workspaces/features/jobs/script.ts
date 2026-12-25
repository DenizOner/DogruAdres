export const scriptCandidateJobs: string = `
  let jobCandidateRequest=0;
  function jobCandidateCurrent(request,epoch,person){
    return request===jobCandidateRequest&&epoch===viewEpoch&&person===currentPersonId&&
      !document.hidden&&!el('workspace').hidden;
  }
  function clearCandidateJobs(){
    ++jobCandidateRequest;
    const root=el('job-candidate-list');if(root)root.replaceChildren();
    if(el('job-candidate-status'))el('job-candidate-status').textContent='';
    if(el('job-candidate-panel'))el('job-candidate-panel').hidden=true;
  }
  async function loadCandidateJobs(){
    const root=el('job-candidate-list'),statusEl=el('job-candidate-status');
    const person=currentPersonId,epoch=viewEpoch,request=++jobCandidateRequest;
    const current=()=>jobCandidateCurrent(request,epoch,person);
    if(!root||!statusEl||!person||el('workspace').hidden||document.hidden)return false;
    if(el('job-candidate-panel'))el('job-candidate-panel').hidden=true;
    root.replaceChildren();statusEl.textContent='İlan önizlemeleri yükleniyor…';
    try{
      const data=await api('/personal/jobs');
      if(!current())return false;
      if(!Array.isArray(data?.listings))throw Error('Invalid listing preview');
      for(const listing of data.listings){
        if(!listing||typeof listing.id!=='string'||!/^dajob_[A-Za-z0-9_-]{1,80}$/.test(listing.id))continue;
        const item=document.createElement('article');item.className='da-card';
        const title=document.createElement('h3');title.textContent=String(listing.title||'');
        const summary=document.createElement('p');summary.textContent=String(listing.summary||'');
        const meta=document.createElement('p');
        meta.textContent=[listing.location,listing.employment_type,listing.workplace_type]
          .filter(value=>typeof value==='string'&&value.length>0).join(' · ');
        item.append(title,summary,meta);root.append(item);
      }
      if(el('job-candidate-panel'))el('job-candidate-panel').hidden=false;
      statusEl.textContent=data.listings.length
        ?'İzin verilen ilan önizlemeleri listelendi. Tam ilan içeriği ve başvuru, gerçek kişi kimliği doğrulaması ile saklama politikası etkinleştirilince açılacaktır.'
        :'Yayımlanmış ilan bulunmuyor. Tam ilan içeriği ve başvuru, gerçek kişi kimliği doğrulaması ile saklama politikası etkinleştirilince açılacaktır.';
      return true;
    }catch(error){
      if(!current())return false;
      if(el('job-candidate-panel'))el('job-candidate-panel').hidden=false;
      statusEl.textContent=error?.httpStatus===403
        ?'İlan önizlemeleri için e-posta adresinizi doğrulayın.'
        :'İlanlar şu anda görüntülenemiyor.';
      return false;
    }
  }
  if(el('job-candidate-refresh'))el('job-candidate-refresh').addEventListener('click',()=>void loadCandidateJobs());
  if(el('job-candidate-entry'))el('job-candidate-entry').addEventListener('click',async event=>{
    event.preventDefault();
    const opened=await loadCandidateJobs();
    if(!opened||!currentPersonId||document.hidden||el('workspace').hidden)return;
    const panel=el('job-candidate-panel'),title=el('job-candidate-title');
    if(panel&&!panel.hidden){
      panel.scrollIntoView?.({behavior:'smooth',block:'start'});
      title?.focus?.();
    }
  });
`

export const scriptOrganizationJobs: string = `
  const jobBoardPermissionLabels={
    "job.listings.manage":"İlan oluşturma ve yönetimi",
    "job.applications.read":"Başvuru ve aday bilgilerini görüntüleme",
    "job.applications.manage":"Başvuru durumunu değiştirme"
  };
  let jobPermissionGroups=[],jobPermissionMembers=[],jobPermissionRequest=0;
  let jobApplicationsRequest=0,jobOrganizationListRequest=0;
  function clearJobBoardPermissions(){
    ++jobPermissionRequest;jobPermissionGroups=[];jobPermissionMembers=[];
    const panel=el('job-permission-panel');if(panel)panel.hidden=true;
    for(const id of ['job-permission-create-actions','job-permission-edit-actions']){
      const root=el(id);if(root)root.replaceChildren();
    }
    for(const id of ['job-permission-edit-group','job-permission-member-group','job-permission-member']){
      const select=el(id);if(select)select.replaceChildren();
    }
    if(el('job-permission-create-form'))el('job-permission-create-form').reset();
    if(el('job-permission-status'))el('job-permission-status').textContent='';
  }
  function jobPermissionLive(org,request,sequence){
    return sequence===jobPermissionRequest&&jobOrgCurrent(org,request);
  }
  function jobPermissionRenderChecks(containerId,selected){
    const root=el(containerId);if(!root)return;
    root.replaceChildren();
    for(const [action,label] of Object.entries(jobBoardPermissionLabels)){
      const wrap=document.createElement('label');wrap.className='da-label';
      wrap.style.cssText='display:inline-flex;align-items:center;gap:.4rem;margin:.25rem .5rem .25rem 0';
      const checkbox=document.createElement('input');checkbox.type='checkbox';
      checkbox.value=action;checkbox.checked=selected.includes(action);
      const text=document.createElement('span');text.textContent=label;
      wrap.append(checkbox,text);root.append(wrap);
    }
  }
  function jobPermissionChecked(containerId){
    const root=el(containerId);if(!root)return [];
    return Array.from(root.querySelectorAll('input[type=checkbox]'))
      .filter(input=>input.checked).map(input=>input.value);
  }
  function jobPermissionFillGroups(){
    for(const id of ['job-permission-edit-group','job-permission-member-group']){
      const select=el(id);if(!select)continue;
      const current=select.value;select.replaceChildren();
      const placeholder=document.createElement('option');placeholder.value='';placeholder.textContent='Grup seçin';select.append(placeholder);
      for(const group of jobPermissionGroups){
        const option=document.createElement('option');option.value=group.id;
        option.textContent=group.name;select.append(option);
      }
      if(jobPermissionGroups.some(group=>group.id===current))select.value=current;
      else if(jobPermissionGroups.length)select.value=jobPermissionGroups[0].id;
    }
  }
  function jobPermissionSelectCurrentGroup(){
    const select=el('job-permission-edit-group');
    const group=jobPermissionGroups.find(item=>item.id===select?.value);
    if(!group){jobPermissionRenderChecks('job-permission-edit-actions',[]);return;}
    jobPermissionRenderChecks('job-permission-edit-actions',
      (Array.isArray(group.actions)?group.actions:[]).filter(action=>Object.hasOwn(jobBoardPermissionLabels,action)));
  }
  async function loadJobBoardPermissions(org,request){
    const sequence=++jobPermissionRequest;
    const live=()=>jobPermissionLive(org,request,sequence);
    const panel=el('job-permission-panel');
    if(!panel||!live())return false;
    panel.hidden=true;
    el('job-permission-status').textContent='Yetki grupları yükleniyor…';
    try{
      const [groupData,memberData]=await Promise.all([
        api('/organization/permission-groups?organization='+encodeURIComponent(org)),
        api('/organization/memberships?organization='+encodeURIComponent(org)+'&limit=100&status=active')
      ]);
      if(!live())return false;
      if(!Array.isArray(groupData?.groups)||!Array.isArray(memberData?.memberships))throw Error('Invalid permission directory');
      jobPermissionGroups=groupData.groups.filter(group=>
        group&&group.is_system_owner_group!==true&&typeof group.id==='string'&&
        typeof group.name==='string'&&Number.isSafeInteger(Number(group.version)));
      jobPermissionMembers=memberData.memberships.filter(member=>
        member&&member.status==='active'&&typeof member.id==='string');
      jobPermissionFillGroups();
      const member=el('job-permission-member'),selectedMember=member.value;
      member.replaceChildren();
      const placeholder=document.createElement('option');placeholder.value='';placeholder.textContent='Üye seçin';member.append(placeholder);
      for(const item of jobPermissionMembers){
        const option=document.createElement('option');option.value=item.id;
        option.textContent=(item.display_name||item.id)+(item.role==='owner'?' · Owner':'');member.append(option);
      }
      if(jobPermissionMembers.some(item=>item.id===selectedMember))member.value=selectedMember;
      jobPermissionSelectCurrentGroup();
      panel.hidden=false;
      el('job-permission-status').textContent=jobPermissionGroups.length
        ?'İzin gruplarını ve üyeliklerini düzenleyebilirsiniz.'
        :'Henüz normal izin grubu yok. Yeni grup oluşturup üyeye atayabilirsiniz.';
      return true;
    }catch(error){
      if(!live())return false;
      clearJobBoardPermissions();
      // This panel is Owner-only. Other members must not learn whether
      // permission groups or Organization membership records exist.
      if(error?.httpStatus!==403)el('job-organization-status').textContent='Yetki grupları şu anda yüklenemiyor.';
      return false;
    }
  }
  async function createJobPermissionGroup(event){
    event.preventDefault();
    const org=currentOrg,request=organizationRequest,sequence=jobPermissionRequest;
    if(!jobPermissionLive(org,request,sequence))return;
    const name=el('job-permission-create-name').value.trim();
    const actions=jobPermissionChecked('job-permission-create-actions');
    if(!name||name.length>120)return;
    const button=event.target.querySelector('button[type=submit]');button.disabled=true;
    try{
      const result=await api('/organization/permission-groups',{method:'POST',body:JSON.stringify({
        action:'create_group',organization_id:org,name,actions
      })});
      if(!jobPermissionLive(org,request,sequence))return;
      if(!result?.group||typeof result.group.id!=='string')throw Error('Invalid create group acknowledgement');
      el('job-permission-create-form').reset();
      await loadJobBoardPermissions(org,request);
      if(jobOrgCurrent(org,request))el('job-permission-status').textContent='Yetki grubu oluşturuldu.';
    }catch(error){
      if(jobPermissionLive(org,request,sequence))el('job-permission-status').textContent='Yetki grubu oluşturulamadı.';
    }finally{if(jobOrgCurrent(org,request))button.disabled=false;}
  }
  async function saveJobPermissionGroup(event){
    event.preventDefault();
    const org=currentOrg,request=organizationRequest,sequence=jobPermissionRequest;
    if(!jobPermissionLive(org,request,sequence))return;
    const group=jobPermissionGroups.find(item=>item.id===el('job-permission-edit-group').value);
    if(!group)return;
    const jobActions=jobPermissionChecked('job-permission-edit-actions');
    const oldActions=Array.isArray(group.actions)?group.actions:[];
    const actions=[...oldActions.filter(action=>!Object.hasOwn(jobBoardPermissionLabels,action)),...jobActions];
    const button=event.target.querySelector('button[type=submit]');button.disabled=true;
    try{
      const result=await api('/organization/permission-groups',{method:'POST',body:JSON.stringify({
        action:'update_group',organization_id:org,group_id:group.id,
        name:group.name,actions,expected_version:Number(group.version)
      })});
      if(!jobPermissionLive(org,request,sequence))return;
      if(!result?.group||result.group.id!==group.id)throw Error('Invalid group update acknowledgement');
      await loadJobBoardPermissions(org,request);
      if(jobOrgCurrent(org,request))el('job-permission-status').textContent='Yetki grubu güncellendi.';
    }catch(error){
      if(jobPermissionLive(org,request,sequence))el('job-permission-status').textContent='Yetki grubu güncellenemedi. Sürüm ve yetkiyi kontrol edin.';
    }finally{if(jobOrgCurrent(org,request))button.disabled=false;}
  }
  async function changeJobPermissionGroupMember(event){
    event.preventDefault();
    const org=currentOrg,request=organizationRequest,sequence=jobPermissionRequest;
    if(!jobPermissionLive(org,request,sequence))return;
    const groupId=el('job-permission-member-group').value;
    const membershipId=el('job-permission-member').value;
    const change=el('job-permission-member-change').value;
    if(!groupId||!membershipId||!['add','remove'].includes(change))return;
    const button=event.target.querySelector('button[type=submit]');button.disabled=true;
    try{
      await api('/organization/permission-groups',{method:'POST',body:JSON.stringify({
        action:'change_group_member',organization_id:org,group_id:groupId,
        membership_id:membershipId,change
      })});
      if(!jobPermissionLive(org,request,sequence))return;
      await loadJobBoardPermissions(org,request);
      if(jobOrgCurrent(org,request))el('job-permission-status').textContent='Grup üyeliği güncellendi.';
    }catch(error){
      if(jobPermissionLive(org,request,sequence))el('job-permission-status').textContent='Grup üyeliği güncellenemedi.';
    }finally{if(jobOrgCurrent(org,request))button.disabled=false;}
  }
  function clearOrganizationJobs(){
    ++jobOrganizationListRequest;
    ++jobApplicationsRequest;
    clearJobBoardPermissions();
    const panel=el('job-organization-panel');if(panel)panel.hidden=true;
    const root=el('job-organization-list');if(root)root.replaceChildren();
    clearOrganizationJobApplications();
    if(el('job-organization-status'))el('job-organization-status').textContent='';
    if(el('job-organization-form'))el('job-organization-form').reset();
  }
  function jobOrgCurrent(org,request){
    return request===organizationRequest&&currentOrg===org&&!document.hidden&&!el('workspace').hidden;
  }
  function clearOrganizationJobApplications(){
    ++jobApplicationsRequest;
    const root=el('job-organization-applications');if(root)root.replaceChildren();
  }
  function fillOrganizationJobForm(item){
    const panel=el('job-organization-panel');if(panel)panel.hidden=true;
    const root=el('job-organization-list');if(root)root.replaceChildren();
    clearOrganizationJobApplications();
    if(el('job-organization-status'))el('job-organization-status').textContent='';
    if(el('job-organization-form'))el('job-organization-form').reset();
  }
  function jobOrgCurrent(org,request){
    return request===organizationRequest&&currentOrg===org&&!document.hidden&&!el('workspace').hidden;
  }
  function clearOrganizationJobApplications(){
    const root=el('job-organization-applications');if(root)root.replaceChildren();
  }
  function fillOrganizationJobForm(item){
    el('job-org-listing-id').value=item?.id||'';
    el('job-org-version').value=item?.version?String(item.version):'';
    el('job-org-title').value=item?.title||'';
    el('job-org-summary').value=item?.summary||'';
    el('job-org-description').value=item?.description||'';
    el('job-org-employment-type').value=item?.employment_type||'full_time';
    el('job-org-workplace-type').value=item?.workplace_type||'on_site';
    el('job-org-location').value=item?.location||'';
    el('job-organization-form-title').textContent=item?'İlanı düzenle':'Yeni ilan oluştur';
    el('job-org-cancel-edit').hidden=!item;
  }
  function renderOrganizationJobApplications(root,applications,canManage,org,request){
    for(const app of applications){
      const card=document.createElement('article');card.className='da-card';
      if(app.listing_title){
        const listing=document.createElement('p');listing.textContent='İlan: '+app.listing_title;card.append(listing);
      }
      const name=document.createElement('h4');name.textContent=app.candidate_name||'Aday';
      const phone=document.createElement('p');phone.textContent='Kayıtlı telefon: '+(app.candidate_phone||'yok')+' (numara sahipliği doğrulanmış değildir)';
      const summary=document.createElement('p');summary.textContent=app.candidate_summary||'Aday özeti bulunmuyor.';
      const history=document.createElement('ul');
      let jobs=app.employment_history;
      if(typeof jobs==='string'){try{jobs=JSON.parse(jobs)}catch{jobs=[]}}
      for(const entry of (Array.isArray(jobs)?jobs:[])){
        const li=document.createElement('li');
        li.textContent=entry.employer_name+' · '+entry.position_title+' · '+jobDate(entry.start_date)+' – '+(entry.end_date?jobDate(entry.end_date):'halen');
        history.append(li);
      }
      const stateText=document.createElement('p');stateText.textContent='Başvuru durumu: '+app.status;
      card.append(name,phone,summary,history,stateText);
      const transitions=app.status==='submitted'?['reviewing','accepted','rejected']:
        app.status==='reviewing'?['accepted','rejected']:[];
      if(canManage&&transitions.length){
        const state=document.createElement('select');state.className='da-input';
        for(const value of transitions){
          const option=document.createElement('option');option.value=value;option.textContent=value;state.append(option);
        }
        const save=document.createElement('button');save.type='button';save.className='da-btn da-btn-sm';save.textContent='Başvuru durumunu kaydet';
        save.onclick=async()=>{
          if(!current())return;
          save.disabled=true;
          try{
            await api('/organization/jobs',{method:'POST',body:JSON.stringify({
              action:'update_application',organization_id:org,application_id:app.id,
              expected_version:app.version,status:state.value
            })});
            if(current()){
              el('job-organization-status').textContent='Başvuru durumu güncellendi.';
              if(app.listing_id)await loadOrganizationJobApplications(org,request,app.listing_id);
              else await loadOrganizationJobs(org,request);
            }
          }catch(error){
            if(current())el('job-organization-status').textContent='Başvuru güncellenemedi. Yetki ve sürümü kontrol edin.';
            save.disabled=false;
          }
        };
        card.append(state,save);
      }
      root.append(card);
    }
  }
  async function loadOrganizationJobApplications(org,request,listingId){
    const appRequest=++jobApplicationsRequest;
    const current=()=>appRequest===jobApplicationsRequest&&jobOrgCurrent(org,request);
    if(!current())return;
    const root=el('job-organization-applications');root.replaceChildren();
    el('job-organization-status').textContent='Başvurular yükleniyor…';
    try{
      const data=await api('/organization/jobs?organization_id='+encodeURIComponent(org)+'&view=applications&listing_id='+encodeURIComponent(listingId));
      if(!current())return;
      if(!Array.isArray(data?.applications)||typeof data.can_manage_applications!=='boolean')throw Error('Invalid applications response');
      renderOrganizationJobApplications(root,data.applications,data.can_manage_applications,org,request);
      el('job-organization-status').textContent=data.applications.length?'Başvuru kayıtları kuruluş kapsamıyla yüklendi.':'Bu ilan için başvuru yok.';
    }catch(error){
      if(current())el('job-organization-status').textContent='Başvurular görüntülenemiyor. Başvuru okuma yetkinizi kontrol edin.';
    }
  }
  async function loadOrganizationJobs(org,request){
    const listRequest=++jobOrganizationListRequest;
    const current=()=>listRequest===jobOrganizationListRequest&&jobOrgCurrent(org,request);
    if(!current())return false;
    // Keep the sensitive panel hidden until the server proves a live action.
    if(el('job-organization-panel'))el('job-organization-panel').hidden=true;
    const root=el('job-organization-list');root.replaceChildren();clearOrganizationJobApplications();
    const statusEl=el('job-organization-status');statusEl.textContent='İlanlar yükleniyor…';
    try{
      const data=await api('/organization/jobs?organization_id='+encodeURIComponent(org));
      if(!current())return false;
      if(!Array.isArray(data?.listings))throw Error('Invalid listings');
      if(data.access_level==='applications'){
        if(!Array.isArray(data.applications)||typeof data.can_manage_applications!=='boolean')throw Error('Invalid applications inbox');
        if(el('job-organization-panel'))el('job-organization-panel').hidden=false;
        if(el('job-organization-form'))el('job-organization-form').hidden=true;
        renderOrganizationJobApplications(root,data.applications,data.can_manage_applications,org,request);
        statusEl.textContent=data.applications.length?'Kuruluş başvuru kutusu görüntüleniyor.':'Kuruluşunuzda henüz başvuru bulunmuyor.';
        return true;
      }
      if(el('job-organization-form'))el('job-organization-form').hidden=false;
      if(el('job-organization-panel'))el('job-organization-panel').hidden=false;
      void loadJobBoardPermissions(org,request);
      for(const listing of data.listings){
        const card=document.createElement('article');card.className='da-card';
        const title=document.createElement('h3');title.textContent=listing.title;
        const summary=document.createElement('p');summary.textContent=listing.summary;
        const state=document.createElement('p');state.textContent='Durum: '+listing.status+' · Sürüm: '+listing.version;
        const edit=document.createElement('button');edit.type='button';edit.className='da-btn da-btn-sm';edit.textContent='Düzenle';
        edit.onclick=()=>fillOrganizationJobForm(listing);
        card.append(title,summary,state,edit);
        if(['draft','rejected','closed'].includes(listing.status)){
          const submit=document.createElement('button');submit.type='button';submit.className='da-btn da-btn-sm';submit.textContent='Moderasyona gönder';
          submit.onclick=async()=>{
            submit.disabled=true;
            try{await api('/organization/jobs',{method:'POST',body:JSON.stringify({action:'submit_listing',organization_id:org,listing_id:listing.id,expected_version:listing.version})});
              if(jobOrgCurrent(org,request))await loadOrganizationJobs(org,request);}
            catch(error){if(jobOrgCurrent(org,request))statusEl.textContent='İlan moderasyona gönderilemedi.';}
            finally{submit.disabled=false;}
          };card.append(submit);
        }
        if(listing.status==='published'){
          const close=document.createElement('button');close.type='button';close.className='da-btn da-btn-sm';close.textContent='Yayından kaldır';
          close.onclick=async()=>{
            close.disabled=true;
            try{await api('/organization/jobs',{method:'POST',body:JSON.stringify({action:'close_listing',organization_id:org,listing_id:listing.id,expected_version:listing.version})});
              if(jobOrgCurrent(org,request))await loadOrganizationJobs(org,request);}
            catch(error){if(jobOrgCurrent(org,request))statusEl.textContent='İlan yayından kaldırılamadı.';}
            finally{close.disabled=false;}
          };card.append(close);
          if(data.can_read_applications===true){
            const apps=document.createElement('button');apps.type='button';apps.className='da-btn da-btn-sm';apps.textContent='Başvuruları görüntüle';
            apps.onclick=()=>void loadOrganizationJobApplications(org,request,listing.id);card.append(apps);
          }
        }
        root.append(card);
      }
      statusEl.textContent=data.listings.length?'İlanlar kuruluşunuz için yüklendi.':'Henüz ilan bulunmuyor.';
      return true;
    }catch(error){
      if(current()){
        if(error?.httpStatus===403){
          if(el('job-organization-panel'))el('job-organization-panel').hidden=true;
          root.replaceChildren();clearOrganizationJobApplications();
          statusEl.textContent='İlan yönetimi için kuruluşunuzda ayrı job.listings.manage izni gerekir.';
        }else statusEl.textContent='İlanlar görüntülenemiyor. Kuruluş üyeliğinizi ve bağlantınızı kontrol edin.';
      }
      return false;
    }
  }
  if(el('job-organization-refresh'))el('job-organization-refresh').addEventListener('click',()=>{
    if(currentOrg)void loadOrganizationJobs(currentOrg,organizationRequest);
  });
  if(el('job-organization-form'))el('job-organization-form').addEventListener('submit',async event=>{
    event.preventDefault();
    const org=currentOrg,request=organizationRequest,editing=el('job-org-listing-id').value;
    if(!org)return;
    const input={
      title:el('job-org-title').value.trim(),summary:el('job-org-summary').value.trim(),
      description:el('job-org-description').value.trim(),employment_type:el('job-org-employment-type').value,
      workplace_type:el('job-org-workplace-type').value,location:el('job-org-location').value.trim()
    };
    const body=editing?{action:'update_listing',organization_id:org,listing_id:editing,
      expected_version:Number(el('job-org-version').value),...input}
      :{action:'create_listing',organization_id:org,...input};
    const button=event.target.querySelector('button[type=submit]');button.disabled=true;
    try{
      await api('/organization/jobs',{method:'POST',body:JSON.stringify(body)});
      if(jobOrgCurrent(org,request)){fillOrganizationJobForm(null);el('job-organization-status').textContent='İlan taslağı kaydedildi.';await loadOrganizationJobs(org,request);}
    }catch(error){if(jobOrgCurrent(org,request))el('job-organization-status').textContent='İlan kaydedilemedi. Yetki ve girdi alanlarını kontrol edin.';}
    finally{button.disabled=false;}
  });
  if(el('job-org-cancel-edit'))el('job-org-cancel-edit').addEventListener('click',()=>fillOrganizationJobForm(null));
  if(el('job-permission-create-form'))el('job-permission-create-form').addEventListener('submit',createJobPermissionGroup);
  if(el('job-permission-edit-form'))el('job-permission-edit-form').addEventListener('submit',saveJobPermissionGroup);
  if(el('job-permission-member-form'))el('job-permission-member-form').addEventListener('submit',changeJobPermissionGroupMember);
  if(el('job-permission-edit-group'))el('job-permission-edit-group').addEventListener('change',jobPermissionSelectCurrentGroup);
  if(el('job-organization-panel'))fillOrganizationJobForm(null);
`

export const scriptPlatformJobs: string = `
  let jobModerationRequest=0;
  function clearPlatformJobModeration(){
    ++jobModerationRequest;
    const panel=el('job-moderation-panel');if(panel)panel.hidden=true;
    const root=el('job-moderation-list');if(root)root.replaceChildren();
    if(el('job-moderation-status'))el('job-moderation-status').textContent='';
  }
  async function loadPlatformJobModeration(){
    const panel=el('job-moderation-panel'),root=el('job-moderation-list'),statusEl=el('job-moderation-status');
    const person=currentPersonId,epoch=viewEpoch,request=++jobModerationRequest;
    const current=()=>request===jobModerationRequest&&epoch===viewEpoch&&person===currentPersonId&&
      !!person&&!document.hidden&&!el('workspace').hidden;
    if(!panel||!root||!statusEl||!current())return false;
    panel.hidden=true;root.replaceChildren();statusEl.textContent='Moderasyon kuyruğu yükleniyor…';
    try{
      const data=await api('/platform/jobs');
      if(!current())return false;
      if(!Array.isArray(data?.listings))throw Error('Invalid moderation queue');
      for(const listing of data.listings){
        const card=document.createElement('article');card.className='da-card';
        const title=document.createElement('h3');title.textContent=listing.title+' · '+listing.organization_name;
        const summary=document.createElement('p');summary.textContent=listing.summary;
        const description=document.createElement('p');description.textContent=listing.description;
        const meta=document.createElement('p');meta.textContent=listing.location+' · '+listing.employment_type+' · '+listing.workplace_type;
        card.append(title,summary,description,meta);
        const decisions=listing.status==='pending_review'?['approve','reject']:
          listing.status==='published'?['suspend','remove']:
          listing.status==='suspended'||listing.status==='closed'?['remove']:[];
        for(const decision of decisions){
          const button=document.createElement('button');button.type='button';button.className='da-btn da-btn-sm';
          button.textContent=decision==='approve'?'Onayla ve yayımla':decision==='reject'?'Reddet':decision==='suspend'?'Geçici olarak askıya al':'Kalıcı olarak kaldır';
          button.onclick=()=>void moderateJobListing(listing,decision,card,request,epoch,person);card.append(button);
        }
        root.append(card);
      }
      panel.hidden=false;
      statusEl.textContent=data.listings.length?'Bekleyen ilanlar listelendi.':'İncelenecek ilan bulunmuyor.';
      return true;
    }catch(error){
      if(!current())return false;
      panel.hidden=true;root.replaceChildren();
      statusEl.textContent=error?.httpStatus===403?'Bu çalışma alanı için job.moderate göreviniz bulunmuyor.':'Moderasyon kuyruğu görüntülenemiyor.';
      return false;
    }
  }
  async function moderateJobListing(listing,decision,card,request,epoch,person){
    const statusEl=el('job-moderation-status');
    const current=()=>request===jobModerationRequest&&epoch===viewEpoch&&person===currentPersonId&&
      !!person&&!document.hidden&&!el('workspace').hidden&&!el('job-moderation-panel').hidden;
    if(!current())return;
    const reason=decision==='approve'?null:window.prompt('İşlem gerekçesi (en az 5 karakter):');
    if(decision!=='approve'&&(!reason||reason.trim().length<5||reason.trim().length>500))return;
    const buttons=card.querySelectorAll('button');buttons.forEach(button=>button.disabled=true);
    try{
      if(!current())return;
      const result=await api('/platform/jobs',{method:'POST',body:JSON.stringify({
        action:decision,listing_id:listing.id,expected_version:listing.version,reason
      })});
      const expectedStatus={approve:'published',reject:'rejected',suspend:'suspended',remove:'removed'}[decision];
      if(!current())return;
      if(!result||result.id!==listing.id||result.status!==expectedStatus)throw Error('Yanıt doğrulanamadı');
      statusEl.textContent='İlan moderasyon kararı kaydedildi.';
      await loadPlatformJobModeration();
    }catch(error){
      if(!current())return;
      statusEl.textContent='Karar kaydedilemedi. Yetkiyi ve ilan sürümünü kontrol edin.';
      buttons.forEach(button=>button.disabled=false);
    }
  }
  if(el('job-moderation-refresh'))el('job-moderation-refresh').addEventListener('click',()=>void loadPlatformJobModeration());
`
