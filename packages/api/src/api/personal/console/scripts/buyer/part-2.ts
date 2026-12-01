// Kişisel konsol istemci betiği alt modülü: buyer/part-2.ts
export const scriptBuyerPart2: string = `    el('buyer-grants-panel').hidden=true;
    if(!keepOutcome)statusEl.textContent='Satın alma yetkileri denetleniyor…';
    try{
      const data=await api('/organization/buyer-permissions?organization_id='+encodeURIComponent(org));
      if(seq!==buyerPermissionRequest||request!==organizationRequest||
         currentOrg!==org||document.hidden)return;
      const members=currentMemberships.slice();
      if(!Array.isArray(data.grants)||data.grants.length>100||members.length>100||
         data.grants.some(g=>typeof g.id!=='string'||
           !/^dabpg_[A-Za-z0-9_-]+$/.test(g.id)||
           typeof g.person_id!=='string'||!/^daprs_[A-Za-z0-9_-]+$/.test(g.person_id)))
        throw new Error('İzin listesi doğrulanamadı');
      const active=members.filter(m=>m.status==='active'&&
        typeof m.id==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(m.id)&&
        typeof m.person_id==='string'&&/^daprs_[A-Za-z0-9_-]+$/.test(m.person_id));
      if(new Set(active.map(m=>m.id)).size!==active.length||
         new Set(data.grants.map(g=>g.person_id)).size!==data.grants.length)
        throw new Error('Üyelik/izin bilgisi tutarsız');
      const select=form.elements.namedItem('membership_id');
      const previous=select.value;
      select.replaceChildren();
      for(const member of active){
        const option=document.createElement('option');option.value=member.id;
        option.textContent=member.person_id+' — '+member.role;
        select.append(option);
      }
      if(active.some(m=>m.id===previous))select.value=previous;
      root.replaceChildren();
      for(const g of data.grants){
        const line=document.createElement('p');
        line.textContent=g.person_id+' — buyer.purchase';
        root.append(line);
      }
      for(const button of form.querySelectorAll('button'))button.disabled=!active.length;
      el('buyer-grants-panel').hidden=false;
      if(!keepOutcome)statusEl.textContent=data.grants.length?
        'Açık satın alma izinleri gösteriliyor.':'Açık satın alma izni bulunmuyor.';
    }catch(e){
      if(seq!==buyerPermissionRequest||request!==organizationRequest||
         currentOrg!==org)return;
      root.replaceChildren();el('buyer-grants-panel').hidden=true;
      statusEl.textContent='Satın alma izinleri doğrulanamadı. Yeniden deneyin.';
    }
  }
  el('buyer-grants-refresh').onclick=()=>{
    if(currentOrg)void buyerPermissions(currentOrg,organizationRequest);
  };
  el('buyer-grants-form').onsubmit=async event=>{
    event.preventDefault();
    if(document.hidden||el('workspace').hidden)return;
    const request=organizationRequest,org=currentOrg,form=event.currentTarget;
    const action=event.submitter?.value;
    if(!org||!['grant','revoke'].includes(action))return;
    const buttons=Array.from(form.querySelectorAll('button'));
    for(const b of buttons)b.disabled=true;
    const membership_id=form.elements.namedItem('membership_id').value;
    try{
      const result=await api('/organization/buyer-permissions',{method:'POST',
        body:JSON.stringify({action,organization_id:org,membership_id})});
      if(request!==organizationRequest||currentOrg!==org||document.hidden)return;
      if(result.status!==(action==='grant'?'active':'revoked'))
        throw new Error('Yetki sonucu doğrulanamadı');
      el('buyer-grants-status').textContent=action==='grant'?
        'Satın alma izni kaydedildi.':'Satın alma izni iptal edildi.';
      void buyerPermissions(org,request,true);
      void buyerContext(org,request);
    }catch(e){
      if(request!==organizationRequest||currentOrg!==org)return;
      el('buyer-grants-status').textContent=e.uncertain?
        'Sonuç belirsiz. İşlemi tekrarlamadan önce izinleri yenileyin.':
        'Satın alma izni işlemi reddedildi: '+e.message;
      if(!e.uncertain)for(const b of buttons)b.disabled=false;
    }
  };

  let productPermissionRequest=0,currentMemberships=[];
  async function productPermissions(org,request,keepOutcome=false){
    if(request!==organizationRequest||currentOrg!==org||document.hidden||el('workspace').hidden)return;
    const seq=++productPermissionRequest,statusEl=el('product-grants-status');
    const form=el('product-grants-form'),grantList=el('product-grants-list');
    el('product-grants-panel').hidden=true;
    if(!keepOutcome)statusEl.textContent='İzinler doğrulanıyor…';
    try{
      // The selected Organization already loaded these member records; do not
      // cause a second membership GET that can race role-change refreshes.
      const members={memberships:currentMemberships.slice()};
      const [stores,grants]=await Promise.all([
        api('/organization/stores?organization='+encodeURIComponent(org)),
        api('/organization/store-product-permissions?organization_id='+encodeURIComponent(org))
      ]);
      if(seq!==productPermissionRequest||request!==organizationRequest||currentOrg!==org||document.hidden)return;
      if(stores.organization_id!==org||!Array.isArray(stores.stores)||
         !Array.isArray(members.memberships)||!Array.isArray(grants.grants)||
         grants.grants.length>100||members.memberships.length>100||
         stores.stores.length>50)throw new Error('İzin kapsamı doğrulanamadı');
      const allowedStores=stores.stores.filter(s=>typeof s?.id==='string'&&
        /^sel_[A-Za-z0-9_-]+$/.test(s.id)&&typeof s.name==='string');
      const active=members.memberships.filter(m=>m.status==='active'&&
        m.role==='member'&&m.protected_owner===false&&
        typeof m.id==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(m.id)&&
        typeof m.person_id==='string'&&/^daprs_[A-Za-z0-9_-]+$/.test(m.person_id));
      if(allowedStores.length!==stores.stores.length||
         new Set(allowedStores.map(s=>s.id)).size!==allowedStores.length||
         new Set(active.map(m=>m.id)).size!==active.length||
         grants.grants.some(g=>typeof g.id!=='string'||
           !/^daspg_[A-Za-z0-9_-]+$/.test(g.id)||
           !allowedStores.some(s=>s.id===g.seller_id)||
           typeof g.person_id!=='string'||
           !/^daprs_[A-Za-z0-9_-]+$/.test(g.person_id)))
        throw new Error('İzin listesi doğrulanamadı');
      const storeSelect=form.elements.namedItem('seller_id');
      const memberSelect=form.elements.namedItem('membership_id');
      const previousStore=storeSelect.value,previousMember=memberSelect.value;
      storeSelect.replaceChildren();memberSelect.replaceChildren();
      for(const store of allowedStores){
        const option=document.createElement('option');option.value=store.id;
        option.textContent=store.name;storeSelect.append(option);
      }
      for(const member of active){
        const option=document.createElement('option');option.value=member.id;
        option.textContent=member.person_id+' — '+member.role;memberSelect.append(option);
      }
      if(allowedStores.some(s=>s.id===previousStore))storeSelect.value=previousStore;
      if(active.some(m=>m.id===previousMember))memberSelect.value=previousMember;
      // Only the persisted personal grant state is shown; no group or
      // native Mercur entitlement is inferred from this single choice.
      const showPersonalChoice=()=>{
        const member=active.find(m=>m.id===memberSelect.value);
        const store=allowedStores.find(s=>s.id===storeSelect.value);
        const label=el('product-grants-effective');
        if(!member||!store){label.textContent='Seçilebilir aktif çalışan veya onaylı mağaza yok.';return;}
        const granted=grants.grants.some(g=>g.person_id===member.person_id&&g.seller_id===store.id);
        label.textContent=granted?
          'Seçilen mağazada açık kişisel seçim: Yetkili. Ayrıca doğrulanmış Mercur üyeliği gerekir.':
          'Seçilen mağazada açık kişisel izin yok: Yetkisiz. Grup Yetkisi henüz kullanılmıyor.';
      };
      storeSelect.onchange=showPersonalChoice;
      memberSelect.onchange=showPersonalChoice;
      showPersonalChoice();
      grantList.replaceChildren();
      for(const grant of grants.grants){
        const line=document.createElement('p');
        line.textContent=grant.person_id+' — '+grant.seller_id+' — products.edit';
        const member=active.find(m=>m.person_id===grant.person_id&&m.role==='member');
        if(member){
          const connect=document.createElement('button');
          connect.type='button';connect.className='store-member-connect';
          connect.textContent='Mağaza çalışanı bağlantısını tamamla';
          connect.onclick=async()=>{
            if(document.hidden||el('workspace').hidden||
               request!==organizationRequest||currentOrg!==org)return;
            connect.disabled=true;
            statusEl.textContent='Mağaza çalışanı bağlantısı kontrol ediliyor…';
            try{
              const result=await api('/organization/store-member-connections',{method:'POST',
                body:JSON.stringify({organization_id:org,seller_id:grant.seller_id,
                  membership_id:member.id})});
              if(seq!==productPermissionRequest||request!==organizationRequest||
                 currentOrg!==org||document.hidden)return;
              if(result.status!=='connected')throw Error('Bağlantı doğrulanamadı');
              statusEl.textContent='Mağaza çalışanı bağlantısı tamamlandı. Ürün izni ayrıca kontrol edilir.';
              connect.textContent='Mağaza bağlantısı doğrulandı';
            }catch(e){
              if(seq!==productPermissionRequest||request!==organizationRequest||
                 currentOrg!==org)return;
              statusEl.textContent=e.uncertain?
                'Bağlantının sonucu belirsiz. Tekrar göndermeyin; yetkili inceleme gerekli.':
                'Bağlantı reddedildi. Çalışanın kendi üye hesabını doğrulaması, aktif olması ve ürün izni bulunması gerekir.';
              if(!e.uncertain)connect.disabled=false;
            }
          };
          line.append(' ',connect);
        }
        // Historical Organization Admin may retain an earlier personal
        // products.edit grant. Do not permit a new grant or native Store link,
        // but do expose the existing server-authorized revoke operation.
        const legacy=members.memberships.find(m=>m.person_id===grant.person_id&&
          m.role==='admin'&&m.status==='active'&&m.protected_owner===false&&
          typeof m.id==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(m.id));
        if(legacy){
          const revoke=document.createElement('button');
          revoke.type='button';revoke.textContent='Eski Admin ürün iznini iptal et';
          revoke.onclick=async()=>{
            if(revoke.disabled||seq!==productPermissionRequest||
               request!==organizationRequest||currentOrg!==org||
               document.hidden||el('workspace').hidden)return;
            revoke.disabled=true;
            statusEl.textContent='Eski izin iptali kontrol ediliyor…';
            try{
              const result=await api('/organization/store-product-permissions',{method:'POST',
                body:JSON.stringify({action:'revoke',organization_id:org,
                  seller_id:grant.seller_id,membership_id:legacy.id})});
              if(seq!==productPermissionRequest||request!==organizationRequest||
                 currentOrg!==org||document.hidden)return;
              if(result.status!=='revoked')throw Error('İptal sonucu doğrulanamadı');
              await productPermissions(org,request,true);
              if(request===organizationRequest&&currentOrg===org&&!document.hidden)
                statusEl.textContent='Eski Admin ürün izni iptal edildi.';
              void productDraftStores(org,request);
            }catch(error){
              if(seq!==productPermissionRequest||request!==organizationRequest||
                 currentOrg!==org)return;
              statusEl.textContent=error.uncertain?
                'İptal sonucu belirsiz. Tekrar göndermeyin; izin listesini yenileyip doğrulayın.':
                'Eski ürün izni iptal edilemedi. Yetkiyi ve kaydı kontrol edin.';
              if(!error.uncertain)revoke.disabled=false;
            }
          };
          line.append(' ',revoke);
        }
        grantList.append(line);
      }
      for(const button of form.querySelectorAll('button'))button.disabled=!allowedStores.length||!active.length;
      el('product-grants-panel').hidden=false;
      if(!keepOutcome)statusEl.textContent=grants.grants.length?
        'Aktif ürün düzenleme izinleri gösteriliyor.':'Aktif ürün düzenleme izni bulunmuyor.';
    }catch(e){
      if(seq!==productPermissionRequest||request!==organizationRequest||currentOrg!==org)return;
      grantList.replaceChildren();
      el('product-grants-effective').textContent='';
      el('product-grants-panel').hidden=true;
      statusEl.textContent='İzinler doğrulanamadı. Yeniden deneyin.';
    }
  }
  el('product-grants-refresh').onclick=()=>{
    if(currentOrg)void productPermissions(currentOrg,organizationRequest);
  };
  el('product-grants-form').onsubmit=async event=>{
    event.preventDefault();
    if(document.hidden||el('workspace').hidden)return;
    const request=organizationRequest,org=currentOrg,form=event.currentTarget;
    const action=event.submitter?.value;
    if(!org||!['grant','revoke'].includes(action))return;
    const buttons=Array.from(form.querySelectorAll('button'));
    for(const button of buttons)button.disabled=true;
    const seller_id=form.elements.namedItem('seller_id').value;
    const membership_id=form.elements.namedItem('membership_id').value;
    try{
      const outcome=await api('/organization/store-product-permissions',{method:'POST',body:JSON.stringify({
        action,organization_id:org,seller_id,membership_id
      })});
      if(request!==organizationRequest||currentOrg!==org||document.hidden)return;
      if(!['active','revoked'].includes(outcome.status)||
         outcome.status!==(action==='grant'?'active':'revoked'))
        throw new Error('İzin sonucu doğrulanamadı');
      el('product-grants-status').textContent=action==='grant'?
        'Ürün düzenleme izni kaydedildi; kullanım için ayrıca doğrulanmış Mercur mağaza üyeliği gerekir.':'Ürün düzenleme izni iptal edildi.';
      void productPermissions(org,request,true);
      void productDraftStores(org,request);
    }catch(e){
      if(request!==organizationRequest||currentOrg!==org)return;
      el('product-grants-status').textContent=e.uncertain?
        'Sonuç belirsiz. Yeniden göndermeden önce izin listesini yenileyin.':
        'İzin işlemi reddedildi: '+e.message;
      if(!e.uncertain)for(const button of buttons)button.disabled=false;
    }
  };

  let productDraftRequest=0,productDraftKey='',productDraftAttempt=null;
  function clearProductDraft(){
    productDraftRequest++;productDraftKey='';productDraftAttempt=null;
    el('product-draft-check').hidden=true;
    el('product-draft-panel').hidden=true;
    el('product-draft-guidance').hidden=true;
    el('product-draft-status').textContent='';
    const form=el('product-draft-form');
    form.hidden=true;
    if(typeof form.reset==='function')form.reset();
    if(typeof form.querySelector==='function'){
      const select=form.querySelector('select');if(select&&typeof select.replaceChildren==='function')select.replaceChildren();
      const button=form.querySelector('button');if(button)button.disabled=true;
    }
  }
  async function productDraftStores(org,request,keepOutcome=false){
    if(document.hidden||request!==organizationRequest||currentOrg!==org)return;
    const form=el('product-draft-form');
    // The historical membership DOM contract intentionally contains no
    // product form; only real browser documents have form.elements.
    if(!form||!form.elements||typeof form.elements.namedItem!=='function')return;
    const seq=++productDraftRequest,select=form.elements.namedItem('seller_id');
    const previous=select.value,panel=el('product-draft-panel');
    const guidance=el('product-draft-guidance');
    const submit=typeof form.querySelector==='function'?form.querySelector('button'):null;
    panel.hidden=true;guidance.hidden=true;form.hidden=true;
    if(submit)submit.disabled=true;
    if(!keepOutcome)el('product-draft-status').textContent='Mağaza yetkileri kontrol ediliyor…';
    try{
      const data=await api('/organization/product-drafts?organization_id='+encodeURIComponent(org));
      if(seq!==productDraftRequest||request!==organizationRequest||currentOrg!==org||document.hidden)return;
      if(data.organization_id!==org||!Array.isArray(data.stores)||data.stores.length>50||
         data.stores.some(s=>typeof s.id!=='string'||!/^sel_[A-Za-z0-9_-]+$/.test(s.id)||
           typeof s.name!=='string')||
         new Set(data.stores.map(s=>s.id)).size!==data.stores.length)
        throw new Error('Mağaza yetkileri doğrulanamadı');
      select.replaceChildren();
      for(const store of data.stores){
        const option=document.createElement('option');option.value=store.id;
        option.textContent=store.name;select.append(option);
      }
      if(data.stores.some(s=>s.id===previous))select.value=previous;
      panel.hidden=false;
      form.hidden=data.stores.length===0;
      guidance.hidden=data.stores.length!==0;
      if(submit)submit.disabled=data.stores.length===0||!!productDraftAttempt;
      if(!keepOutcome)el('product-draft-status').textContent=data.stores.length?
        'Taslak oluşturabileceğiniz mağazalar hazır.':'Ürün düzenleme yetkisi veya doğrulanmış mağaza üyeliği bulunamadı.';
    }catch(e){
      if(seq!==productDraftRequest||request!==organizationRequest||currentOrg!==org||document.hidden)return;
      select.replaceChildren();form.hidden=true;guidance.hidden=false;
      if(submit)submit.disabled=true;
      panel.hidden=false;
      // Preserve an uncertain native product result; never invite a duplicate POST.
      if(!productDraftAttempt)el('product-draft-status').textContent=
        [401,403].includes(e.httpStatus)?
        'Bu kuruluşta ürün taslağı için işlem izni veya canlı Mercur üyeliği doğrulanamadı.':
        'Mağaza yetkileri şu anda doğrulanamıyor. Taslak oluşturma kapalı; yeniden kontrol edin.';
    }
  }
  el('product-draft-refresh').onclick=()=>{
    if(currentOrg)void productDraftStores(currentOrg,organizationRequest);
  };

  el('product-draft-check').onclick=async()=>{
    const a=productDraftAttempt,request=organizationRequest;
    if(!a||document.hidden||el('workspace').hidden||
       !currentOrg||currentOrg!==a.organization_id)return;
    const button=el('product-draft-check');button.disabled=true;
    try{
      const query=new URLSearchParams({organization_id:a.organization_id,
        seller_id:a.seller_id,request_id:a.request_id});
      const result=await api('/organization/product-drafts?'+query.toString());
      if(request!==organizationRequest||currentOrg!==a.organization_id||document.hidden)return;
      if(result.status==='created'&&/^prod_[A-Za-z0-9_-]+$/.test(result.product_id)){
        el('product-draft-status').textContent='Önceden gönderilen taslak doğrulandı: '+result.product_id;
        productDraftKey='';productDraftAttempt=null;
        button.hidden=true;
        el('product-draft-form').reset();
        el('product-draft-form').querySelector('button').disabled=false;
      }else if(result.status==='review_required'){
        // The reconciliation action verifies an EXISTING native product; it
        // never invokes the Mercur create workflow or replays the draft POST.
        const recovered=await api('/organization/product-drafts',{method:'POST',
          body:JSON.stringify({...a,action:'reconcile'})});
        if(request!==organizationRequest||currentOrg!==a.organization_id||document.hidden)return;
        if(recovered.status==='created'&&/^prod_[A-Za-z0-9_-]+$/.test(recovered.product_id)){
          el('product-draft-status').textContent='Mevcut ürün taslağı doğrulandı: '+recovered.product_id;
          productDraftKey='';productDraftAttempt=null;button.hidden=true;
          el('product-draft-form').reset();
          el('product-draft-form').querySelector('button').disabled=false;
        }else if(recovered.status==='review_required'){
          el('product-draft-status').textContent='Ürün kaydı kesinleşmedi; inceleme gerekli. Yeniden ürün göndermeyin.';
        }else throw new Error('Geçersiz uzlaştırma sonucu');
      }else if(result.status==='unverified'){
        el('product-draft-status').textContent='İstek kaydı doğrulanamadı. Otomatik tekrar yapmayın; inceleme gerekli.';
      }else throw new Error('Geçersiz işlem sonucu');
    }catch(e){
      if(request===organizationRequest&&currentOrg===a.organization_id)
        el('product-draft-status').textContent='Kayıt durumu güvenle doğrulanamadı. Yeniden gönderim yapmayın.';
    }finally{button.disabled=false}
  };
  el('product-draft-form').onsubmit=async event=>{
    event.preventDefault();
    if(document.hidden||el('workspace').hidden||!currentOrg)return;
    const request=organizationRequest,org=currentOrg,form=event.currentTarget;
    const button=form.querySelector('button');button.disabled=true;
    const seller_id=form.elements.namedItem('seller_id').value;
    const title=String(form.elements.namedItem('title').value||'').trim();
    // Preserve this exact key for the entire uncertain operation. Neither a
    // timeout nor a 5xx response may silently create a second native product.
    if(!productDraftKey)productDraftKey='dapd_'+crypto.randomUUID().replaceAll('-','');
    productDraftAttempt={organization_id:org,seller_id,title,request_id:productDraftKey};
    try{
      const result=await api('/organization/product-drafts',{method:'POST',body:JSON.stringify({
        request_id:productDraftKey,organization_id:org,seller_id,title
      })});
      if(request!==organizationRequest||currentOrg!==org||document.hidden)return;
      if(result.status!=='created'||!/^prod_[A-Za-z0-9_-]+$/.test(result.product_id))
        throw new Error('Ürün sonucu doğrulanamadı');
      productDraftKey='';productDraftAttempt=null;el('product-draft-check').hidden=true;
      form.reset();button.disabled=false;
      el('product-draft-status').textContent='Ürün taslağı kaydedildi: '+result.product_id;
      void productDraftStores(org,request,true);
    }catch(e){
      if(request!==organizationRequest||currentOrg!==org)return;
      el('product-draft-check').hidden=false;
      el('product-draft-status').textContent=e.uncertain||e.httpStatus===409?
        'Sonuç belirsiz. Aynı ürünü tekrar göndermeyin; kayıt denetimi gerekli.':
        'Taslak oluşturma reddedildi: '+e.message;
      // Even after a 403 the request may have been reserved before access was
      // revoked. Keep the form disabled; a later new intent is a new action.
    }
  };
`;
