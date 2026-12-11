// Kişisel konsol istemci betiği: contacts.ts
export const scriptContacts: string = `  let contactsRequest = 0;
  function clearContacts(){
    ++contactsRequest;
    el('company-contacts-panel').hidden=true;
    el('company-contacts-list').replaceChildren();
    el('company-contacts-status').textContent='';
    if(typeof el('company-contact-form').reset==='function')el('company-contact-form').reset();
  }
  async function loadContacts(orgId,orgReq){
    if(orgReq!==organizationRequest||currentOrg!==orgId)return;
    const seq=++contactsRequest;
    el('company-contacts-panel').hidden=false;
    el('company-contacts-list').replaceChildren();
    el('company-contacts-status').textContent='Rehber yükleniyor…';
    try{
      const data=await api('/organization/contacts?organization_id='+encodeURIComponent(orgId));
      if(seq!==contactsRequest||orgReq!==organizationRequest||currentOrg!==orgId)return;
      const items=Array.isArray(data?.contacts)?data.contacts:[];
      el('company-contacts-status').textContent=items.length===0?'Henüz kayıtlı kişi yok.':'';
      const list=el('company-contacts-list');
      list.replaceChildren();
      for(const c of items){
        const row=document.createElement('div');
        row.className='da-card da-card-compact';
        const title=document.createElement('strong');
        title.textContent=c.display_name+' ('+c.contact_type+')';
        const meta=document.createElement('span');
        meta.className='da-muted-note';
        meta.textContent=[c.business_email,c.business_phone,c.departed_at?'Ayrıldı':''].filter(Boolean).join(' · ');
        const actions=document.createElement('div');
        actions.className='da-action-row';
        if(!c.departed_at&&typeof startQuoteForContact==='function'){
          const qBtn=document.createElement('button');
          qBtn.type='button';qBtn.className='da-btn da-btn-sm';
          qBtn.textContent='Teklif Oluştur';
          if(typeof qBtn.setAttribute==='function')qBtn.setAttribute('aria-label',c.display_name+' için teklif oluştur');
          qBtn.onclick=()=>startQuoteForContact(c);
          actions.append(qBtn);
        }
        const histBtn=document.createElement('button');
        histBtn.type='button';histBtn.className='da-btn da-btn-sm';
        histBtn.textContent='Teklif Geçmişi';
        if(typeof histBtn.setAttribute==='function')histBtn.setAttribute('aria-label',c.display_name+' teklif geçmişini göster');
        histBtn.onclick=async()=>{
          const histEl=row.querySelector('.da-contact-quote-history');
          if(histEl){histEl.remove();histBtn.textContent='Teklif Geçmişi';return;}
          const box=document.createElement('div');
          box.className='da-muted-note da-contact-quote-history';
          box.textContent='Teklifler yükleniyor…';
          row.append(box);
          histBtn.textContent='Geçmişi Gizle';
          try{
            const qd=await api('/organization/quotes?organization='+encodeURIComponent(orgId)+'&recipient_contact_id='+encodeURIComponent(c.id)+'&limit=100');
            if(seq!==contactsRequest||orgReq!==organizationRequest||currentOrg!==orgId)return;
            const qs=Array.isArray(qd?.quotes)?qd.quotes:[];
            if(!qs.length){box.textContent='Bu kişi için teklif yok.';return;}
            const labels={draft:'Taslak',approved:'Onaylı',sent:'Gönderildi',accepted:'Kabul Edildi',rejected:'Reddedildi',expired:'Süresi Doldu',cancelled:'İptal Edildi'};
            box.replaceChildren();
            for(const q of qs){
              const line=document.createElement('div');
              line.textContent=q.quote_number+' — '+q.title+' ['+(labels[q.status]||q.status)+']';
              box.append(line);
            }
          }catch(err){
            if(seq===contactsRequest&&currentOrg===orgId)box.textContent=err?.message||'Teklif geçmişi yüklenemedi.';
          }
        };
        actions.append(histBtn);
        if(c.contact_type==='employee'&&!c.departed_at){
          const departBtn=document.createElement('button');
          departBtn.type='button';departBtn.className='da-btn da-btn-sm';
          departBtn.textContent='Ayrıldı İşaretle';
          departBtn.onclick=async()=>{
            try{
              await api('/organization/contacts/'+encodeURIComponent(c.id),{method:'POST',body:JSON.stringify({organization_id:orgId,action:'depart'})});
              if(orgReq===organizationRequest&&currentOrg===orgId){
        void loadContacts(orgId,orgReq);
        if(typeof refreshQuoteTargets==='function')void refreshQuoteTargets(orgId,orgReq);
      }
            }catch(err){if(orgReq===organizationRequest&&currentOrg===orgId)el('company-contacts-status').textContent=err.message||'İşlem başarısız.';}
          };
          actions.append(departBtn);
        }
        const delBtn=document.createElement('button');
        delBtn.type='button';delBtn.className='da-btn da-btn-danger da-btn-sm';
        delBtn.textContent='Sil';
        delBtn.onclick=async()=>{
          try{
            await api('/organization/contacts/'+encodeURIComponent(c.id)+'?organization_id='+encodeURIComponent(orgId),{method:'DELETE'});
            if(orgReq===organizationRequest&&currentOrg===orgId){
        void loadContacts(orgId,orgReq);
        if(typeof refreshQuoteTargets==='function')void refreshQuoteTargets(orgId,orgReq);
      }
          }catch(err){if(orgReq===organizationRequest&&currentOrg===orgId)el('company-contacts-status').textContent=err.message||'Silme başarısız.';}
        };
        actions.append(delBtn);
        row.append(title,meta,actions);
        list.append(row);
      }
    }catch(err){
      if(seq!==contactsRequest||orgReq!==organizationRequest||currentOrg!==orgId)return;
      el('company-contacts-list').replaceChildren();
      el('company-contacts-status').textContent=err?.message||'Rehber yüklenemedi.';
    }
  }
  el('company-contact-form').onsubmit=async event=>{
    event.preventDefault();
    const orgId=currentOrg,orgReq=organizationRequest;
    if(!orgId)return;
    const fd=new FormData(event.target);
    try{
      await api('/organization/contacts',{method:'POST',body:JSON.stringify({
        organization_id:orgId,
        display_name:String(fd.get('display_name')||''),
        contact_type:String(fd.get('contact_type')||'other'),
        business_email:String(fd.get('business_email')||'')||null,
        business_phone:String(fd.get('business_phone')||'')||null
      })});
      event.target.reset();
      if(orgReq===organizationRequest&&currentOrg===orgId){
        void loadContacts(orgId,orgReq);
        if(typeof refreshQuoteTargets==='function')void refreshQuoteTargets(orgId,orgReq);
      }
    }catch(err){
      if(orgReq===organizationRequest&&currentOrg===orgId)el('company-contacts-status').textContent=err?.message||'Kayıt eklenemedi.';
    }
  };
`;
