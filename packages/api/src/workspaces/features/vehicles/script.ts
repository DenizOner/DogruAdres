// Kişisel konsol istemci betiği: vehicles.ts
export const scriptVehicles: string = `  let vehicleRequest=0,vehicleFormSeq=0,vehicleSubmitSeq=0,vehicleContactsReq=0,vehicleOrdersReq=0,vehicleContactSubmitSeq=0,vehicleOrderSubmitSeq=0,vehicleItems=[],vehicleCanCreate=false,vehicleCanUpdate=false,vehicleCanDelete=false,vehicleContactsCanUpdate=false,editingVehicleId='',detailVehicleId='',contactsLoadedVehicleId='',ordersLoadedVehicleId='',vehicleSubmitting=false;
  function setDetailFormState(formId,enabled){
    const f=el(formId);
    if(!f)return;
    f.hidden=!enabled;
    f.disabled=!enabled;
    if(typeof f.querySelectorAll==='function'){
      for(const c of f.querySelectorAll('select,input,button'))c.disabled=!enabled;
    }
  }
  const P1_RE=/^[A-Za-z0-9 \\u00a0-]*$/,C1_RE=/^[A-Za-z0-9./-]*$/,AUX_RE=/[\\p{Cc}\\p{Cf}\\p{Cs}\\p{Zl}\\p{Zp}\\u034f\\u115f\\u1160\\u17b4\\u17b5\\u3164\\ufe00-\\ufe0f\\uffa0\\u{e0100}-\\u{e01ef}]/u;
  function platePreviewKey(v){
    if(!v||[...v].length>64||!P1_RE.test(v))return '';
    return v.replace(/[ \\u00a0-]/g,'').toUpperCase();
  }
  function vinPreviewKey(v){
    if(!v||[...v].length>128)return '';
    const t=v.replace(/^ +| +$/g,'');
    return t&&C1_RE.test(t)?t.toUpperCase():'';
  }
  function updateVehiclePreviews(){
    const pk=platePreviewKey(el('company-vehicle-plate').value||'');
    const pp=el('company-vehicle-plate-preview');
    pp.hidden=!pk;pp.textContent=pk?'Normalize plaka anahtarı: '+pk:'';
    const vk=vinPreviewKey(el('company-vehicle-vin').value||'');
    const vp=el('company-vehicle-vin-preview');
    vp.hidden=!vk;vp.textContent=vk?'Normalize şasi anahtarı: '+vk:'';
  }
  function closeVehicleDetail(){
    ++vehicleContactsReq;++vehicleOrdersReq;++vehicleContactSubmitSeq;++vehicleOrderSubmitSeq;
    detailVehicleId='';contactsLoadedVehicleId='';ordersLoadedVehicleId='';vehicleContactsCanUpdate=false;
    el('company-vehicle-detail-card').hidden=true;
    el('company-vehicle-detail-fields').replaceChildren();
    const edBtn=el('company-vehicle-detail-edit');if(edBtn)edBtn.onclick=null;
    const dlBtn=el('company-vehicle-detail-delete');if(dlBtn)dlBtn.onclick=null;
    const oSel=el('company-vehicle-order-item-select');if(oSel)oSel.onchange=null;
    for(const id of ['company-vehicle-contacts-list','company-vehicle-contact-select','company-vehicle-orders-list','company-vehicle-order-item-select']){
      const n=el(id);if(n&&typeof n.replaceChildren==='function')n.replaceChildren();
    }
    for(const id of ['company-vehicle-contacts-status','company-vehicle-orders-status']){
      const n=el(id);if(n)n.textContent='';
    }
    for(const fid of ['company-vehicle-contact-link-form','company-vehicle-order-assign-form']){
      const f=el(fid);if(f&&typeof f.reset==='function')f.reset();
      setDetailFormState(fid,false);
    }
    if(typeof clearVehicleQuotes==='function')clearVehicleQuotes();
  }
  function closeVehicleForm(){
    ++vehicleFormSeq;
    editingVehicleId='';
    const f=el('company-vehicle-form');
    f.hidden=true;
    if(typeof f.reset==='function')f.reset();
    el('company-vehicle-form-error').textContent='';
    el('company-vehicle-submit').disabled=false;
    el('company-vehicle-cancel').disabled=false;
    updateVehiclePreviews();
  }
  function clearCompanyVehicles(){
    ++vehicleRequest;++vehicleFormSeq;++vehicleSubmitSeq;++vehicleContactsReq;++vehicleOrdersReq;++vehicleContactSubmitSeq;++vehicleOrderSubmitSeq;
    vehicleItems=[];vehicleCanCreate=false;vehicleCanUpdate=false;vehicleCanDelete=false;vehicleSubmitting=false;contactsLoadedVehicleId='';ordersLoadedVehicleId='';
    el('company-vehicles-search').value='';
    el('company-vehicles-status').textContent='';
    el('company-vehicles-list').replaceChildren();
    const archToggle=el('company-vehicles-show-archived');if(archToggle)archToggle.checked=false;
    closeVehicleDetail();
    closeVehicleForm();
  }
  let detailVehicleArchived=false;
  function openVehicleDetail(v){
    if(vehicleSubmitting)return;
    closeVehicleForm();
    ++vehicleContactsReq;++vehicleOrdersReq;++vehicleContactSubmitSeq;++vehicleOrderSubmitSeq;
    contactsLoadedVehicleId='';ordersLoadedVehicleId='';vehicleContactsCanUpdate=false;
    setDetailFormState('company-vehicle-contact-link-form',false);
    setDetailFormState('company-vehicle-order-assign-form',false);
    detailVehicleId=v.id;
    detailVehicleArchived=Boolean(v.deleted_at);
    const dl=el('company-vehicle-detail-fields');dl.replaceChildren();
    const pairs=[
      ['Plaka',v.plate||'—'],['Normalize Plaka',v.plate_key||'—'],
      ['Şasi No / VIN',v.vin||'—'],['Normalize VIN',v.vin_key||'—'],
      ['Marka',v.make||'—'],['Model',v.model||'—'],
      ['Model Yılı',v.model_year!=null?String(v.model_year):'—'],['Etiket / Not',v.label||'—'],
      ['Durum',detailVehicleArchived?'Arşivli (Salt Okunur)':'Aktif'],
      ['Kayıt Tarihi',v.created_at?new Date(v.created_at).toLocaleString('tr-TR'):'—']
    ];
    for(const [k,val] of pairs){
      const wrap=document.createElement('div');
      const dt=document.createElement('dt');dt.style.fontWeight='600';dt.style.fontSize='.8rem';dt.textContent=k;
      const dd=document.createElement('dd');dd.style.margin='0';dd.textContent=val;
      wrap.append(dt,dd);dl.append(wrap);
    }
    const editBtn=el('company-vehicle-detail-edit');
    if(editBtn){editBtn.hidden=detailVehicleArchived||!vehicleCanUpdate;editBtn.onclick=()=>openVehicleForm(v);}
    const delBtn=el('company-vehicle-detail-delete');
    delBtn.hidden=detailVehicleArchived||!vehicleCanDelete;
    el('company-vehicle-detail-card').hidden=false;
    delBtn.onclick=()=>void archiveCompanyVehicle(v);
    if(typeof loadVehicleContacts==='function')void loadVehicleContacts(v.id);
    if(typeof loadVehicleOrders==='function')void loadVehicleOrders(v.id);
    if(typeof loadVehicleQuotes==='function')void loadVehicleQuotes(v.id);
  }
  // The vehicle contact selector is a full-list control, not a first-page
  // preview. Rehber is cursor-paged, so fetch every active page before
  // enabling the link form; silently omitting later contacts would make
  // otherwise valid cards impossible to link to a vehicle.
  async function loadAllActiveVehicleContacts(orgId){
    const contactsById=new Map(),seenCursors=new Set();
    let cursor=null;
    while(true){
      // Stop fetching as soon as the user switches Organization.
      if(orgId!==currentOrg)return [];
      let path='/organization/contacts?organization='+encodeURIComponent(orgId)+'&status=active&limit=100';
      if(cursor)path+='&cursor='+encodeURIComponent(cursor);
      const response=await api(path);
      if(!response||!Array.isArray(response.contacts)||!response.page||typeof response.page.has_more!=='boolean'){
        throw new Error('Rehber kişi sayfalaması doğrulanamadı.');
      }
      for(const contact of response.contacts){
        if(contact&&contact.id&&contact.status==='active')contactsById.set(String(contact.id),contact);
      }
      if(!response.page.has_more)return [...contactsById.values()];
      const nextCursor=response.page.next_cursor;
      if(typeof nextCursor!=='string'||!nextCursor||nextCursor===cursor||seenCursors.has(nextCursor)){
        throw new Error('Rehber kişi sayfalaması tamamlanamadı; yinelenen veya eksik imleç alındı.');
      }
      seenCursors.add(nextCursor);
      cursor=nextCursor;
    }
  }
  async function loadVehicleContacts(vehicleId,preservedStatus){
    const org=currentOrg,epoch=(typeof viewEpoch!=='undefined'?viewEpoch:0),orgReq=(typeof organizationRequest!=='undefined'?organizationRequest:0);
    const list=el('company-vehicle-contacts-list'),st=el('company-vehicle-contacts-status'),sel=el('company-vehicle-contact-select');
    if(!org||!vehicleId||!list||!st||detailVehicleId!==vehicleId)return;
    const reqId=++vehicleContactsReq;
    contactsLoadedVehicleId='';vehicleContactsCanUpdate=false;
    setDetailFormState('company-vehicle-contact-link-form',false);
    list.replaceChildren();if(sel&&typeof sel.replaceChildren==='function')sel.replaceChildren();
    st.textContent=preservedStatus||'Bağlı kişiler yükleniyor…';
    try{
      const [linksRes,active]=await Promise.all([
        api('/organization/vehicles/contacts?organization='+encodeURIComponent(org)+'&vehicle_id='+encodeURIComponent(vehicleId)+'&include_history=true'),
        typeof loadAllQuoteContacts==='function'
          ?loadAllQuoteContacts(org)
          :loadAllActiveVehicleContacts(org)
      ]);
      if(epoch!==(typeof viewEpoch!=='undefined'?viewEpoch:0)||orgReq!==(typeof organizationRequest!=='undefined'?organizationRequest:0)||reqId!==vehicleContactsReq||currentOrg!==org||detailVehicleId!==vehicleId)return;
      vehicleContactsCanUpdate = vehicleCanUpdate && linksRes?.permissions?.contacts_update === true;
      list.replaceChildren();
      if(sel){
        sel.replaceChildren();
        if(!active.length){
          const opt=document.createElement('option');opt.value='';opt.textContent='Önce Kuruluş Rehberine kişi ekleyin';sel.append(opt);
        }else{
          for(const c of active){
            const opt=document.createElement('option');opt.value=c.id;opt.textContent=c.display_name+' ('+c.contact_type+')';sel.append(opt);
          }
        }
      }
      const items=linksRes.contacts||[];
      st.textContent=preservedStatus||(items.length?'Toplam '+items.length+' kişi bağlantısı.':'Bu araca bağlı kişi yok.');
      const roleLabels={driver:'Sürücü',owner:'Araç Sahibi',manager:'Filo Sorumlusu',contact:'İlgili Kişi'};
      for(const item of items){
        const li=document.createElement('li');
        const label=(item.contact?item.contact.display_name:item.contact_id)+' — '+(roleLabels[item.role_label]||item.role_label)+(item.contact&&item.contact.status==='archived'?' [Arşivli Kişi]':'')+(item.unlinked_at?' [Geçmiş Bağ]':'');
        const span=document.createElement('span');span.textContent=label;li.append(span);
        if(!item.unlinked_at&&!detailVehicleArchived&&vehicleCanUpdate&&vehicleContactsCanUpdate){
          const rm=document.createElement('button');rm.type='button';rm.className='da-btn da-btn-sm';rm.textContent='Bağı Kaldır';
          rm.onclick=async()=>{
            const subSeq=++vehicleContactSubmitSeq;
            rm.disabled=true;
            try{
              await api('/organization/vehicles/contacts?organization='+encodeURIComponent(org)+'&vehicle_id='+encodeURIComponent(vehicleId)+'&contact_id='+encodeURIComponent(item.contact_id),{method:'DELETE'});
              if(epoch!==(typeof viewEpoch!=='undefined'?viewEpoch:0)||orgReq!==(typeof organizationRequest!=='undefined'?organizationRequest:0)||subSeq!==vehicleContactSubmitSeq||currentOrg!==org||detailVehicleId!==vehicleId)return;
              await loadVehicleContacts(vehicleId);
            }catch(err){
              if(epoch!==(typeof viewEpoch!=='undefined'?viewEpoch:0)||orgReq!==(typeof organizationRequest!=='undefined'?organizationRequest:0)||subSeq!==vehicleContactSubmitSeq||currentOrg!==org||detailVehicleId!==vehicleId)return;
              const msg=err?.message||'Bağ kaldırılamadı.';
              if(err&&err.uncertain){await loadVehicleContacts(vehicleId,msg);return;}
              st.textContent=msg;rm.disabled=false;
            }
          };
          li.append(rm);
        }
        list.append(li);
      }
      if(!detailVehicleArchived&&vehicleCanUpdate&&vehicleContactsCanUpdate&&active.length>0){
        contactsLoadedVehicleId=vehicleId;
        setDetailFormState('company-vehicle-contact-link-form',true);
      }else{
        contactsLoadedVehicleId='';
        setDetailFormState('company-vehicle-contact-link-form',false);
      }
    }catch(err){
      if(epoch!==(typeof viewEpoch!=='undefined'?viewEpoch:0)||orgReq!==(typeof organizationRequest!=='undefined'?organizationRequest:0)||reqId!==vehicleContactsReq||currentOrg!==org||detailVehicleId!==vehicleId)return;
      contactsLoadedVehicleId='';vehicleContactsCanUpdate=false;
      setDetailFormState('company-vehicle-contact-link-form',false);
      list.replaceChildren();if(sel&&typeof sel.replaceChildren==='function')sel.replaceChildren();
      st.textContent=preservedStatus||err?.message||'Bağlı kişiler okunamadı.';
    }
  }
  if(el('company-vehicle-contact-link-form')){
    el('company-vehicle-contact-link-form').onsubmit=async e=>{
      e.preventDefault();
      const org=currentOrg,vid=detailVehicleId,epoch=(typeof viewEpoch!=='undefined'?viewEpoch:0),orgReq=(typeof organizationRequest!=='undefined'?organizationRequest:0),st=el('company-vehicle-contacts-status');
      if(!org||!vid||contactsLoadedVehicleId!==vid||!vehicleCanUpdate||!vehicleContactsCanUpdate)return;
      const subSeq=++vehicleContactSubmitSeq;
      const fd=new FormData(e.target);
      const cid=String(fd.get('contact_id')||'').trim();
      if(!cid){if(st)st.textContent='Lütfen geçerli bir rehber kişisi seçin.';return;}
      setDetailFormState('company-vehicle-contact-link-form',false);
      try{
        await api('/organization/vehicles/contacts',{method:'POST',body:JSON.stringify({
          organization_id:org,vehicle_id:vid,contact_id:cid,role_label:String(fd.get('role_label')||'contact')
        })});
        if(epoch!==(typeof viewEpoch!=='undefined'?viewEpoch:0)||orgReq!==(typeof organizationRequest!=='undefined'?organizationRequest:0)||subSeq!==vehicleContactSubmitSeq||currentOrg!==org||detailVehicleId!==vid)return;
        await loadVehicleContacts(vid);
      }catch(err){
        if(epoch!==(typeof viewEpoch!=='undefined'?viewEpoch:0)||orgReq!==(typeof organizationRequest!=='undefined'?organizationRequest:0)||subSeq!==vehicleContactSubmitSeq||currentOrg!==org||detailVehicleId!==vid)return;
        const msg=err?.message||'Kişi araca bağlanamadı.';
        if(err&&(err.uncertain||err.httpStatus>=500||err.data?.compensated===false)){
          await loadVehicleContacts(vid,msg);
          return;
        }
        if(contactsLoadedVehicleId===vid&&vehicleCanUpdate&&vehicleContactsCanUpdate)setDetailFormState('company-vehicle-contact-link-form',true);
        if(st)st.textContent=msg;
      }
    };
  }
  async function loadVehicleOrders(vehicleId,preservedStatus){
    const org=currentOrg,epoch=(typeof viewEpoch!=='undefined'?viewEpoch:0),orgReq=(typeof organizationRequest!=='undefined'?organizationRequest:0);
    const list=el('company-vehicle-orders-list'),st=el('company-vehicle-orders-status'),sel=el('company-vehicle-order-item-select');
    if(!org||!vehicleId||!list||!st||detailVehicleId!==vehicleId)return;
    const reqId=++vehicleOrdersReq;
    ordersLoadedVehicleId='';
    setDetailFormState('company-vehicle-order-assign-form',false);
    list.replaceChildren();if(sel&&typeof sel.replaceChildren==='function'){sel.onchange=null;sel.replaceChildren();}
    st.textContent=preservedStatus||'Satın alma geçmişi yükleniyor…';
    try{
      const res=await api('/organization/vehicles/orders?organization='+encodeURIComponent(org)+'&vehicle_id='+encodeURIComponent(vehicleId)+'&include_history=true&include_available=true');
      if(epoch!==(typeof viewEpoch!=='undefined'?viewEpoch:0)||orgReq!==(typeof organizationRequest!=='undefined'?organizationRequest:0)||reqId!==vehicleOrdersReq||currentOrg!==org||detailVehicleId!==vehicleId)return;
      const items=res.assignments||[];
      const liveByItem=new Map();
      for(const a of items){if(a&&!a.unassigned_at&&a.order_item_id)liveByItem.set(a.order_item_id,a);}
      const avail=Array.isArray(res.available_items)?res.available_items:[];
      if(sel){
        sel.replaceChildren();
        if(!avail.length){
          const opt=document.createElement('option');opt.value='';
          opt.textContent=res.available_items_unavailable
            ? 'Sipariş kalemleri okunamadı; yeniden deneyin'
            : 'Atanabilir sipariş kalemi yok';
          sel.append(opt);
        }else{
          const ph=document.createElement('option');ph.value='';ph.textContent='Sipariş kalemi seçin…';sel.append(ph);
          for(const item of avail){
            const opt=document.createElement('option');
            opt.value=JSON.stringify({order_group_id:item.order_group_id,order_id:item.order_id,order_item_id:item.order_item_id});
            const disp=item.order_display_id!=null?'#'+item.order_display_id+' — ':'';
            const cur=liveByItem.get(item.order_item_id);
            const curTag=cur?' [Bu araçta: '+cur.quantity+' adet — seçince güncellenir]':'';
            opt.textContent=disp+item.item_title+' (Kalan: '+item.remaining_quantity+'/'+item.total_quantity+' adet)'+curTag;
            sel.append(opt);
          }
        }
        sel.onchange=()=>{
          if(epoch!==(typeof viewEpoch!=='undefined'?viewEpoch:0)||orgReq!==(typeof organizationRequest!=='undefined'?organizationRequest:0)||currentOrg!==org||detailVehicleId!==vehicleId)return;
          const f=el('company-vehicle-order-assign-form');
          const btn=f&&typeof f.querySelector==='function'?f.querySelector('button[type="submit"]'):null;
          const qtyIn=f&&typeof f.querySelector==='function'?f.querySelector('input[name="quantity"]'):null;
          const noteIn=f&&typeof f.querySelector==='function'?f.querySelector('input[name="notes"]'):null;
          let ref=null;try{ref=JSON.parse(String(sel.value||''));}catch{}
          const cur=ref&&ref.order_item_id?liveByItem.get(ref.order_item_id):null;
          if(cur){
            if(qtyIn)qtyIn.value=String(cur.quantity);
            if(noteIn)noteIn.value=cur.notes||'';
            if(btn)btn.textContent='Mevcut Atamayı Güncelle';
            if(st)st.textContent='Bu kalem bu araca zaten '+cur.quantity+' adet atanmış; gönderilen adet toplam miktarı günceller.';
          }else{
            if(qtyIn)qtyIn.value='1';
            if(noteIn)noteIn.value='';
            if(btn)btn.textContent='Araca Ata';
          }
        };
      }
      list.replaceChildren();
      const availabilityStatus=res.available_items_unavailable
        ? 'Sipariş kalemleri okunamadı. Atama geçmişi gösteriliyor; listeyi yenileyin.'
        : res.available_items_truncated
          ? 'İlk 5.000 sipariş grubu tarandı. Daha eski siparişlerde ek kalemler bulunabilir.'
          : '';
      st.textContent=preservedStatus||availabilityStatus||(items.length?'Toplam '+items.length+' sipariş kalemi ataması.':'Bu araca atanmış sipariş kalemi yok.');
      for(const item of items){
        const li=document.createElement('li');
        const disp=item.order_display_id_snapshot!=null?'#'+item.order_display_id_snapshot:item.order_id;
        const price=item.unit_price_snapshot_try!=null?' ('+item.unit_price_snapshot_try+' TRY)':'';
        const rawStatus=String(item.order_status_snapshot||'').toLowerCase();
        const statusLabel=rawStatus==='canceled'||rawStatus==='cancelled'?'İptal Edildi':rawStatus==='returned'||rawStatus==='refunded'?'İade':rawStatus==='completed'?'Tamamlandı':(item.order_status_snapshot||'');
        const statusTag=statusLabel?' [Sipariş: '+statusLabel+']':'';
        const note=item.notes?' — '+item.notes:'';
        const hist=item.unassigned_at?' [Geçmiş Kayıt]':'';
        const span=document.createElement('span');
        span.textContent=disp+' — '+item.item_title_snapshot+' × '+item.quantity+price+statusTag+note+hist;
        li.append(span);
        if(!item.unassigned_at&&!detailVehicleArchived&&vehicleCanUpdate){
          const rm=document.createElement('button');rm.type='button';rm.className='da-btn da-btn-sm';rm.textContent='Atamayı Kaldır';
          rm.onclick=async()=>{
            const subSeq=++vehicleOrderSubmitSeq;
            rm.disabled=true;
            try{
              await api('/organization/vehicles/orders',{method:'DELETE',body:JSON.stringify({
                organization_id:org,vehicle_id:vehicleId,order_item_id:item.order_item_id
              })});
              if(epoch!==(typeof viewEpoch!=='undefined'?viewEpoch:0)||orgReq!==(typeof organizationRequest!=='undefined'?organizationRequest:0)||subSeq!==vehicleOrderSubmitSeq||currentOrg!==org||detailVehicleId!==vehicleId)return;
              await loadVehicleOrders(vehicleId);
            }catch(err){
              if(epoch!==(typeof viewEpoch!=='undefined'?viewEpoch:0)||orgReq!==(typeof organizationRequest!=='undefined'?organizationRequest:0)||subSeq!==vehicleOrderSubmitSeq||currentOrg!==org||detailVehicleId!==vehicleId)return;
              const msg=err?.message||'Atama kaldırılamadı.';
              if(err&&err.uncertain){await loadVehicleOrders(vehicleId,msg);return;}
              st.textContent=msg;rm.disabled=false;
            }
          };
          li.append(rm);
        }
        list.append(li);
      }
      if(!detailVehicleArchived&&vehicleCanUpdate&&avail.length>0){
        ordersLoadedVehicleId=vehicleId;
        setDetailFormState('company-vehicle-order-assign-form',true);
      }else{
        ordersLoadedVehicleId='';
        setDetailFormState('company-vehicle-order-assign-form',false);
      }
    }catch(err){
      if(epoch!==(typeof viewEpoch!=='undefined'?viewEpoch:0)||orgReq!==(typeof organizationRequest!=='undefined'?organizationRequest:0)||reqId!==vehicleOrdersReq||currentOrg!==org||detailVehicleId!==vehicleId)return;
      ordersLoadedVehicleId='';
      setDetailFormState('company-vehicle-order-assign-form',false);
      list.replaceChildren();if(sel&&typeof sel.replaceChildren==='function'){sel.onchange=null;sel.replaceChildren();}
      st.textContent=preservedStatus||err?.message||'Satın alma geçmişi okunamadı.';
    }
  }
  if(el('company-vehicle-order-assign-form')){
    el('company-vehicle-order-assign-form').onsubmit=async e=>{
      e.preventDefault();
      const org=currentOrg,vid=detailVehicleId,epoch=(typeof viewEpoch!=='undefined'?viewEpoch:0),orgReq=(typeof organizationRequest!=='undefined'?organizationRequest:0),st=el('company-vehicle-orders-status');
      if(!org||!vid||ordersLoadedVehicleId!==vid||!vehicleCanUpdate)return;
      const subSeq=++vehicleOrderSubmitSeq;
      const fd=new FormData(e.target);
      let refObj=null;
      try{refObj=JSON.parse(String(fd.get('order_item_ref')||''));}catch{}
      const ogId=String(refObj&&refObj.order_group_id||'').trim();
      const ordId=String(refObj&&refObj.order_id||'').trim();
      const itemId=String(refObj&&refObj.order_item_id||'').trim();
      const qty=Number(fd.get('quantity')||1);
      const notesRaw=String(fd.get('notes')||'').trim();
      if(!ogId||!ordId||!itemId||!Number.isSafeInteger(qty)||qty<1){
        if(st)st.textContent='Lütfen geçerli bir sipariş kalemi ve adet seçin.';return;
      }
      setDetailFormState('company-vehicle-order-assign-form',false);
      try{
        await api('/organization/vehicles/orders',{method:'POST',body:JSON.stringify({
          organization_id:org,vehicle_id:vid,order_group_id:ogId,order_id:ordId,order_item_id:itemId,
          quantity:qty,notes:notesRaw||null
        })});
        if(epoch!==(typeof viewEpoch!=='undefined'?viewEpoch:0)||orgReq!==(typeof organizationRequest!=='undefined'?organizationRequest:0)||subSeq!==vehicleOrderSubmitSeq||currentOrg!==org||detailVehicleId!==vid)return;
        if(typeof e.target.reset==='function')e.target.reset();
        await loadVehicleOrders(vid);
      }catch(err){
        if(epoch!==(typeof viewEpoch!=='undefined'?viewEpoch:0)||orgReq!==(typeof organizationRequest!=='undefined'?organizationRequest:0)||subSeq!==vehicleOrderSubmitSeq||currentOrg!==org||detailVehicleId!==vid)return;
        const msg=err?.message||'Sipariş kalemi araca atanamadı.';
        if(err&&(err.uncertain||err.httpStatus>=500)){
          await loadVehicleOrders(vid,msg);
          return;
        }
        if(ordersLoadedVehicleId===vid&&vehicleCanUpdate)setDetailFormState('company-vehicle-order-assign-form',true);
        if(st)st.textContent=msg;
      }
    };
  }
  function openVehicleForm(v){
    if(vehicleSubmitting||(v&&!vehicleCanUpdate)||(!v&&!vehicleCanCreate))return;
    ++vehicleFormSeq;
    closeVehicleDetail();
    editingVehicleId=v?v.id:'';
    el('company-vehicle-form-title').textContent=v?'Aracı Düzenle':'Yeni Araç Ekle';
    el('company-vehicle-form-error').textContent='';
    el('company-vehicle-plate').value=v&&v.plate?v.plate:'';
    el('company-vehicle-vin').value=v&&v.vin?v.vin:'';
    el('company-vehicle-make').value=v&&v.make?v.make:'';
    el('company-vehicle-model').value=v&&v.model?v.model:'';
    el('company-vehicle-year').value=v&&v.model_year!=null?String(v.model_year):'';
    el('company-vehicle-label').value=v&&v.label?v.label:'';
    updateVehiclePreviews();
    el('company-vehicle-form').hidden=false;
    el('company-vehicle-plate').focus();
  }
  function renderCompanyVehicles(){
    const list=el('company-vehicles-list');list.replaceChildren();
    const rawQ=el('company-vehicles-search').value||'';
    const q=rawQ.trim().toLowerCase();
    const pq=P1_RE.test(rawQ)?rawQ.replace(/[ \\u00a0-]/g,'').toUpperCase():'';
    const filtered=vehicleItems.filter(v=>{
      if(!q&&!pq)return true;
      return (pq&&q&&v.plate&&v.plate.toLowerCase().includes(q))||(pq&&v.plate_key&&v.plate_key.includes(pq))||
        (q&&v.vin&&v.vin.toLowerCase().includes(q))||(q&&v.vin_key&&v.vin_key.toLowerCase().includes(q))||
        (q&&v.make&&v.make.toLowerCase().includes(q))||(q&&v.model&&v.model.toLowerCase().includes(q))||
        (q&&v.label&&v.label.toLowerCase().includes(q))||(q&&v.model_year&&String(v.model_year).includes(q));
    });
    if(!filtered.length){
      const empty=document.createElement('li');empty.textContent=vehicleItems.length?'Aramaya uygun araç bulunamadı.':'Henüz kayıtlı şirket aracı yok.';
      list.append(empty);return;
    }
    const canDel=vehicleCanDelete,canEdit=vehicleCanUpdate;
    for(const v of filtered){
      const li=document.createElement('li');
      const row=document.createElement('div');
      const title=document.createElement('strong');
      title.textContent=(v.plate||v.vin||v.id)+(v.make||v.model?' — '+[v.make,v.model,v.model_year].filter(Boolean).join(' '):'')+(v.deleted_at?' [Arşivli]':'');
      const labelId=v.plate||v.vin||v.id;
      const btns=document.createElement('div');btns.className='da-action-row';
      const det=document.createElement('button');det.type='button';det.textContent='Detay';if(typeof det.setAttribute==='function')det.setAttribute('aria-label',labelId+' araç detay kartını aç');det.onclick=()=>openVehicleDetail(v);
      btns.append(det);
      if(!v.deleted_at&&canEdit){
        const edt=document.createElement('button');edt.type='button';edt.textContent='Düzenle';if(typeof edt.setAttribute==='function')edt.setAttribute('aria-label',labelId+' aracını düzenle');edt.onclick=()=>openVehicleForm(v);
        btns.append(edt);
      }
      if(canDel&&!v.deleted_at){
        const del=document.createElement('button');del.type='button';del.textContent='Arşivle';if(typeof del.setAttribute==='function')del.setAttribute('aria-label',labelId+' aracını arşivle');
        del.onclick=()=>void archiveCompanyVehicle(v);
        btns.append(del);
      }
      row.append(title,btns);li.append(row);
      if(v.label){const note=document.createElement('span');note.className='da-hint';note.textContent=v.label;li.append(note);}
      list.append(li);
    }
  }
  function syncVehicleCapabilityUi(){
    const createButton=el('company-vehicles-create-open');
    if(createButton)createButton.hidden=!vehicleCanCreate;
    if(detailVehicleId){
      const editButton=el('company-vehicle-detail-edit');
      const deleteButton=el('company-vehicle-detail-delete');
      if(editButton)editButton.hidden=detailVehicleArchived||!vehicleCanUpdate;
      if(deleteButton)deleteButton.hidden=detailVehicleArchived||!vehicleCanDelete;
    }
    const form=el('company-vehicle-form');
    if(form&&!form.hidden){
      const canSubmit=editingVehicleId?vehicleCanUpdate:vehicleCanCreate;
      el('company-vehicle-submit').disabled=vehicleSubmitting||!canSubmit;
    }
    renderCompanyVehicles();
  }
  async function loadCompanyVehicles(orgId,orgReq){
    vehicleCanCreate=false;vehicleCanUpdate=false;vehicleCanDelete=false;
    syncVehicleCapabilityUi();
    const req=++vehicleRequest,epoch=(typeof viewEpoch!=='undefined'?viewEpoch:0);
    el('company-vehicles-status').textContent='Araçlar yükleniyor…';
    try{
      const showArchived=Boolean(el('company-vehicles-show-archived')?.checked);
      const data=await api('/organization/vehicles?organization='+encodeURIComponent(orgId)+(showArchived?'&include_deleted=1':''));
      if(epoch!==(typeof viewEpoch!=='undefined'?viewEpoch:0)||orgReq!==organizationRequest||currentOrg!==orgId||req!==vehicleRequest)return;
      vehicleItems=Array.isArray(data.vehicles)?data.vehicles:[];
      vehicleCanCreate=data?.permissions?.vehicle_create===true;
      vehicleCanUpdate=data?.permissions?.vehicle_update===true;
      vehicleCanDelete=data?.permissions?.vehicle_delete===true;
      syncVehicleCapabilityUi();
      el('company-vehicles-status').textContent='Toplam '+vehicleItems.length+' araç kayıtlı.';
      if(detailVehicleId){
        const fresh=vehicleItems.find(x=>x.id===detailVehicleId);
        if(fresh)openVehicleDetail(fresh);
        else closeVehicleDetail();
      }
    }catch(e){
      if(epoch!==(typeof viewEpoch!=='undefined'?viewEpoch:0)||orgReq!==organizationRequest||currentOrg!==orgId||req!==vehicleRequest)return;
      vehicleItems=[];vehicleCanCreate=false;vehicleCanUpdate=false;vehicleCanDelete=false;
      syncVehicleCapabilityUi();
      // A denied/failed read is not an empty inventory; remove the rendered empty-state row.
      el('company-vehicles-list').replaceChildren();
      closeVehicleDetail();
      closeVehicleForm();
      el('company-vehicles-status').textContent=e&&e.httpStatus===403?'Bu kuruluşun araçlarını görme yetkiniz yok.':'Araç listesi yüklenemedi.';
    }
  }
  async function archiveCompanyVehicle(v){
    if(vehicleSubmitting||!currentOrg||!vehicleCanDelete)return;
    const labelId=v.plate||v.vin||v.id;
    if(typeof confirm==='function'&&!confirm(labelId+' kimlikli aracı arşivlemek istediğinizden emin misiniz?'))return;
    const targetOrg=currentOrg,epoch=(typeof viewEpoch!=='undefined'?viewEpoch:0),submitSeq=++vehicleSubmitSeq;
    vehicleSubmitting=true;el('company-vehicles-status').textContent='Araç arşivleniyor…';
    try{
      await api('/organization/vehicles?organization='+encodeURIComponent(targetOrg)+'&vehicle_id='+encodeURIComponent(v.id),{method:'DELETE'});
      if(epoch!==(typeof viewEpoch!=='undefined'?viewEpoch:0)||currentOrg!==targetOrg||submitSeq!==vehicleSubmitSeq)return;
      closeVehicleDetail();
      el('company-vehicles-status').textContent='Araç arşivlendi.';
      await loadCompanyVehicles(targetOrg,organizationRequest);
      if(typeof refreshQuoteTargets==='function')void refreshQuoteTargets(targetOrg,organizationRequest);
    }catch(e){
      if(epoch!==(typeof viewEpoch!=='undefined'?viewEpoch:0)||currentOrg!==targetOrg||submitSeq!==vehicleSubmitSeq)return;
      el('company-vehicles-status').textContent=e&&e.httpStatus===403?'Bu aracı arşivleme yetkiniz yok.':'Araç arşivlenemedi.';
    }finally{if(submitSeq===vehicleSubmitSeq)vehicleSubmitting=false;}
  }
  el('company-vehicles-search').oninput=()=>renderCompanyVehicles();
  if(el('company-vehicles-show-archived'))el('company-vehicles-show-archived').onchange=()=>{if(currentOrg)void loadCompanyVehicles(currentOrg,organizationRequest);};
  el('company-vehicles-create-open').onclick=()=>openVehicleForm(null);
  el('company-vehicles-create-open').hidden=!vehicleCanCreate;
  el('company-vehicles-refresh').onclick=()=>{if(currentOrg)void loadCompanyVehicles(currentOrg,organizationRequest);};
  el('company-vehicle-detail-close').onclick=()=>closeVehicleDetail();
  el('company-vehicle-cancel').onclick=()=>closeVehicleForm();
  el('company-vehicle-plate').oninput=()=>updateVehiclePreviews();
  el('company-vehicle-vin').oninput=()=>updateVehiclePreviews();
  el('company-vehicle-form').onsubmit=async ev=>{
    ev.preventDefault();
    if(vehicleSubmitting||!currentOrg||(editingVehicleId?!vehicleCanUpdate:!vehicleCanCreate))return;
    const targetOrg=currentOrg,epoch=(typeof viewEpoch!=='undefined'?viewEpoch:0),formSeq=vehicleFormSeq,submitSeq=++vehicleSubmitSeq,errEl=el('company-vehicle-form-error');
    errEl.textContent='';
    const rawPlate=el('company-vehicle-plate').value||'',rawVin=el('company-vehicle-vin').value||'';
    const rawMake=el('company-vehicle-make').value||'',rawModel=el('company-vehicle-model').value||'',rawLabel=el('company-vehicle-label').value||'';
    const rawYear=(el('company-vehicle-year').value||'').trim();
    if(rawPlate&&([...rawPlate].length>64||!P1_RE.test(rawPlate))){errEl.textContent='Plaka yalnızca İngilizce harf (A-Z), rakam, boşluk ve tire içerebilir.';return;}
    const outerVin=rawVin.replace(/^ +| +$/g,'');
    if(rawVin&&([...rawVin].length>128||(outerVin&&!C1_RE.test(outerVin)))){errEl.textContent='Şasi no yalnızca İngilizce harf (A-Z), rakam, ., / ve - içerebilir.';return;}
    const pk=platePreviewKey(rawPlate),vk=vinPreviewKey(rawVin);
    if(!pk&&!vk){errEl.textContent='En az bir geçerli Plaka veya Şasi No girilmelidir.';return;}
    for(const [val,lbl] of [[rawMake,'Marka'],[rawModel,'Model'],[rawLabel,'Etiket']]){
      if(val&&([...val].length>100||AUX_RE.test(val))){errEl.textContent=lbl+' geçersiz karakter içeriyor veya 100 karakteri aşıyor.';return;}
    }
    if(rawYear){const yn=/^\\d{4}$/.test(rawYear)?Number(rawYear):NaN;if(!Number.isInteger(yn)||yn<1886||yn>2100){errEl.textContent='Model yılı 1886–2100 arası 4 haneli tam sayı olmalıdır.';return;}}
    const payload={},isEdit=!!editingVehicleId;
    if(rawPlate!=='')payload.plate=rawPlate;else if(isEdit)payload.plate=null;
    if(rawVin!=='')payload.vin=rawVin;else if(isEdit)payload.vin=null;
    if(rawMake!=='')payload.make=rawMake;else if(isEdit)payload.make=null;
    if(rawModel!=='')payload.model=rawModel;else if(isEdit)payload.model=null;
    if(rawLabel!=='')payload.label=rawLabel;else if(isEdit)payload.label=null;
    if(rawYear)payload.model_year=Number(rawYear);else if(isEdit)payload.model_year=null;
    vehicleSubmitting=true;
    el('company-vehicle-submit').disabled=true;
    el('company-vehicle-cancel').disabled=true;
    try{
      const url=isEdit?'/organization/vehicles?organization='+encodeURIComponent(targetOrg)+'&vehicle_id='+encodeURIComponent(editingVehicleId):'/organization/vehicles?organization='+encodeURIComponent(targetOrg);
      await api(url,{method:isEdit?'PATCH':'POST',body:JSON.stringify(payload)});
      if(epoch!==(typeof viewEpoch!=='undefined'?viewEpoch:0)||currentOrg!==targetOrg||formSeq!==vehicleFormSeq)return;
      closeVehicleForm();
      el('company-vehicles-status').textContent=isEdit?'Araç güncellendi.':'Araç eklendi.';
      await loadCompanyVehicles(targetOrg,organizationRequest);
      if(typeof refreshQuoteTargets==='function')void refreshQuoteTargets(targetOrg,organizationRequest);
    }catch(e){
      if(epoch!==(typeof viewEpoch!=='undefined'?viewEpoch:0)||currentOrg!==targetOrg||formSeq!==vehicleFormSeq)return;
      errEl.textContent=e&&e.httpStatus===409?'Bu plaka veya şasi no bu kuruluşta zaten kayıtlı.':(e&&e.message)||'Araç kaydedilemedi.';
    }finally{
      if(submitSeq===vehicleSubmitSeq){
        vehicleSubmitting=false;
        syncVehicleCapabilityUi();
        el('company-vehicle-cancel').disabled=false;
      }
    }
  };`;
