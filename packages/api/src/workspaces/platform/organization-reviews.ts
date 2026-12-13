// Platform-only review controls; moved intact from mixed shell script.
export const scriptPlatformOrganizationReviews: string = `  let organizationReviewRequest=0,organizationReviewCursor=null,organizationReviewTab='active';
  function clearOrganizationReviews(){
    organizationReviewRequest++;
    organizationReviewCursor=null;
    if(el('organization-review-list'))el('organization-review-list').replaceChildren();
    if(el('organization-review-status'))el('organization-review-status').textContent='';
    if(el('organization-review-more')){el('organization-review-more').hidden=true;el('organization-review-more').disabled=false;}
    if(el('organization-review-panel'))el('organization-review-panel').hidden=true;
  }
  async function refreshOrganizationReviews(append=false){
    const panel=el('organization-review-panel');
    if(!panel)return;
    const more=el('organization-review-more');
    const cursor=append?organizationReviewCursor:null;
    if(append&&(!cursor||more.disabled||panel.hidden))return;
    const request=++organizationReviewRequest,epoch=viewEpoch,person=currentPersonId;
    const list=el('organization-review-list');
    if(!append){
      organizationReviewCursor=null;
      list.replaceChildren();
      more.hidden=true;
      panel.hidden=true;
    }
    more.disabled=true;
    if(document.hidden||el('workspace').hidden||!person){more.disabled=false;return;}
    const stillAuthorizedView=()=>request===organizationReviewRequest &&
      epoch===viewEpoch&&currentPersonId===person&&
      !document.hidden&&!el('workspace').hidden;
    try{
      const data=await api('/platform/organization-applications?action=review_queue&tab='+encodeURIComponent(organizationReviewTab)+
        (cursor?'&cursor='+encodeURIComponent(cursor):''));
      if(!stillAuthorizedView())return;
      if(!Array.isArray(data.applications)||
         (data.next_cursor!==null&&typeof data.next_cursor!=='string')||
         (append&&data.next_cursor===cursor))throw Error('Invalid review page');
      panel.hidden=false;
      for(const item of data.applications){
        const row=document.createElement('p');
        // A loaded row remains active while the same reviewer loads another page.
        // Only the async list response itself is tied to the request counter.
        const currentReviewView=()=>epoch===viewEpoch&&
          currentPersonId===person&&!document.hidden&&
          !el('workspace').hidden&&row.isConnected;
        const dupText=item.duplicate_review_required?' [Mükerrerlik İncelemesi Gerekli]':'';
        row.textContent=item.legal_name+' ('+item.business_kind+', VKN/TCKN: '+item.tax_identifier+')'+(item.requested_slug?' — Kısa ad: '+item.requested_slug:'')+dupText+
          ' — Durum: '+(item.status==='in_review'?'İncelemede':item.status==='approved'?'Onaylandı':item.status==='rejected'?'Reddedildi':item.status==='correction_requested'?'Düzeltme istendi':item.status==='withdrawn'?'Geri çekildi':'İnceleme bekliyor');
        if(item.has_document){
          const message=document.createElement('span');
          message.textContent=' — Vergi levhası: bu oturumda virüs taraması henüz doğrulanmadı; yalnız güvenli önizleme ile kontrol edilebilir. Ham belge indirmesi kapalı.';
          row.append(message);
        }
        const notesInput=document.createElement('input');
        notesInput.placeholder='İnceleme / düzeltme notu';
        row.append(notesInput);
        if(item.status==='submitted'){
          const startBtn=document.createElement('button');
          startBtn.type='button';startBtn.textContent='İncelemeye Al';
          // The page-1 button remains valid when the *same* Person opens
          // page 2. Request counters protect stale async list responses, not
          // live buttons. Server still rechecks staff grant and CAS version.
          startBtn.onclick=async()=>{
            if(!currentReviewView()||startBtn.disabled)return;
            startBtn.disabled=true;
            try{
              await api('/platform/organization-applications',{method:'POST',body:JSON.stringify({
                action:'review_decision',application_id:item.id,expected_version:item.version,
                decision:'start_review'
              })});
              if(currentReviewView())await refreshOrganizationReviews();
            }catch{
              if(currentReviewView()){
                startBtn.disabled=false;
                el('organization-review-status').textContent='İncelemeye alma doğrulanamadı; başvuru kuyruğunu yenileyin.';
              }
            }
          };
          row.append(startBtn);
        }
        const reviewOutcome=document.createElement('span');
        reviewOutcome.setAttribute('role','status');
        reviewOutcome.setAttribute('aria-live','polite');
        const correctBtn=document.createElement('button');
        correctBtn.type='button';correctBtn.textContent='Düzeltme İste';
        const rejectBtn=document.createElement('button');
        rejectBtn.type='button';rejectBtn.textContent='Reddet';
        const submitReviewDecision=async(decision,button)=>{
          if(!currentReviewView()||button.disabled)return;
          const notes=notesInput.value.trim();
          if(!notes){
            reviewOutcome.textContent=decision==='reject'?
              ' — Ret gerekçesi zorunludur.':' — Düzeltme notu zorunludur.';
            return;
          }
          correctBtn.disabled=true;rejectBtn.disabled=true;
          reviewOutcome.textContent=' — Karar gönderiliyor…';
          try{
            const result=await api('/platform/organization-applications',{method:'POST',
              body:JSON.stringify({action:'review_decision',application_id:item.id,
                expected_version:item.version,decision,notes})});
            if(!currentReviewView())return;
            if(result.status!==(decision==='reject'?'rejected':'correction_requested'))
              throw Error('Karar sonucu doğrulanamadı');
            await refreshOrganizationReviews();
          }catch(error){
            if(!currentReviewView())return;
            if(error.httpStatus===409){
              // The old row is stale: never replay a decision under a new version.
              await refreshOrganizationReviews();
              if(epoch===viewEpoch&&currentPersonId===person&&
                 !document.hidden&&!el('workspace').hidden)
                el('organization-review-status').textContent=
                  'Başvuru başka işlemle değişti; güncel inceleme kuyruğu yüklendi. Karar kaydedilmedi.';
              return;
            }
            reviewOutcome.textContent=error.uncertain?
              ' — Karar sonucu belirsiz. Tekrar göndermeyin; kuyruğu yenileyip güncel durumu kontrol edin.':
              ' — Karar tamamlanamadı. Yetkinizi ve başvuru durumunu kontrol edin.';
            // Unknown outcome must not be blindly retried from this row.
            if(!error.uncertain){correctBtn.disabled=false;rejectBtn.disabled=false;}
          }
        };
        correctBtn.onclick=()=>void submitReviewDecision('request_correction',correctBtn);
        rejectBtn.onclick=()=>void submitReviewDecision('reject',rejectBtn);
        if(item.status==='submitted'||item.status==='in_review')row.append(correctBtn,rejectBtn,reviewOutcome);
        // Raw PDFs and images never enter the staff browser. The backend
        // allows approval only after a fresh local malware scan and isolated
        // rasterization; this button is NOT a client-side authority grant.
        const previewNote=document.createElement('span');
        previewNote.setAttribute('role','status');
        previewNote.setAttribute('aria-live','polite');
        previewNote.textContent=' — Güncel virüs taraması doğrulanıyor; güvenli önizleme açılmadan onay kapalı.';
        row.append(previewNote);
        if(item.has_document&&(item.status==='submitted'||item.status==='in_review')){
          const previewBtn=document.createElement('button');
          previewBtn.type='button';previewBtn.textContent='Belgeyi Güvenli Önizle';
          const safeImage=document.createElement('img');
          safeImage.alt='Güvenli taramadan geçen vergi levhasının tüm sayfaları';
          safeImage.hidden=true;
          safeImage.style.display='block';
          // Keep PDF pages at a legible width even inside a narrow two-column
          // workspace. A scaled-to-fit tall PNG otherwise falsely appears
          // fully viewed without scrolling through the document.
          safeImage.style.width='600px';
          safeImage.style.maxWidth='none';
          safeImage.style.height='auto';
          safeImage.referrerPolicy='no-referrer';
          const previewBox=document.createElement('div');
          previewBox.hidden=true;
          previewBox.tabIndex=0;
          previewBox.setAttribute('role','region');
          previewBox.setAttribute('aria-label','Vergi levhasının tüm sayfaları, aşağı kaydırarak inceleyin');
          previewBox.style.maxWidth='min(100%, 600px)';
          previewBox.style.maxHeight='950px';
          previewBox.style.overflowY='auto';
          previewBox.style.overflowX='auto';
          previewBox.append(safeImage);
          const approveBtn=document.createElement('button');
          approveBtn.type='button';approveBtn.textContent='İşletmeyi Onayla';
          approveBtn.hidden=true;approveBtn.disabled=true;
          let previewReady=false;
          const updateCompletePreview=()=>{
            if(!currentReviewView()||!row.isConnected||safeImage.hidden)return;
            // A combined all-page PNG must not be scaled down into a single
            // unreadable page. Enable the UI approval only at its bottom.
            previewReady=previewBox.scrollHeight-previewBox.scrollTop-previewBox.clientHeight<=4;
            approveBtn.hidden=!previewReady;approveBtn.disabled=!previewReady;
            // A successful preview follows ClamAV verdicts for the
            // original and rasterized document; not a permanent guarantee.
            previewNote.textContent=previewReady?
              ' — Virüs taramasından geçirilmiştir: mevcut imzalarla tehdit algılanmadı. Güvenli görselin tamamı gösterildi; onayda belge bütünlüğü ve ClamAV imza güncelliği doğrulanır, gerekirse yeniden taranır.':
              ' — Virüs taramasından geçirilmiştir: mevcut imzalarla tehdit algılanmadı. Belgenin bütün sayfalarını görmek için görselin sonuna kaydırın; onayda belge bütünlüğü ve ClamAV imza güncelliği doğrulanır, gerekirse yeniden taranır.';
          };
          previewBox.onscroll=updateCompletePreview;
          previewBtn.onclick=()=>{
            if(!currentReviewView()||!row.isConnected)return;
            previewReady=false;approveBtn.hidden=true;approveBtn.disabled=true;
            previewBtn.disabled=true;safeImage.hidden=true;previewBox.hidden=true;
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
        list.children.length+' başvuru listelendi.':(organizationReviewTab==='processed'?'İşlem görmüş başvuru yok.':'İnceleme bekleyen başvuru yok.');
    }catch{
      if(stillAuthorizedView()){
        // Fail closed if authorization, connectivity or cursor validity is uncertain.
        clearOrganizationReviews();
      }
    }finally{
      if(stillAuthorizedView())more.disabled=false;
    }
  }
  const setOrganizationReviewTab=(tab)=>{
    organizationReviewTab=tab;
    const activeBtn=el('organization-review-tab-active'),processedBtn=el('organization-review-tab-processed');
    if(activeBtn)activeBtn.setAttribute('aria-pressed',tab==='active'?'true':'false');
    if(processedBtn)processedBtn.setAttribute('aria-pressed',tab==='processed'?'true':'false');
  };
  if(el('organization-review-tab-active'))el('organization-review-tab-active').onclick=()=>{setOrganizationReviewTab('active');void refreshOrganizationReviews();};
  if(el('organization-review-tab-processed'))el('organization-review-tab-processed').onclick=()=>{setOrganizationReviewTab('processed');void refreshOrganizationReviews();};
  if(el('organization-review-refresh'))el('organization-review-refresh').onclick=()=>void refreshOrganizationReviews();
  if(el('organization-review-more'))el('organization-review-more').onclick=()=>void refreshOrganizationReviews(true);
`;
