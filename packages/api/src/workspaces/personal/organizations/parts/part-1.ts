// Kişisel konsol istemci betiği alt modülü: organizations-drafts/part-1.ts
export const scriptOrganizationsDraftsPart1: string = `  function setOrgStep(n){
    for(var i=1;i<=3;i++){
      var li=document.getElementById('org-step-'+i);if(!li)continue;
      if(typeof li.removeAttribute==='function'){li.removeAttribute('aria-current');li.removeAttribute('data-done');}
      if(i<n&&li.dataset)li.dataset.done='true';
      else if(i===n&&typeof li.setAttribute==='function')li.setAttribute('aria-current','step');
    }
  }
  const organizationActivityCodes=[
    'service_repair','retail_store','wholesale_distribution',
    'manufacturing','fleet_operations','insurance_claims'];
  // Dynamic per-kind tax rules: legal_company is exactly a 10-digit VKN;
  // individual_business accepts a 10-digit VKN or an 11-digit TCKN. The
  // entered value is preserved across kind changes; the server schema
  // (organizations/applications/schemas.ts) remains the authority.
  function applyOrganizationTaxRules(kind){
    const form=el('organization-draft-form');if(!form||!form.elements)return;
    const isLegal=kind==='legal_company';
    const label=el('organization-tax-label'),hint=el('organization-tax-hint'),kindHint=el('organization-kind-hint');
    const tax=form.elements.tax_identifier;
    if(label)label.textContent=isLegal?'Vergi Kimlik Numarası (VKN — 10 hane)':'Vergi Kimlik Numarası (10 hane VKN veya 11 hane TCKN)';
    if(tax){tax.pattern=isLegal?'[0-9]{10}':'[0-9]{10,11}';tax.minLength=10;tax.maxLength=isLegal?10:11;tax.placeholder=isLegal?'10 haneli VKN (başvuru gönderimi için zorunlu)':'10 haneli VKN veya 11 haneli TCKN (başvuru gönderimi için zorunlu)';}
    if(hint)hint.textContent=isLegal?'Yalnızca rakam girin: 10 haneli VKN.':'Yalnızca rakam girin: 10 haneli VKN veya 11 haneli TCKN.';
    if(kindHint)kindHint.textContent=isLegal?'Tüzel şirket: vergi kimliği 10 haneli Vergi Kimlik Numarası (VKN) olur.':'Gerçek kişi ticari işletmesi: 10 haneli VKN veya 11 haneli TCKN kullanabilirsiniz.';
  }
  if(el('organization-draft-form')&&el('organization-draft-form').elements&&el('organization-draft-form').elements.business_kind){
    const kindSelect=el('organization-draft-form').elements.business_kind;
    kindSelect.onchange=()=>applyOrganizationTaxRules(kindSelect.value);
    applyOrganizationTaxRules(kindSelect.value);
  }
  let organizationDraftId='',organizationDraftVersion=0,organizationDraftRequest=0;
  let organizationDraftCursor=null,organizationDraftSaving=false,organizationDraftMutation=0;
  let organizationDocumentSelection=null;
  function lockOrganizationDraftSelection(busy){
    organizationDraftSaving=busy;
    for(const control of el('organization-draft-form').querySelectorAll('input,select,button'))
      control.disabled=busy;
    for(const id of ['organization-draft-new','organization-draft-refresh','organization-draft-more','organization-draft-withdraw','organization-application-submit','organization-document-upload','organization-document-file'])
      if(el(id)) el(id).disabled=busy;
    for(const button of el('organization-draft-list').querySelectorAll('button'))
      button.disabled=busy;
  }
  function clearOrganizationDrafts(){
    organizationDraftMutation++;organizationDraftRequest++;
    organizationDraftId='';organizationDraftVersion=0;organizationDraftCursor=null;
    organizationDocumentSelection=null;
    if(!el('organization-draft-form'))return;
    el('organization-document-file').value='';
    el('organization-draft-list').replaceChildren();
    el('organization-draft-more').hidden=true;
    el('organization-draft-withdraw').hidden=true;
    el('organization-application-submit').hidden=true;
    el('organization-document-section').hidden=true;
    el('organization-document-status').textContent='';
    el('organization-document-info').textContent='';
    el('organization-document-info').hidden=true;
    el('organization-draft-status').textContent='';
    {const slugInput=el('organization-draft-form').elements.requested_slug;if(slugInput)delete slugInput.dataset.touched;if(el('organization-slug-status'))el('organization-slug-status').textContent='';}
    el('organization-draft-form').reset();
    applyOrganizationTaxRules(el('organization-draft-form').elements?.business_kind?.value);
    lockOrganizationDraftSelection(false);
    setOrgStep(1);
  }
  async function refreshOrganizationDrafts(append=false){
    const cursor=append?organizationDraftCursor:null;
    if(append&&!cursor)return;
    const request=++organizationDraftRequest,epoch=viewEpoch;
    if(!append){
      el('organization-draft-list').replaceChildren();
      el('organization-draft-withdraw').hidden=true;
    }
    el('organization-draft-more').disabled=true;
    el('organization-draft-status').textContent='Taslaklar kontrol ediliyor…';
    try{
      const data=await api('organization-applications'+
        (cursor?'?cursor='+encodeURIComponent(cursor):''));
      if(request!==organizationDraftRequest||epoch!==viewEpoch)return;
      if(!Array.isArray(data.drafts)||
        !(data.next_cursor===null||typeof data.next_cursor==='string'&&
          /^[A-Za-z0-9_-]{1,256}$/.test(data.next_cursor)))
        throw Error('Taslaklar doğrulanamadı');
      for(const item of data.drafts){
        if(!item||typeof item.id!=='string'||!['draft','withdrawn','submitted','in_review','correction_requested','rejected','approved'].includes(item.status)||
          !Number.isSafeInteger(item.version)||item.version<1||
          !['individual_business','legal_company'].includes(item.business_kind)||
          !Array.isArray(item.declared_activities)||item.declared_activities.length>6||
          !item.declared_activities.every(v=>organizationActivityCodes.includes(v))||
          (item.declared_activities.length===0?
            item.primary_activity!==null:!item.declared_activities.includes(item.primary_activity)))
          throw Error('Taslaklar doğrulanamadı');
        const row=document.createElement('p'),button=document.createElement('button');
        row.textContent=item.legal_name+(
          item.status==='draft'?' — Taslak (henüz gönderilmedi)':
          item.status==='submitted'?' — Başvuru gönderildi (inceleme bekliyor)':
          item.status==='in_review'?' — İncelemede (platform görevlisi değerlendiriyor)':
          item.status==='correction_requested'?' — Düzeltme istendi':
          item.status==='rejected'?' — Başvuru reddedildi':
          item.status==='approved'?' — Başvuru onaylandı':
          ' — Geri çekildi (yeniden düzenlenemez)'
        );
        if(item.review_notes && ['correction_requested','rejected'].includes(item.status)){
          const detail=document.createElement('span');
          detail.textContent=' — İnceleme açıklaması: '+item.review_notes;
          row.append(detail);
        }
        if(item.has_document){
          const dlBtn=document.createElement('button');
          dlBtn.type='button';dlBtn.textContent='Belgeyi indir';
          dlBtn.disabled=organizationDraftSaving;
          dlBtn.onclick=()=>{
            window.open('/personal/organization-applications?action=document&application_id='+encodeURIComponent(item.id),'_blank');
          };
          const scanHelp=document.createElement('span');
          scanHelp.textContent=' — Son virüs taraması durumu güncel ClamAV imzalarıyla erişimde yeniden doğrulanır.';
          row.append(scanHelp,dlBtn);
        }
        if(['draft','correction_requested'].includes(item.status)){
          button.type='button';button.textContent=item.status==='correction_requested'?'Düzelt ve yeniden gönder':'Taslağı düzenle';
          button.disabled=organizationDraftSaving;
          button.onclick=()=>{
          if(organizationDraftSaving)return;
          organizationDraftId=item.id;organizationDraftVersion=item.version;
          organizationDocumentSelection=null;
          el('organization-document-file').value='';
          el('organization-document-status').textContent=item.has_document?
            'Belge yüklü; virüs taraması güncel imzalarla yetkili erişimde doğrulanır.':
            'Henüz belge yüklenmedi ve virüs taraması yapılmadı.';
          const form=el('organization-draft-form');
          for(const input of form.querySelectorAll('input[name=declared_activities]'))
            input.checked=item.declared_activities.includes(input.value);
          form.elements.primary_activity.value=item.primary_activity||'';
          form.elements.business_kind.value=item.business_kind;
          form.elements.legal_name.value=item.legal_name;
          form.elements.landline_phone.value=item.landline_phone;
          if(form.elements.tax_identifier)form.elements.tax_identifier.value=item.tax_identifier||'';
          applyOrganizationTaxRules(item.business_kind);
          if(form.elements.requested_slug){form.elements.requested_slug.value=item.requested_slug||'';if(item.requested_slug)form.elements.requested_slug.dataset.touched='1';else delete form.elements.requested_slug.dataset.touched}
          if(el('organization-slug-status'))el('organization-slug-status').textContent=item.requested_slug?'Kayıtlı kısa ad tercihi kullanılacak.':'';
          form.querySelector('button').disabled=false;
          el('organization-draft-withdraw').hidden=false;
          el('organization-document-section').hidden=false;
          if(item.has_document){
            el('organization-document-info').hidden=false;
            el('organization-document-info').textContent='Yüklü vergi levhası: v'+item.document.version+' ('+item.document.mime_type+', '+item.document.original_byte_length+' bayt)';
            // A correction must be saved or replaced before resubmission.
            el('organization-application-submit').hidden=item.status!=='draft';
            setOrgStep(3);
          } else {
            el('organization-document-info').hidden=false;
            el('organization-document-info').textContent='Henüz vergi levhası yüklenmedi (zorunlu).';
            el('organization-application-submit').hidden=true;
            setOrgStep(2);
          }
          el('organization-draft-status').textContent=item.status==='correction_requested'?
            'Düzeltme istendi. Bilgileri kaydedin veya yeni belge yükleyin; ardından başvuruyu yeniden gönderin.':
            'Seçilen özel taslak düzenlenebilir; gönderilmedi.';
          form.elements.legal_name.focus();
        };
          row.append(button);
        }
        if(['submitted','in_review'].includes(item.status)){
          const withdrawSubmitted=document.createElement('button');
          withdrawSubmitted.type='button';withdrawSubmitted.textContent='Başvuruyu geri çek';
          withdrawSubmitted.disabled=organizationDraftSaving;
          withdrawSubmitted.onclick=()=>void withdrawOrganizationApplication(item.id,item.version);
          row.append(withdrawSubmitted);
        }
        el('organization-draft-list').append(row);
      }
      organizationDraftCursor=data.next_cursor;
      el('organization-draft-more').hidden=!organizationDraftCursor;
      el('organization-draft-status').textContent=data.drafts.length?
        'Yalnız size ait taslaklar yüklendi.':'Başka taslak bulunamadı.';
      // The saving form may restore its actual document state from this fresh GET.
      return data.drafts.find(item=>item.id===organizationDraftId)||null;
    }catch(error){
      if(request!==organizationDraftRequest||epoch!==viewEpoch)return;
      if([401,403].includes(error.httpStatus)){
        concealPrivateView();if(typeof showLoginAfterLockCheck==='function')void showLoginAfterLockCheck();else el('login').hidden=false;return;
      }
      el('organization-draft-status').textContent='Taslaklar yüklenemedi. Yenileyin.';
    }finally{
      if(request===organizationDraftRequest&&epoch===viewEpoch)
        el('organization-draft-more').disabled=organizationDraftSaving;
    }
  }
  if(el('organization-draft-new'))el('organization-draft-new').onclick=()=>{
    if(organizationDraftSaving)return;
    organizationDraftId='';organizationDraftVersion=0;
    organizationDocumentSelection=null;
    if(!el('organization-draft-form'))return;
    el('organization-document-file').value='';
    el('organization-draft-form').reset();
    {const slugInput=el('organization-draft-form').elements.requested_slug;if(slugInput)delete slugInput.dataset.touched;if(el('organization-slug-status'))el('organization-slug-status').textContent='';}
    applyOrganizationTaxRules(el('organization-draft-form').elements?.business_kind?.value);
    el('organization-draft-form').querySelector('button').disabled=false;
    el('organization-draft-withdraw').hidden=true;
    el('organization-application-submit').hidden=true;
    el('organization-draft-status').textContent='Yeni taslak; hiçbir başvuru henüz gönderilmedi.';
  };
`;
