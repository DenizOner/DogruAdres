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
        const kindLabel=c.card_kind==='company'?'Şirket':c.card_kind==='person'?'Gerçek kişi':'Bilinmiyor';
        title.textContent=c.display_name+' ('+kindLabel+' · '+c.contact_type+')'+(c.needs_reconciliation?' [sınıflandırma gerekli]':'');
        const meta=document.createElement('span');
        meta.className='da-muted-note';
        meta.textContent=[c.business_email,c.business_phone,c.departed_at?'Ayrıldı':c.status==='archived'?'Arşivli':''].filter(Boolean).join(' · ');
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
          // #779 G02+G04: card-centric detail history — target and/or
          // send-recipient relations on ONE card per quote, cursor
          // paged, with distinct empty vs error states and retry.
          const labels={draft:'Taslak',approved:'Onaylı',sent:'Gönderildi',accepted:'Kabul Edildi',rejected:'Reddedildi',expired:'Süresi Doldu',cancelled:'İptal Edildi'};
          const relationLabels={target:'Hedef',recipient:'Gönderim Alıcısı',both:'Hedef + Gönderim Alıcısı'};
          let histCursor=null;
          const loadHistPage=async(cursor)=>{
            const qd=await api('/organization/contacts/'+encodeURIComponent(c.id)+'/detail?organization='+encodeURIComponent(orgId)+'&limit=100'+(cursor?'&cursor='+encodeURIComponent(cursor):''));
            if(seq!==contactsRequest||orgReq!==organizationRequest||currentOrg!==orgId)return;
            const qs=Array.isArray(qd?.quote_history)?qd.quote_history:[];
            const pg=qd?.quote_history_page||{next_cursor:null,has_more:false};
            histCursor=pg.next_cursor;
            if(!cursor){
              box.replaceChildren();
              if(!qs.length){box.textContent='Bu kişi için teklif yok.';return;}
            }
            for(const q of qs){
              const line=document.createElement('div');
              const sends=Array.isArray(q.sends)?q.sends:[];
              const lastSend=sends.length?String(sends[sends.length-1].sent_at||'').slice(0,16).replace('T',' '):'';
              line.textContent=q.quote_number+' — '+q.title+' ['+(labels[q.status]||q.status)+'] • İlişki: '+(relationLabels[q.relation]||q.relation)+(sends.length?' • Gönderimler: '+sends.length+(lastSend?' (son: '+lastSend+' → '+((sends[sends.length-1].recipient_name)||'—')+')':''):'');
              box.append(line);
              for(const s of sends){
                const sLine=document.createElement('div');
                sLine.textContent='  ↳ v'+s.version_number+' gönderimi — '+String(s.sent_at||'').slice(0,16).replace('T',' ')+' — '+(s.recipient_name||'—')+(s.sent_by_display_name?' — Gönderen: '+s.sent_by_display_name:'');
                box.append(sLine);
              }
            }
            const oldMore=box.querySelector('.da-contact-quote-more');
            if(oldMore)oldMore.remove();
            if(pg.has_more&&pg.next_cursor){
              const moreBtn=document.createElement('button');moreBtn.type='button';moreBtn.className='da-btn da-btn-sm da-contact-quote-more';
              moreBtn.textContent='Devamını Yükle';
              moreBtn.onclick=async()=>{
                moreBtn.textContent='Yükleniyor…';
                try{await loadHistPage(histCursor);}
                catch(err2){moreBtn.textContent='Devamını Yükle';}
              };
              box.append(moreBtn);
            }
          };
          const showHistError=(err)=>{
            box.replaceChildren();
            const msg=document.createElement('div');
            msg.textContent=err?.message||'Teklif geçmişi yüklenemedi.';
            const retryBtn=document.createElement('button');retryBtn.type='button';retryBtn.className='da-btn da-btn-sm';retryBtn.textContent='Tekrar Dene';
            retryBtn.onclick=async()=>{
              box.textContent='Teklifler yükleniyor…';
              try{await loadHistPage(null);}catch(e2){if(seq===contactsRequest&&currentOrg===orgId)showHistError(e2);}
            };
            box.append(msg,retryBtn);
          };
          try{
            await loadHistPage(null);
          }catch(err){
            if(seq===contactsRequest&&orgReq===organizationRequest&&currentOrg===orgId)showHistError(err);
          }
        };
        actions.append(histBtn);
        if(c.contact_type==='employee'&&!c.departed_at){
          const departBtn=document.createElement('button');
          departBtn.type='button';departBtn.className='da-btn da-btn-sm';
          departBtn.textContent='Ayrıldı İşaretle';
          departBtn.onclick=async()=>{
            if(!confirm(c.display_name+' için çalışan ayrılışı işaretlensin mi?'))return;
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
        const archiveBtn=document.createElement('button');
        archiveBtn.type='button';archiveBtn.className='da-btn da-btn-sm';
        archiveBtn.textContent=c.status==='archived'?'Geri Aç':'Arşivle';
        archiveBtn.onclick=async()=>{
          const act=c.status==='archived'?'restore':'archive';
          if(!confirm(c.display_name+' kartı '+(act==='archive'?'arşivlensin':'yeniden etkinleştirilsin')+' mi?'))return;
          try{
            await api('/organization/contacts/'+encodeURIComponent(c.id),{method:'POST',body:JSON.stringify({organization_id:orgId,action:act})});
            if(orgReq===organizationRequest&&currentOrg===orgId){
              void loadContacts(orgId,orgReq);
              if(typeof refreshQuoteTargets==='function')void refreshQuoteTargets(orgId,orgReq);
            }
          }catch(err){if(orgReq===organizationRequest&&currentOrg===orgId)el('company-contacts-status').textContent=err.message||'Kart durumu güncellenemedi.';}
        };
        actions.append(archiveBtn);
        const delBtn=document.createElement('button');
        delBtn.type='button';delBtn.className='da-btn da-btn-danger da-btn-sm';
        delBtn.textContent='Sil';
        delBtn.onclick=async()=>{
          if(!confirm(c.display_name+' kartı silinsin mi?'))return;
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
    const cardKind=String(fd.get('card_kind')||'person');
    const firstName=String(fd.get('first_name')||'').trim();
    const lastName=String(fd.get('last_name')||'').trim();
    const legalName=String(fd.get('legal_name')||'').trim();
    if(cardKind==='person'&&(!firstName||!lastName)){el('company-contacts-status').textContent='Gerçek kişi kartında ad ve soyad zorunludur.';return;}
    if(cardKind==='company'&&!legalName){el('company-contacts-status').textContent='Şirket kartında ticari unvan zorunludur.';return;}
    try{
      await api('/organization/contacts',{method:'POST',body:JSON.stringify({
        organization_id:orgId,
        card_kind:cardKind,
        first_name:firstName||null,
        last_name:lastName||null,
        legal_name:legalName||null,
        display_name:String(fd.get('display_name')||'')||undefined,
        contact_type:String(fd.get('contact_type')||'other'),
        business_email:String(fd.get('business_email')||'')||null,
        business_phone:String(fd.get('business_phone')||'')||null,
        client_mutation_id:'console-'+Date.now()+'-'+Math.random().toString(36).slice(2,10)
      })});
      if(orgReq===organizationRequest&&currentOrg===orgId){
        event.target.reset();
        void loadContacts(orgId,orgReq);
        if(typeof refreshQuoteTargets==='function')void refreshQuoteTargets(orgId,orgReq);
      }
    }catch(err){
      if(orgReq===organizationRequest&&currentOrg===orgId)el('company-contacts-status').textContent=err?.message||'Kayıt eklenemedi.';
    }
  };
  const kindSelect=el('company-contact-kind');
  if(kindSelect)kindSelect.onchange=()=>{
    const kind=kindSelect.value;
    const fn=el('company-contact-first-name-label'),ln=el('company-contact-last-name-label'),lg=el('company-contact-legal-name-label');
    if(fn)fn.hidden=(kind!=='person');
    if(ln)ln.hidden=(kind!=='person');
    if(lg)lg.hidden=(kind!=='company');
  };
`;
