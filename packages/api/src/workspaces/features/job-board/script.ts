// Job Board workspace client. The server re-checks every action and scope.
export const scriptJobBoard: string = `  let personalJobBoardListingId=null;
  let personalJobBoardProfileVersion=0;
  let personalJobBoardProfileLoaded=false;
  let personalJobBoardRequest=0;
  let personalJobSearchRequest=0;
  let personalJobDetailRequest=0;
  let personalJobProfileRequest=0;
  let companyJobBoardRequest=0;
  let companyJobApplicationRequest=0;
  let platformJobBoardRequest=0;
  let companyJobBoardEditing=null;
  let companyJobBoardCapabilities={can_manage_listings:false,can_read_applications:false,can_manage_applications:false};
  let companyJobPermissionGroups=[];
  let companyJobPermissionMembers=[];
  const companyJobActionLabels={
    'job.listings.manage':'İlan oluşturma ve düzenleme',
    'job.applications.read':'Başvuruları görüntüleme',
    'job.applications.manage':'Başvuru durumunu yönetme'
  };

  function jobBoardStatus(id,message){
    const node=el(id);if(node)node.textContent=String(message||'');
  }
  function jobBoardListen(id,event,handler){
    const node=el(id);
    if(node&&typeof node.addEventListener==='function')node.addEventListener(event,handler);
  }
  function jobBoardNode(tag,className,text){
    const node=document.createElement(tag);
    if(className)node.className=className;
    if(text!==undefined)node.textContent=String(text);
    return node;
  }
  function jobBoardDate(value){
    const date=new Date(value);
    return Number.isFinite(date.getTime())?date.toLocaleDateString('tr-TR'):'—';
  }
  function jobBoardMessage(error,defaultMessage){
    if(error&&error.httpStatus===401)return 'Oturumunuz sona erdi. Yeniden giriş yapın.';
    if(error&&error.httpStatus===403)return 'Bu işlem için gerekli izin veya doğrulama mevcut değil.';
    if(error&&error.httpStatus===404)return 'Kayıt bulunamadı veya artık erişilebilir değil.';
    if(error&&error.httpStatus===409)return 'Kayıt değişti ya da işlem için gereken koşullar tamamlanmadı. Veriyi yenileyip tekrar kontrol edin.';
    return defaultMessage;
  }

  async function loadPersonalJobBoard(){
    const panel=el('personal-job-board-panel');
    if(!panel||!currentPersonId||document.hidden||el('workspace').hidden)return;
    panel.hidden=false;
    const seq=++personalJobBoardRequest;
    await searchPersonalJobListings();
    if(seq!==personalJobBoardRequest||!currentPersonId||document.hidden)return;
    await loadPersonalJobProfile();
  }
  async function searchPersonalJobListings(){
    const host=el('personal-job-listings');if(!host)return;
    const seq=++personalJobSearchRequest,person=currentPersonId;
    const q=String(el('personal-job-search-form')?.elements?.q?.value||'').trim();
    host.replaceChildren();host.setAttribute('aria-busy','true');
    jobBoardStatus('personal-job-board-status','Yayımlanmış ilanlar yükleniyor…');
    try{
      const data=await api('/personal/jobs'+(q?'?q='+encodeURIComponent(q):''));
      // A slower previous search or a response from a prior signed-in Person
      // must never replace the currently visible candidate results.
      if(seq!==personalJobSearchRequest||person!==currentPersonId||document.hidden||el('workspace').hidden)return;
      if(!Array.isArray(data.listings))throw new Error('Invalid Job Board response');
      if(!data.listings.length){
        host.append(jobBoardNode('p','da-muted-note','Aramanızla eşleşen yayımlanmış ilan bulunamadı.'));
      }
      for(const item of data.listings){
        const card=jobBoardNode('article','da-card da-card-inset');
        card.append(jobBoardNode('h3','',item.title||'İlan'));
        card.append(jobBoardNode('p','da-muted-note',item.summary||''));
        card.append(jobBoardNode('p','da-muted-note',[item.location,item.employment_type,item.workplace_type].filter(Boolean).join(' · ')));
        const actions=jobBoardNode('div','da-action-row');
        const detail=jobBoardNode('button','da-btn da-btn-sm','Tam ilan ayrıntısı');
        detail.type='button';detail.onclick=()=>void openPersonalJobDetail(item.id);
        // A preview never starts an application. The only application control
        // lives in the full-detail panel, which is enabled after the server
        // confirms the candidate's real-person identity proof.
        actions.append(detail);card.append(actions);host.append(card);
      }
      jobBoardStatus('personal-job-board-status',data.listings.length+' ilan önizlemesi listelendi. Önizlemeler tam ilan veya başvuru yetkisi sağlamaz.');
    }catch(error){
      if(seq!==personalJobSearchRequest||person!==currentPersonId)return;
      jobBoardStatus('personal-job-board-status',jobBoardMessage(error,'İlan önizlemeleri yüklenemedi.'));
      host.replaceChildren();
    }finally{
      if(seq===personalJobSearchRequest)host.setAttribute('aria-busy','false');
    }
  }
  async function openPersonalJobDetail(listingId){
    const box=el('personal-job-detail');if(!box)return;
    const seq=++personalJobDetailRequest,person=currentPersonId;
    box.hidden=false;personalJobBoardListingId=null;
    el('personal-job-detail-body').replaceChildren();
    el('personal-job-apply').disabled=true;
    jobBoardStatus('personal-job-detail-status','İlanın tam içeriği için sunucu doğrulaması yapılıyor…');
    try{
      const data=await api('/personal/jobs/'+encodeURIComponent(listingId));
      if(seq!==personalJobDetailRequest||person!==currentPersonId||document.hidden||el('workspace').hidden)return;
      if(!data||!data.listing||data.access_level!=='full')throw new Error('Invalid detail response');
      const item=data.listing;
      el('personal-job-detail-body').append(
        jobBoardNode('h4','',item.title),
        jobBoardNode('p','',item.description),
        jobBoardNode('p','da-muted-note',[item.location,item.employment_type,item.workplace_type].filter(Boolean).join(' · '))
      );
      personalJobBoardListingId=listingId;el('personal-job-apply').disabled=false;
      jobBoardStatus('personal-job-detail-status','Tam ilan içeriği doğrulandı.');
    }catch(error){
      if(seq!==personalJobDetailRequest||person!==currentPersonId)return;
      jobBoardStatus('personal-job-detail-status',error&&error.httpStatus===403
        ?'Tam ilan ayrıntısı için gerçek kişi kimlik doğrulaması gerekir. Şu anda platformda onaylı bir doğrulama sağlayıcısı bağlı olmadığı için içerik açılmıyor.'
        :jobBoardMessage(error,'İlan ayrıntısı yüklenemedi.'));
    }
  }
  async function applyPersonalJob(listingId){
    if(el('personal-job-detail'))el('personal-job-detail').hidden=false;
    if(el('personal-job-detail-title'))el('personal-job-detail-title').textContent='Başvuru durumu';
    jobBoardStatus('personal-job-detail-status','Başvuru koşulları sunucuda kontrol ediliyor…');
    try{
      const result=await api('/personal/jobs/'+encodeURIComponent(listingId),{method:'POST',body:JSON.stringify({})});
      if(!result||result.status!=='submitted')throw new Error('Invalid application response');
      jobBoardStatus('personal-job-detail-status','Başvurunuz alındı.');
    }catch(error){
      jobBoardStatus('personal-job-detail-status',error&&error.httpStatus===403
        ?'Başvuru için gerçek kişi kimlik doğrulaması gerekiyor. Platformda onaylı bir doğrulama sağlayıcısı bağlanana kadar başvuru kabul edilmiyor.'
        :error&&error.httpStatus===409
          ?'Başvuru yapılamadı. Kişisel cep telefonunuzu ve aday profilinizi tamamlayın; aynı ilana ikinci kez başvurulamaz.'
          :jobBoardMessage(error,'Başvuru gönderilemedi.'));
    }
  }
  function createJobEmploymentRow(data={}){
    const row=jobBoardNode('div','da-form da-form-inline personal-job-employment-row');
    const fields=[
      ['İşveren','employer_name','text',data.employer_name||'',160],
      ['Pozisyon','position_title','text',data.position_title||'',160],
      ['Başlangıç','start_date','date',String(data.start_date||'').slice(0,10),null],
      ['Bitiş','end_date','date',String(data.end_date||'').slice(0,10),null],
    ];
    for(const [label,name,type,value,max] of fields){
      const l=jobBoardNode('label','da-label',label);
      const input=jobBoardNode('input','da-input');input.name=name;input.type=type;input.value=value;
      if(max)input.maxLength=max;
      if(name!=='end_date')input.required=true;
      l.append(input);row.append(l);
    }
    const desc=jobBoardNode('label','da-label','Açıklama');
    const area=jobBoardNode('textarea','da-input');area.name='description';area.maxLength=1000;area.value=data.description||'';
    desc.append(area);row.append(desc);
    const remove=jobBoardNode('button','da-btn da-btn-sm','Bu deneyimi kaldır');remove.type='button';remove.onclick=()=>row.remove();row.append(remove);
    return row;
  }
  async function loadPersonalJobProfile(){
    const form=el('personal-job-profile-form');if(!form)return;
    const seq=++personalJobProfileRequest,person=currentPersonId;
    personalJobBoardProfileLoaded=false;
    jobBoardStatus('personal-job-profile-status','Aday profiliniz yükleniyor…');
    try{
      const data=await api('/personal/job-profile');
      if(seq!==personalJobProfileRequest||person!==currentPersonId||document.hidden||el('workspace').hidden)return;
      const profile=data.profile;
      personalJobBoardProfileVersion=Number(profile?.version||0);
      personalJobBoardProfileLoaded=true;
      form.elements.summary.value=profile?.summary||'';
      form.elements.no_prior_experience.checked=profile?.no_prior_experience===true;
      const rows=el('personal-job-employment-rows');rows.hidden=form.elements.no_prior_experience.checked;rows.replaceChildren();
      for(const item of data.employment_history||[])rows.append(createJobEmploymentRow(item));
      jobBoardStatus('personal-job-profile-status',profile?'Profiliniz yüklendi.':'Henüz aday profiliniz yok. İlk kayıtta deneyim ekleyebilir veya deneyiminiz olmadığını belirtebilirsiniz.');
    }catch(error){
      if(seq!==personalJobProfileRequest||person!==currentPersonId)return;
      personalJobBoardProfileLoaded=false;
      jobBoardStatus('personal-job-profile-status',jobBoardMessage(error,'Aday profili yüklenemedi.'));
    }
  }
  async function savePersonalJobProfile(event){
    event.preventDefault();
    const form=el('personal-job-profile-form');
    if(!personalJobBoardProfileLoaded){jobBoardStatus('personal-job-profile-status','Önce profilinizi sunucudan yenileyin.');return;}
    const rows=[...el('personal-job-employment-rows').querySelectorAll('.personal-job-employment-row')];
    // Preserve draft rows while the checkbox is toggled; only the submitted
    // value becomes empty when the candidate explicitly saves "no experience".
    const employment_history=form.elements.no_prior_experience.checked?[]:rows.map(row=>{
      return {
        employer_name:row.querySelector('[name="employer_name"]').value,
        position_title:row.querySelector('[name="position_title"]').value,
        start_date:row.querySelector('[name="start_date"]').value,
        end_date:row.querySelector('[name="end_date"]').value||null,
        description:row.querySelector('[name="description"]').value||null
      };
    });
    const body={
      summary:form.elements.summary.value.trim()||null,
      no_prior_experience:form.elements.no_prior_experience.checked,
      employment_history,
      expected_version:personalJobBoardProfileVersion
    };
    const profileRequest=personalJobProfileRequest,person=currentPersonId;
    jobBoardStatus('personal-job-profile-status','Profil kaydediliyor…');
    try{
      const result=await api('/personal/job-profile',{method:'POST',body:JSON.stringify(body)});
      if(profileRequest!==personalJobProfileRequest||person!==currentPersonId)return;
      if(!result||result.profile_completed!==true||!Number.isSafeInteger(result.version))throw new Error('Invalid profile response');
      personalJobBoardProfileVersion=result.version;
      jobBoardStatus('personal-job-profile-status','Aday profiliniz kaydedildi. Başvuru öncesinde cep telefonu ekleyin ve gerçek kişi kimliğinizi doğrulayın.');
    }catch(error){
      if(profileRequest!==personalJobProfileRequest||person!==currentPersonId)return;
      jobBoardStatus('personal-job-profile-status',jobBoardMessage(error,'Aday profili kaydedilemedi.'));
    }
  }

  function checkedJobActions(form){
    return [...form.querySelectorAll('input[name="job_action"]:checked')].map(input=>input.value);
  }
  function setJobActionChecks(form,actions){
    const selected=new Set(actions);
    for(const input of form.querySelectorAll('input[name="job_action"]'))input.checked=selected.has(input.value);
  }
  function fillJobPermissionGroupSelect(select,preserve=true){
    if(!select)return;
    const prior=preserve?select.value:'';
    select.replaceChildren();
    const placeholder=jobBoardNode('option','',"Grup seçin");placeholder.value='';select.append(placeholder);
    for(const group of companyJobPermissionGroups){
      if(group.is_system_owner_group)continue;
      const option=jobBoardNode('option','',group.name);option.value=group.id;select.append(option);
    }
    if(prior&&[...select.options].some(option=>option.value===prior))select.value=prior;
  }
  function renderJobPermissionGroups(){
    const host=el('company-job-permission-groups');host.replaceChildren();
    for(const group of companyJobPermissionGroups){
      const actions=(group.actions||[]).filter(action=>companyJobActionLabels[action]);
      const members=Array.isArray(group.member_membership_ids)?group.member_membership_ids:[];
      const card=jobBoardNode('article','da-card da-card-inset');
      card.append(jobBoardNode('strong','',group.name+(group.is_system_owner_group?' — korunan Owner grubu':'')));
      card.append(jobBoardNode('p','da-muted-note','İş İlanları izinleri: '+(actions.map(action=>companyJobActionLabels[action]).join(', ')||'yok')));
      card.append(jobBoardNode('p','da-muted-note','Üye sayısı: '+String(group.member_count??members.length)));
      if(!group.is_system_owner_group){
        const edit=jobBoardNode('button','da-btn da-btn-sm','İzinleri düzenle');edit.type='button';
        edit.onclick=()=>{
          const form=el('company-job-permission-edit');form.elements.group_id.value=group.id;
          form.elements.name.value=group.name;setJobActionChecks(form,actions);
          form.scrollIntoView({block:'nearest'});
        };
        card.append(edit);
      }
      host.append(card);
    }
    if(!companyJobPermissionGroups.length)host.append(jobBoardNode('p','da-muted-note','Yetki grubu bulunmuyor.'));
    fillJobPermissionGroupSelect(el('company-job-permission-edit')?.elements?.group_id);
    fillJobPermissionGroupSelect(el('company-job-permission-member')?.elements?.group_id);
    const memberSelect=el('company-job-permission-member')?.elements?.membership_id;
    if(memberSelect){
      const prior=memberSelect.value;memberSelect.replaceChildren();
      const placeholder=jobBoardNode('option','','Etkin üye seçin');placeholder.value='';memberSelect.append(placeholder);
      for(const member of companyJobPermissionMembers){
        const label=[member.display_name||member.contact_display_name||member.person_id,member.role].filter(Boolean).join(' · ');
        const option=jobBoardNode('option','',label);option.value=member.id;memberSelect.append(option);
      }
      if(prior&&[...memberSelect.options].some(option=>option.value===prior))memberSelect.value=prior;
    }
  }
  async function loadJobBoardPermissions(org,request){
    const panel=el('company-job-permissions');if(!panel)return;
    panel.hidden=true;
    companyJobPermissionGroups=[];companyJobPermissionMembers=[];
    if(!org||request!==organizationRequest||currentOrg!==org)return;
    try{
      const [groupData,membershipData]=await Promise.all([
        api('/organization/permission-groups?organization='+encodeURIComponent(org)),
        api('/organization/memberships?organization='+encodeURIComponent(org)+'&limit=100&status=active')
      ]);
      if(request!==organizationRequest||currentOrg!==org)return;
      if(!Array.isArray(groupData.groups)||!Array.isArray(membershipData.memberships))throw new Error('Invalid permissions response');
      companyJobPermissionGroups=groupData.groups;
      companyJobPermissionMembers=membershipData.memberships;
      panel.hidden=false;renderJobPermissionGroups();
      jobBoardStatus('company-job-permissions-status','İş İlanları izin grupları güncel. Bu alan yalnızca korunan Owner tarafından yönetilebilir.');
    }catch(error){
      if(request!==organizationRequest||currentOrg!==org)return;
      panel.hidden=true;
      jobBoardStatus('company-job-permissions-status',error&&error.httpStatus===403
        ?'Yetki gruplarını yalnızca korunan şirket Owner’ı yönetebilir.'
        :'İş İlanları izin grupları şu anda okunamıyor.');
    }
  }
  async function refreshJobBoardPermissions(){
    const org=currentOrg,request=organizationRequest;if(!org)return;
    await loadJobBoardPermissions(org,request);
  }
  async function createJobPermissionGroup(event){
    event.preventDefault();const org=currentOrg,request=organizationRequest,form=event.currentTarget;
    const actions=checkedJobActions(form),name=String(form.elements.name.value||'').trim();
    if(!actions.length){jobBoardStatus('company-job-permissions-status','En az bir İş İlanları izni seçmelisiniz.');return;}
    try{
      await api('/organization/permission-groups',{method:'POST',body:JSON.stringify({
        action:'create_group',organization_id:org,name,actions
      })});
      if(request!==organizationRequest||org!==currentOrg)return;
      form.reset();await loadJobBoardPermissions(org,request);
      jobBoardStatus('company-job-permissions-status','Yetki grubu oluşturuldu.');
    }catch(error){jobBoardStatus('company-job-permissions-status',jobBoardMessage(error,'Yetki grubu oluşturulamadı.'));}
  }
  async function updateJobPermissionGroup(event){
    event.preventDefault();const org=currentOrg,request=organizationRequest,form=event.currentTarget;
    const group=companyJobPermissionGroups.find(item=>item.id===form.elements.group_id.value);
    if(!group||group.is_system_owner_group){jobBoardStatus('company-job-permissions-status','Düzenlemek için standart bir yetki grubu seçin.');return;}
    const selected=checkedJobActions(form);
    // Replace only Job Board permissions; preserve every other module action.
    const actions=[...(group.actions||[]).filter(action=>!String(action).startsWith('job.')),...selected];
    try{
      await api('/organization/permission-groups',{method:'POST',body:JSON.stringify({
        action:'update_group',organization_id:org,group_id:group.id,name:String(form.elements.name.value||'').trim(),
        actions,expected_version:group.version
      })});
      if(request!==organizationRequest||org!==currentOrg)return;
      await loadJobBoardPermissions(org,request);
      jobBoardStatus('company-job-permissions-status','Grup izinleri kaydedildi. Diğer modüllerin izinleri korundu.');
    }catch(error){jobBoardStatus('company-job-permissions-status',jobBoardMessage(error,'Grup izinleri kaydedilemedi.'));}
  }
  async function changeJobPermissionMembership(event){
    event.preventDefault();const org=currentOrg,request=organizationRequest,form=event.currentTarget;
    const group=companyJobPermissionGroups.find(item=>item.id===form.elements.group_id.value);
    const membershipId=String(form.elements.membership_id.value||'');
    if(!group||group.is_system_owner_group||!membershipId)return;
    try{
      await api('/organization/permission-groups',{method:'POST',body:JSON.stringify({
        action:'change_group_member',organization_id:org,group_id:group.id,membership_id:membershipId,
        change:form.elements.change.value
      })});
      if(request!==organizationRequest||org!==currentOrg)return;
      await loadJobBoardPermissions(org,request);
      jobBoardStatus('company-job-permissions-status','Üyelik değişikliği kaydedildi.');
    }catch(error){jobBoardStatus('company-job-permissions-status',jobBoardMessage(error,'Grup üyeliği değiştirilemedi.'));}
  }

  function clearJobBoardOrganization(){
    ++companyJobBoardRequest;++companyJobApplicationRequest;companyJobBoardEditing=null;
    companyJobBoardCapabilities={can_manage_listings:false,can_read_applications:false,can_manage_applications:false};
    if(el('company-job-board-panel'))el('company-job-board-panel').hidden=true;
    if(el('company-job-listings'))el('company-job-listings').replaceChildren();
    if(el('company-job-applications'))el('company-job-applications').hidden=true;
    if(el('company-job-permissions'))el('company-job-permissions').hidden=true;
    companyJobPermissionGroups=[];companyJobPermissionMembers=[];
    jobBoardStatus('company-job-board-status','');
  }
  async function loadJobBoardOrganization(org,request){
    const panel=el('company-job-board-panel');if(!panel)return;
    const seq=++companyJobBoardRequest;
    panel.hidden=true;
    if(!org||request!==organizationRequest||currentOrg!==org)return;
    void loadJobBoardPermissions(org,request);
    jobBoardStatus('company-job-board-status','Şirket ilan panosu izni doğrulanıyor…');
    try{
      const data=await api('/organization/jobs?organization_id='+encodeURIComponent(org));
      if(seq!==companyJobBoardRequest||request!==organizationRequest||currentOrg!==org)return;
      companyJobBoardCapabilities={
        can_manage_listings:data.can_manage_listings===true,
        can_read_applications:data.can_read_applications===true,
        can_manage_applications:data.can_manage_applications===true
      };
      panel.hidden=false;
      renderCompanyJobListings(data.listings||[],companyJobBoardCapabilities);
      jobBoardStatus('company-job-board-status',companyJobBoardCapabilities.can_manage_listings
        ?'Şirket ilanları yüklendi.'
        :'Başvuruları görüntüleme izniniz var; ilan yönetimi izni bulunmuyor.');
    }catch(error){
      if(seq!==companyJobBoardRequest||request!==organizationRequest||currentOrg!==org)return;
      panel.hidden=true;
      jobBoardStatus('company-job-board-status',jobBoardMessage(error,'Bu şirket için ilan panosu erişimi doğrulanamadı.'));
      el('company-job-listings').replaceChildren();
    }
  }
  function renderCompanyJobListings(items,capabilities=companyJobBoardCapabilities){
    const host=el('company-job-listings');host.replaceChildren();
    const form=el('company-job-listing-form');
    if(form)form.hidden=capabilities.can_manage_listings!==true;
    for(const item of items){
      const card=jobBoardNode('article','da-card da-card-inset');
      card.append(jobBoardNode('h3','',item.title),jobBoardNode('p','da-muted-note',item.summary||''));
      card.append(jobBoardNode('p','da-muted-note','Durum: '+item.status+' · Sürüm: '+item.version+' · '+(item.location||'')));
      const actions=jobBoardNode('div','da-action-row');
      if(capabilities.can_manage_listings===true&&['draft','rejected','closed','published'].includes(item.status)){
        const edit=jobBoardNode('button','da-btn da-btn-sm','Düzenle');edit.type='button';edit.onclick=()=>editCompanyJobListing(item);actions.append(edit);
        if(['draft','rejected','closed'].includes(item.status)){
          const submit=jobBoardNode('button','da-btn da-btn-primary da-btn-sm','İncelemeye gönder');submit.type='button';submit.onclick=()=>void submitCompanyJobListing(item);actions.append(submit);
        }
      }
      if(capabilities.can_manage_listings===true&&item.status==='published'){
        const close=jobBoardNode('button','da-btn da-btn-sm','İlanı kapat');close.type='button';close.onclick=()=>void closeCompanyJobListing(item);actions.append(close);
      }
      if(capabilities.can_read_applications===true&&['published','closed','suspended','removed'].includes(item.status)){
        const applications=jobBoardNode('button','da-btn da-btn-sm','Başvuruları görüntüle');applications.type='button';
        applications.onclick=()=>void loadCompanyJobApplications(item);actions.append(applications);
      }
      card.append(actions);host.append(card);
    }
    if(!items.length)host.append(jobBoardNode('p','da-muted-note','Henüz ilan oluşturulmadı.'));
  }
  function editCompanyJobListing(item){
    const form=el('company-job-listing-form');companyJobBoardEditing=item;
    form.elements.listing_id.value=item.id;form.elements.expected_version.value=String(item.version);
    for(const key of ['title','summary','description','employment_type','workplace_type','location'])form.elements[key].value=item[key]||'';
    el('company-job-listing-save').textContent='İlanı güncelle';
    el('company-job-listing-cancel').hidden=false;
    jobBoardStatus('company-job-board-status','Düzenlenen ilan kaydedildiğinde yayımlanmış ilan tekrar platform incelemesine gönderilir.');
    form.scrollIntoView({block:'nearest'});
  }
  function cancelCompanyJobListingEdit(){
    companyJobBoardEditing=null;
    const form=el('company-job-listing-form');if(form)form.reset();
    if(form){form.elements.listing_id.value='';form.elements.expected_version.value='0';}
    if(el('company-job-listing-save'))el('company-job-listing-save').textContent='Taslak ilan oluştur';
    if(el('company-job-listing-cancel'))el('company-job-listing-cancel').hidden=true;
  }
  async function saveCompanyJobListing(event){
    event.preventDefault();const org=currentOrg,request=organizationRequest;if(!org)return;
    const f=event.currentTarget,editing=companyJobBoardEditing;
    const values=Object.fromEntries(new FormData(f).entries());
    const body=editing
      ?{action:'update_listing',organization_id:org,listing_id:editing.id,expected_version:editing.version,
         title:values.title,summary:values.summary,description:values.description,employment_type:values.employment_type,workplace_type:values.workplace_type,location:values.location}
      :{action:'create_listing',organization_id:org,title:values.title,summary:values.summary,description:values.description,
         employment_type:values.employment_type,workplace_type:values.workplace_type,location:values.location};
    jobBoardStatus('company-job-board-status','İlan kaydediliyor…');
    try{
      const result=await api('/organization/jobs',{method:'POST',body:JSON.stringify(body)});
      if(request!==organizationRequest||org!==currentOrg)return;
      cancelCompanyJobListingEdit();
      jobBoardStatus('company-job-board-status',result.status==='pending_review'
        ?'Yayımlanmış ilandaki değişiklik kaydedildi ve yeniden platform incelemesine alındı.'
        :'İlan taslağı kaydedildi. Yayına girmesi için incelemeye göndermelisiniz.');
      await loadJobBoardOrganization(org,request);
    }catch(error){jobBoardStatus('company-job-board-status',jobBoardMessage(error,'İlan kaydedilemedi.'));}
  }
  async function submitCompanyJobListing(item){
    const org=currentOrg;if(!org)return;
    try{
      await api('/organization/jobs',{method:'POST',body:JSON.stringify({action:'submit_listing',organization_id:org,listing_id:item.id,expected_version:item.version})});
      jobBoardStatus('company-job-board-status','İlan platform inceleme kuyruğuna gönderildi.');
      await loadJobBoardOrganization(org,organizationRequest);
    }catch(error){jobBoardStatus('company-job-board-status',jobBoardMessage(error,'İlan incelemeye gönderilemedi.'));}
  }
  async function closeCompanyJobListing(item){
    const org=currentOrg;if(!org)return;
    try{
      await api('/organization/jobs',{method:'POST',body:JSON.stringify({action:'close_listing',organization_id:org,listing_id:item.id,expected_version:item.version})});
      jobBoardStatus('company-job-board-status','İlan kapatıldı.');
      await loadJobBoardOrganization(org,organizationRequest);
    }catch(error){jobBoardStatus('company-job-board-status',jobBoardMessage(error,'İlan kapatılamadı.'));}
  }
  async function loadCompanyJobApplications(item){
    const section=el('company-job-applications'),host=el('company-job-applications-list');
    const seq=++companyJobApplicationRequest,org=currentOrg,request=organizationRequest;
    if(!org||!request)return;
    section.hidden=false;host.replaceChildren();
    jobBoardStatus('company-job-applications-status','Başvurular yükleniyor…');
    try{
      const data=await api('/organization/jobs?organization_id='+encodeURIComponent(org)+'&view=applications&listing_id='+encodeURIComponent(item.id));
      // Do not paint a previous Organization/listing's applications after a
      // fast workspace switch or a newer applicant-list request.
      if(seq!==companyJobApplicationRequest||org!==currentOrg||request!==organizationRequest)return;
      for(const a of data.applications||[]){
        const card=jobBoardNode('article','da-card da-card-inset');
        card.append(jobBoardNode('h4','',a.candidate_name||'Aday'),jobBoardNode('p','da-muted-note','Başvuru: '+jobBoardDate(a.submitted_at)+' · Durum: '+a.status));
        card.append(jobBoardNode('p','',a.candidate_summary||'Aday özeti belirtilmemiş.'));
        if(a.candidate_phone){
          card.append(jobBoardNode('p','da-muted-note','Cep telefonu: '+a.candidate_phone+' · '+(a.phone_verified?'Numara sahipliği doğrulanmış.':'Numara sahipliği doğrulanmamış.')));
        }
        card.append(jobBoardNode('p','da-muted-note',a.no_prior_experience?'Daha önce iş deneyimi yok.':'İş geçmişi kayıtlı.'));
        for(const work of a.employment_history||[]){
          card.append(jobBoardNode('p','',work.employer_name+' — '+work.position_title+' ('+String(work.start_date||'').slice(0,10)+' / '+String(work.end_date||'devam ediyor').slice(0,10)+')'));
        }
        if(data.can_manage_applications===true){
          const actions=jobBoardNode('div','da-action-row');
          if(a.status==='submitted'){
            for(const status of ['reviewing','accepted','rejected']){
              const btn=jobBoardNode('button','da-btn da-btn-sm',status==='reviewing'?'İncelemede':status==='accepted'?'Kabul et':'Reddet');
              btn.type='button';btn.onclick=()=>void updateCompanyJobApplication(a,status);actions.append(btn);
            }
          }else if(a.status==='reviewing'){
            for(const status of ['accepted','rejected']){
              const btn=jobBoardNode('button','da-btn da-btn-sm',status==='accepted'?'Kabul et':'Reddet');btn.type='button';
              btn.onclick=()=>void updateCompanyJobApplication(a,status);actions.append(btn);
            }
          }
          if(actions.childElementCount)card.append(actions);
        }
        host.append(card);
      }
      if(!data.applications?.length)host.append(jobBoardNode('p','da-muted-note','Bu ilana henüz başvuru yok.'));
      jobBoardStatus('company-job-applications-status','Başvuru listesi güncellendi.');
    }catch(error){
      if(seq!==companyJobApplicationRequest||org!==currentOrg||request!==organizationRequest)return;
      jobBoardStatus('company-job-applications-status',jobBoardMessage(error,'Başvurular yüklenemedi.'));
    }
  }
  async function updateCompanyJobApplication(application,status){
    const org=currentOrg,request=organizationRequest;
    if(!org)return;
    try{
      await api('/organization/jobs',{method:'POST',body:JSON.stringify({
        action:'update_application',organization_id:org,application_id:application.id,
        expected_version:application.version,status
      })});
      if(org!==currentOrg||request!==organizationRequest)return;
      await loadCompanyJobApplications({id:application.listing_id});
      jobBoardStatus('company-job-applications-status','Başvuru durumu güncellendi.');
    }catch(error){
      if(org!==currentOrg||request!==organizationRequest)return;
      jobBoardStatus('company-job-applications-status',jobBoardMessage(error,'Başvuru durumu güncellenemedi.'));
    }
  }

  async function loadPlatformJobBoard(){
    const panel=el('platform-job-board-panel');if(!panel||!currentPersonId||document.hidden||el('workspace').hidden)return;
    const seq=++platformJobBoardRequest,person=currentPersonId;
    panel.hidden=true;
    const host=el('platform-job-board-queue');host.replaceChildren();
    jobBoardStatus('platform-job-board-status','Moderasyon kuyruğu yükleniyor…');
    try{
      const data=await api('/platform/jobs');
      if(seq!==platformJobBoardRequest||person!==currentPersonId||document.hidden||el('workspace').hidden)return;
      panel.hidden=false;
      for(const item of data.listings||[]){
        const card=jobBoardNode('article','da-card da-card-inset');
        card.append(jobBoardNode('h3','',item.title||'İlan'),jobBoardNode('p','da-muted-note',item.organization_name||item.organization_id));
        card.append(jobBoardNode('p','',item.summary||''),jobBoardNode('p','da-muted-note',item.location+' · '+item.employment_type+' · '+item.workplace_type));
        card.append(jobBoardNode('p','da-muted-note','Durum: '+item.status+' · Gönderim: '+jobBoardDate(item.submitted_at)));
        const reason=jobBoardNode('textarea','da-input');reason.maxLength=500;reason.rows=2;reason.placeholder='Reddetme / askıya alma / kaldırma gerekçesi (en az 5 karakter)';
        const actions=jobBoardNode('div','da-action-row');
        const choices=item.status==='pending_review'?['approve','reject']:item.status==='published'?['suspend','remove']:item.status==='suspended'||item.status==='closed'?['remove']:[];
        for(const choice of choices){
          const btn=jobBoardNode('button','da-btn da-btn-sm',choice==='approve'?'Yayımla':choice==='reject'?'Reddet':choice==='suspend'?'Askıya al':'Kaldır');
          btn.type='button';btn.onclick=()=>void moderatePlatformJobListing(item,choice,reason.value);actions.append(btn);
        }
        card.append(reason,actions);host.append(card);
      }
      if(!data.listings?.length)host.append(jobBoardNode('p','da-muted-note','İnceleme bekleyen ilan yok.'));
      jobBoardStatus('platform-job-board-status','Moderasyon kuyruğu güncel.');
    }catch(error){
      if(seq!==platformJobBoardRequest||person!==currentPersonId)return;
      panel.hidden=true;host.replaceChildren();jobBoardStatus('platform-job-board-status',jobBoardMessage(error,'Platform moderasyon kuyruğu yüklenemedi.'));
    }
  }
  async function moderatePlatformJobListing(item,action,reason){
    const note=String(reason||'').trim();
    if(['reject','suspend','remove'].includes(action)&&note.length<5){
      jobBoardStatus('platform-job-board-status','Bu karar için en az 5 karakterlik gerekçe girin.');return;
    }
    try{
      await api('/platform/jobs',{method:'POST',body:JSON.stringify({
        action,listing_id:item.id,expected_version:item.version,reason:note||null
      })});
      jobBoardStatus('platform-job-board-status','Moderasyon kararı kaydedildi.');
      await loadPlatformJobBoard();
    }catch(error){jobBoardStatus('platform-job-board-status',jobBoardMessage(error,'Moderasyon kararı kaydedilemedi.'));}
  }

  jobBoardListen('personal-job-search-form','submit',event=>{event.preventDefault();void searchPersonalJobListings();});
  if(el('personal-job-search-refresh'))el('personal-job-search-refresh').onclick=()=>void searchPersonalJobListings();
  if(el('personal-job-employment-add'))el('personal-job-employment-add').onclick=()=>el('personal-job-employment-rows').append(createJobEmploymentRow());
  jobBoardListen('personal-job-profile-form','submit',savePersonalJobProfile);
  const jobBoardProfileForm=el('personal-job-profile-form');
  const jobBoardNoPriorExperience=jobBoardProfileForm?.elements?.no_prior_experience;
  if(jobBoardNoPriorExperience&&typeof jobBoardNoPriorExperience.addEventListener==='function')jobBoardNoPriorExperience.addEventListener('change',event=>{
    const rows=el('personal-job-employment-rows');
    // Hide draft experience instead of deleting it; the save handler decides
    // whether to submit it based on the selected no-experience flag.
    rows.hidden=event.target.checked;
  });
  if(el('personal-job-apply'))el('personal-job-apply').onclick=()=>personalJobBoardListingId&&void applyPersonalJob(personalJobBoardListingId);
  jobBoardListen('company-job-listing-form','submit',saveCompanyJobListing);
  jobBoardListen('company-job-permission-create','submit',createJobPermissionGroup);
  jobBoardListen('company-job-permission-edit','submit',updateJobPermissionGroup);
  jobBoardListen('company-job-permission-member','submit',changeJobPermissionMembership);
  if(el('company-job-listing-refresh'))el('company-job-listing-refresh').onclick=()=>currentOrg&&void loadJobBoardOrganization(currentOrg,organizationRequest);
  if(el('company-job-listing-cancel'))el('company-job-listing-cancel').onclick=cancelCompanyJobListingEdit;
  if(el('platform-job-board-refresh'))el('platform-job-board-refresh').onclick=()=>void loadPlatformJobBoard();
`;
