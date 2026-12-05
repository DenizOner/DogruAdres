// Kişisel konsol istemci betiği: quotes.ts
export const scriptQuotes: string = `  let quoteReq=0,vehicleQuotesReq=0,quoteSubmitSeq=0,quoteOrgRole='',quotesLoadedOrg='',vehicleQuotesLoadedId='',quoteSubmitting=false;
  const quoteEpoch=()=>typeof viewEpoch!=='undefined'?viewEpoch:0;
  const quoteOrgReq=()=>typeof organizationRequest!=='undefined'?organizationRequest:0;
  function setQuoteFormState(formId,enabled){
    const f=el(formId);
    if(!f)return;
    f.hidden=!enabled;
    f.disabled=!enabled;
    if(typeof f.querySelectorAll==='function'){
      for(const c of f.querySelectorAll('select,input,button,textarea'))c.disabled=!enabled;
    }
  }
  function clearVehicleQuotes(){
    ++vehicleQuotesReq;++quoteSubmitSeq;
    vehicleQuotesLoadedId='';quoteSubmitting=false;
    const list=el('company-vehicle-quotes-list');if(list)list.replaceChildren();
    const st=el('company-vehicle-quotes-status');if(st)st.textContent='';
    const f=el('company-vehicle-quote-create-form');if(f&&typeof f.reset==='function')f.reset();
    setQuoteFormState('company-vehicle-quote-create-form',false);
  }
  function clearCompanyQuotes(){
    ++quoteReq;++vehicleQuotesReq;++quoteSubmitSeq;
    quoteOrgRole='';quotesLoadedOrg='';vehicleQuotesLoadedId='';quoteSubmitting=false;
    const panel=el('company-quotes-panel');if(panel)panel.hidden=true;
    for(const id of ['company-quotes-list']){const n=el(id);if(n)n.replaceChildren();}
    for(const id of ['company-quotes-status','company-quote-settings-status']){const n=el(id);if(n)n.textContent='';}
    for(const fid of ['company-quote-settings-form']){
      const f=el(fid);if(f&&typeof f.reset==='function')f.reset();
      setQuoteFormState(fid,false);
    }
    clearVehicleQuotes();
  }
  function formatTryKurus(k){
    const n=Number(k||0);
    return (n/100).toLocaleString('tr-TR',{minimumFractionDigits:2,maximumFractionDigits:2})+' TRY';
  }
  function renderQuoteRow(q,container,onRefresh){
    const li=document.createElement('li');li.className='da-launcher-item';
    const meta=document.createElement('div');
    const title=document.createElement('strong');title.textContent=q.quote_number+' — '+q.title+' (v'+q.active_version+')';
    const badge=document.createElement('span');badge.className='da-status-text';badge.style.marginLeft='.5rem';
    badge.textContent='['+q.status+'] '+formatTryKurus(q.total_kurus)+(q.draft_watermark_enabled&&q.status==='draft'?' • Filigran: '+q.watermark_text:'')+(q.sent_at?' • Gönderildi: '+(q.recipient_name||'—')+' ('+(q.recipient_channel||'')+')':'');
    meta.append(title,badge);
    const acts=document.createElement('div');acts.className='da-action-row';
    const pdfBtn=document.createElement('a');pdfBtn.className='da-btn da-btn-sm';pdfBtn.textContent='PDF İndir';
    pdfBtn.href='/organization/quotes/export?organization='+encodeURIComponent(currentOrg)+'&quote_id='+encodeURIComponent(q.id)+'&format=pdf';
    pdfBtn.target='_blank';pdfBtn.rel='noopener noreferrer';
    const jpgBtn=document.createElement('a');jpgBtn.className='da-btn da-btn-sm';jpgBtn.textContent='JPG İndir';
    jpgBtn.href='/organization/quotes/export?organization='+encodeURIComponent(currentOrg)+'&quote_id='+encodeURIComponent(q.id)+'&format=jpg';
    jpgBtn.target='_blank';jpgBtn.rel='noopener noreferrer';
    const cloneBtn=document.createElement('button');cloneBtn.type='button';cloneBtn.className='da-btn da-btn-sm';cloneBtn.textContent='Kopyala';
    cloneBtn.onclick=async()=>{
      if(!currentOrg||quoteSubmitting)return;
      const org=currentOrg,veh=detailVehicleId,epoch=quoteEpoch(),seq=++quoteSubmitSeq;quoteSubmitting=true;
      try{
        await api('/organization/quotes?organization='+encodeURIComponent(org),{method:'POST',body:JSON.stringify({action:'clone',source_quote_id:q.id})});
        if(epoch!==quoteEpoch()||org!==currentOrg||seq!==quoteSubmitSeq||(veh&&detailVehicleId!==veh))return;
        onRefresh('Teklif kopyalandı.');
      }catch(err){if(epoch===quoteEpoch()&&org===currentOrg&&(!veh||detailVehicleId===veh))onRefresh(err.message||'Kopyalama başarısız.');}
      finally{if(seq===quoteSubmitSeq)quoteSubmitting=false;}
    };
    const sendBtn=document.createElement('button');sendBtn.type='button';sendBtn.className='da-btn da-btn-sm';sendBtn.textContent='Gönderildi İşaretle';
    sendBtn.onclick=async()=>{
      if(!currentOrg||quoteSubmitting)return;
      const org=currentOrg,veh=detailVehicleId,epoch=quoteEpoch(),seq=++quoteSubmitSeq;quoteSubmitting=true;
      const recipient=(q.recipient_name&&q.recipient_name.trim())?q.recipient_name.trim():'Kurumsal Müşteri';
      try{
        await api('/organization/quotes?organization='+encodeURIComponent(org)+'&quote_id='+encodeURIComponent(q.id),{method:'PATCH',body:JSON.stringify({action:'record_send',recipient_name:recipient,recipient_channel:'manual'})});
        if(epoch!==quoteEpoch()||org!==currentOrg||seq!==quoteSubmitSeq||(veh&&detailVehicleId!==veh))return;
        onRefresh('Gönderim kaydı işlendi.');
      }catch(err){if(epoch===quoteEpoch()&&org===currentOrg&&(!veh||detailVehicleId===veh))onRefresh(err.message||'Gönderim kaydı başarısız.');}
      finally{if(seq===quoteSubmitSeq)quoteSubmitting=false;}
    };
    acts.append(pdfBtn,jpgBtn,cloneBtn,sendBtn);
    li.append(meta,acts);
    container.append(li);
  }
  async function loadCompanyQuotes(orgId,orgReq,role,preservedStatus){
    const req=++quoteReq,epoch=quoteEpoch();
    quoteOrgRole=role||'';quotesLoadedOrg='';
    setQuoteFormState('company-quote-settings-form',false);
    const list=el('company-quotes-list');if(list)list.replaceChildren();
    const st=el('company-quotes-status');if(st)st.textContent='Teklifler yükleniyor…';
    try{
      const data=await api('/organization/quotes?organization='+encodeURIComponent(orgId));
      if(epoch!==quoteEpoch()||req!==quoteReq||orgReq!==quoteOrgReq()||orgId!==currentOrg)return;
      quotesLoadedOrg=orgId;
      const s=data.settings||{};
      const sf=el('company-quote-settings-form');
      if(sf){
        if(sf.elements.default_validity_business_days)sf.elements.default_validity_business_days.value=String(s.default_validity_business_days||7);
        if(sf.elements.default_draft_watermark)sf.elements.default_draft_watermark.checked=s.default_draft_watermark!==false;
        if(sf.elements.watermark_text)sf.elements.watermark_text.value=s.watermark_text||'TASLAK';
        setQuoteFormState('company-quote-settings-form',role==='owner'||role==='admin');
      }
      if(list){
        list.replaceChildren();
        for(const q of (data.quotes||[]))renderQuoteRow(q,list,(msg)=>void loadCompanyQuotes(orgId,quoteOrgReq(),role,msg));
        if(data.has_more){
          const moreBtn=document.createElement('button');moreBtn.type='button';moreBtn.className='da-btn da-btn-sm';
          moreBtn.textContent='Tümünü Göster ('+(data.total||0)+')';
          moreBtn.onclick=async()=>{
            let nextOff=(data.quotes||[]).length;
            while(nextOff<(data.total||0)){
              const page=await api('/organization/quotes?organization='+encodeURIComponent(orgId)+'&limit=100&offset='+nextOff);
              if(epoch!==quoteEpoch()||req!==quoteReq||orgReq!==quoteOrgReq()||orgId!==currentOrg)return;
              for(const q of (page.quotes||[]))renderQuoteRow(q,list,(msg)=>void loadCompanyQuotes(orgId,quoteOrgReq(),role,msg));
              nextOff+=(page.quotes||[]).length;
              if(!page.has_more||!(page.quotes||[]).length)break;
            }
            moreBtn.remove();
          };
          list.append(moreBtn);
        }
      }
      if(st)st.textContent=preservedStatus||((data.quotes||[]).length?data.quotes.length+' teklif listelendi.':'Henüz teklif yok.');
      const panel=el('company-quotes-panel');if(panel)panel.hidden=false;
    }catch(err){
      if(epoch!==quoteEpoch()||req!==quoteReq||orgReq!==quoteOrgReq()||orgId!==currentOrg)return;
      quotesLoadedOrg='';
      setQuoteFormState('company-quote-settings-form',false);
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
      const data=await api('/organization/quotes?organization='+encodeURIComponent(org)+'&vehicle_id='+encodeURIComponent(vehicleId));
      if(epoch!==quoteEpoch()||req!==vehicleQuotesReq||orgReq!==quoteOrgReq()||org!==currentOrg||detailVehicleId!==vehicleId)return;
      vehicleQuotesLoadedId=vehicleId;
      if(list){
        list.replaceChildren();
        for(const q of (data.quotes||[]))renderQuoteRow(q,list,(msg)=>void loadVehicleQuotes(vehicleId,msg));
        if(data.has_more){
          const moreBtn=document.createElement('button');moreBtn.type='button';moreBtn.className='da-btn da-btn-sm';
          moreBtn.textContent='Tümünü Göster ('+(data.total||0)+')';
          moreBtn.onclick=async()=>{
            let nextOff=(data.quotes||[]).length;
            while(nextOff<(data.total||0)){
              const page=await api('/organization/quotes?organization='+encodeURIComponent(org)+'&vehicle_id='+encodeURIComponent(vehicleId)+'&limit=100&offset='+nextOff);
              if(epoch!==quoteEpoch()||req!==vehicleQuotesReq||orgReq!==quoteOrgReq()||org!==currentOrg||detailVehicleId!==vehicleId)return;
              for(const q of (page.quotes||[]))renderQuoteRow(q,list,(msg)=>void loadVehicleQuotes(vehicleId,msg));
              nextOff+=(page.quotes||[]).length;
              if(!page.has_more||!(page.quotes||[]).length)break;
            }
            moreBtn.remove();
          };
          list.append(moreBtn);
        }
      }
      if(st)st.textContent=preservedStatus||((data.quotes||[]).length?data.quotes.length+' araç teklifi.':'Bu araç için henüz teklif yok.');
      setQuoteFormState('company-vehicle-quote-create-form',true);
    }catch(err){
      if(epoch!==quoteEpoch()||req!==vehicleQuotesReq||orgReq!==quoteOrgReq()||org!==currentOrg||detailVehicleId!==vehicleId)return;
      vehicleQuotesLoadedId='';
      setQuoteFormState('company-vehicle-quote-create-form',false);
      if(st)st.textContent=err.message||'Araç teklifleri yüklenemedi.';
    }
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
  if(el('company-vehicle-quote-create-form')){
    el('company-vehicle-quote-create-form').onsubmit=async e=>{
      e.preventDefault();
      if(!currentOrg||!detailVehicleId||vehicleQuotesLoadedId!==detailVehicleId||quoteSubmitting)return;
      const f=e.target,org=currentOrg,vehId=detailVehicleId,epoch=quoteEpoch(),seq=++quoteSubmitSeq;quoteSubmitting=true;
      const st=el('company-vehicle-quotes-status');if(st)st.textContent='Teklif oluşturuluyor…';
      try{
        const priceTl=Number(f.elements.unit_price_tl.value||0);
        await api('/organization/quotes?organization='+encodeURIComponent(org),{method:'POST',body:JSON.stringify({
          vehicle_id:vehId,
          title:String(f.elements.title.value||'').trim(),
          recipient_name:String(f.elements.recipient_name.value||'').trim()||null,
          items:[{
            description:String(f.elements.item_description.value||'').trim(),
            quantity:Number(f.elements.quantity.value||1),
            unit_price_kurus:Math.round(priceTl*100)
          }]
        })});
        if(epoch!==quoteEpoch()||org!==currentOrg||detailVehicleId!==vehId||seq!==quoteSubmitSeq)return;
        if(typeof f.reset==='function')f.reset();
        void loadVehicleQuotes(vehId,'Teklif oluşturuldu.');
        if(quotesLoadedOrg===org)void loadCompanyQuotes(org,quoteOrgReq(),quoteOrgRole);
      }catch(err){
        if(epoch===quoteEpoch()&&org===currentOrg&&detailVehicleId===vehId&&st)st.textContent=err.message||'Teklif oluşturulamadı.';
      }finally{if(seq===quoteSubmitSeq)quoteSubmitting=false;}
    };
  }
`;
