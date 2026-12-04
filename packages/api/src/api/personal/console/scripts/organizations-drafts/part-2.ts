// Kişisel konsol istemci betiği alt modülü: organizations-drafts/part-2.ts
export const scriptOrganizationsDraftsPart2: string = `            previewBtn.disabled=true;safeImage.hidden=true;previewBox.hidden=true;
            previewBox.scrollTop=0;
            previewNote.textContent=' — ClamAV güncelliği kontrol ediliyor; gerekirse yeniden taranıyor ve güvenli görsel hazırlanıyor.';
            safeImage.onload=()=>{
              if(!currentReviewView()||!row.isConnected)return;
              safeImage.hidden=false;previewBox.hidden=false;
              previewBtn.disabled=false;
              updateCompletePreview();
            };
            safeImage.onerror=()=>{
              if(!currentReviewView()||!row.isConnected)return;
              previewReady=false;safeImage.hidden=true;previewBox.hidden=true;
              approveBtn.hidden=true;approveBtn.disabled=true;
              previewBtn.disabled=false;
              previewNote.textContent=' — Virüs taraması doğrulanamadı veya güvenli görsel açılamadı. Tarama veya güvenli önizleme kullanılamıyor; onay kapalı. Belgeyi açmayın; yeniden deneyin.';
            };
            safeImage.src='/platform/organization-applications?action=review_preview&application_id='+
              encodeURIComponent(item.id);
          };
          approveBtn.onclick=async()=>{
            if(!previewReady||approveBtn.disabled||!currentReviewView()||!row.isConnected)return;
            previewReady=false;approveBtn.disabled=true;
            try{
              await api('/platform/organization-applications',{method:'POST',body:JSON.stringify({
                action:'review_decision',application_id:item.id,
                expected_version:item.version,decision:'approve',
                notes:notesInput.value.trim()||undefined
              })});
              await refreshOrganizationReviews();
            }catch{
              // Authorization, scan freshness, preview failure and stale
              // document versions never produce optimistic UI success.
              if(currentReviewView()&&row.isConnected){
                safeImage.hidden=true;previewBox.hidden=true;approveBtn.hidden=true;
                previewNote.textContent=' — Onay tamamlanamadı; güvenli incelemeyi yeniden başlatın.';
                previewBtn.disabled=false;
              }
            }
          };
          row.append(previewBtn,previewBox,approveBtn);
        }
        list.append(row);
      }
      organizationReviewCursor=data.next_cursor;
      more.hidden=!organizationReviewCursor;
      el('organization-review-status').textContent=list.children.length?
        list.children.length+' başvuru listelendi.':'İnceleme bekleyen başvuru yok.';
    }catch{
      if(stillAuthorizedView()){
        // Fail closed if authorization, connectivity or cursor validity is uncertain.
        clearOrganizationReviews();
      }
    }finally{
      if(stillAuthorizedView())more.disabled=false;
    }
  }
  if(el('organization-review-refresh'))el('organization-review-refresh').onclick=()=>void refreshOrganizationReviews();
  if(el('organization-review-more'))el('organization-review-more').onclick=()=>void refreshOrganizationReviews(true);
  if(el('organization-draft-refresh'))el('organization-draft-refresh').onclick=()=>{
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
    // Capture the exact payload before disabling fields, then block selection
    // and edits until the HTTP result has been processed.
    const payload={...Object.fromEntries(new FormData(form)),
      declared_activities:selectedActivities,primary_activity:primaryActivity};
    if(!payload.tax_identifier)delete payload.tax_identifier;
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
