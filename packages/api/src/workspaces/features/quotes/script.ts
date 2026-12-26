// Kişisel konsol istemci betiği: quotes.ts
export const scriptQuotes: string = `  let quoteReq=0,vehicleQuotesReq=0,quoteTargetsReq=0,quoteSubmitSeq=0,quoteContactsLoadSeq=0,quoteContactsLoadPromise=null,quoteContactsLoadOrg='',quoteContactsCacheOrg='',quoteContactsCacheAt=0,quoteOrgRole='',quotesLoadedOrg='',vehicleQuotesLoadedId='',lastInitializedVehicleQuoteId='',quoteSubmitting=false,editingQuoteObj=null,sendingQuoteObj=null,cachedQuoteContacts=[],cachedQuoteVehicles=[],cachedQuoteSettings={};
  const quoteEpoch=()=>typeof viewEpoch!=='undefined'?viewEpoch:0;
  const quoteOrgReq=()=>typeof organizationRequest!=='undefined'?organizationRequest:0;
  const QUOTE_STATUS_LABELS={draft:'Taslak',approved:'Onaylı',sent:'Gönderildi',accepted:'Kabul Edildi',rejected:'Reddedildi',expired:'Süresi Doldu',cancelled:'İptal Edildi'};
  function setQuoteFormState(formId,enabled){
    const f=el(formId);
    if(!f)return;
    f.hidden=!enabled;
    f.disabled=!enabled;
    if(typeof f.querySelectorAll==='function'){
      for(const c of f.querySelectorAll('select,input,button,textarea'))c.disabled=!enabled;
    }
  }
  function parseTlToKurus(raw){
    let s=String(raw??'').trim();
    // Turkish format: 1.250,50 -> 1250.50 ; plain: 1250.50 or 1250,50
    if(s.includes(',')){
      const parts=s.split(',');
      if(parts.length!==2)return null;
      const intPart=parts[0].replace(/\./g,'');
      s=intPart+'.'+parts[1];
    }
    if(!/^\\d+(?:\\.\\d{1,2})?$/.test(s))return null;
    const parts=s.split('.');
    const whole=Number(parts[0]||'0');
    const frac=Number((parts[1]||'').padEnd(2,'0'));
    const k=whole*100+frac;
    if(!Number.isSafeInteger(k)||k<0||k>2147483647)return null;
    return k;
  }
  function newQuoteIdempotencyKey(){
    try{
      if(typeof crypto!=='undefined'&&crypto.randomUUID)return crypto.randomUUID();
    }catch(e){}
    return 'q'+Date.now().toString(36)+Math.random().toString(36).slice(2,14);
  }
  function buildItemRow(item,allowRemove){
    const row=document.createElement('div');
    row.className='da-form da-form-inline da-quote-item-row';
    const mk=(lblText,name,type,val,extra)=>{
      const l=document.createElement('label');l.className='da-label';l.textContent=lblText;
      const inp=document.createElement('input');inp.className='da-input';inp.name=name;inp.type=type;inp.value=val;
      if(extra)Object.assign(inp,extra);
      l.append(inp);return l;
    };
    row.append(
      mk('Kalem Açıklaması','item_description','text',item?.description||'',{maxLength:200,required:true,placeholder:'Parça / Hizmet'}),
      mk('Parça Kodu','part_code','text',item?.part_code||'',{maxLength:64,placeholder:'İsteğe bağlı',style:'width:7rem'}),
      mk('Adet','quantity','number',String(item?.quantity||1),{min:'1',required:true,style:'width:5rem'}),
      mk('Birim Fiyat (TL)','unit_price_tl','text',item&&item.unit_price_kurus!=null?(item.unit_price_kurus/100).toFixed(2):'0',{inputMode:'decimal',required:true,style:'width:7rem'})
    );
    const kdvLbl=document.createElement('label');kdvLbl.className='da-label';kdvLbl.textContent='KDV (%)';
    const kdvSel=document.createElement('select');kdvSel.className='da-input';kdvSel.name='tax_rate_bps';kdvSel.style.width='5.5rem';
    const targetBps=String(item?.tax_rate_bps??2000);
    const kdvOpts=[['2000','%20'],['1000','%10'],['100','%1'],['0','%0']];
    if(!kdvOpts.some(([v])=>v===targetBps)){
      const pct=Number(targetBps)/100;
      kdvOpts.push([targetBps,'%'+(Number.isInteger(pct)?String(pct):pct.toFixed(2))]);
    }
    for(const [val,txt] of kdvOpts){
      const o=document.createElement('option');o.value=val;o.textContent=txt;
      if(targetBps===val)o.selected=true;
      kdvSel.append(o);
    }
    kdvLbl.append(kdvSel);row.append(kdvLbl);
    if(allowRemove){
      const rm=document.createElement('button');rm.type='button';rm.className='da-btn da-btn-sm';rm.textContent='Kalemi Kaldır';
      rm.setAttribute('aria-label','Teklif kalemini kaldır');
      rm.onclick=()=>row.remove();
      row.append(rm);
    }
    return row;
  }
  function collectQuoteItems(containerId){
    const c=el(containerId);
    if(!c||typeof c.querySelectorAll!=='function')return {error:'Kalem konteyneri bulunamadı.'};
    const rows=[...c.querySelectorAll('.da-quote-item-row')];
    if(!rows.length)return {error:'En az bir teklif kalemi gereklidir.'};
    if(rows.length>100)return {error:'En fazla 100 teklif kalemi eklenebilir.'};
    const items=[];
    for(const r of rows){
      const desc=String(r.querySelector('[name="item_description"]')?.value||'').trim();
      const part=String(r.querySelector('[name="part_code"]')?.value||'').trim();
      const qty=Number(r.querySelector('[name="quantity"]')?.value||0);
      const kurus=parseTlToKurus(r.querySelector('[name="unit_price_tl"]')?.value||'');
      const tax=Number(r.querySelector('[name="tax_rate_bps"]')?.value||2000);
      if(!desc)return {error:'Tüm kalemler için açıklama girilmelidir.'};
      if(!Number.isInteger(qty)||qty<1||qty>100000)return {error:'Kalem adedi geçerli bir tam sayı olmalıdır.'};
      if(kurus===null)return {error:'Birim fiyat geçerli ve 21.474.836 TL sınırının altında olmalıdır.'};
      items.push({description:desc,part_code:part||null,quantity:qty,unit_price_kurus:kurus,tax_rate_bps:tax});
    }
    return {items};
  }
  function resetCreateItems(containerId){
    const c=el(containerId||'company-quote-items-container');
    if(!c||typeof c.replaceChildren!=='function'||typeof document.createElement!=='function')return;
    const probe=document.createElement('div');
    if(!probe||typeof probe.append!=='function')return;
    c.replaceChildren(buildItemRow(null,false));
  }
  function applyQuoteCreateDefaults(formId,s){
    const cf=el(formId);if(!cf||!cf.elements)return;
    const src=s||{};
    if(cf.elements.validity_business_days)cf.elements.validity_business_days.value=String(src.default_validity_business_days||7);
    if(cf.elements.draft_watermark_enabled)cf.elements.draft_watermark_enabled.checked=src.default_draft_watermark!==false;
    if(cf.elements.watermark_text)cf.elements.watermark_text.value=src.watermark_text||'TASLAK';
  }
  function clearVehicleQuotes(){
    ++vehicleQuotesReq;++quoteSubmitSeq;
    vehicleQuotesLoadedId='';lastInitializedVehicleQuoteId='';quoteSubmitting=false;
    const list=el('company-vehicle-quotes-list');if(list&&typeof list.replaceChildren==='function')list.replaceChildren();
    const st=el('company-vehicle-quotes-status');if(st)st.textContent='';
    const errEl=el('company-vehicle-quote-form-error');if(errEl)errEl.textContent='';
    const f=el('company-vehicle-quote-create-form');if(f&&typeof f.reset==='function')f.reset();
    resetCreateItems('company-vehicle-quote-items-container');
    setQuoteFormState('company-vehicle-quote-create-form',false);
  }
  function clearCompanyQuotes(){
    ++quoteReq;++vehicleQuotesReq;++quoteTargetsReq;++quoteSubmitSeq;
    quoteOrgRole='';quotesLoadedOrg='';vehicleQuotesLoadedId='';quoteSubmitting=false;editingQuoteObj=null;sendingQuoteObj=null;cachedQuoteContacts=[];quoteContactsCacheOrg='';quoteContactsCacheAt=0;cachedQuoteVehicles=[];cachedQuoteSettings={};quoteContactsLoadSeq++;quoteContactsLoadPromise=null;quoteContactsLoadOrg='';
    const panel=el('company-quotes-panel');if(panel)panel.hidden=true;
    const ncPanel=el('company-quote-send-new-contact-panel');if(ncPanel)ncPanel.hidden=true;
    for(const id of ['company-quotes-list','company-quote-edit-items-container']){const n=el(id);if(n&&typeof n.replaceChildren==='function')n.replaceChildren();}
    for(const id of ['company-quotes-status','company-quote-settings-status','company-quote-company-status','company-quote-form-error','company-quote-edit-error','company-quote-send-error','company-quote-send-new-contact-status']){const n=el(id);if(n)n.textContent='';}
    for(const fid of ['company-quote-settings-form','company-quote-company-form','company-quote-create-form','company-quote-edit-form','company-quote-send-form']){
      const f=el(fid);if(f&&typeof f.reset==='function')f.reset();
      setQuoteFormState(fid,false);
    }
    resetCreateItems('company-quote-items-container');
    clearVehicleQuotes();
  }
  function formatTryKurus(k){
    const n=Number(k||0);
    return (n/100).toLocaleString('tr-TR',{minimumFractionDigits:2,maximumFractionDigits:2})+' TRY';
  }
  function populateQuoteSelect(selId,items,emptyLabel,labelFn){
    const sel=el(selId);
    if(!sel||typeof sel.replaceChildren!=='function')return;
    sel.replaceChildren();
    const def=document.createElement('option');def.value='';def.textContent=emptyLabel;sel.append(def);
    for(const item of (items||[])){
      const opt=document.createElement('option');
      opt.value=item.id;
      opt.textContent=labelFn(item);
      sel.append(opt);
    }
  }
  function populateQuoteSelectPreserve(selId,items,emptyLabel,labelFn){
    const sel=el(selId);
    const prev=sel?String(sel.value||''):'';
    populateQuoteSelect(selId,items,emptyLabel,labelFn);
    if(sel&&prev&&[...sel.options].some(o=>o.value===prev))sel.value=prev;
  }
  function syncQuoteTargetSelects(){
    populateQuoteSelectPreserve('company-quote-contact-select',cachedQuoteContacts,'Rehber kişisi seçin',c=>c.display_name);
    populateQuoteSelectPreserve('company-vehicle-quote-contact-select',cachedQuoteContacts,'Rehber kişisi seçilmedi',c=>c.display_name);
    populateQuoteSelectPreserve('company-quote-edit-contact-select',cachedQuoteContacts,'Rehber kişisi seçilmedi',c=>c.display_name);
    populateQuoteSelectPreserve('company-quote-send-contact-select',cachedQuoteContacts,'Rehber kişisi seçilmedi',c=>c.display_name);
    populateQuoteSelectPreserve('company-quote-vehicle-select',cachedQuoteVehicles,'Araç seçilmedi',v=>(v.plate||v.vin||v.id)+(v.make?' — '+v.make:''));
  }
  // Rehber returns cursor-paged contacts. Fetch every active page so quote
  // target and send-recipient selectors do not silently stop at page one.
  async function loadAllQuoteContacts(orgId,forceRefresh){
    // Reuse a successful organization-scoped snapshot, or share the same
    // in-flight request when company and vehicle panels load together.
    // A short TTL lets changes made in another user session appear without
    // repeated Rehber requests every time the quote panel is reopened.
    // Prefer an in-flight forced refresh over a still-young cache snapshot;
    // a Rehber mutation may have invalidated that snapshot moments ago.
    if(!forceRefresh&&quoteContactsLoadPromise&&quoteContactsLoadOrg===orgId)return quoteContactsLoadPromise;
    if(!forceRefresh&&quoteContactsCacheOrg===orgId&&Date.now()-quoteContactsCacheAt<30_000)return cachedQuoteContacts;
    const seq=++quoteContactsLoadSeq;
    const loadPromise=(async()=>{
      const contactsById=new Map(),seenCursors=new Set();
      let cursor=null;
      while(true){
        // Stop wasting requests as soon as the user changes Organization.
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
        if(!response.page.has_more){
          const result=[...contactsById.values()];
          // Only the latest request for the still-active organization may
          // replace the cache. A superseded cursor walk cannot resurrect
          // stale contacts after a forced refresh or organization switch.
          if(seq===quoteContactsLoadSeq&&orgId===currentOrg){
            cachedQuoteContacts=result;
            quoteContactsCacheOrg=orgId;
            quoteContactsCacheAt=Date.now();
          }
          return result;
        }
        const nextCursor=response.page.next_cursor;
        if(typeof nextCursor!=='string'||!nextCursor||nextCursor===cursor||seenCursors.has(nextCursor)){
          throw new Error('Rehber kişi sayfalaması tamamlanamadı; yinelenen veya eksik imleç alındı.');
        }
        seenCursors.add(nextCursor);
        cursor=nextCursor;
      }
    })();
    quoteContactsLoadPromise=loadPromise;
    quoteContactsLoadOrg=orgId;
    try{
      return await loadPromise;
    }finally{
      if(seq===quoteContactsLoadSeq){
        quoteContactsLoadPromise=null;
        quoteContactsLoadOrg='';
      }
    }
  }
  async function refreshQuoteTargets(orgId,orgReq){
    if(!orgId)return;
    const req=++quoteTargetsReq,epoch=quoteEpoch();
    const expectedOrgReq=orgReq!==undefined?orgReq:quoteOrgReq();
    try{
      const [contacts,vehiclesRes]=await Promise.all([
        loadAllQuoteContacts(orgId,true).catch(()=>null),
        api('/organization/vehicles?organization='+encodeURIComponent(orgId)).catch(()=>null)
      ]);
      if(epoch!==quoteEpoch()||req!==quoteTargetsReq||expectedOrgReq!==quoteOrgReq()||orgId!==currentOrg)return;
      // A failed/stale Rehber refresh must not leave archived or
      // inaccessible contacts selectable from an earlier cache snapshot.
      cachedQuoteContacts=Array.isArray(contacts)?contacts:[];
      quoteContactsCacheOrg=Array.isArray(contacts)?orgId:'';
      quoteContactsCacheAt=Array.isArray(contacts)?Date.now():0;
      if(vehiclesRes&&Array.isArray(vehiclesRes.vehicles)){
        cachedQuoteVehicles=vehiclesRes.vehicles;
      }
      syncQuoteTargetSelects();
    }catch{}
  }
  function startQuoteForContact(contact){
    const panel=el('company-quotes-panel');if(panel)panel.hidden=false;
    const f=el('company-quote-create-form');if(!f)return;
    setQuoteFormState('company-quote-create-form',true);
    const sel=el('company-quote-contact-select');
    if(sel){
      if(![...sel.options].some(o=>o.value===contact.id)){
        const opt=document.createElement('option');opt.value=contact.id;opt.textContent=contact.display_name;sel.append(opt);
      }
      sel.value=contact.id;
    }
    if(f.elements.recipient_name)f.elements.recipient_name.value=String(contact.display_name||'').slice(0,120);
    if(typeof f.scrollIntoView==='function')f.scrollIntoView({behavior:'smooth',block:'nearest'});
    if(f.elements.title&&typeof f.elements.title.focus==='function')f.elements.title.focus();
  }
  function openEditQuoteForm(q){
    editingQuoteObj=q;
    const f=el('company-quote-edit-form');if(!f)return;
    const errEl=el('company-quote-edit-error');if(errEl)errEl.textContent='';
    populateQuoteSelect('company-quote-edit-contact-select',cachedQuoteContacts,'Rehber kişisi seçilmedi',c=>c.display_name);
    populateQuoteSelect('company-quote-edit-vehicle-select',cachedQuoteVehicles,'Araç seçilmedi',v=>String(v.plate||v.vin||v.id)+' '+(v.make||'')+' '+(v.model||''));
    if(f.elements.title)f.elements.title.value=q.title||'';
    if(f.elements.recipient_contact_id){
      const cid=String(q.target_legacy_unknown?'':(q.target_contact_id||q.recipient_contact_id)||'');
      if(cid&&![...f.elements.recipient_contact_id.options].some(o=>o.value===cid)){
        const opt=document.createElement('option');opt.value=cid;opt.textContent=((q.target_name||q.recipient_name)?(q.target_name||q.recipient_name)+' (Kayıtlı)':'Kayıtlı kişi');
        f.elements.recipient_contact_id.append(opt);
      }
      f.elements.recipient_contact_id.value=cid;
    }
    if(f.elements.vehicle_id){
      const vid=String(q.vehicle_id||'');
      if(vid&&![...f.elements.vehicle_id.options].some(o=>o.value===vid)){
        const opt=document.createElement('option');opt.value=vid;opt.textContent='Kayıtlı araç';
        f.elements.vehicle_id.append(opt);
      }
      f.elements.vehicle_id.value=vid;
    }
    if(f.elements.recipient_name)f.elements.recipient_name.value=q.target_legacy_unknown?'':(q.target_name||q.recipient_name||'');
    if(f.elements.validity_business_days)f.elements.validity_business_days.value=String(q.validity_business_days||7);
    if(f.elements.renew_validity)f.elements.renew_validity.checked=false;
    if(f.elements.watermark_text)f.elements.watermark_text.value=q.watermark_text||'TASLAK';
    if(f.elements.draft_watermark_enabled)f.elements.draft_watermark_enabled.checked=q.draft_watermark_enabled!==false;
    if(f.elements.notes)f.elements.notes.value=q.notes||'';
    const itemsBox=el('company-quote-edit-items-container');
    if(itemsBox&&typeof itemsBox.replaceChildren==='function'){
      itemsBox.replaceChildren();
      const latestVer=(q.versions||[]).find(v=>Number(v.version_number)===Number(q.active_version))||(q.versions||[])[0];
      const srcItems=(latestVer&&Array.isArray(latestVer.items_json)&&latestVer.items_json.length)?latestVer.items_json:[{description:'',quantity:1,unit_price_kurus:0,tax_rate_bps:2000}];
      srcItems.forEach((it,idx)=>itemsBox.append(buildItemRow(it,idx>0)));
    }
    setQuoteFormState('company-quote-edit-form',true);
    if(f.elements.title&&typeof f.elements.title.focus==='function')f.elements.title.focus();
  }
  function openSendQuoteForm(q){
    if(quoteSubmitting)return;
    ++quoteSubmitSeq;
    sendingQuoteObj=q;
    // #779 G02: one idempotency key per send-form session; a retry of
    // the same submission cannot append a duplicate send record.
    sendingQuoteObj._sendIdempotencyKey=newQuoteIdempotencyKey();
    const f=el('company-quote-send-form');if(!f)return;
    const errEl=el('company-quote-send-error');if(errEl)errEl.textContent='';
    const ncPanel=el('company-quote-send-new-contact-panel');if(ncPanel)ncPanel.hidden=true;
    const ncSt=el('company-quote-send-new-contact-status');if(ncSt)ncSt.textContent='';
    const lbl=el('company-quote-send-label');if(lbl)lbl.textContent=q.quote_number+' (v'+q.active_version+') Gönderim Kaydı';
    populateQuoteSelect('company-quote-send-contact-select',cachedQuoteContacts,'Rehber kişisi seçilmedi',c=>c.display_name);
    if(f.elements.recipient_contact_id){
      // Preselecting the target as a suggested send recipient is only a
      // form convenience; saving records a send, never a target change.
      const cid=String(q.target_legacy_unknown?'':(q.target_contact_id||q.recipient_contact_id)||'');
      if(cid&&![...f.elements.recipient_contact_id.options].some(o=>o.value===cid)){
        const opt=document.createElement('option');opt.value=cid;opt.textContent=((q.target_name||q.recipient_name)?(q.target_name||q.recipient_name)+' (Kayıtlı)':'Kayıtlı kişi');
        f.elements.recipient_contact_id.append(opt);
      }
      f.elements.recipient_contact_id.value=cid;
    }
    if(f.elements.recipient_name)f.elements.recipient_name.value=q.target_legacy_unknown?'':(q.target_name||q.recipient_name||'');
    if(f.elements.recipient_channel)f.elements.recipient_channel.value=q.recipient_channel||'manual';
    setQuoteFormState('company-quote-send-form',true);
    if(f.elements.recipient_name&&typeof f.elements.recipient_name.focus==='function')f.elements.recipient_name.focus();
  }
  function renderQuoteRow(q,container,onRefresh,readOnly,permissions){
    const li=document.createElement('li');li.className='da-launcher-item';
    const meta=document.createElement('div');
    const title=document.createElement('strong');title.textContent=q.quote_number+' — '+q.title+' (v'+q.active_version+')';
    const badge=document.createElement('span');badge.className='da-status-text';badge.style.marginLeft='.5rem';
    const effectiveStatus=q.effective_status||q.status;
    const stLabel=QUOTE_STATUS_LABELS[effectiveStatus]||effectiveStatus;
    const attrParts=[];
    if(q.created_by_display_name)attrParts.push('Oluşturan: '+q.created_by_display_name);
    if(q.approved_by_display_name)attrParts.push('Onaylayan: '+q.approved_by_display_name+(q.approved_version?' (v'+q.approved_version+')':''));
    // #779 G02: target and latest-send sender are distinct facts.
    const targetLabel=q.target_legacy_unknown?'':(q.target_name||q.recipient_name||'');
    if(targetLabel)attrParts.push('Hedef: '+targetLabel);
    else if(q.target_legacy_unknown)attrParts.push('Hedef: eski kayıtta belirsiz');
    if(q.sent_at)attrParts.push('Son Gönderen: '+(q.sent_by_display_name||'Yetkili Gönderici')+' ('+(q.recipient_channel||'')+')');
    if(q.valid_until)attrParts.push('Geçerlilik: '+String(q.valid_until).slice(0,10));
    if(q.notes)attrParts.push('Not: '+q.notes);
    badge.textContent='['+stLabel+'] '+formatTryKurus(q.total_kurus)+(q.draft_watermark_enabled&&q.status==='draft'?' • Filigran: '+q.watermark_text:'')+(attrParts.length?' • '+attrParts.join(' • '):'');
    meta.append(title,badge);
    if(Array.isArray(q.versions)&&q.versions.length>1){
      const verLine=document.createElement('div');verLine.className='da-muted-note';verLine.textContent='Sürümler: ';
      for(const v of q.versions){
        for(const fmt of [['pdf','PDF'],['jpg','JPG']]){
          const a=document.createElement('a');a.className='da-btn da-btn-sm';a.style.marginRight='.25rem';
          a.textContent='v'+v.version_number+' '+fmt[1];
          a.href='/organization/quotes/export?organization='+encodeURIComponent(currentOrg)+'&quote_id='+encodeURIComponent(q.id)+'&format='+fmt[0]+'&version='+encodeURIComponent(v.version_number);
          a.target='_blank';a.rel='noopener noreferrer';
          if(typeof a.setAttribute==='function')a.setAttribute('aria-label',q.quote_number+' v'+v.version_number+' '+fmt[1]+' indir');
          verLine.append(a);
        }
      }
      meta.append(verLine);
    }
    // #779 Slice 2: version detail viewer (items/totals per version from
    // the already-loaded payload; no extra fetch) + send-history toggle
    // (append-only history via ?sends=1 read surface).
    const detailBox=document.createElement('div');detailBox.className='da-muted-note';detailBox.hidden=true;
    const detailToggle=document.createElement('button');detailToggle.type='button';detailToggle.className='da-btn da-btn-sm';
    detailToggle.textContent='Sürüm Detayı';
    if(typeof detailToggle.setAttribute==='function')detailToggle.setAttribute('aria-label',q.quote_number+' sürüm detaylarını göster');
    detailToggle.onclick=()=>{
      if(!detailBox.hidden){detailBox.hidden=true;detailToggle.textContent='Sürüm Detayı';return;}
      detailBox.replaceChildren();
      const vers=Array.isArray(q.versions)?q.versions:[];
      if(!vers.length){detailBox.textContent='Sürüm kaydı yok.';}
      for(const v of vers){
        const head=document.createElement('div');
        const versionStatus=v.effective_status||v.status;
        head.textContent='v'+v.version_number+' — '+(QUOTE_STATUS_LABELS[versionStatus]||versionStatus)+' — '+formatTryKurus(v.total_kurus)+' — Geçerlilik: '+String(v.valid_until||'').slice(0,10);
        detailBox.append(head);
        const vTarget=v.target_name||'';
        if(vTarget){const tl=document.createElement('div');tl.textContent='Hedef: '+vTarget;detailBox.append(tl);}
        // #779 G01: vehicle snapshot frozen on this version (VIN full).
        const vVehLabel=v.vehicle_label||[v.vehicle_plate,v.vehicle_make,v.vehicle_model,v.vehicle_model_year].filter(Boolean).join(' ');
        if(vVehLabel||v.vehicle_vin){
          const vl=document.createElement('div');
          vl.textContent='Araç: '+vVehLabel+' — VIN: '+(v.vehicle_vin||'Belirtilmemiş');
          detailBox.append(vl);
        }
        const items=Array.isArray(v.items_json)?v.items_json:[];
        for(const it of items){
          const line=document.createElement('div');
          line.textContent='• '+(it.part_code?('['+it.part_code+'] '):'')+it.description+' — '+it.quantity+' x '+formatTryKurus(it.unit_price_kurus)+' = '+formatTryKurus(it.line_total_kurus);
          detailBox.append(line);
        }
      }
      detailBox.hidden=false;detailToggle.textContent='Detayı Gizle';
    };
    const sendHistToggle=document.createElement('button');sendHistToggle.type='button';sendHistToggle.className='da-btn da-btn-sm';
    sendHistToggle.textContent='Gönderim Geçmişi';
    if(typeof sendHistToggle.setAttribute==='function')sendHistToggle.setAttribute('aria-label',q.quote_number+' gönderim geçmişini göster');
    sendHistToggle.onclick=async()=>{
      if(!detailBox.hidden&&detailBox.dataset&&detailBox.dataset.kind==='sends'){detailBox.hidden=true;sendHistToggle.textContent='Gönderim Geçmişi';return;}
      const org=currentOrg;if(!org)return;
      detailBox.dataset.kind='sends';
      detailBox.replaceChildren();
      detailBox.textContent='Gönderimler yükleniyor…';detailBox.hidden=false;sendHistToggle.textContent='Geçmişi Gizle';
      const chLabels={email:'E-posta',phone:'Telefon',whatsapp:'WhatsApp',manual:'Manuel Kayıt'};
      // #779 G04: cursor pagination; "Devamını Yükle" fetches the next
      // page instead of silently capping history at the first page.
      const loadSendsPage=async(cursor)=>{
        const data=await api('/organization/quotes?organization='+encodeURIComponent(org)+'&quote_id='+encodeURIComponent(q.id)+'&sends=1&sends_limit=100'+(cursor?'&sends_cursor='+encodeURIComponent(cursor):''));
        if(org!==currentOrg)return;
        const pageH=(data&&data.quote_sends_page&&data.quote_sends_page[q.id])||{sends:(data&&data.quote_sends&&data.quote_sends[q.id])||[],next_cursor:null,has_more:false};
        const sends=pageH.sends||[];
        if(!cursor){
          detailBox.replaceChildren();
          if(!sends.length){detailBox.textContent='Gönderim kaydı yok.';return;}
        }
        for(const s of sends){
          const line=document.createElement('div');
          line.textContent='v'+s.version_number+' — '+String(s.sent_at||'').slice(0,16).replace('T',' ')+' — '+(s.recipient_name||'—')+' ('+(chLabels[s.recipient_channel]||s.recipient_channel)+') — Gönderen: '+(s.sent_by_display_name||'Yetkili Gönderici');
          detailBox.append(line);
        }
        const oldMore=detailBox.querySelector('.da-quote-send-more');
        if(oldMore)oldMore.remove();
        if(pageH.has_more&&pageH.next_cursor){
          const moreBtn=document.createElement('button');moreBtn.type='button';moreBtn.className='da-btn da-btn-sm da-quote-send-more';
          moreBtn.textContent='Devamını Yükle';
          moreBtn.onclick=async()=>{
            moreBtn.textContent='Yükleniyor…';
            try{await loadSendsPage(pageH.next_cursor);}
            catch(err2){moreBtn.textContent='Devamını Yükle';}
          };
          detailBox.append(moreBtn);
        }
      };
      try{await loadSendsPage(null);}
      catch(err){
        if(org!==currentOrg)return;
        detailBox.replaceChildren();
        const errLine=document.createElement('div');
        errLine.textContent=err.message||'Gönderim geçmişi yüklenemedi.';
        const retryBtn=document.createElement('button');retryBtn.type='button';retryBtn.className='da-btn da-btn-sm';retryBtn.textContent='Tekrar Dene';
        retryBtn.onclick=async()=>{detailBox.textContent='Gönderimler yükleniyor…';try{await loadSendsPage(null);}catch(e2){detailBox.textContent=e2.message||'Gönderim geçmişi yüklenemedi.';}};
        detailBox.append(errLine,retryBtn);
      }
    };
    meta.append(detailToggle,sendHistToggle,detailBox);
    const acts=document.createElement('div');acts.className='da-action-row';
    const pdfBtn=document.createElement('a');pdfBtn.className='da-btn da-btn-sm';pdfBtn.textContent='PDF İndir';
    pdfBtn.href='/organization/quotes/export?organization='+encodeURIComponent(currentOrg)+'&quote_id='+encodeURIComponent(q.id)+'&format=pdf';
    pdfBtn.target='_blank';pdfBtn.rel='noopener noreferrer';
    if(typeof pdfBtn.setAttribute==='function')pdfBtn.setAttribute('aria-label',q.quote_number+' teklifini PDF indir');
    const jpgBtn=document.createElement('a');jpgBtn.className='da-btn da-btn-sm';jpgBtn.textContent='JPG İndir';
    jpgBtn.href='/organization/quotes/export?organization='+encodeURIComponent(currentOrg)+'&quote_id='+encodeURIComponent(q.id)+'&format=jpg';
    jpgBtn.target='_blank';jpgBtn.rel='noopener noreferrer';
    if(typeof jpgBtn.setAttribute==='function')jpgBtn.setAttribute('aria-label',q.quote_number+' teklifini JPG indir');
    acts.append(pdfBtn,jpgBtn);
    if(!readOnly){
      const cloneBtn=document.createElement('button');cloneBtn.type='button';cloneBtn.className='da-btn da-btn-sm';cloneBtn.textContent='Kopyala';
      if(typeof cloneBtn.setAttribute==='function')cloneBtn.setAttribute('aria-label',q.quote_number+' teklifini kopyala');
      cloneBtn.onclick=async()=>{
        if(!currentOrg||quoteSubmitting)return;
        const org=currentOrg,veh=detailVehicleId,epoch=quoteEpoch(),seq=++quoteSubmitSeq;quoteSubmitting=true;
        const idemKey=newQuoteIdempotencyKey();
        try{
          await api('/organization/quotes?organization='+encodeURIComponent(org),{method:'POST',body:JSON.stringify({action:'clone',source_quote_id:q.id,idempotency_key:idemKey})});
          if(epoch!==quoteEpoch()||org!==currentOrg||seq!==quoteSubmitSeq||(veh&&detailVehicleId!==veh))return;
          onRefresh('Teklif kopyalandı.');
        }catch(err){if(epoch===quoteEpoch()&&org===currentOrg&&(!veh||detailVehicleId===veh))onRefresh(err.message||'Kopyalama başarısız.');}
        finally{if(seq===quoteSubmitSeq)quoteSubmitting=false;}
      };
      const editBtn=document.createElement('button');editBtn.type='button';editBtn.className='da-btn da-btn-sm';editBtn.textContent='Düzenle / Yeni Sürüm';
      if(typeof editBtn.setAttribute==='function')editBtn.setAttribute('aria-label',q.quote_number+' teklifini düzenle ve yeni sürüm oluştur');
      editBtn.onclick=()=>openEditQuoteForm(q);
      acts.append(cloneBtn,editBtn);
      if(effectiveStatus==='draft'&&permissions?.can_approve===true&&q.can_approve===true){
        const approveBtn=document.createElement('button');approveBtn.type='button';approveBtn.className='da-btn da-btn-sm da-btn-primary';approveBtn.textContent='Onayla';
        if(typeof approveBtn.setAttribute==='function')approveBtn.setAttribute('aria-label',q.quote_number+' teklifini onayla');
        approveBtn.onclick=async()=>{
          if(!currentOrg||quoteSubmitting)return;
          const org=currentOrg,veh=detailVehicleId,epoch=quoteEpoch(),seq=++quoteSubmitSeq;quoteSubmitting=true;
          try{
            await api('/organization/quotes?organization='+encodeURIComponent(org)+'&quote_id='+encodeURIComponent(q.id),{method:'PATCH',body:JSON.stringify({action:'approve',expected_version:q.active_version})});
            if(epoch!==quoteEpoch()||org!==currentOrg||seq!==quoteSubmitSeq||(veh&&detailVehicleId!==veh))return;
            onRefresh('Teklif gönderim öncesi onaylandı.');
          }catch(err){if(epoch===quoteEpoch()&&org===currentOrg&&(!veh||detailVehicleId===veh))onRefresh(err.message||'Onay başarısız.');}
          finally{if(seq===quoteSubmitSeq)quoteSubmitting=false;}
        };
        acts.append(approveBtn);
      }
      if(effectiveStatus==='approved'||effectiveStatus==='sent'){
        const sendBtn=document.createElement('button');sendBtn.type='button';sendBtn.className='da-btn da-btn-sm';sendBtn.textContent='Gönderildi İşaretle';
        if(typeof sendBtn.setAttribute==='function')sendBtn.setAttribute('aria-label',q.quote_number+' gönderim kaydı oluştur');
        sendBtn.onclick=()=>openSendQuoteForm(q);
        acts.append(sendBtn);
      }
      if(effectiveStatus==='approved'||effectiveStatus==='sent'){
        for(const [nextSt,lbl] of [['accepted','Kabul Edildi'],['rejected','Reddedildi']]){
          const stBtn=document.createElement('button');stBtn.type='button';stBtn.className='da-btn da-btn-sm';stBtn.textContent=lbl;
          if(typeof stBtn.setAttribute==='function')stBtn.setAttribute('aria-label',q.quote_number+' durumunu '+lbl+' yap');
          stBtn.onclick=async()=>{
            if(!currentOrg||quoteSubmitting)return;
            const org=currentOrg,veh=detailVehicleId,epoch=quoteEpoch(),seq=++quoteSubmitSeq;quoteSubmitting=true;
            try{
              await api('/organization/quotes?organization='+encodeURIComponent(org)+'&quote_id='+encodeURIComponent(q.id),{method:'PATCH',body:JSON.stringify({action:'transition',status:nextSt,expected_version:q.active_version})});
              if(epoch!==quoteEpoch()||org!==currentOrg||seq!==quoteSubmitSeq||(veh&&detailVehicleId!==veh))return;
              onRefresh('Teklif durumu güncellendi.');
            }catch(err){if(epoch===quoteEpoch()&&org===currentOrg&&(!veh||detailVehicleId===veh))onRefresh(err.message||'Durum güncellenemedi.');}
            finally{if(seq===quoteSubmitSeq)quoteSubmitting=false;}
          };
          acts.append(stBtn);
        }
      }
      if(q.status==='draft'){
        const delBtn=document.createElement('button');delBtn.type='button';delBtn.className='da-btn da-btn-sm';delBtn.textContent='Sil';
        if(typeof delBtn.setAttribute==='function')delBtn.setAttribute('aria-label',q.quote_number+' taslak teklifini sil');
        delBtn.onclick=async()=>{
          if(!currentOrg||quoteSubmitting)return;
          if(typeof confirm==='function'&&!confirm(q.quote_number+' taslak teklifi silinsin mi?'))return;
          const org=currentOrg,veh=detailVehicleId,epoch=quoteEpoch(),seq=++quoteSubmitSeq;quoteSubmitting=true;
          try{
            await api('/organization/quotes?organization='+encodeURIComponent(org)+'&quote_id='+encodeURIComponent(q.id),{method:'DELETE'});
            if(epoch!==quoteEpoch()||org!==currentOrg||seq!==quoteSubmitSeq||(veh&&detailVehicleId!==veh))return;
            onRefresh('Taslak teklif silindi.');
          }catch(err){if(epoch===quoteEpoch()&&org===currentOrg&&(!veh||detailVehicleId===veh))onRefresh(err.message||'Silme başarısız.');}
          finally{if(seq===quoteSubmitSeq)quoteSubmitting=false;}
        };
        acts.append(delBtn);
      }
      if(q.status!=='cancelled'){
        const cancelBtn=document.createElement('button');cancelBtn.type='button';cancelBtn.className='da-btn da-btn-sm';cancelBtn.textContent='İptal Et';
        if(typeof cancelBtn.setAttribute==='function')cancelBtn.setAttribute('aria-label',q.quote_number+' teklifini iptal et');
        cancelBtn.onclick=async()=>{
          if(!currentOrg||quoteSubmitting)return;
          const org=currentOrg,veh=detailVehicleId,epoch=quoteEpoch(),seq=++quoteSubmitSeq;quoteSubmitting=true;
          try{
            await api('/organization/quotes?organization='+encodeURIComponent(org)+'&quote_id='+encodeURIComponent(q.id),{method:'PATCH',body:JSON.stringify({action:'transition',status:'cancelled',expected_version:q.active_version})});
            if(epoch!==quoteEpoch()||org!==currentOrg||seq!==quoteSubmitSeq||(veh&&detailVehicleId!==veh))return;
            onRefresh('Teklif iptal edildi.');
          }catch(err){if(epoch===quoteEpoch()&&org===currentOrg&&(!veh||detailVehicleId===veh))onRefresh(err.message||'İptal başarısız.');}
          finally{if(seq===quoteSubmitSeq)quoteSubmitting=false;}
        };
        acts.append(cancelBtn);
      }
    }
    li.append(meta,acts);
    container.append(li);
  }
  async function loadCompanyQuotes(orgId,orgReq,role,preservedStatus){
    const req=++quoteReq,epoch=quoteEpoch();
    quoteOrgRole=role||'';quotesLoadedOrg='';
    setQuoteFormState('company-quote-settings-form',false);
    setQuoteFormState('company-quote-company-form',false);
    setQuoteFormState('company-quote-create-form',false);
    setQuoteFormState('company-quote-edit-form',false);
    setQuoteFormState('company-quote-send-form',false);
    const list=el('company-quotes-list');if(list)list.replaceChildren();
    const st=el('company-quotes-status');if(st)st.textContent='Teklifler yükleniyor…';
    try{
      let contactsWarning='';
      const [data,contactsRes,vehiclesRes]=await Promise.all([
        api('/organization/quotes?organization='+encodeURIComponent(orgId)),
        loadAllQuoteContacts(orgId).catch(err=>{contactsWarning=err&&err.httpStatus===403?'':' (Rehber listesi okunamadı)';return null;}),
        api('/organization/vehicles?organization='+encodeURIComponent(orgId)).catch(()=>({vehicles:[]}))
      ]);
      if(epoch!==quoteEpoch()||req!==quoteReq||orgReq!==quoteOrgReq()||orgId!==currentOrg)return;
      quotesLoadedOrg=orgId;
      // A failed contact refresh must clear old archived/inaccessible cards.
      // The successful helper path already writes the cache atomically.
      if(!Array.isArray(contactsRes)){
        cachedQuoteContacts=[];
        quoteContactsCacheOrg='';
        quoteContactsCacheAt=0;
      }
      cachedQuoteVehicles=vehiclesRes.vehicles||[];
      syncQuoteTargetSelects();
      setQuoteFormState('company-quote-create-form',true);
      const s=data.settings||{};
      cachedQuoteSettings=s;
      const sf=el('company-quote-settings-form');
      if(sf){
        if(sf.elements.default_validity_business_days)sf.elements.default_validity_business_days.value=String(s.default_validity_business_days||7);
        if(sf.elements.default_draft_watermark)sf.elements.default_draft_watermark.checked=s.default_draft_watermark!==false;
        if(sf.elements.watermark_text)sf.elements.watermark_text.value=s.watermark_text||'TASLAK';
        setQuoteFormState('company-quote-settings-form',role==='owner'||role==='admin');
      }
      // #779 G03: official company profile (source of version snapshots).
      // Missing fields never block drafts; approval/official documents
      // require completion — surface exactly what is missing.
      const cpf=data.company_profile||{};
      const cst=el('company-quote-company-status');
      const companyFieldLabels={legal_name:'Resmî ticari unvan',tax_identifier:'Vergi numarası',phone:'Şirket telefonu',address:'Resmî şirket adresi'};
      const missingComp=(cpf.missing_fields||[]).map(f=>companyFieldLabels[f]||f);
      if(cst)cst.textContent=missingComp.length?('Kurumsal bilgiler eksik: '+missingComp.join(', ')+'. Taslak oluşturma/indirme devam eder; onay ve resmî belge için tamamlayın.'):'Kurumsal bilgiler tamam.';
      const cf2=el('company-quote-company-form');
      if(cf2){
        if(cf2.elements.legal_name)cf2.elements.legal_name.value=cpf.legal_name||'';
        if(cf2.elements.tax_identifier)cf2.elements.tax_identifier.value=cpf.tax_identifier||'';
        if(cf2.elements.company_phone)cf2.elements.company_phone.value=cpf.phone||'';
        if(cf2.elements.official_address)cf2.elements.official_address.value=cpf.address||'';
        // Only the Organization Owner may change master company data.
        setQuoteFormState('company-quote-company-form',role==='owner');
        if(role!=='owner'&&cst)cst.textContent=(missingComp.length?('Kurumsal bilgiler eksik: '+missingComp.join(', ')+'. '):'Kurumsal bilgiler tamam. ')+'Yalnızca kuruluş sahibi güncelleyebilir.';
      }
      applyQuoteCreateDefaults('company-quote-create-form',s);
      applyQuoteCreateDefaults('company-vehicle-quote-create-form',s);
      const refreshAll=(msg)=>{
        void loadCompanyQuotes(orgId,quoteOrgReq(),role,msg);
        if(detailVehicleId)void loadVehicleQuotes(detailVehicleId);
      };
      if(list){
        list.replaceChildren();
        let quotePermissions=data.permissions||{can_approve:false};
        for(const q of (data.quotes||[]))renderQuoteRow(q,list,refreshAll,false,quotePermissions);
        if(data.has_more){
          const moreBtn=document.createElement('button');moreBtn.type='button';moreBtn.className='da-btn da-btn-sm';
          moreBtn.textContent='Tümünü Göster ('+(data.total||0)+')';
          // Keep the cursor outside the click callback so a failed later page
          // can be retried without re-rendering already appended quotes.
          let nextCursor=data.next_cursor||null;
          moreBtn.onclick=async()=>{
            if(!nextCursor){
              moreBtn.textContent='Sayfa imleci alınamadı';
              moreBtn.disabled=true;
              return;
            }
            moreBtn.disabled=true;
            moreBtn.textContent='Yükleniyor…';
            try{
              while(nextCursor){
                const page=await api('/organization/quotes?organization='+encodeURIComponent(orgId)+'&limit=100&cursor='+encodeURIComponent(nextCursor));
                if(epoch!==quoteEpoch()||req!==quoteReq||orgReq!==quoteOrgReq()||orgId!==currentOrg)return;
                if(page.permissions&&typeof page.permissions.can_approve==='boolean')quotePermissions=page.permissions;
                for(const q of (page.quotes||[]))renderQuoteRow(q,list,refreshAll,false,quotePermissions);
                if(page.has_more&&!page.next_cursor)throw new Error('Teklif sayfalaması devam imlecini döndürmedi.');
                nextCursor=page.next_cursor||null;
                if(!page.has_more)break;
              }
              moreBtn.remove();
            }catch(err){
              if(epoch===quoteEpoch()&&req===quoteReq&&orgReq===quoteOrgReq()&&orgId===currentOrg){
                const status=el('company-quotes-status');
                if(status)status.textContent=err.message||'Tekliflerin devamı yüklenemedi.';
                moreBtn.disabled=false;
                moreBtn.textContent='Tekrar Dene';
              }
            }
          };
          list.append(moreBtn);
        }
      }
      if(st)st.textContent=(preservedStatus||((data.quotes||[]).length?data.quotes.length+' teklif listelendi.':'Henüz teklif yok.'))+contactsWarning;
      const panel=el('company-quotes-panel');if(panel)panel.hidden=false;
    }catch(err){
      if(epoch!==quoteEpoch()||req!==quoteReq||orgReq!==quoteOrgReq()||orgId!==currentOrg)return;
      quotesLoadedOrg='';
      setQuoteFormState('company-quote-settings-form',false);
      setQuoteFormState('company-quote-company-form',false);
      setQuoteFormState('company-quote-create-form',false);
      if(st)st.textContent=err.message||'Teklifler yüklenemedi.';
    }
  }
  async function loadVehicleQuotes(vehicleId,preservedStatus){
    if(!vehicleId||vehicleId!==detailVehicleId)return;
    const org=currentOrg,epoch=quoteEpoch(),orgReq=quoteOrgReq(),req=++vehicleQuotesReq;
    vehicleQuotesLoadedId='';
    setQuoteFormState('company-vehicle-quote-create-form',false);
    const list=el('company-vehicle-quotes-list');if(list)list.replaceChildren();
    const st=el('company-vehicle-quotes-status');if(st)st.textContent='Araç teklifleri yükleniyor…';
    try{
      const [data,contactsRes]=await Promise.all([
        api('/organization/quotes?organization='+encodeURIComponent(org)+'&vehicle_id='+encodeURIComponent(vehicleId)),
        loadAllQuoteContacts(org).catch(()=>null)
      ]);
      if(epoch!==quoteEpoch()||req!==vehicleQuotesReq||orgReq!==quoteOrgReq()||org!==currentOrg||detailVehicleId!==vehicleId)return;
      vehicleQuotesLoadedId=vehicleId;
      if(data&&data.settings)cachedQuoteSettings=data.settings;
      // A failed contact refresh must clear old archived/inaccessible cards.
      if(!Array.isArray(contactsRes)){
        cachedQuoteContacts=[];
        quoteContactsCacheOrg='';
        quoteContactsCacheAt=0;
      }
      populateQuoteSelectPreserve('company-vehicle-quote-contact-select',cachedQuoteContacts,'Rehber kişisi seçilmedi',c=>c.display_name);
      if(lastInitializedVehicleQuoteId!==vehicleId){
        lastInitializedVehicleQuoteId=vehicleId;
        resetCreateItems('company-vehicle-quote-items-container');
        applyQuoteCreateDefaults('company-vehicle-quote-create-form',cachedQuoteSettings);
      }
      const ro=Boolean(typeof detailVehicleArchived!=='undefined'&&detailVehicleArchived);
      const refreshVeh=(msg)=>{
        void loadVehicleQuotes(vehicleId,msg);
        if(quotesLoadedOrg===org)void loadCompanyQuotes(org,quoteOrgReq(),quoteOrgRole);
      };
      if(list){
        list.replaceChildren();
        let quotePermissions=data.permissions||{can_approve:false};
        for(const q of (data.quotes||[]))renderQuoteRow(q,list,refreshVeh,ro,quotePermissions);
        if(data.has_more){
          const moreBtn=document.createElement('button');moreBtn.type='button';moreBtn.className='da-btn da-btn-sm';
          moreBtn.textContent='Tümünü Göster ('+(data.total||0)+')';
          let nextCursor=data.next_cursor||null;
          moreBtn.onclick=async()=>{
            if(!nextCursor){
              moreBtn.textContent='Sayfa imleci alınamadı';
              moreBtn.disabled=true;
              return;
            }
            moreBtn.disabled=true;
            moreBtn.textContent='Yükleniyor…';
            try{
              while(nextCursor){
                const page=await api('/organization/quotes?organization='+encodeURIComponent(org)+'&vehicle_id='+encodeURIComponent(vehicleId)+'&limit=100&cursor='+encodeURIComponent(nextCursor));
                if(epoch!==quoteEpoch()||req!==vehicleQuotesReq||orgReq!==quoteOrgReq()||org!==currentOrg||detailVehicleId!==vehicleId)return;
                if(page.permissions&&typeof page.permissions.can_approve==='boolean')quotePermissions=page.permissions;
                for(const q of (page.quotes||[]))renderQuoteRow(q,list,refreshVeh,ro,quotePermissions);
                if(page.has_more&&!page.next_cursor)throw new Error('Araç teklifleri sayfalaması devam imlecini döndürmedi.');
                nextCursor=page.next_cursor||null;
                if(!page.has_more)break;
              }
              moreBtn.remove();
            }catch(err){
              if(epoch===quoteEpoch()&&req===vehicleQuotesReq&&orgReq===quoteOrgReq()&&org===currentOrg&&detailVehicleId===vehicleId){
                if(st)st.textContent=err.message||'Araç tekliflerinin devamı yüklenemedi.';
                moreBtn.disabled=false;
                moreBtn.textContent='Tekrar Dene';
              }
            }
          };
          list.append(moreBtn);
        }
      }
      if(st)st.textContent=preservedStatus||((data.quotes||[]).length?data.quotes.length+' araç teklifi.':'Bu araç için henüz teklif yok.');
      setQuoteFormState('company-vehicle-quote-create-form',!ro);
    }catch(err){
      if(epoch!==quoteEpoch()||req!==vehicleQuotesReq||orgReq!==quoteOrgReq()||org!==currentOrg||detailVehicleId!==vehicleId)return;
      vehicleQuotesLoadedId='';
      setQuoteFormState('company-vehicle-quote-create-form',false);
      if(st)st.textContent=err.message||'Araç teklifleri yüklenemedi.';
    }
  }
  if(el('company-quote-add-item')){
    el('company-quote-add-item').onclick=()=>{
      const c=el('company-quote-items-container');if(c)c.append(buildItemRow(null,true));
    };
  }
  if(el('company-vehicle-quote-add-item')){
    el('company-vehicle-quote-add-item').onclick=()=>{
      const c=el('company-vehicle-quote-items-container');if(c)c.append(buildItemRow(null,true));
    };
  }
  if(el('company-quote-edit-add-item')){
    el('company-quote-edit-add-item').onclick=()=>{
      const c=el('company-quote-edit-items-container');if(c)c.append(buildItemRow(null,true));
    };
  }
  if(el('company-quote-edit-cancel')){
    el('company-quote-edit-cancel').onclick=()=>{
      editingQuoteObj=null;
      const focusTarget=el('company-quotes-refresh')||el('company-quotes-panel');
      if(focusTarget&&typeof focusTarget.focus==='function')focusTarget.focus();
      setQuoteFormState('company-quote-edit-form',false);
    };
  }
  if(el('company-quote-send-cancel')){
    el('company-quote-send-cancel').onclick=()=>{
      sendingQuoteObj=null;
      const ncPanel=el('company-quote-send-new-contact-panel');if(ncPanel)ncPanel.hidden=true;
      const ncSt=el('company-quote-send-new-contact-status');if(ncSt)ncSt.textContent='';
      const focusTarget=el('company-quotes-refresh')||el('company-quotes-panel');
      if(focusTarget&&typeof focusTarget.focus==='function')focusTarget.focus();
      setQuoteFormState('company-quote-send-form',false);
    };
  }
  if(el('company-quote-send-contact-select')){
    el('company-quote-send-contact-select').onchange=e=>{
      const sel=e.target,opt=sel?.selectedOptions?.[0],f=el('company-quote-send-form');
      if(sel?.value&&opt&&f?.elements?.recipient_name)f.elements.recipient_name.value=String(opt.textContent||'').trim().slice(0,120);
    };
  }
  if(el('company-quote-settings-form')){
    el('company-quote-settings-form').onsubmit=async e=>{
      e.preventDefault();
      if(!currentOrg||quotesLoadedOrg!==currentOrg||quoteSubmitting)return;
      const f=e.target,org=currentOrg,epoch=quoteEpoch(),seq=++quoteSubmitSeq;quoteSubmitting=true;
      const st=el('company-quote-settings-status');if(st)st.textContent='Ayarlar kaydediliyor…';
      try{
        await api('/organization/quotes?organization='+encodeURIComponent(org),{method:'POST',body:JSON.stringify({
          action:'update_settings',
          default_validity_business_days:Number(f.elements.default_validity_business_days.value||7),
          default_draft_watermark:Boolean(f.elements.default_draft_watermark.checked),
          watermark_text:(f.elements.watermark_text.value||'TASLAK').trim()
        })});
        if(epoch!==quoteEpoch()||org!==currentOrg||seq!==quoteSubmitSeq)return;
        if(st)st.textContent='Teklif ayarları kaydedildi.';
        void loadCompanyQuotes(org,quoteOrgReq(),quoteOrgRole,'Teklif ayarları güncellendi.');
      }catch(err){
        if(epoch===quoteEpoch()&&org===currentOrg&&st)st.textContent=err.message||'Ayarlar kaydedilemedi.';
      }finally{if(seq===quoteSubmitSeq)quoteSubmitting=false;}
    };
  }
  if(el('company-quote-company-form')){
    el('company-quote-company-form').onsubmit=async e=>{
      e.preventDefault();
      if(!currentOrg||quotesLoadedOrg!==currentOrg||quoteSubmitting)return;
      const f=e.target,org=currentOrg,epoch=quoteEpoch(),seq=++quoteSubmitSeq;quoteSubmitting=true;
      const st=el('company-quote-company-status');if(st)st.textContent='Kurumsal bilgiler kaydediliyor…';
      const val=name=>{const v=String(f.elements[name]?.value||'').trim();return v||null;};
      try{
        await api('/organization/profile?organization='+encodeURIComponent(org),{method:'PATCH',body:JSON.stringify({
          legal_name:val('legal_name'),
          tax_identifier:val('tax_identifier'),
          company_phone:val('company_phone'),
          official_address:val('official_address')
        })});
        if(epoch!==quoteEpoch()||org!==currentOrg||seq!==quoteSubmitSeq)return;
        if(st)st.textContent='Kurumsal bilgiler kaydedildi.';
        void loadCompanyQuotes(org,quoteOrgReq(),quoteOrgRole,'Kurumsal bilgiler güncellendi.');
      }catch(err){
        if(epoch===quoteEpoch()&&org===currentOrg&&st)st.textContent=err.message||'Kurumsal bilgiler kaydedilemedi.';
      }finally{if(seq===quoteSubmitSeq)quoteSubmitting=false;}
    };
  }
  async function submitQuoteCreateForm(f,opts){
    const org=currentOrg,epoch=quoteEpoch(),seq=++quoteSubmitSeq;
    const errEl=el(opts.errorId),st=el(opts.statusId);
    if(errEl)errEl.textContent='';
    const contactId=String(f.elements.recipient_contact_id?.value||'').trim()||null;
    const vehId=opts.fixedVehicleId||String(f.elements.vehicle_id?.value||'').trim()||null;
    if(!contactId&&!vehId){if(errEl)errEl.textContent='En az bir rehber kişisi veya araç seçilmelidir.';return;}
    const title=String(f.elements.title?.value||'').trim();
    if(!title){if(errEl)errEl.textContent='Teklif başlığı gereklidir.';return;}
    const collected=collectQuoteItems(opts.itemsContainerId);
    if(collected.error){if(errEl)errEl.textContent=collected.error;return;}
    const selOpt=f.elements.recipient_contact_id?.selectedOptions?.[0];
    const manualRecip=String(f.elements.recipient_name?.value||'').trim();
    const recipientName=manualRecip?manualRecip.slice(0,120):(contactId&&selOpt?String(selOpt.textContent||'').trim().slice(0,120)||null:null);
    const valRaw=String(f.elements.validity_business_days?.value||'').trim();
    const wmText=String(f.elements.watermark_text?.value||'').trim();
    const notes=String(f.elements.notes?.value||'').trim()||null;
    quoteSubmitting=true;
    if(st)st.textContent='Teklif oluşturuluyor…';
    try{
      await api('/organization/quotes?organization='+encodeURIComponent(org),{method:'POST',body:JSON.stringify({
        vehicle_id:vehId,
        recipient_contact_id:contactId,
        recipient_name:recipientName,
        title,
        ...(valRaw?{validity_business_days:Number(valRaw)}:{}),
        ...(f.elements.draft_watermark_enabled?{draft_watermark_enabled:Boolean(f.elements.draft_watermark_enabled.checked)}:{}),
        ...(wmText?{watermark_text:wmText}:{}),
        ...(notes?{notes}:{}),
        items:collected.items,
        idempotency_key:newQuoteIdempotencyKey()
      })});
      if(epoch!==quoteEpoch()||org!==currentOrg||seq!==quoteSubmitSeq||(opts.fixedVehicleId&&detailVehicleId!==opts.fixedVehicleId))return;
      if(typeof f.reset==='function')f.reset();
      resetCreateItems(opts.itemsContainerId);
      applyQuoteCreateDefaults(f.id,cachedQuoteSettings);
      opts.onSuccess(org);
    }catch(err){
      if(epoch===quoteEpoch()&&org===currentOrg&&(!opts.fixedVehicleId||detailVehicleId===opts.fixedVehicleId)&&errEl){
        errEl.textContent=err.message||'Teklif oluşturulamadı.';
      }
    }finally{if(seq===quoteSubmitSeq)quoteSubmitting=false;}
  }
  if(el('company-quote-create-form')){
    el('company-quote-create-form').onsubmit=async e=>{
      e.preventDefault();
      if(!currentOrg||quotesLoadedOrg!==currentOrg||quoteSubmitting)return;
      await submitQuoteCreateForm(e.target,{
        itemsContainerId:'company-quote-items-container',
        errorId:'company-quote-form-error',
        statusId:'company-quotes-status',
        onSuccess:org=>{
          void loadCompanyQuotes(org,quoteOrgReq(),quoteOrgRole,'Teklif oluşturuldu.');
          if(detailVehicleId)void loadVehicleQuotes(detailVehicleId);
        }
      });
    };
  }
  if(el('company-quote-edit-form')){
    el('company-quote-edit-form').onsubmit=async e=>{
      e.preventDefault();
      if(!currentOrg||!editingQuoteObj||quoteSubmitting)return;
      const f=e.target,q=editingQuoteObj,org=currentOrg,epoch=quoteEpoch(),seq=++quoteSubmitSeq;
      const errEl=el('company-quote-edit-error');if(errEl)errEl.textContent='';
      const title=String(f.elements.title?.value||'').trim();
      if(!title){if(errEl)errEl.textContent='Teklif başlığı gereklidir.';return;}
      const collected=collectQuoteItems('company-quote-edit-items-container');
      if(collected.error){if(errEl)errEl.textContent=collected.error;return;}
      const contactId=String(f.elements.recipient_contact_id?.value||'').trim()||null;
      const vehIdEdit=String(f.elements.vehicle_id?.value||'').trim()||null;
      if(!contactId&&!vehIdEdit&&!q.vehicle_id&&!(q.target_legacy_unknown?null:(q.target_contact_id||q.recipient_contact_id))){if(errEl)errEl.textContent='En az bir rehber kişisi veya araç seçilmelidir.';return;}
      const recipientName=String(f.elements.recipient_name?.value||'').trim().slice(0,120)||null;
      const validityRaw=String(f.elements.validity_business_days?.value||'').trim();
      // #779/N4: only send validity when the user actually changed it away
      // from the stored value, otherwise every edit silently extends expiry.
      const storedValidity=Number(q.validity_business_days||7);
      const wmText=String(f.elements.watermark_text?.value||'TASLAK').trim();
      const notes=String(f.elements.notes?.value||'').trim()||null;
      quoteSubmitting=true;
      try{
        await api('/organization/quotes?organization='+encodeURIComponent(org)+'&quote_id='+encodeURIComponent(q.id),{method:'PATCH',body:JSON.stringify({
          title,
          recipient_contact_id:contactId,
          vehicle_id:(vehIdEdit!==String(q.vehicle_id||'')?vehIdEdit:undefined),
          recipient_name:recipientName,
          ...(validityRaw&&Number(validityRaw)!==storedValidity?{validity_business_days:Number(validityRaw)}:{}),
          ...(f.elements.renew_validity?.checked?{renew_validity:true}:{}),
          draft_watermark_enabled:Boolean(f.elements.draft_watermark_enabled?.checked),
          watermark_text:wmText||'TASLAK',
          notes,
          items:collected.items,
          expected_version:q.active_version
        })});
        if(epoch!==quoteEpoch()||org!==currentOrg||seq!==quoteSubmitSeq)return;
        editingQuoteObj=null;
        setQuoteFormState('company-quote-edit-form',false);
        void loadCompanyQuotes(org,quoteOrgReq(),quoteOrgRole,'Yeni taslak sürüm oluşturuldu.');
        if(detailVehicleId)void loadVehicleQuotes(detailVehicleId,'Yeni taslak sürüm oluşturuldu.');
      }catch(err){
        if(epoch===quoteEpoch()&&org===currentOrg&&errEl)errEl.textContent=err.message||'Yeni sürüm oluşturulamadı.';
      }finally{if(seq===quoteSubmitSeq)quoteSubmitting=false;}
    };
  }
  if(el('company-quote-send-form')){
    el('company-quote-send-form').onsubmit=async e=>{
      e.preventDefault();
      if(!currentOrg||!sendingQuoteObj||quoteSubmitting)return;
      const f=e.target,q=sendingQuoteObj,org=currentOrg,epoch=quoteEpoch(),seq=++quoteSubmitSeq;
      const errEl=el('company-quote-send-error');if(errEl)errEl.textContent='';
    const ncPanel=el('company-quote-send-new-contact-panel');if(ncPanel)ncPanel.hidden=true;
    const ncSt=el('company-quote-send-new-contact-status');if(ncSt)ncSt.textContent='';
      const recipientName=String(f.elements.recipient_name?.value||'').trim().slice(0,120);
      if(!recipientName){if(errEl)errEl.textContent='Gönderim için açık alıcı adı girilmelidir.';return;}
      const contactId=String(f.elements.recipient_contact_id?.value||'').trim()||null;
      const channel=String(f.elements.recipient_channel?.value||'manual');
      quoteSubmitting=true;
      try{
        await api('/organization/quotes?organization='+encodeURIComponent(org)+'&quote_id='+encodeURIComponent(q.id),{method:'PATCH',body:JSON.stringify({
          action:'record_send',
          recipient_name:recipientName,
          recipient_contact_id:contactId,
          recipient_channel:channel,
          expected_version:q.active_version,
          idempotency_key:q._sendIdempotencyKey
        })});
        if(epoch!==quoteEpoch()||org!==currentOrg||seq!==quoteSubmitSeq)return;
        sendingQuoteObj=null;
        setQuoteFormState('company-quote-send-form',false);
        void loadCompanyQuotes(org,quoteOrgReq(),quoteOrgRole,'Gönderim kaydı işlendi.');
        if(detailVehicleId)void loadVehicleQuotes(detailVehicleId,'Gönderim kaydı işlendi.');
      }catch(err){
        if(epoch===quoteEpoch()&&org===currentOrg&&errEl)errEl.textContent=err.message||'Gönderim kaydı başarısız.';
      }finally{if(seq===quoteSubmitSeq)quoteSubmitting=false;}
    };
  }
  if(el('company-quote-send-new-contact-toggle')){
    el('company-quote-send-new-contact-toggle').onclick=()=>{
      const p=el('company-quote-send-new-contact-panel');
      if(!p)return;
      p.hidden=!p.hidden;
      const st=el('company-quote-send-new-contact-status');if(st)st.textContent='';
      if(!p.hidden){
        const f=el('company-quote-send-form');
        if(f&&f.elements.new_contact_display_name&&typeof f.elements.new_contact_display_name.focus==='function')f.elements.new_contact_display_name.focus();
      }
    };
  }
  if(el('company-quote-send-new-contact-cancel')){
    el('company-quote-send-new-contact-cancel').onclick=()=>{
      const p=el('company-quote-send-new-contact-panel');if(p)p.hidden=true;
      const st=el('company-quote-send-new-contact-status');if(st)st.textContent='';
    };
  }
  if(el('company-quote-send-new-contact-panel')){
    el('company-quote-send-new-contact-panel').onkeydown=e=>{
      if(e.key==='Enter'&&e.target&&e.target.tagName!=='BUTTON'){
        e.preventDefault();
        const saveBtn=el('company-quote-send-new-contact-save');
        if(saveBtn&&typeof saveBtn.click==='function')saveBtn.click();
      }
    };
  }
  if(el('company-quote-send-new-contact-save')){
    el('company-quote-send-new-contact-save').onclick=async()=>{
      if(!currentOrg||!sendingQuoteObj||quoteSubmitting)return;
      const f=el('company-quote-send-form'),org=currentOrg,targetQuoteId=sendingQuoteObj.id,epoch=quoteEpoch(),orgReq=quoteOrgReq(),seq=++quoteSubmitSeq;
      const errEl=el('company-quote-send-error'),ncSt=el('company-quote-send-new-contact-status');
      if(errEl)errEl.textContent='';if(ncSt)ncSt.textContent='';
      const displayName=String(f?.elements?.new_contact_display_name?.value||'').trim();
      if(!displayName){if(errEl)errEl.textContent='Yeni rehber kişisi için görünen ad gereklidir.';return;}
      quoteSubmitting=true;
      if(ncSt)ncSt.textContent='Rehber kişisi kaydediliyor…';
      try{
        const res=await api('/organization/contacts',{method:'POST',body:JSON.stringify({
          organization_id:org,
          display_name:displayName,
          contact_type:String(f?.elements?.new_contact_type?.value||'customer'),
          business_email:String(f?.elements?.new_contact_email?.value||'').trim()||null,
          business_phone:String(f?.elements?.new_contact_phone?.value||'').trim()||null
        })});
        if(epoch!==quoteEpoch()||org!==currentOrg||seq!==quoteSubmitSeq||!sendingQuoteObj||sendingQuoteObj.id!==targetQuoteId)return;
        const created=res&&res.contact;
        if(created&&created.id){
          if(!cachedQuoteContacts.some(c=>c.id===created.id))cachedQuoteContacts=[created,...cachedQuoteContacts];
          syncQuoteTargetSelects();
          if(f.elements.recipient_contact_id)f.elements.recipient_contact_id.value=created.id;
          if(f.elements.recipient_name)f.elements.recipient_name.value=String(created.display_name||displayName).slice(0,120);
        }
        if(f.elements.new_contact_display_name)f.elements.new_contact_display_name.value='';
        if(f.elements.new_contact_email)f.elements.new_contact_email.value='';
        if(f.elements.new_contact_phone)f.elements.new_contact_phone.value='';
        const p=el('company-quote-send-new-contact-panel');if(p)p.hidden=true;
        if(ncSt)ncSt.textContent='Yeni kişi rehbere eklendi ve seçildi (henüz gönderilmedi).';
        if(typeof loadContacts==='function')void loadContacts(org,orgReq);
      }catch(err){
        if(epoch===quoteEpoch()&&org===currentOrg&&errEl)errEl.textContent=err.message||'Rehber kişisi eklenemedi.';
        if(ncSt)ncSt.textContent='';
      }finally{if(seq===quoteSubmitSeq)quoteSubmitting=false;}
    };
  }
  if(el('company-vehicle-quote-create-form')){
    el('company-vehicle-quote-create-form').onsubmit=async e=>{
      e.preventDefault();
      if(!currentOrg||!detailVehicleId||vehicleQuotesLoadedId!==detailVehicleId||quoteSubmitting)return;
      await submitQuoteCreateForm(e.target,{
        fixedVehicleId:detailVehicleId,
        itemsContainerId:'company-vehicle-quote-items-container',
        errorId:'company-vehicle-quote-form-error',
        statusId:'company-vehicle-quotes-status',
        onSuccess:org=>{
          void loadVehicleQuotes(detailVehicleId,'Teklif oluşturuldu.');
          if(quotesLoadedOrg===org)void loadCompanyQuotes(org,quoteOrgReq(),quoteOrgRole);
        }
      });
    };
  }
`;
