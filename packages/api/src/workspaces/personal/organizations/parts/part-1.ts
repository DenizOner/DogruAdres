// Kişisel konsol istemci betiği alt modülü: organizations-drafts/part-1.ts
export const scriptOrganizationsDraftsPart1: string = `  function setOrgStep(n){
    for(var i=1;i<=3;i++){
      var li=document.getElementById('org-step-'+i);if(!li)continue;
      if(typeof li.removeAttribute==='function'){li.removeAttribute('aria-current');li.removeAttribute('data-done');}
      if(i<n&&li.dataset)li.dataset.done='true';
      else if(i===n&&typeof li.setAttribute==='function')li.setAttribute('aria-current','step');
    }
    // Real wizard panels: exactly one step is visible at a time. Values in
    // hidden steps are preserved (steps only toggle visibility).
    var panel1=el('organization-step-panel-1'),panel2=el('organization-document-section'),panel3=el('organization-step-panel-3');
    if(panel1)panel1.hidden=n!==1;
    if(panel2)panel2.hidden=n!==2;
    if(panel3)panel3.hidden=n!==3;
  }
  const organizationActivityCodes=[
    'service_repair','retail_store','wholesale_distribution',
    'manufacturing','fleet_operations','insurance_claims'];
  // Application-form localization (TR default; EN/AR via ?lang= or da_locale
  // cookie). Static texts carry data-i18n keys; dynamic messages use orgT.
  const orgStrings={
    tr:{orgTaxIndiv:'Vergi Kimlik Numarası (10 hane VKN veya 11 hane TCKN)',orgTaxLegal:'Vergi Kimlik Numarası (VKN — 10 hane)',orgTaxHintIndiv:'Yalnızca rakam girin: 10 haneli VKN veya 11 haneli TCKN.',orgTaxHintLegal:'Yalnızca rakam girin: 10 haneli VKN.',orgKindHintIndiv:'Gerçek kişi ticari işletmesi: 10 haneli VKN veya 11 haneli TCKN kullanabilirsiniz.',orgKindHintLegal:'Tüzel şirket: vergi kimliği 10 haneli Vergi Kimlik Numarası (VKN) olur.',orgTaxPhIndiv:'10 haneli VKN veya 11 haneli TCKN (başvuru gönderimi için zorunlu)',orgTaxPhLegal:'10 haneli VKN (başvuru gönderimi için zorunlu)',orgStep1Invalid:'Devam etmeden önce başvuru bilgilerini eksiksiz ve doğru doldurun.',orgTaxInvalidLegal:'Tüzel şirket için 10 haneli VKN girin.',orgTaxInvalidIndiv:'10 haneli VKN veya 11 haneli TCKN girin.',orgReviewKind:'İşletme türü',orgReviewName:'Resmî ticari unvan',orgReviewActivities:'Faaliyetler',orgReviewPrimary:'Ana faaliyet',orgReviewTax:'Vergi kimliği',orgReviewPhone:'Sabit hat',orgReviewDoc:'Belge',orgReviewNone:'—',orgKindIndividual:'Gerçek kişi ticari işletmesi',orgKindLegal:'Tüzel şirket',orgActService:'Servis ve Onarım',orgActRetail:'Perakende Mağazası',orgActWholesale:'Toptancı / Distribütör',orgActManufacturing:'Üretici',orgActFleet:'Filo / Kurumsal Araç İşletmecisi',orgActInsurance:'Sigorta / Hasar Yönetimi'},
    en:{orgFormTitle:'Create a new company — private application draft',orgStep1:'Application details',orgStep2:'Upload and check document',orgStep3:'Review and submit',orgIntro:'Individual businesses and legal companies use the same application path. This stage is only a draft: no tax certificate is uploaded yet, nothing is submitted, and no business, Owner or shopping rights are granted.',orgKind:'Business type',orgKindIndividual:'Individual commercial business',orgKindLegal:'Legal company',orgKindHintIndiv:'Individual commercial business: use a 10-digit VKN or an 11-digit TCKN.',orgKindHintLegal:'Legal company: the tax identifier is a 10-digit VKN.',orgActivities:'Fields of activity (select one or more)',orgActService:'Service and repair',orgActRetail:'Retail store',orgActWholesale:'Wholesale / distributor',orgActManufacturing:'Manufacturing',orgActFleet:'Fleet / corporate vehicle operator',orgActInsurance:'Insurance / claims management',orgPrimary:'Primary activity (one of the selected activities)',orgPrimaryChoose:'Select the primary activity',orgActHint:'Activity selections are declarations; they grant no discount or commercial rights before verification.',orgLegalName:'Official trade name (draft)',orgSlug:'Short [address] name (optional)',orgSlugHint:'Your workspace address will be dogruadres.net/organization/… Leave empty to generate it from the official name; a number may be appended at approval if taken.',orgPhone:'Business landline (required; not verified)',orgTaxIndiv:'Tax identification number (10-digit VKN or 11-digit TCKN)',orgTaxLegal:'Tax identification number (VKN — 10 digits)',orgTaxHintIndiv:'Digits only: a 10-digit VKN or an 11-digit TCKN.',orgTaxHintLegal:'Digits only: a 10-digit VKN.',orgTaxPhIndiv:'10-digit VKN or 11-digit TCKN (required to submit)',orgTaxPhLegal:'10-digit VKN (required to submit)',orgSaveDraft:'Save draft',orgNextDocument:'Continue: upload and check document',orgDocTitle:'Tax certificate (application document)',orgDocNote:'PDF, JPEG or PNG, at most 10 MiB. On first upload a virus scan and safe preview are prepared; if the check fails the document is rejected. The file is stored privately; no business rights are granted before submission.',orgDropzone:'Drag and drop a PDF, JPEG or PNG file here, or use the file picker.',orgChooseFile:'Choose document file',orgUpload:'Upload document',orgBack:'Back',orgNextReview:'Continue: review and submit',orgReviewTitle:'Final review',orgSubmitApp:'Submit application for platform review',orgWithdraw:'Withdraw selected draft',orgNewDraft:'New draft',orgRefresh:'Refresh my drafts',orgMore:'Show older drafts',orgStep1Invalid:'Please complete the application details correctly before continuing.',orgTaxInvalidLegal:'Enter a 10-digit VKN for a legal company.',orgTaxInvalidIndiv:'Enter a 10-digit VKN or an 11-digit TCKN.',orgReviewKind:'Business type',orgReviewName:'Official trade name',orgReviewActivities:'Activities',orgReviewPrimary:'Primary activity',orgReviewTax:'Tax identifier',orgReviewPhone:'Landline',orgReviewDoc:'Document',orgReviewNone:'—'},
    ar:{orgFormTitle:'إنشاء شركة جديدة — مسودة طلب خاصة',orgStep1:'بيانات الطلب',orgStep2:'رفع المستند والتحقق منه',orgStep3:'المراجعة والإرسال',orgIntro:'تمر المؤسسات الفردية والشركات القانونية بنفس مسار الطلب. هذه المرحلة مسودة فقط: لم تُرفع الشهادة الضريبية بعد، ولم يُرسل شيء، ولا تُمنح أي حقوق تجارية أو ملكية أو تسوق.',orgKind:'نوع النشاط التجاري',orgKindIndividual:'مؤسسة تجارية فردية',orgKindLegal:'شركة قانونية',orgKindHintIndiv:'مؤسسة تجارية فردية: استخدم VKN من 10 أرقام أو TCKN من 11 رقمًا.',orgKindHintLegal:'شركة قانونية: الرقم الضريبي هو VKN من 10 أرقام.',orgActivities:'مجالات النشاط (اختر واحدًا أو أكثر)',orgActService:'الخدمة والإصلاح',orgActRetail:'متجر تجزئة',orgActWholesale:'تجارة الجملة / موزع',orgActManufacturing:'تصنيع',orgActFleet:'تشغيل أسطول / مركبات مؤسسية',orgActInsurance:'التأمين / إدارة المطالبات',orgPrimary:'النشاط الرئيسي (أحد الأنشطة المحددة)',orgPrimaryChoose:'اختر النشاط الرئيسي',orgActHint:'اختيارات النشاط تصريحات؛ لا تمنح أي خصم أو حقوق تجارية قبل التحقق.',orgLegalName:'الاسم التجاري الرسمي (مسودة)',orgSlug:'اسم العنوان المختصر (اختياري)',orgSlugHint:'سيكون عنوان مساحة العمل dogruadres.net/organization/… اتركه فارغًا ليتم إنشاؤه من الاسم الرسمي؛ قد يُضاف رقم عند الموافقة إذا كان محجوزًا.',orgPhone:'الهاتف الثابت للشركة (إلزامي؛ غير موثّق)',orgTaxIndiv:'الرقم الضريبي (VKN من 10 أرقام أو TCKN من 11 رقمًا)',orgTaxLegal:'الرقم الضريبي (VKN — 10 أرقام)',orgTaxHintIndiv:'الأرقام فقط: VKN من 10 أرقام أو TCKN من 11 رقمًا.',orgTaxHintLegal:'الأرقام فقط: VKN من 10 أرقام.',orgTaxPhIndiv:'VKN من 10 أرقام أو TCKN من 11 رقمًا (إلزامي للإرسال)',orgTaxPhLegal:'VKN من 10 أرقام (إلزامي للإرسال)',orgSaveDraft:'حفظ المسودة',orgNextDocument:'متابعة: رفع المستند والتحقق منه',orgDocTitle:'الشهادة الضريبية (مستند الطلب)',orgDocNote:'بصيغة PDF أو JPEG أو PNG، بحد أقصى 10 MiB. عند أول رفع يتم فحص الفيروسات وإعداد معاينة آمنة؛ إذا فشل الفحص لا يُقبل المستند. يُحفظ الملف في منطقة خاصة؛ ولا تُمنح أي صلاحية تجارية قبل إرسال الطلب.',orgDropzone:'اسحب ملف PDF أو JPEG أو PNG وأفلته هنا، أو استخدم محدد الملفات.',orgChooseFile:'اختر ملف المستند',orgUpload:'رفع المستند',orgBack:'رجوع',orgNextReview:'متابعة: المراجعة والإرسال',orgReviewTitle:'المراجعة النهائية',orgSubmitApp:'إرسال الطلب لمراجعة المنصة',orgWithdraw:'سحب المسودة المحددة',orgNewDraft:'مسودة جديدة',orgRefresh:'تحديث مسوداتي',orgMore:'عرض المسودات الأقدم',orgStep1Invalid:'يرجى إكمال بيانات الطلب بشكل صحيح قبل المتابعة.',orgTaxInvalidLegal:'أدخل VKN من 10 أرقام لشركة قانونية.',orgTaxInvalidIndiv:'أدخل VKN من 10 أرقام أو TCKN من 11 رقمًا.',orgReviewKind:'نوع النشاط التجاري',orgReviewName:'الاسم التجاري الرسمي',orgReviewActivities:'الأنشطة',orgReviewPrimary:'النشاط الرئيسي',orgReviewTax:'الرقم الضريبي',orgReviewPhone:'الهاتف الثابت',orgReviewDoc:'المستند',orgReviewNone:'—'}
  };
  let orgLang='tr';
  try{
    const langParam=new URLSearchParams(location.search).get('lang');
    const cookieLang=(document.cookie||'').match(/(?:^|; )da_locale=(tr|en|ar)(?:;|$)/);
    const wanted=langParam||(cookieLang&&cookieLang[1]);
    if(wanted&&orgStrings[wanted])orgLang=wanted;
  }catch{}
  function orgT(key){
    const dict=orgStrings[orgLang];
    return (dict&&dict[key])||key;
  }
  function applyOrganizationLanguage(){
    const panel=el('organization-draft-panel');
    if(panel){panel.dir=orgLang==='ar'?'rtl':'ltr';panel.lang=orgLang;}
    if(typeof document!=='undefined'&&typeof document.querySelectorAll==='function'){
      for(const node of document.querySelectorAll('[data-i18n]')){
        const key=node.dataset&&node.dataset.i18n;
        if(key&&orgLang!=='tr')node.textContent=orgT(key);
      }
    }
  }
  // Dynamic per-kind tax rules: legal_company is exactly a 10-digit VKN;
  // individual_business accepts a 10-digit VKN or an 11-digit TCKN. The
  // entered value is preserved across kind changes; the server schema
  // (organizations/applications/schemas.ts) remains the authority.
  function applyOrganizationTaxRules(kind){
    const form=el('organization-draft-form');if(!form||!form.elements)return;
    const isLegal=kind==='legal_company';
    const label=el('organization-tax-label'),hint=el('organization-tax-hint'),kindHint=el('organization-kind-hint');
    const tax=form.elements.tax_identifier;
    if(label)label.textContent=orgT(isLegal?'orgTaxLegal':'orgTaxIndiv');
    if(tax){tax.pattern=isLegal?'[0-9]{10}':'[0-9]{10,11}';tax.minLength=10;tax.maxLength=isLegal?10:11;tax.placeholder=orgT(isLegal?'orgTaxPhLegal':'orgTaxPhIndiv');}
    if(hint)hint.textContent=orgT(isLegal?'orgTaxHintLegal':'orgTaxHintIndiv');
    if(kindHint)kindHint.textContent=orgT(isLegal?'orgKindHintLegal':'orgKindHintIndiv');
  }
  if(el('organization-draft-form')&&el('organization-draft-form').elements&&el('organization-draft-form').elements.business_kind){
    const kindSelect=el('organization-draft-form').elements.business_kind;
    kindSelect.onchange=()=>applyOrganizationTaxRules(kindSelect.value);
    applyOrganizationLanguage();
    applyOrganizationTaxRules(kindSelect.value);
  }
  // Wizard navigation: step 1 validates before advancing; going back never
  // clears entered values or the selected document. Draft persistence is
  // the existing server-side save (form submit), not a client-only copy.
  function validateOrganizationStep1(){
    const form=el('organization-draft-form');if(!form||!form.elements)return false;
    const fail=(message,control)=>{
      el('organization-draft-status').textContent=message;
      if(control&&typeof control.focus==='function')control.focus();
      return false;
    };
    const legalName=form.elements.legal_name?String(form.elements.legal_name.value||'').trim():'';
    if(legalName.length<2||legalName.length>200)return fail(orgT('orgStep1Invalid'),form.elements.legal_name);
    const phone=form.elements.landline_phone?String(form.elements.landline_phone.value||''):'';
    const digits=phone.replace(/[^0-9]/g,'').length;
    if(phone.length<7||phone.length>40||digits<7)return fail(orgT('orgStep1Invalid'),form.elements.landline_phone);
    const kind=form.elements.business_kind?form.elements.business_kind.value:'individual_business';
    const taxValue=form.elements.tax_identifier?String(form.elements.tax_identifier.value||'').trim():'';
    if(taxValue&&!(kind==='legal_company'?/^[0-9]{10}$/.test(taxValue):/^[0-9]{10,11}$/.test(taxValue)))
      return fail(kind==='legal_company'?orgT('orgTaxInvalidLegal'):orgT('orgTaxInvalidIndiv'),form.elements.tax_identifier);
    const selected=Array.from(form.querySelectorAll('input[name=declared_activities]:checked'),x=>x.value);
    const primary=form.elements.primary_activity?form.elements.primary_activity.value:'';
    if(!selected.length||!selected.includes(primary))return fail(orgT('orgStep1Invalid'),form.elements.primary_activity);
    el('organization-draft-status').textContent='';
    return true;
  }
  function buildOrganizationReview(){
    const form=el('organization-draft-form');if(!form||!form.elements)return;
    const activityLabel=(code)=>{const key={service_repair:'orgActService',retail_store:'orgActRetail',wholesale_distribution:'orgActWholesale',manufacturing:'orgActManufacturing',fleet_operations:'orgActFleet',insurance_claims:'orgActInsurance'}[code];return key?orgT(key):code;};
    const selected=Array.from(form.querySelectorAll('input[name=declared_activities]:checked'),x=>activityLabel(x.value));
    const docInfo=el('organization-document-info');
    const lines=[
      orgT('orgReviewKind')+': '+(form.elements.business_kind&&form.elements.business_kind.value==='legal_company'?orgT('orgKindLegal'):orgT('orgKindIndividual')),
      orgT('orgReviewName')+': '+(form.elements.legal_name?form.elements.legal_name.value:''),
      orgT('orgReviewActivities')+': '+(selected.length?selected.join(', '):orgT('orgReviewNone')),
      orgT('orgReviewPrimary')+': '+activityLabel(form.elements.primary_activity?form.elements.primary_activity.value:''),
      orgT('orgReviewTax')+': '+((form.elements.tax_identifier&&form.elements.tax_identifier.value)||orgT('orgReviewNone')),
      orgT('orgReviewPhone')+': '+((form.elements.landline_phone&&form.elements.landline_phone.value)||orgT('orgReviewNone')),
      orgT('orgReviewDoc')+': '+((docInfo&&docInfo.textContent)||orgT('orgReviewNone')),
    ];
    const summary=el('organization-review-summary');
    if(summary)summary.textContent=lines.join(' · ');
  }
  if(el('organization-step-to-document'))el('organization-step-to-document').onclick=()=>{
    if(validateOrganizationStep1())setOrgStep(2);
  };
  if(el('organization-step-back-info'))el('organization-step-back-info').onclick=()=>setOrgStep(1);
  if(el('organization-step-to-review'))el('organization-step-to-review').onclick=()=>{
    buildOrganizationReview();setOrgStep(3);
  };
  if(el('organization-step-back-document'))el('organization-step-back-document').onclick=()=>setOrgStep(2);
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
            // A correction must be saved or replaced before resubmission;
            // land on the editing step, a ready draft lands on review.
            el('organization-application-submit').hidden=item.status!=='draft';
            if(item.status==='draft')buildOrganizationReview();
            setOrgStep(item.status==='draft'?3:1);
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
