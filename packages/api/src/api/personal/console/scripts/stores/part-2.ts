// Kişisel konsol istemci betiği alt modülü: stores/part-2.ts
export const scriptStoresPart2: string = `            if(seq!==renameReviewRequest||epoch!==viewEpoch||document.hidden)return;
            if(answer.status!=='rejected'||answer.request_id!==entry.request_id||
               answer.seller_id!==entry.seller_id){
              const err=Error('Ret yanıtı doğrulanamadı');err.uncertain=true;throw err;
            }
            message.textContent='Talep reddedildi; mevcut mağaza adı ve bağlantısı değişmedi.';
            void refreshStoreRenameReviews(true);
          }catch(error){
            if(seq!==renameReviewRequest||epoch!==viewEpoch||document.hidden)return;
            message.textContent=error.uncertain?
              'Ret sonucu belirsiz; işlemi tekrarlamayın, listeyi yenileyin.':
              error.httpStatus===409?
                'Talep başka işlemle sonuçlandı; güncel listeyi okuyun.':
                'Ret işlemi doğrulanamadı: '+error.message;
            // After an uncertain outcome or security failure no retry
            // from stale UI; only a fresh staff-authorized read re-enables.
          }
        };
        const approve=document.createElement('button');
        approve.type='button';approve.textContent='Yeni ad ve bağlantıyı onayla';
        approve.setAttribute('aria-label',entry.organization_name+
          ' mağazasının ad ve bağlantı değişikliğini onayla');
        approve.onclick=async()=>{
          if(!confirm(entry.seller_status==='suspended'?
            'Yalnız ad ve bağlantı değişecek. Mağaza askıda kalacak; ayrı yeniden açma kararı gerekir. Eski bağlantı yönlendirilmez. Onaylıyor musunuz?':
            'Bu onay mağazanın adını ve URL bağlantısını birlikte değiştirir. Eski bağlantı yeni adrese yönlendirilmez. Onaylıyor musunuz?'))return;
          approve.disabled=true;reject.disabled=true;
          message.textContent='Mağaza adı ve bağlantısı onaylanıyor…';
          try{
            const answer=await api('/platform/store-renames',{
              method:'POST',body:JSON.stringify({action:'approve',
                request_id:entry.request_id,seller_id:entry.seller_id})
            });
            if(seq!==renameReviewRequest||epoch!==viewEpoch||document.hidden)return;
            if(answer.status!=='approved'||answer.request_id!==entry.request_id||
               answer.seller_id!==entry.seller_id){
              const err=Error('Onay yanıtı doğrulanamadı');err.uncertain=true;throw err;
            }
            message.textContent=entry.seller_status==='suspended'?
              'Yeni ad ve bağlantı onaylandı. Mağaza hâlâ askıda; ayrıca yeniden açma kararı gerekir.':
              'Mağazanın yeni adı ve bağlantısı etkinleşti. Eski bağlantıya yönlendirme yok.';
            void refreshStoreRenameReviews(true);
          }catch(error){
            if(seq!==renameReviewRequest||epoch!==viewEpoch||document.hidden)return;
            message.textContent=error.httpStatus===409?
              'Talep veya yeni ad artık uygun değil; güncel listeyi kontrol edin.':
              'Onay sonucu belirsiz; aynı işlemi tekrarlamayın. Yetkili listeden doğrulayın.';
            // Never re-enable a stale approval after an uncertain native write.
          }
        };
        line.append(summary,reason,reject,approve);list.append(line);
      }
    }catch(error){
      if(seq!==renameReviewRequest||epoch!==viewEpoch)return;
      clearStoreRenameReviews();
      if(![401,403].includes(error.httpStatus)){
        // Private rows stay erased; a fresh GET rechecks current Staff access.
        el('store-rename-review-panel').hidden=false;
        el('store-rename-review-status').textContent=
          'İsim değişikliği başvuruları şu anda doğrulanamıyor. Yeniden deneyin.';
      }
    }
  }
  if(el('store-rename-review-refresh'))el('store-rename-review-refresh').onclick=()=>{
    renameReviewPage=0;void refreshStoreRenameReviews();
  };
  if(el('store-rename-review-older'))el('store-rename-review-older').onclick=()=>{
    if(renameReviewPage<1000){renameReviewPage++;void refreshStoreRenameReviews()}
  };
  if(el('store-rename-review-newer'))el('store-rename-review-newer').onclick=()=>{
    renameReviewPage=0;void refreshStoreRenameReviews();
  };
  async function storeApplications(org,request,role,keepOutcome=false){
    if(request!==organizationRequest||currentOrg!==org||document.hidden)return;
    // Keep the verified Organization role separate from the transient form
    // visibility, which a platform-wide pause can legitimately hide.
    if(!['owner','member'].includes(role))return;
    // The Organization role came from the current verified membership GET.
    // Keep it for a read-only retry even when this first GET is 503/malformed.
    // Each retry rechecks live server permission; 401/403 still fail closed.
    applicationRole=role;
    const sequence=++applicationRequest;
    const panel=el('store-application-panel'),list=el('store-application-list'),message=el('store-application-status');
    panel.hidden=false;
    el('store-application-form').hidden=true;
    el('store-draft-form').hidden=true;
    list.replaceChildren();if(!keepOutcome)message.textContent='Başvurular kontrol ediliyor…';
    try{
      const result=await api('/organization/store-applications?organization_id='+encodeURIComponent(org));
      if(request!==organizationRequest||sequence!==applicationRequest||currentOrg!==org||document.hidden)return;
      if(typeof result.store_application_enabled!=='boolean'||
         !Array.isArray(result.drafts)||result.drafts.length>30||
         typeof result.has_more_drafts!=='boolean'||
         result.drafts.some(d=>!/^dasdraft_[a-f0-9]{32}$/.test(d?.id)||
           typeof d.name!=='string'||typeof d.email!=='string'||
           typeof d.currency_code!=='string'||!Number.isSafeInteger(d.version)||d.version<1)||
         result.draft_role!==role||
         !Array.isArray(result.applications)||result.applications.length>30||
        result.applications.some(a=>!/^daapp_[a-f0-9]{32}$/.test(a?.id)||!['reserved','creating','created'].includes(a?.status)||
          !(a.seller_id===null||a.seller_id===undefined||typeof a.seller_id==='string')||
          !['pending_approval','open','suspended','terminated','unknown'].includes(a?.seller_status)||
          !(a.rejection_reason===null||typeof a.rejection_reason==='string'&&a.rejection_reason.length<=500)))
        throw new Error('Başvuru yanıtı doğrulanamadı');
      // A Member receives only unfinished drafts, never official applications.
      if(role==='member'&&result.applications.length!==0)throw new Error('Başvuru kapsamı geçersiz');
      for(const a of result.applications){
        const line=document.createElement('p');
        const resultLabel=a.status!=='created'?'Başvuru işlem sonucu kontrol edilmeli':
          a.seller_status==='pending_approval'?'Mağaza başvurusu onay bekliyor':
          a.seller_status==='open'?'Mağaza onaylandı':
          a.seller_status==='suspended'?'Mağaza askıya alındı':
          a.seller_status==='terminated'?'Mağaza başvurusu reddedildi':
          'Başvurunun güncel mağaza sonucu doğrulanamadı';
        line.textContent=resultLabel+' — '+a.id+
          (a.seller_id?' — '+a.seller_id:'')+
          (a.seller_status==='terminated'&&a.rejection_reason?
            ' — Ret gerekçesi: '+a.rejection_reason:'');
        list.append(line);
      }
      if(['owner','member'].includes(role)){
        for(const d of result.drafts){
          const line=document.createElement('p'),edit=document.createElement('button');
          line.textContent='Kaydedilmiş mağaza taslağı (gönderilmedi) — '+d.name+' — v'+d.version+' ';
          edit.type='button';edit.textContent='Taslağı düzenle';
          edit.onclick=()=>{
            if(currentOrg!==org||organizationRequest!==request||document.hidden)return;
            const form=el('store-draft-form');
            form.elements.namedItem('name').value=d.name;
            form.elements.namedItem('email').value=d.email;
            form.elements.namedItem('currency_code').value=d.currency_code;
            storeDraftKey=d.id;storeDraftVersion=d.version;storeDraftEditEpoch++;
            form.querySelector('button[type=submit]').disabled=false;
            message.textContent='Taslak düzenleniyor; değişiklikler henüz kaydedilmedi.';
          };
          line.append(edit);
          if(role==='owner'&&result.store_application_enabled){
            const send=document.createElement('button');
            send.type='button';send.textContent='Bu taslağı resmî başvuruya gönder';
            send.onclick=async()=>{
              if(send.disabled||currentOrg!==org||organizationRequest!==request||
                 sequence!==applicationRequest||document.hidden)return;
              send.disabled=true;
              const appId='daapp_'+crypto.randomUUID().replace(/-/g,'');
              try{
                const outcome=await api('/organization/store-applications',{method:'POST',body:JSON.stringify({
                  action:'submit_draft',organization_id:org,draft_id:d.id,
                  expected_version:d.version,application_id:appId
                })});
                if(currentOrg!==org||organizationRequest!==request||
                   sequence!==applicationRequest)return;
                if(outcome.application_id!==appId||outcome.draft_id!==d.id||
                   outcome.status!=='pending_approval'){
                  const err=new Error('Başvurunun sonucu belirsiz; kayıtları yenileyin.');
                  err.uncertain=true;throw err;
                }
                message.textContent='Taslak başvuruya gönderildi. Mağaza platform onayını bekliyor.';
                void storeApplications(org,request,'owner',true);
              }catch(err){
                if(currentOrg!==org||organizationRequest!==request||
                   sequence!==applicationRequest)return;
                if(err.httpStatus===409){
                  message.textContent='Taslak başka işlemle değişti veya gönderildi. Güncel kayıtları yenileyin.';
                  void storeApplications(org,request,'owner',true);
                  return;
                }
                message.textContent=err.uncertain?
                  'Başvuru sonucu belirsiz. Tekrar göndermeyin; kayıtları yenileyin.':
                  err.httpStatus===403?
                    'Gönderim reddedildi. Korunan Owner ve güncel MFA ile yeniden giriş gerekli.':
                    'Başvuru gönderilemedi: '+err.message;
                if(!err.uncertain)send.disabled=false;
              }
            };
            line.append(send);
          }
          list.append(line);
        }
        if(result.has_more_drafts){
          const warning=document.createElement('p');
          warning.textContent='Daha eski taslaklar da bulunuyor; bu görünüm son 30 kaydı listeler.';
          list.append(warning);
        }
      }
      el('store-draft-form').hidden=false;
      el('store-application-form').hidden=
        role!=='owner'||!result.store_application_enabled;
      if(!result.store_application_enabled){
        const paused='Platform tarafından yeni mağaza başvuruları durduruldu. Önceki başvurular korunuyor; mevcut faal mağazalar etkilenmez.';
        // A draft can still be saved during a platform pause. Preserve its
        // confirmed outcome instead of immediately overwriting it with the
        // separate submission-disabled warning on the list refresh.
        message.textContent=keepOutcome&&message.textContent?
          message.textContent+' '+paused:paused;
      }else if(!keepOutcome){
        message.textContent=result.applications.length?
          'Başvurular güncellendi; mağaza onayı ayrı yürütülür.':
          'Henüz mağaza başvurusu bulunmuyor.';
      }
    }catch(e){
      if(request!==organizationRequest||sequence!==applicationRequest||currentOrg!==org)return;
      list.replaceChildren();
      if(e.httpStatus===401){concealPrivateView();el('login').hidden=false;return}
      if(e.httpStatus===403){
        panel.hidden=true;el('store-draft-form').hidden=true;
        el('store-application-form').hidden=true;
        applicationRole='';storeDraftKey='';storeDraftVersion=0;storeDraftEditEpoch++;
        const form=el('store-draft-form');form.reset();
        status('Bu şirketin mağaza taslaklarına erişim izniniz yok.');
        return;
      }
      message.textContent=keepOutcome?message.textContent+' Başvuru listesi şu anda yenilenemedi.':'Başvurular güvenli biçimde okunamadı.';
    }
  }
  let applicationRequest=0,applicationKey='',applicationRole='';
  let storeDraftKey='',storeDraftVersion=0,storeDraftEditEpoch=0;
  if(el('store-applications-refresh'))el('store-applications-refresh').onclick=()=>{
    if(currentOrg&&['owner','member'].includes(applicationRole))
      void storeApplications(currentOrg,organizationRequest,applicationRole);
  };
  if(el('store-draft-new'))el('store-draft-new').onclick=()=>{
    const form=el('store-draft-form');
    if(form.hidden||!currentOrg||document.hidden)return;
    storeDraftKey='';storeDraftVersion=0;storeDraftEditEpoch++;form.reset();
    form.querySelector('button[type=submit]').disabled=false;
    el('store-application-status').textContent='Yeni bir mağaza taslağı hazırlanıyor.';
  };
  if(el('store-draft-form'))el('store-draft-form').onsubmit=async event=>{
    event.preventDefault();
    const org=currentOrg,request=organizationRequest,form=event.currentTarget;
    if(!org||document.hidden||form.hidden||!['owner','member'].includes(applicationRole))return;
    const submit=form.querySelector('button[type=submit]');submit.disabled=true;
    if(!storeDraftKey)storeDraftKey='dasdraft_'+crypto.randomUUID().replace(/-/g,'');
    const key=storeDraftKey,version=storeDraftVersion,editEpoch=storeDraftEditEpoch,fields=new FormData(form);
    try{
      const result=await api('/organization/store-applications',{method:'POST',body:JSON.stringify({
        action:'save_draft',organization_id:org,draft_id:key,expected_version:version,
        name:String(fields.get('name')||'').trim(),email:String(fields.get('email')||'').trim(),
        currency_code:String(fields.get('currency_code')||'').toLowerCase()
      })});
      if(request!==organizationRequest||currentOrg!==org||
         storeDraftKey!==key||storeDraftEditEpoch!==editEpoch)return;
      if(result.draft_id!==key||result.status!=='draft'||result.version!==version+1){
        const e=new Error('Taslak kaydı doğrulanamadı; önce kayıtları yenileyin.');
        e.uncertain=true;throw e;
      }
      storeDraftVersion=result.version;submit.disabled=false;
      el('store-application-status').textContent='Taslak kaydedildi. Henüz başvuru gönderilmedi veya mağaza oluşturulmadı.';
      void storeApplications(org,request,applicationRole,true);
    }catch(e){
      if(request!==organizationRequest||currentOrg!==org||
         storeDraftKey!==key||storeDraftEditEpoch!==editEpoch)return;
      if(e.httpStatus===403){
        el('store-application-panel').hidden=true;
        el('store-draft-form').hidden=true;
        el('store-application-list').replaceChildren();
        form.reset();storeDraftKey='';storeDraftVersion=0;storeDraftEditEpoch++;
        applicationRole='';status('Taslak izniniz iptal edildi veya erişiminiz sona erdi.');
        return;
      }
      el('store-application-status').textContent=e.uncertain?
        'Taslak sonucu belirsiz; tekrar kaydetmeden önce kayıtları yenileyin.':
        'Taslak kaydedilemedi: '+e.message;
      if(!e.uncertain)submit.disabled=false;
    }
  };
  if(el('store-application-form'))el('store-application-form').onsubmit=async event=>{
    event.preventDefault();
    const org=currentOrg,request=organizationRequest,form=event.currentTarget;
    if(!org||document.hidden)return;
    const button=form.querySelector('button');button.disabled=true;
    if(!applicationKey)applicationKey='daapp_'+crypto.randomUUID().replace(/-/g,'');
    const v=new FormData(form);
    try{
      const data=await api('/organization/store-applications',{method:'POST',body:JSON.stringify({
        organization_id:org,application_id:applicationKey,
        name:String(v.get('name')||'').trim(),email:String(v.get('email')||''),
        currency_code:String(v.get('currency_code')||'').toLowerCase()
      })});
      if(request!==organizationRequest||currentOrg!==org)return;
      if(data.application_id!==applicationKey||data.status!=='pending_approval')
        throw new Error('Başvuru sonucu doğrulanamadı');
      applicationKey='';form.reset();button.disabled=false;
      el('store-application-status').textContent='Başvuru kaydedildi. Mağazanın açılması platform yöneticisinin onayını bekliyor.';
      // Refresh the list without replacing the confirmed submission outcome.
      void storeApplications(org,request,'owner',true);
    }catch(e){
      if(request!==organizationRequest||currentOrg!==org)return;
      el('store-application-status').textContent=e.uncertain?
        'Sonuç belirsiz; yeni başvuru göndermeyin. Başvuru listesinden durumu kontrol edin.':
        'Başvuru reddedildi: '+e.message;
      if(!e.uncertain){applicationKey='';button.disabled=false}
    }
  };

  let storeDraftPermissionRequest=0,storeDraftCursor='',storeDraftNextCursor=null;
  const storeDraftCursorHistory=[];
  let storeDraftGrantable=new Set(),storeDraftRevocable=new Set();
  let storeDraftPermissionsVerified=false,storeDraftWritePending=false,storeDraftWriteUncertain=false;
  function updateStoreDraftActionButtons(){
    const form=el('store-draft-grants-form');
    const select=form?.elements?.namedItem?.('membership_id');
    const value=select?.selectedOptions?.[0]?.disabled?null:select?.value;
    const permitted=!!value&&storeDraftPermissionsVerified&&
      !storeDraftWritePending&&!storeDraftWriteUncertain&&!document.hidden&&
      !el('workspace').hidden&&!el('store-draft-grants-panel').hidden;
    form.querySelector('button[value=grant]').disabled=
      !permitted||!storeDraftGrantable.has(value);
    form.querySelector('button[value=revoke]').disabled=
      !permitted||!storeDraftRevocable.has(value);
  }
  function clearStoreDraftPermissions(){
    storeDraftPermissionRequest++;
    storeDraftGrantable.clear();storeDraftRevocable.clear();
    storeDraftPermissionsVerified=false;storeDraftWritePending=false;
    storeDraftWriteUncertain=false;
    storeDraftCursor='';storeDraftNextCursor=null;storeDraftCursorHistory.length=0;
    el('store-draft-grants-older').hidden=true;el('store-draft-grants-newer').hidden=true;
    el('store-draft-grants-panel').hidden=true;
    el('store-draft-grants-status').textContent='';
    el('store-draft-grants-list').replaceChildren();
    const form=el('store-draft-grants-form');
    // Preserve private concealment in both actual browsers and the existing
    // reduced DOM regression harness (which need not implement forms API).
    if(form && form.elements && typeof form.elements.namedItem==='function'){
      const select=form.elements.namedItem('membership_id');
      if(select && typeof select.replaceChildren==='function')select.replaceChildren();
    }
    if(form && typeof form.querySelectorAll==='function')
      for(const button of form.querySelectorAll('button'))button.disabled=true;
  }
  async function storeDraftPermissions(org,request,keepOutcome=false){
    if(request!==organizationRequest||currentOrg!==org||document.hidden||
       el('workspace').hidden)return;
    const seq=++storeDraftPermissionRequest;
    storeDraftPermissionsVerified=false;
    const panel=el('store-draft-grants-panel'),form=el('store-draft-grants-form');
    const list=el('store-draft-grants-list'),message=el('store-draft-grants-status');
    panel.hidden=true;
    if(!keepOutcome)message.textContent='Çalışan taslak izinleri kontrol ediliyor…';
    try{
      const data=await api('/organization/store-draft-permissions?organization_id='+encodeURIComponent(org)+
        (storeDraftCursor?'&after='+encodeURIComponent(storeDraftCursor):''));
      if(seq!==storeDraftPermissionRequest||request!==organizationRequest||
         currentOrg!==org||document.hidden)return;
      if(!Array.isArray(data.members)||!Array.isArray(data.grants)||
         data.members.length>30||data.grants.length>30||
         typeof data.has_more!=='boolean'||
         !(data.next_cursor===null||
           (typeof data.next_cursor==='string'&&
             /^[A-Za-z0-9_-]{1,128}$/.test(data.next_cursor)))||
         data.has_more!==(data.next_cursor!==null)||
         (data.has_more&&data.next_cursor!==data.members.at(-1)?.membership_id)||
         data.members.some(m=>typeof m.label_unique_in_organization!=='boolean'||
           typeof m.other_active_grant_same_label!=='boolean'||
           !(m.mobile_phone===null||
             (typeof m.mobile_phone==='string'&&/^[+]?[0-9]{6,20}$/.test(m.mobile_phone)))||
           !(m.member_name===null||
           (typeof m.member_name==='string'&&m.member_name.trim().length>0&&m.member_name.length<=160))||
           !(m.invitation_email===null||
             (typeof m.invitation_email==='string'&&
              m.invitation_email.includes('@')&&m.invitation_email.length<=254))||
           typeof m.person_id!=='string'||
           !/^daprs_[A-Za-z0-9_-]+$/.test(m.person_id)||
           typeof m.membership_id!=='string'||
           !/^[A-Za-z0-9_-]{1,128}$/.test(m.membership_id))||
         data.grants.some(g=>typeof g.id!=='string'||
           !/^dasdpg_[A-Za-z0-9_-]+$/.test(g.id)||
           typeof g.person_id!=='string'||!/^daprs_[A-Za-z0-9_-]+$/.test(g.person_id)||
           typeof g.membership_id!=='string'||
           !/^[A-Za-z0-9_-]{1,128}$/.test(g.membership_id))||
         new Set(data.members.map(m=>m.membership_id)).size!==data.members.length||
         new Set(data.members.map(m=>m.person_id)).size!==data.members.length||
         new Set(data.grants.map(g=>g.person_id)).size!==data.grants.length||
         data.grants.some(g=>!data.members.some(m=>
           m.person_id===g.person_id&&m.membership_id===g.membership_id)))
        throw new Error('İzin bilgileri doğrulanamadı');
      const select=form.elements.namedItem('membership_id'),previous=select.value;
      select.replaceChildren();list.replaceChildren();
      storeDraftGrantable.clear();storeDraftRevocable.clear();
      // Display only authorized, human-readable Organization identities.
      // Ambiguous or absent labels must never cause a misdirected grant.
      const labelFor=m=>[m.member_name,m.invitation_email,
         m.mobile_phone?'Cep: '+m.mobile_phone:null].filter(Boolean).join(' — ');
      const labelCounts=new Map();
      for(const m of data.members){
        const label=labelFor(m);if(label)labelCounts.set(label,(labelCounts.get(label)||0)+1);
      }
      for(const m of data.members){
        const label=labelFor(m);
        const identifiable=!!label&&(!!m.mobile_phone||!!m.invitation_email)&&
          m.label_unique_in_organization===true&&
          labelCounts.get(label)===1;
        const granted=data.grants.some(g=>g.person_id===m.person_id&&
          g.membership_id===m.membership_id);
        if(identifiable)storeDraftGrantable.add(m.membership_id);
        // A single currently granted Person may be safely revoked after
        // a late ungranted namesake joins. Two indistinguishable ACTIVE
        // recipients, even on different pages, must never be individually
        // revocable: the Owner cannot tell whose private access would end.
        const revocable=granted&&m.other_active_grant_same_label===false;
        if(revocable)storeDraftRevocable.add(m.membership_id);
        const option=document.createElement('option');
        option.value=m.membership_id;
        option.disabled=!(identifiable||revocable);
        option.textContent=identifiable?label:granted&&
          m.other_active_grant_same_label?
          (label||'Adı doğrulanamayan çalışan')+
          ' — aynı kimlikle birden fazla etkin izin; tek tek iptal edilemez':
          granted?(label||'Adı doğrulanamayan çalışan')+
          ' — kimlik belirsiz; yalnız mevcut izni kaldırabilirsiniz':
          'Çalışanın kimliği ayırt edilemiyor; yeni izin verilemez';
        select.append(option);
        const line=document.createElement('p');
        line.textContent=option.textContent+' — taslak: '+(granted?'Yetkili':'Yetkisiz')+
          ' (kişisel izin; resmî gönderim yalnız Owner)';
        list.append(line);
      }
      const selected=Array.from(select.options).find(o=>o.value===previous&&!o.disabled);
      if(selected)select.value=previous;
      else select.selectedIndex=Array.from(select.options).findIndex(o=>!o.disabled);
      // A choice may revoke a verified active grant while being ineligible
      // for a new grant. Selection changes recompute each action separately.
      select.onchange=updateStoreDraftActionButtons;
      storeDraftNextCursor=data.next_cursor;
      el('store-draft-grants-older').hidden=!data.has_more;
      el('store-draft-grants-newer').hidden=storeDraftCursorHistory.length===0;
      panel.hidden=false;
      storeDraftPermissionsVerified=true;
      storeDraftWritePending=false;storeDraftWriteUncertain=false;
      updateStoreDraftActionButtons();
      if(!keepOutcome)message.textContent=data.members.length?
        'Üyelerin güncel kişisel taslak izinleri gösteriliyor.':
        'Şirkette yetki verilebilecek etkin üye bulunmuyor.';
    }catch(e){
      if(seq!==storeDraftPermissionRequest||request!==organizationRequest||currentOrg!==org)return;
      clearStoreDraftPermissions();
      message.textContent='Çalışan taslak izinleri güvenle okunamadı.';
    }
  }
  if(el('store-draft-grants-refresh'))el('store-draft-grants-refresh').onclick=()=>{
    if(currentOrg)void storeDraftPermissions(currentOrg,organizationRequest);
  };
  if(el('store-draft-grants-older'))el('store-draft-grants-older').onclick=()=>{
    if(!currentOrg||!storeDraftNextCursor||document.hidden)return;
    storeDraftCursorHistory.push(storeDraftCursor);
    storeDraftCursor=storeDraftNextCursor;storeDraftNextCursor=null;
    void storeDraftPermissions(currentOrg,organizationRequest);
  };
  if(el('store-draft-grants-newer'))el('store-draft-grants-newer').onclick=()=>{
    if(!currentOrg||!storeDraftCursorHistory.length||document.hidden)return;
    storeDraftCursor=storeDraftCursorHistory.pop();
    storeDraftNextCursor=null;
    void storeDraftPermissions(currentOrg,organizationRequest);
  };
  if(el('store-draft-grants-form'))el('store-draft-grants-form').onsubmit=async event=>{
    event.preventDefault();
    if(document.hidden||el('workspace').hidden)return;
    const org=currentOrg,request=organizationRequest,form=event.currentTarget;
    const action=event.submitter?.value;
    if(!org||!['grant','revoke'].includes(action)||
       storeDraftWritePending||storeDraftWriteUncertain||!storeDraftPermissionsVerified)return;
    const chosen=form.elements.namedItem('membership_id');
    const membership_id=chosen.value;
    const allowed=chosen.selectedIndex>=0&&!chosen.selectedOptions[0]?.disabled&&
      (action==='grant'?storeDraftGrantable:storeDraftRevocable).has(membership_id);
    if(!allowed){
      el('store-draft-grants-status').textContent=
        'Yeni izin için çalışan ayırt edilebilir olmalı; mevcut izin yalnız kayıtlı üyelikten kaldırılabilir.';
      updateStoreDraftActionButtons();
      return;
    }
    storeDraftWritePending=true;
    updateStoreDraftActionButtons();
    try{
      const result=await api('/organization/store-draft-permissions',{method:'POST',
        body:JSON.stringify({action,organization_id:org,membership_id})});
      if(request!==organizationRequest||currentOrg!==org||document.hidden)return;
      if(result.status!==(action==='grant'?'active':'revoked')||
         !(result.grant_id===null||
           (typeof result.grant_id==='string'&&/^dasdpg_[A-Za-z0-9_-]+$/.test(result.grant_id)))){`;
