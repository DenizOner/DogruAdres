// Kişisel konsol istemci betiği alt modülü: organizations-drafts/part-2.ts
export const scriptOrganizationsDraftsPart2: string = `  if(el('organization-draft-refresh'))el('organization-draft-refresh').onclick=()=>{
    if(!organizationDraftSaving)void refreshOrganizationDrafts();
  };
  if(el('organization-draft-more'))el('organization-draft-more').onclick=()=>{
    if(!organizationDraftSaving)void refreshOrganizationDrafts(true);
  };
  async function withdrawOrganizationApplication(id,version){
    if(organizationDraftSaving||!id||!Number.isSafeInteger(version)||version<1||
       document.hidden||el('workspace').hidden)return;
    const epoch=viewEpoch;
    const mutation=++organizationDraftMutation;
    lockOrganizationDraftSelection(true);
    let uncertain=false;
    try{
      const result=await api('organization-applications',{method:'POST',
        body:JSON.stringify({action:'withdraw',application_id:id,expected_version:version})});
      if(mutation!==organizationDraftMutation||epoch!==viewEpoch)return;
      if(result.application_id!==id||result.status!=='withdrawn'||
         result.version!==version+1)throw Error('Geri çekme sonucu belirsiz');
      organizationDraftId='';organizationDraftVersion=0;
      el('organization-draft-withdraw').hidden=true;
      el('organization-application-submit').hidden=true;
      el('organization-document-section').hidden=true;
      el('organization-draft-form').reset();
      applyOrganizationTaxRules(el('organization-draft-form').elements?.business_kind?.value);
      {const slugInput=el('organization-draft-form').elements.requested_slug;if(slugInput)delete slugInput.dataset.touched;if(el('organization-slug-status'))el('organization-slug-status').textContent='';organizationSlugCheckSeq++;if(organizationSlugTimer)clearTimeout(organizationSlugTimer);}
      setOrgStep(1);
      await refreshOrganizationDrafts();
      if(mutation!==organizationDraftMutation||epoch!==viewEpoch)return;
      el('organization-draft-status').textContent=
        'Başvuru/taslak geri çekildi; belge ve denetim geçmişi korundu.';
    }catch(error){
      if(mutation!==organizationDraftMutation||epoch!==viewEpoch)return;
      uncertain=!!error.uncertain;
      el('organization-draft-status').textContent=uncertain?
        'Geri çekme sonucu belirsiz; tekrar göndermeyin. Taslakları yenileyip durumu kontrol edin.':
        error.httpStatus===409?
          'Taslak değişmiş. Taslakları yenileyip güncel durumu kontrol edin.':
          'Geri çekme yapılamadı. Oturumu ve taslak durumunu kontrol edin.';
    }finally{
      if(mutation===organizationDraftMutation&&epoch===viewEpoch){
        lockOrganizationDraftSelection(false);
        if(uncertain)el('organization-draft-withdraw').disabled=true;
      }
    }
  }
  if(el('organization-draft-withdraw'))el('organization-draft-withdraw').onclick=()=>
    void withdrawOrganizationApplication(organizationDraftId,organizationDraftVersion);
  if(el('organization-draft-form'))el('organization-draft-form').onsubmit=async e=>{
    e.preventDefault();
    const form=e.currentTarget,button=form.querySelector('button');
    if(organizationDraftSaving||button.disabled||document.hidden||el('workspace').hidden)return;
    const selectedActivities=Array.from(
      form.querySelectorAll('input[name=declared_activities]:checked'),x=>x.value);
    const primaryActivity=form.elements.primary_activity.value;
    if(!selectedActivities.length||!selectedActivities.includes(primaryActivity)){
      el('organization-draft-status').textContent=
        'En az bir faaliyet ve bu faaliyetlerden birini ana faaliyet olarak seçin.';
      return;
    }
    const taxValue=String(form.elements.tax_identifier.value||'').trim();
    const taxKind=form.elements.business_kind.value;
    if(taxValue&&!(taxKind==='legal_company'?/^[0-9]{10}$/.test(taxValue):/^[0-9]{10,11}$/.test(taxValue))){
      el('organization-draft-status').textContent=taxKind==='legal_company'?
        (typeof orgT==='function'?orgT('orgTaxInvalidLegal'):'Tüzel şirket için 10 haneli VKN girin.'):
        (typeof orgT==='function'?orgT('orgTaxInvalidIndiv'):'10 haneli VKN veya 11 haneli TCKN girin.');
      form.elements.tax_identifier.focus();
      return;
    }
    // Capture the exact payload before disabling fields, then block selection
    // and edits until the HTTP result has been processed.
    const payload={...Object.fromEntries(new FormData(form)),
      declared_activities:selectedActivities,primary_activity:primaryActivity};
    if(!payload.tax_identifier)delete payload.tax_identifier;
    if(!payload.requested_slug)delete payload.requested_slug;
    const id=organizationDraftId||'daorgapp_'+crypto.randomUUID().replaceAll('-','');
    organizationDraftId=id;
    const version=organizationDraftVersion,epoch=viewEpoch;
    const mutation=++organizationDraftMutation;
    lockOrganizationDraftSelection(true);
    let uncertain=false;
    try{
      const data=await api('organization-applications',{method:'POST',
        body:JSON.stringify({...payload,application_id:id,expected_version:version})});
      if(mutation!==organizationDraftMutation||epoch!==viewEpoch)return;
      if(data.application_id!==id||data.status!=='draft'||data.version!==version+1)
        throw Error('Taslak sonucu belirsiz');
      organizationDraftVersion=data.version;
      el('organization-document-section').hidden=false;
      el('organization-application-submit').hidden=true;
      // Saving application fields must not erase a previously scanned document.
      // Reconcile from an authorized fresh GET, not from an optimistic POST.
      const refreshed=await refreshOrganizationDrafts();
      if(mutation!==organizationDraftMutation||epoch!==viewEpoch)return;
      if(!refreshed||refreshed.id!==id||refreshed.status!=='draft'||
         refreshed.version!==data.version||
         (refreshed.has_document&&!refreshed.document)){
        el('organization-document-info').hidden=false;
        el('organization-document-info').textContent='Belge durumu doğrulanamadı; taslakları yeniden açın.';
        el('organization-draft-status').textContent=
          'Taslak kaydedildi; belge durumu doğrulanamadı. Taslakları yenileyin.';
        return;
      }
      if(refreshed.has_document){
        const doc=refreshed.document;
        el('organization-document-info').hidden=false;
        el('organization-document-info').textContent=
          'Yüklü vergi levhası: v'+doc.version+' ('+doc.mime_type+', '+doc.original_byte_length+' bayt)';
        el('organization-document-status').textContent=organizationDocumentSelection?
          'Yeni belge seçildi ancak henüz yüklenmedi; yüklemek için düğmeye basın.':
          'Önceki belge korundu; virüs taraması güncel imzalarla erişimde doğrulanır.';
        el('organization-application-submit').hidden=!!organizationDocumentSelection;
        if(!organizationDocumentSelection)buildOrganizationReview();
        setOrgStep(organizationDocumentSelection?2:3);
        el('organization-draft-status').textContent=organizationDocumentSelection?
          'Taslak kaydedildi; seçilen yeni belgeyi yükleyin.':
          'Taslak kaydedildi. Yüklü vergi levhası korundu; başvuruyu gönderebilirsiniz.';
      }else{
        el('organization-document-info').hidden=false;
        el('organization-document-info').textContent='Henüz vergi levhası yüklenmedi (zorunlu).';
        el('organization-document-status').textContent='Henüz belge yüklenmedi ve virüs taraması yapılmadı.';
        el('organization-draft-status').textContent=
          'Taslak kaydedildi. Vergi levhası yükleyip başvuruyu gönderebilirsiniz.';
        setOrgStep(2);
      }
    }catch(error){
      if(mutation!==organizationDraftMutation||epoch!==viewEpoch)return;
      uncertain=!!error.uncertain;
      el('organization-draft-status').textContent=uncertain?
        'Kayıt sonucu belirsiz; yeniden göndermeyin. Taslaklarımı yenile ile kontrol edin.':
        error.httpStatus===409?
          'Değişiklik bulunamadı veya taslak güncellendi. Taslaklarımı yenileyip bilgileri kontrol edin.':
          'Taslak kaydedilemedi. Bilgileri ve oturumunuzu kontrol edin.';
    }finally{
      if(mutation===organizationDraftMutation&&epoch===viewEpoch){
        lockOrganizationDraftSelection(false);
        if(uncertain)button.disabled=true;
      }
    }
  };
  if(el('organization-document-upload'))el('organization-document-upload').onclick=async()=>{
    const fileInput=el('organization-document-file');
    const file=organizationDocumentSelection||fileInput.files?.[0];
    if(!file){
      el('organization-document-status').textContent='Lütfen bir PDF, JPEG veya PNG dosyası seçin.';
      return;
    }
    if(file.size > 10 * 1024 * 1024){
      el('organization-document-status').textContent='Dosya boyutu 10 MiB sınırını aşıyor.';
      return;
    }
    if(organizationDraftSaving||!organizationDraftId||organizationDraftVersion<1)return;
    const id=organizationDraftId,version=organizationDraftVersion,epoch=viewEpoch;
    const mutation=++organizationDraftMutation;
    lockOrganizationDraftSelection(true);
    el('organization-document-status').textContent='Belge yükleniyor ve virüs taramasından geçiriliyor…';
    try{
      const reader=new FileReader();
      const base64Promise=new Promise((resolve,reject)=>{
        reader.onload=()=>resolve(String(reader.result).split(',')[1]);
        reader.onerror=reject;
      });
      reader.readAsDataURL(file);
      const file_base64=await base64Promise;
      const result=await api('organization-applications',{
        method:'POST',
        body:JSON.stringify({
          action:'upload_document',
          application_id:id,
          expected_version:version,
          filename:file.name,
          file_base64:file_base64
        })
      });
      if(mutation!==organizationDraftMutation||epoch!==viewEpoch)return;
      organizationDraftVersion=result.version;
      el('organization-document-status').textContent='Vergi levhası başarıyla yüklendi ve virüs taramasından geçirildi: mevcut imzalarla tehdit algılanmadı. Güvenli önizleme özel alanda hazır.';
      el('organization-document-info').hidden=false;
      el('organization-document-info').textContent='Yüklü vergi levhası: v'+result.document.version+' ('+result.document.mime_type+', '+result.document.original_byte_length+' bayt)';
      el('organization-application-submit').hidden=false;
      buildOrganizationReview();
      setOrgStep(3);
      organizationDocumentSelection=null;
      fileInput.value='';
      await refreshOrganizationDrafts();
    }catch(err){
      if(mutation!==organizationDraftMutation||epoch!==viewEpoch)return;
      el('organization-document-status').textContent=err.uncertain?
        'Belge yükleme veya tarama sonucu belirsiz. Önce taslakları yenileyip kontrol edin; otomatik yeniden yükleme yapılmadı.':
        'Belge yüklenemedi veya virüs taraması başarısız oldu. Güvenli erişim açılmadı; belgeyi kontrol edin.';
    }finally{
      if(mutation===organizationDraftMutation&&epoch===viewEpoch){
        lockOrganizationDraftSelection(false);
      }
    }
  };

  // Drop and file-picker share the existing authenticated upload button and
  // server validation. A drop never starts a POST or changes a draft by itself.
  function chooseOrganizationDocument(file){
    const input=el('organization-document-file');
    organizationDocumentSelection=null;
    if(organizationDraftSaving||!organizationDraftId||organizationDraftVersion<1||
       document.hidden||el('workspace').hidden||el('organization-document-section').hidden){
      input.value='';return;
    }
    if(!(file instanceof File)||!/^.{1,160}[.](?:pdf|jpe?g|png)$/i.test(file.name)||
       file.size<1||file.size>10*1024*1024){
      input.value='';
      el('organization-document-status').textContent='Yalnız PDF, JPEG veya PNG biçiminde, en fazla 10 MiB dosya seçin.';
      return;
    }
    organizationDocumentSelection=file;
    el('organization-application-submit').hidden=true;
    el('organization-document-status').textContent='Dosya seçildi: '+file.name+'. Henüz virüs taramasından geçirilmedi. Belgeyi yükle düğmesine basınca tarama başlayacak.';
  }
  if(el('organization-document-file'))el('organization-document-file').onchange=e=>chooseOrganizationDocument(e.currentTarget.files?.[0]);
  const taxDropzone=el('organization-document-dropzone');
  if(taxDropzone){
    taxDropzone.ondragover=e=>{
      e.preventDefault();
      if(!organizationDraftSaving&&!document.hidden&&!el('organization-document-section').hidden)
        taxDropzone.style.outline='2px dashed currentColor';
    };
    taxDropzone.ondragleave=()=>{taxDropzone.style.outline='';};
    taxDropzone.ondrop=e=>{
      e.preventDefault();taxDropzone.style.outline='';
      if(!e.dataTransfer||e.dataTransfer.files.length!==1){
        organizationDocumentSelection=null;
        el('organization-document-file').value='';
        el('organization-document-status').textContent='Lütfen aynı anda yalnız bir belge bırakın.';
        return;
      }
      el('organization-document-file').value='';
      chooseOrganizationDocument(e.dataTransfer.files[0]);
    };
  }

  function deriveOrganizationSlug(name){
    const folded=String(name||'').normalize('NFKC').replace(/İ/g,'i').replace(/I/g,'ı').toLowerCase()
      .replace(/[şğüöçıâîûß]/g,c=>({'ş':'s','ğ':'g','ü':'u','ö':'o','ç':'c','ı':'i','â':'a','î':'i','û':'u','ß':'ss'}[c]||c));
    const legal=['ltd','limited','sti','sirketi','as','anonim','company','inc','llc','gmbh','sarl'];
    const words=folded.split(/[^a-z0-9]+/).filter(Boolean);
    for(;;){const j=n=>words.slice(-n).join('');
      if(words.length>1&&legal.includes(words[words.length-1])){words.pop();continue}
      if(words.length>3&&legal.includes(j(3))){words.length-=3;continue}
      if(words.length>2&&legal.includes(j(2))){words.length-=2;continue}
      break}
    let slug=words.join('-');
    while(slug.startsWith('store-'))slug=slug.slice(6);
    if(slug.length>48){const cut=slug.slice(0,48),b=cut.lastIndexOf('-');slug=(b>=3?cut.slice(0,b):cut).replace(/^-+|-+$/g,'')}
    if(slug.length<3||/^\\d+$/.test(slug))return 'sirket';
    // Mirror of server RESERVED_SLUGS: a reserved derivation stays unset
    // (approval derives a non-reserved candidate server-side instead of
    // rejecting the whole draft save).
    const reserved=['personal','organization','organizations','platform','admin','api','app','www','destek','support','help','yardim','login','giris','register','kayit','davet','invitation','invitations','sifre','password','reset','lock-screen','yeni','new','seller','sellers','daorg','audit-timeline','buyer-context','buyer-permissions','catalog','contacts','inventory','launcher','memberships','notifications','order-groups','product-drafts','quotes','return-requests','stores','vehicles'];
    if(reserved.includes(slug))return '';
    return slug;
  }
  let organizationSlugCheckSeq=0,organizationSlugTimer=null;
  async function checkOrganizationSlug(){
    const form=el('organization-draft-form'),status=el('organization-slug-status');
    if(!form||!status)return;
    const slug=(form.elements.requested_slug?.value||'').trim();
    const seq=++organizationSlugCheckSeq;
    if(!slug){status.textContent='';return}
    try{
      const result=await api('organization-applications?action=slug_availability&slug='+encodeURIComponent(slug));
      if(seq!==organizationSlugCheckSeq)return;
      status.textContent=result.available?'Bu kısa ad uygun görünüyor.':'Bu kısa ad kullanılıyor veya geçerli değil; onay anında uygun türev atanır.';
    }catch(error){if(seq===organizationSlugCheckSeq)status.textContent=''}
  }
  function queueOrganizationSlugCheck(){
    if(organizationSlugTimer)clearTimeout(organizationSlugTimer);
    organizationSlugTimer=setTimeout(()=>{void checkOrganizationSlug()},350);
  }
  if(el('organization-draft-form')){
    const slugForm=el('organization-draft-form');
    const legalInput=slugForm.elements.legal_name,slugInput=slugForm.elements.requested_slug;
    if(legalInput&&slugInput)legalInput.oninput=()=>{
      if(slugInput.dataset.touched)return;
      slugInput.value=deriveOrganizationSlug(legalInput.value);
      queueOrganizationSlugCheck();
    };
    if(slugInput)slugInput.oninput=()=>{slugInput.dataset.touched='1';queueOrganizationSlugCheck()};
  }

  if(el('organization-application-submit'))el('organization-application-submit').onclick=async()=>{
    if(organizationDraftSaving||!organizationDraftId||organizationDraftVersion<1||
       document.hidden||el('workspace').hidden)return;
    const id=organizationDraftId,version=organizationDraftVersion,epoch=viewEpoch;
    const mutation=++organizationDraftMutation;
    lockOrganizationDraftSelection(true);
    let uncertain=false;
    try{
      const result=await api('organization-applications',{
        method:'POST',
        body:JSON.stringify({
          action:'submit',
          application_id:id,
          expected_version:version
        })
      });
      if(mutation!==organizationDraftMutation||epoch!==viewEpoch)return;
      if(result.application_id!==id||result.status!=='submitted'||result.version!==version+1)
        throw Error('Başvuru sonucu belirsiz');
      organizationDraftId='';organizationDraftVersion=0;
      el('organization-draft-withdraw').hidden=true;
      el('organization-application-submit').hidden=true;
      el('organization-document-section').hidden=true;
      el('organization-draft-form').reset();
      applyOrganizationTaxRules(el('organization-draft-form').elements?.business_kind?.value);
      {const slugInput=el('organization-draft-form').elements.requested_slug;if(slugInput)delete slugInput.dataset.touched;if(el('organization-slug-status'))el('organization-slug-status').textContent='';organizationSlugCheckSeq++;if(organizationSlugTimer)clearTimeout(organizationSlugTimer);}
      setOrgStep(1);
      await refreshOrganizationDrafts();
      if(mutation!==organizationDraftMutation||epoch!==viewEpoch)return;
      el('organization-draft-status').textContent=
        'Başvuru platform incelemesine başarıyla gönderildi. Yönetici onayı bekleniyor; işletme yetkisi henüz verilmedi.';
    }catch(error){
      if(mutation!==organizationDraftMutation||epoch!==viewEpoch)return;
      uncertain=!!error.uncertain;
      el('organization-draft-status').textContent=uncertain?
        'Başvuru sonucu belirsiz; tekrar göndermeyin. Taslakları yenileyip durumu kontrol edin.':
        error.httpStatus===409?
          'Taslak değişmiş. Taslakları yenileyip güncel durumu kontrol edin.':
          'Başvuru gönderilemedi. Zorunlu alanları ve vergi levhasını kontrol edin.';
    }finally{
      if(mutation===organizationDraftMutation&&epoch===viewEpoch){
        lockOrganizationDraftSelection(false);
        if(uncertain)el('organization-application-submit').disabled=true;
      }
    }
  };

`;
