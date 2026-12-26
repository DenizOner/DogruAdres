// Kişisel konsol istemci betiği: contacts.ts
export const scriptContacts: string = `  let contactsRequest = 0;
  let editingContactId = null;
  let contactsSearch = '';
  function clearContacts(){
    ++contactsRequest;
    editingContactId = null;
    contactsSearch = '';
    const searchEl=el('company-contacts-search');if(searchEl)searchEl.value='';
    const importArea=el('company-contact-import-area');if(importArea){importArea.hidden=true;importArea.replaceChildren();}
    const dupArea=el('company-contacts-duplicates');if(dupArea){dupArea.hidden=true;dupArea.replaceChildren();}
    const importStatusEl=el('company-contacts-import-status');if(importStatusEl)importStatusEl.textContent='';
    importState = null;
    el('company-contacts-panel').hidden=true;
    el('company-contacts-list').replaceChildren();
    el('company-contacts-status').textContent='';
    if(typeof el('company-contact-form').reset==='function')el('company-contact-form').reset();
  }
  async function loadContacts(orgId,orgReq,pageCursor,append){
    if(orgReq!==organizationRequest||currentOrg!==orgId)return;
    const seq=++contactsRequest;
    const isAppend=!!append;
    el('company-contacts-panel').hidden=false;
    if(!isAppend){el('company-contacts-list').replaceChildren();}
    el('company-contacts-status').textContent=isAppend?'Devamı yükleniyor…':'Rehber yükleniyor…';
    try{
      const data=await api('/organization/contacts?organization_id='+encodeURIComponent(orgId)+'&limit=50'+(pageCursor?'&cursor='+encodeURIComponent(pageCursor):'')+(contactsSearch?'&q='+encodeURIComponent(contactsSearch):''));
      if(seq!==contactsRequest||orgReq!==organizationRequest||currentOrg!==orgId)return;
      const items=Array.isArray(data?.contacts)?data.contacts:[];
      const page=data?.page||{has_more:false,next_cursor:null};
      if(!isAppend)el('company-contacts-status').textContent=items.length===0?'Henüz kayıtlı kişi yok.':'';
      else el('company-contacts-status').textContent='';
      const list=el('company-contacts-list');
      if(!isAppend)list.replaceChildren();
      for(const c of items){
        const row=document.createElement('div');
        row.className='da-card da-card-compact';
        const title=document.createElement('strong');
        const kindLabel=c.card_kind==='company'?'Şirket':c.card_kind==='person'?'Gerçek kişi':'Bilinmiyor';
        title.textContent=c.display_name+' ('+kindLabel+' · '+c.contact_type+')'+(c.needs_reconciliation?' [sınıflandırma gerekli]':'');
        const meta=document.createElement('span');
        meta.className='da-muted-note';
        const employeeEnded=c.employee_relationship_ended??(Array.isArray(c.active_relationship_types)?false:Boolean(c.departed_at));
        const hasActiveEmployee=Array.isArray(c.active_relationship_types)?c.active_relationship_types.includes('employee'):(c.contact_type==='employee'&&!c.departed_at);
        meta.textContent=[c.business_email,c.business_phone,employeeEnded?'Ayrıldı':c.status==='archived'?'Arşivli':''].filter(Boolean).join(' · ');
        const actions=document.createElement('div');
        actions.className='da-action-row';
        if(!employeeEnded&&typeof startQuoteForContact==='function'){
          const qBtn=document.createElement('button');
          qBtn.type='button';qBtn.className='da-btn da-btn-sm';
          qBtn.textContent='Teklif Oluştur';
          if(typeof qBtn.setAttribute==='function')qBtn.setAttribute('aria-label',c.display_name+' için teklif oluştur');
          qBtn.onclick=()=>startQuoteForContact(c);
          actions.append(qBtn);
        }
        const editBtn=document.createElement('button');
        editBtn.type='button';editBtn.className='da-btn da-btn-sm';
        editBtn.textContent='Düzenle';
        editBtn.setAttribute('aria-label',c.display_name+' kartını düzenle');
        editBtn.onclick=()=>{
          editingContactId=c.id;
          const form=el('company-contact-form');
          const setField=(name,val)=>{const n=form.querySelector('[name="'+name+'"]');if(n)n.value=val||'';};
          const kindSel=el('company-contact-kind');
          if(kindSel){kindSel.value=c.card_kind||'unknown';if(typeof kindSel.onchange==='function')kindSel.onchange();}
          setField('first_name',c.first_name);setField('last_name',c.last_name);setField('legal_name',c.legal_name);
          setField('display_name',c.display_name);setField('contact_type',c.contact_type);
          setField('business_email',c.business_email);setField('business_phone',c.business_phone);
          const cancelBtn=el('company-contact-cancel-edit');if(cancelBtn)cancelBtn.hidden=false;
          const submitBtn=form.querySelector('button[type="submit"]');if(submitBtn)submitBtn.textContent='Güncelle';
          el('company-contacts-status').textContent='Düzenleniyor: '+c.display_name;
          const firstInput=form.querySelector('input[name="display_name"]');if(firstInput&&typeof firstInput.focus==='function')firstInput.focus();
        };
        actions.append(editBtn);
        const detailBtn=document.createElement('button');
        detailBtn.type='button';detailBtn.className='da-btn da-btn-sm';
        detailBtn.textContent='Detay';
        detailBtn.setAttribute('aria-label',c.display_name+' detayını göster');
        detailBtn.onclick=async()=>{
          const existingBox=row.querySelector('.da-contact-detail');
          if(existingBox){existingBox.remove();detailBtn.textContent='Detay';return;}
          const box=document.createElement('div');
          box.className='da-muted-note da-contact-detail';
          box.textContent='Detay yükleniyor…';
          row.append(box);
          detailBtn.textContent='Detayı Gizle';
          const loadDetail=async()=>{
            const detailData=await api('/organization/contacts/'+encodeURIComponent(c.id)+'/detail?organization='+encodeURIComponent(orgId)+'&limit=1');
            const relData=await api('/organization/contacts/'+encodeURIComponent(c.id)+'?organization_id='+encodeURIComponent(orgId)+'&subresource=relationships');
            const chData=await api('/organization/contacts/'+encodeURIComponent(c.id)+'?organization_id='+encodeURIComponent(orgId)+'&subresource=channels');
            if(orgReq!==organizationRequest||currentOrg!==orgId)return;
            const contact=detailData?.contact||c;
            const rels=Array.isArray(relData?.relationships)?relData.relationships:[];
            const chans=Array.isArray(chData?.channels)?chData.channels:[];
            const vehicles=Array.isArray(detailData?.vehicle_links)?detailData.vehicle_links:[];
            box.replaceChildren();
            const addLine=(txt)=>{const d=document.createElement('div');d.textContent=txt;box.append(d);return d;};
            addLine('Kart: '+contact.display_name+' · '+(contact.card_kind==='company'?'Şirket':contact.card_kind==='person'?'Gerçek kişi':'Bilinmiyor')+' · '+contact.contact_type+' · '+(contact.status==='archived'?'Arşivli':'Aktif'));
            addLine('İletişim: '+[contact.business_email,contact.business_phone,contact.company_alias].filter(Boolean).join(' · ')||'—');
            if(contact.tax_office||contact.tax_number)addLine('Vergi: '+[contact.tax_office,contact.tax_number].filter(Boolean).join(' · '));
            // Person binding (REH-044): server decides canonical visibility.
            const personLine=document.createElement('div');
            if(contact.person_id){
              personLine.textContent='Bağlı kullanıcı: '+(contact.canonical_display_name||'bağlı (ayrıntı yetkiye göre görünür)');
              box.append(personLine);
              const unlinkBtn=document.createElement('button');unlinkBtn.type='button';unlinkBtn.className='da-btn da-btn-sm';unlinkBtn.textContent='Person Bağlantısını Kaldır';
              unlinkBtn.onclick=async()=>{
                if(!confirm(contact.display_name+' kartının kullanıcı bağlantısı kaldırılsın mı?'))return;
                try{await api('/organization/contacts/'+encodeURIComponent(c.id),{method:'POST',body:JSON.stringify({organization_id:orgId,action:'unlink_person'})});void loadContacts(orgId,orgReq);detailBtn.click();}
                catch(err){personLine.textContent=err?.message||'Bağlantı kaldırılamadı.';}
              };
              box.append(unlinkBtn);
            }else{
              personLine.textContent='Bağlı kullanıcı yok.';
              box.append(personLine);
              const sel=document.createElement('select');sel.className='da-input';sel.setAttribute('aria-label','Bağlanacak kullanıcı');
              const placeholder=document.createElement('option');placeholder.value='';placeholder.textContent='Kullanıcı seç…';sel.append(placeholder);
              const linkBtn=document.createElement('button');linkBtn.type='button';linkBtn.className='da-btn da-btn-sm';linkBtn.textContent='Person Bağla';
              linkBtn.onclick=async()=>{
                const opt=sel.options[sel.selectedIndex];
                if(!opt||!opt.value){personLine.textContent='Önce bir kullanıcı seçin.';return;}
                try{await api('/organization/contacts/'+encodeURIComponent(c.id),{method:'POST',body:JSON.stringify({organization_id:orgId,action:'link_person',person_id:opt.value,linked_membership_id:opt.dataset.membershipId||null})});void loadContacts(orgId,orgReq);detailBtn.click();}
                catch(err){personLine.textContent=err?.message||'Person bağlanamadı.';}
              };
              box.append(sel,linkBtn);
              try{
                const memData=await api('/organization/memberships?organization='+encodeURIComponent(orgId));
                const members=Array.isArray(memData?.memberships)?memData.memberships:Array.isArray(memData?.members)?memData.members:[];
                for(const m of members){
                  if(!m.person_id)continue;
                  const o=document.createElement('option');o.value=m.person_id;o.dataset.membershipId=m.id||'';
                  o.textContent=m.display_name||m.person_name||m.name||m.person_id;
                  sel.append(o);
                }
              }catch(err){personLine.textContent='Kullanıcı listesi yüklenemedi.';}
            }
            // Relationships (multi-relation model, REH-048).
            addLine('İlişkiler:');
            for(const r of rels){
              const line=document.createElement('div');
              line.textContent='• '+r.relationship_type+(r.role_label?' ('+r.role_label+')':'')+' — '+(r.ends_at?'bitti':'aktif');
              box.append(line);
              if(!r.ends_at){
                const endBtn=document.createElement('button');endBtn.type='button';endBtn.className='da-btn da-btn-sm';endBtn.textContent='İlişkiyi Bitir';
                endBtn.onclick=async()=>{
                  const next=rels.map(x=>({relationship_type:x.relationship_type,related_contact_id:x.related_contact_id||null,role_label:x.role_label||null,starts_at:x.starts_at||null,ends_at:x.id===r.id?new Date().toISOString():(x.ends_at||null),notes:x.notes||null}));
                  try{await api('/organization/contacts/'+encodeURIComponent(c.id),{method:'POST',body:JSON.stringify({organization_id:orgId,subresource:'relationships',relationships:next})});await loadDetail();}
                  catch(err){line.textContent=err?.message||'İlişki güncellenemedi.';}
                };
                box.append(endBtn);
              }
            }
            const relForm=document.createElement('div');relForm.className='da-action-row';
            const relType=document.createElement('select');relType.className='da-input';relType.setAttribute('aria-label','İlişki türü');
            for(const t of ['customer','supplier','employee','representative','other']){const o=document.createElement('option');o.value=t;o.textContent=t;relType.append(o);}
            const relRole=document.createElement('input');relRole.className='da-input';relRole.placeholder='Rol (isteğe bağlı)';relRole.maxLength=120;relRole.setAttribute('aria-label','İlişki rolü');
            const relRelated=document.createElement('select');relRelated.className='da-input';relRelated.setAttribute('aria-label','Temsil edilen kuruluş kartı');
            const relNone=document.createElement('option');relNone.value='';relNone.textContent='Temsil edilen kart yok';relRelated.append(relNone);
            try{
              const listData=await api('/organization/contacts?organization_id='+encodeURIComponent(orgId)+'&limit=100');
              if(orgReq===organizationRequest&&currentOrg===orgId){
                for(const oc of (Array.isArray(listData?.contacts)?listData.contacts:[])){
                  if(oc.id===c.id)continue;
                  const o=document.createElement('option');o.value=oc.id;o.textContent=oc.display_name;relRelated.append(o);
                }
              }
            }catch(err){/* related picker stays empty; non-representative adds unaffected */}
            const relAdd=document.createElement('button');relAdd.type='button';relAdd.className='da-btn da-btn-sm';relAdd.textContent='İlişki Ekle';
            relAdd.onclick=async()=>{
              const isRep=relType.value==='representative';
              if(isRep&&!relRelated.value){addLine('Temsilcilik ilişkisinde temsil edilen kart seçilmelidir.');return;}
              const next=rels.map(x=>({relationship_type:x.relationship_type,related_contact_id:x.related_contact_id||null,role_label:x.role_label||null,starts_at:x.starts_at||null,ends_at:x.ends_at||null,notes:x.notes||null}));
              next.push({relationship_type:relType.value,related_contact_id:isRep?relRelated.value:null,role_label:relRole.value.trim()||null});
              try{await api('/organization/contacts/'+encodeURIComponent(c.id),{method:'POST',body:JSON.stringify({organization_id:orgId,subresource:'relationships',relationships:next})});await loadDetail();}
              catch(err){addLine(err?.message||'İlişki eklenemedi.');}
            };
            relForm.append(relType,relRole,relRelated,relAdd);box.append(relForm);
            // Channels (multi-channel model, REH-048).
            addLine('İletişim kanalları:');
            for(const ch of chans){
              const line=document.createElement('div');
              line.textContent='• '+ch.channel_kind+'/'+ch.purpose+': '+ch.value+(ch.is_default?' (varsayılan)':'')+(ch.label?' — '+ch.label:'');
              box.append(line);
            }
            const chForm=document.createElement('div');chForm.className='da-action-row';
            const chKind=document.createElement('select');chKind.className='da-input';chKind.setAttribute('aria-label','Kanal türü');
            for(const t of ['phone','email','address']){const o=document.createElement('option');o.value=t;o.textContent=t;chKind.append(o);}
            const chPurpose=document.createElement('select');chPurpose.className='da-input';chPurpose.setAttribute('aria-label','Kullanım amacı');
            for(const t of ['general','billing','shipping','warehouse','headquarters']){const o=document.createElement('option');o.value=t;o.textContent=t;chPurpose.append(o);}
            const chValue=document.createElement('input');chValue.className='da-input';chValue.placeholder='Değer';chValue.maxLength=254;chValue.setAttribute('aria-label','Kanal değeri');
            const chDefault=document.createElement('label');const chDefInput=document.createElement('input');chDefInput.type='checkbox';chDefault.append(chDefInput,' Varsayılan');
            const chAdd=document.createElement('button');chAdd.type='button';chAdd.className='da-btn da-btn-sm';chAdd.textContent='Kanal Ekle';
            chAdd.onclick=async()=>{
              if(!chValue.value.trim()){addLine('Kanal değeri zorunludur.');return;}
              const wantDefault=chDefInput.checked;
              const next=chans.map(x=>({channel_kind:x.channel_kind,label:x.label||null,purpose:x.purpose,value:x.value,is_default:wantDefault&&x.channel_kind===chKind.value&&x.purpose===chPurpose.value?false:!!x.is_default}));
              next.push({channel_kind:chKind.value,purpose:chPurpose.value,value:chValue.value.trim(),is_default:wantDefault});
              try{await api('/organization/contacts/'+encodeURIComponent(c.id),{method:'POST',body:JSON.stringify({organization_id:orgId,subresource:'channels',channels:next})});await loadDetail();}
              catch(err){addLine(err?.message||'Kanal eklenemedi.');}
            };
            chForm.append(chKind,chPurpose,chValue,chDefault,chAdd);box.append(chForm);
            if(vehicles.length){
              addLine('Bağlı araçlar:');
              for(const v of vehicles)addLine('• '+String(v.plate||v.label||v.vin||v.id||'araç'));
            }
          };
          try{await loadDetail();}
          catch(err){if(orgReq===organizationRequest&&currentOrg===orgId){box.textContent=err?.message||'Detay yüklenemedi.';}}
        };
        actions.append(detailBtn);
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
        if(hasActiveEmployee){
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
      const oldMore=list.querySelector('.da-contacts-more');if(oldMore)oldMore.remove();
      if(page.has_more&&page.next_cursor){
        const moreBtn=document.createElement('button');
        moreBtn.type='button';moreBtn.className='da-btn da-btn-sm da-contacts-more';moreBtn.textContent='Devamını Yükle';
        const nextCursor=page.next_cursor;
        moreBtn.onclick=()=>{void loadContacts(orgId,orgReq,nextCursor,true);};
        list.append(moreBtn);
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
    if(editingContactId){
      try{
        await api('/organization/contacts/'+encodeURIComponent(editingContactId),{method:'POST',body:JSON.stringify({
          organization_id:orgId,
          action:'update',
          card_kind:cardKind,
          first_name:firstName||null,
          last_name:lastName||null,
          legal_name:legalName||null,
          display_name:String(fd.get('display_name')||'')||undefined,
          contact_type:String(fd.get('contact_type')||'other'),
          business_email:String(fd.get('business_email')||'')||null,
          business_phone:String(fd.get('business_phone')||'')||null
        })});
        if(orgReq===organizationRequest&&currentOrg===orgId){
          editingContactId=null;
          const cancelBtn=el('company-contact-cancel-edit');if(cancelBtn)cancelBtn.hidden=true;
          const submitBtn=event.target.querySelector('button[type="submit"]');if(submitBtn)submitBtn.textContent='Rehbere ekle';
          event.target.reset();
          void loadContacts(orgId,orgReq);
          if(typeof refreshQuoteTargets==='function')void refreshQuoteTargets(orgId,orgReq);
        }
      }catch(err){
        if(orgReq===organizationRequest&&currentOrg===orgId)el('company-contacts-status').textContent=err?.message||'Kart güncellenemedi.';
      }
      return;
    }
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
  const cancelEditBtn=el('company-contact-cancel-edit');
  if(cancelEditBtn)cancelEditBtn.onclick=()=>{
    editingContactId=null;
    cancelEditBtn.hidden=true;
    const form=el('company-contact-form');
    form.reset();
    const submitBtn=form.querySelector('button[type="submit"]');if(submitBtn)submitBtn.textContent='Rehbere ekle';
    if(typeof kindSelect!=='undefined'&&kindSelect&&typeof kindSelect.onchange==='function')kindSelect.onchange();
    el('company-contacts-status').textContent='';
  };
  const searchBtn=el('company-contacts-search-btn');
  const searchInput=el('company-contacts-search');
  const runSearch=()=>{contactsSearch=searchInput?searchInput.value.trim():'';if(currentOrg)void loadContacts(currentOrg,organizationRequest);};
  if(searchBtn)searchBtn.onclick=runSearch;
  if(searchInput)searchInput.onkeydown=(event)=>{if(event.key==='Enter'){event.preventDefault();runSearch();}};
  // Duplicate candidates + controlled merge/unmerge (REH-047).
  const duplicatesBtn=el('company-contacts-duplicates-btn');
  if(duplicatesBtn)duplicatesBtn.onclick=async()=>{
    const orgId=currentOrg,orgReq=organizationRequest;
    if(!orgId)return;
    const area=el('company-contacts-duplicates');
    area.hidden=false;area.replaceChildren();area.textContent='Tekrarlayanlar aranıyor…';
    try{
      const data=await api('/organization/contacts/candidates?organization_id='+encodeURIComponent(orgId));
      if(orgReq!==organizationRequest||currentOrg!==orgId)return;
      area.replaceChildren();
      const groups=Array.isArray(data?.candidates)?data.candidates:[];
      if(!groups.length){area.textContent='Tekrarlayan aday bulunamadı.';return;}
      for(const g of groups){
        const contacts=Array.isArray(g?.contacts)?g.contacts:[];
        if(contacts.length<2)continue;
        const box=document.createElement('div');box.className='da-card da-card-compact';
        const title=document.createElement('strong');
        title.textContent='Tekrar grubu: '+contacts.map(x=>x.display_name).join(' / ');
        box.append(title);
        contacts.forEach((src,idx)=>{
          if(idx===0)return;
          const mergeBtn=document.createElement('button');mergeBtn.type='button';mergeBtn.className='da-btn da-btn-sm';
          mergeBtn.textContent='"'+src.display_name+'" kartını ilk karta birleştir';
          mergeBtn.onclick=async()=>{
            if(orgReq!==organizationRequest||currentOrg!==orgId)return;
            if(!confirm(src.display_name+' kartı '+contacts[0].display_name+' kartıyla birleştirilsin mi?'))return;
            try{
              const res=await api('/organization/contacts/merge',{method:'POST',body:JSON.stringify({action:'merge',organization_id:orgId,canonical_contact_id:contacts[0].id,source_contact_id:src.id,preserved_fields:{}})});
              if(orgReq!==organizationRequest||currentOrg!==orgId)return;
              const mergeId=res?.merge?.id;
              mergeBtn.textContent='Birleştirildi';
              mergeBtn.disabled=true;
              if(mergeId){
                const unmergeBtn=document.createElement('button');unmergeBtn.type='button';unmergeBtn.className='da-btn da-btn-sm';unmergeBtn.textContent='Birleştirmeyi Ayır';
                unmergeBtn.onclick=async()=>{
                  const doUnmerge=async(keep)=>{
                    await api('/organization/contacts/merge',{method:'POST',body:JSON.stringify({action:'unmerge',organization_id:orgId,merge_id:mergeId,conflict_resolution:keep?'keep_canonical':null})});
                  };
                  try{await doUnmerge(false);}
                  catch(err){
                    if(confirm('Kanonik kart birleştirme sonrası değişti. Yeni değerler korunarak ayrılsın mı?')){await doUnmerge(true);}
                    else throw err;
                  }
                  void loadContacts(orgId,orgReq);
                  if(typeof refreshQuoteTargets==='function')void refreshQuoteTargets(orgId,orgReq);
                  unmergeBtn.disabled=true;unmergeBtn.textContent='Ayrıldı';
                };
                box.append(unmergeBtn);
              }
              void loadContacts(orgId,orgReq);
              if(typeof refreshQuoteTargets==='function')void refreshQuoteTargets(orgId,orgReq);
            }catch(err){title.textContent=err?.message||'Birleştirme başarısız.';}
          };
          box.append(mergeBtn);
        });
        area.append(box);
      }
    }catch(err){if(orgReq===organizationRequest&&currentOrg===orgId)area.textContent=err?.message||'Tekrarlayanlar bulunamadı.';}
  };
  // CSV/XLSX import flow (REH-050): file -> preview (column mapping) -> hash-bound confirm.
  let importState=null;
  const importStatus=()=>el('company-contacts-import-status');
  async function runImportPreview(orgId){
    const startReq=organizationRequest;
    const area=el('company-contact-import-area');
    area.hidden=false;area.replaceChildren();
    importStatus().textContent='Önizleme hazırlanıyor…';
    const body={organization_id:orgId,format:importState.format,column_map:importState.columnMap};
    if(importState.format==='xlsx')body.content_base64=importState.base64;
    else body.content_text=importState.contentText;
    const data=await api('/organization/contacts/import',{method:'POST',body:JSON.stringify(body)});
    if(startReq!==organizationRequest||currentOrg!==orgId)return;
    importState.contentHash=data.content_hash||null;
    const headers=Array.isArray(data.headers)?data.headers:[];
    const guess=(field)=>{
      const probes={display_name:['ad','name','unvan','firma'],first_name:['ad','first'],last_name:['soyad','last'],legal_name:['unvan','legal','firma'],contact_type:['tür','tur','type'],business_email:['eposta','mail'],business_phone:['telefon','phone'],company_alias:['takma','alias'],tax_office:['vergi daire'],tax_number:['vergi no','vkn'],notes:['not','note']};
      const words=probes[field]||[];
      for(const h of headers){const low=String(h).toLocaleLowerCase('tr-TR');if(words.some(w=>low.includes(w)))return h;}
      return '';
    };
    const fields=[['display_name','Görünen ad'],['first_name','Ad'],['last_name','Soyad'],['legal_name','Ticari unvan'],['contact_type','Tür'],['business_email','E-posta'],['business_phone','Telefon'],['company_alias','Şirket takma adı'],['tax_office','Vergi dairesi'],['tax_number','Vergi no'],['notes','Not']];
    for(const [field,labelText] of fields){
      const lab=document.createElement('label');lab.className='da-label';lab.textContent=labelText;
      const sel=document.createElement('select');sel.className='da-input';sel.dataset.field=field;sel.setAttribute('aria-label',labelText+' sütunu');
      const noneOpt=document.createElement('option');noneOpt.value='';noneOpt.textContent='— yok —';sel.append(noneOpt);
      for(const h of headers){const o=document.createElement('option');o.value=h;o.textContent=h;sel.append(o);}
      sel.value=importState.columnMap[field]||guess(field);
      lab.append(sel);area.append(lab);
    }
    const rows=Array.isArray(data.rows)?data.rows:[];
    const counts={};
    for(const r of rows)counts[r.status]=(counts[r.status]||0)+1;
    const summary=document.createElement('div');summary.className='da-muted-note';
    summary.textContent='Önizleme: '+rows.length+' satır — '+Object.entries(counts).map(([k,v])=>k+': '+v).join(', ');
    area.append(summary);
    const actions=document.createElement('div');actions.className='da-action-row';
    const previewBtn=document.createElement('button');previewBtn.type='button';previewBtn.className='da-btn da-btn-sm';previewBtn.textContent='Sütun Eşlemesini Önizle';
    previewBtn.onclick=async()=>{
      importState.columnMap=collectImportMap();
      try{await runImportPreview(orgId);}catch(err){if(organizationRequest===startReq)importStatus().textContent=err?.message||'Önizleme başarısız.';}
    };
    const confirmBtn=document.createElement('button');confirmBtn.type='button';confirmBtn.className='da-btn da-btn-primary da-btn-sm';confirmBtn.textContent='Onayla ve İçe Aktar';
    confirmBtn.onclick=async()=>{
      if(currentOrg!==orgId||organizationRequest!==startReq)return;
      if(!importState.contentHash){importStatus().textContent='Önce önizleme oluşturun.';return;}
      if(!confirm('İçe aktarma onaylansın mı?'))return;
      // A3: confirm always sends the currently visible mapping, never a
      // stale/empty one collected only by the preview button.
      importState.columnMap=collectImportMap();
      const clickReq=organizationRequest;
      const body2={action:'confirm',organization_id:orgId,format:importState.format,column_map:importState.columnMap,import_id:importState.importId,content_hash:importState.contentHash};
      if(importState.format==='xlsx')body2.content_base64=importState.base64;
      else body2.content_text=importState.contentText;
      try{
        const res=await api('/organization/contacts/import',{method:'POST',body:JSON.stringify(body2)});
        if(clickReq!==organizationRequest||currentOrg!==orgId)return;
        const created=Array.isArray(res?.created)?res.created.length:0;
        const skipped=Array.isArray(res?.skipped)?res.skipped.length:0;
        importStatus().textContent='İçe aktarma tamam: oluşturuldu '+created+', atlandı '+skipped+'.';
        void loadContacts(orgId,organizationRequest);
        if(typeof refreshQuoteTargets==='function')void refreshQuoteTargets(orgId,organizationRequest);
      }catch(err){if(clickReq===organizationRequest&&currentOrg===orgId)importStatus().textContent=err?.message||'İçe aktarma başarısız.';}
    };
    actions.append(previewBtn,confirmBtn);
    area.append(actions);
    importStatus().textContent='';
  }
  function collectImportMap(){
    const map={};
    const area=el('company-contact-import-area');
    area.querySelectorAll('select[data-field]').forEach(sel=>{if(sel.value)map[sel.dataset.field]=sel.value;});
    return map;
  }
  const importFileInput=el('company-contact-import-file');
  if(importFileInput)importFileInput.onchange=async()=>{
    const file=importFileInput.files&&importFileInput.files[0];
    if(!file)return;
    const orgId=currentOrg;
    if(!orgId){importStatus().textContent='Önce bir kuruluş seçin.';return;}
    const isXlsx=/\.xlsx$/i.test(file.name);
    const buf=new Uint8Array(await file.arrayBuffer());
    let base64='';
    for(let i=0;i<buf.length;i+=0x8000){base64+=String.fromCharCode.apply(null,buf.subarray(i,Math.min(i+0x8000,buf.length)));}
    importState={format:isXlsx?'xlsx':'csv',base64:btoa(base64),contentText:isXlsx?null:await file.text(),columnMap:{},contentHash:null,importId:'imp-'+Date.now()+'-'+Math.random().toString(36).slice(2,10)};
    try{await runImportPreview(orgId);}
    catch(err){importStatus().textContent=err?.message||'Dosya okunamadı.';}
  };
`;
