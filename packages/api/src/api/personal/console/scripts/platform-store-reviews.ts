// Platform-only review controls; moved intact from mixed shell script.
export const scriptPlatformStoreReviews: string = `  let storeApprovalRequest=0,storeApprovalPage=0;
  function clearStoreApprovals(){
    storeApprovalRequest++;storeApprovalPage=0;
    if(el('store-approval-older'))el('store-approval-older').hidden=true;if(el('store-approval-newer'))el('store-approval-newer').hidden=true;
    if(el('store-approval-panel'))el('store-approval-panel').hidden=true;
    if(el('store-approval-list'))el('store-approval-list').replaceChildren();
    if(el('store-reactivation-list'))el('store-reactivation-list').replaceChildren();
    if(el('store-approval-status'))el('store-approval-status').textContent='';
  }
  // Exceptional transfer uses a two-stage live Staff preview. Only the
  // verified server response supplies names; browser form values grant no right.
  function addExceptionalNameTransfer(entry,row,message,list){
    if(entry.name_review_required)return;
    const reveal=document.createElement('button');
    reveal.type='button';reveal.textContent='İstisnai ad hakkı devrini incele';
    const box=document.createElement('div');box.hidden=true;
    const legend=document.createElement('p');
    legend.textContent='İstisnai ad hakkı devri: yalnız geçerli platform kararıyla. Kaynak mağaza askıda kalır; hedef mağaza eski URL’yi hemen kullanamaz.';
    const makeField=(labelText,pattern)=>{
      const label=document.createElement('label'),input=document.createElement('input');
      label.textContent=labelText+' ';input.type='text';input.required=true;
      input.setAttribute('aria-label',labelText);
      if(pattern)input.pattern=pattern;
      label.append(input);box.append(label);
      return input;
    };
    box.dataset.transferSource=entry.seller_id;
    reveal.dataset.storeTransferSource=entry.seller_id;
    const targetApp=makeField('Hedef mağaza başvuru kimliği','daapp_[a-f0-9]{32}');
    targetApp.name='target_application_id';
    const targetSeller=makeField('Hedef Store kimliği','sel_[A-Za-z0-9_-]+');
    targetSeller.name='target_seller_id';
    const reasonLabel=document.createElement('label');
    reasonLabel.textContent='Gerekçeli istisnai devir kararı ';
    const reason=document.createElement('textarea');
    reason.required=true;reason.minLength=10;reason.maxLength=500;
    reason.setAttribute('aria-label','İstisnai ad hakkı devri gerekçesi');
    reason.name='reason';
    reasonLabel.append(reason);box.append(reasonLabel);
    const previewBtn=document.createElement('button');
    previewBtn.type='button';previewBtn.dataset.transferPreview=entry.seller_id;
    previewBtn.textContent='Kaynak ve hedefi doğrula';
    const decideBtn=document.createElement('button');
    decideBtn.type='button';decideBtn.disabled=true;
    decideBtn.textContent='Gerekçeli ad hakkı devrini onayla';
    decideBtn.dataset.transferDecide=entry.seller_id;
    const status=document.createElement('p');status.setAttribute('role','status');
    box.prepend(legend);box.append(previewBtn,decideBtn,status);
    let verified=null,verifiedRevision=-1,localBusy=false,previewRevision=0;
    const ownerRequest=storeApprovalRequest,ownerEpoch=viewEpoch,ownerPerson=currentPersonId;
    const live=()=>ownerRequest===storeApprovalRequest&&ownerEpoch===viewEpoch&&
      ownerPerson===currentPersonId&&!!ownerPerson&&!document.hidden&&!el('workspace').hidden&&
      !el('store-approval-panel').hidden&&box.isConnected&&list.contains(box);
    const current=()=>live()&&!box.hidden;
    const sync=()=>{
      const active=current();
      previewBtn.disabled=!active||localBusy||transferPendingWrite;
      decideBtn.disabled=!active||localBusy||transferPendingWrite||transferUncertain||
        !verified||verifiedRevision!==transferWriteRevision;
    };
    box.syncTransferControls=sync;
    const reset=()=>{
      ++previewRevision;verified=null;
      if(!current())return;
      status.textContent='Hedefi yeniden doğrulayın.'+
        (transferUncertain?' Önceki devir kaydını doğrulamadan yeniden göndermeyin.':'');
      sync();
    };
    targetApp.oninput=reset;targetSeller.oninput=reset;
    reveal.onclick=()=>{
      if(!live()||localBusy)return;
      box.hidden=!box.hidden;sync();
      if(!box.hidden){
        if(transferUncertain)status.textContent='Devir sonucu belirsiz. Denetim kaydını doğrulamadan yeniden göndermeyin.';
        targetApp.focus();
      }
    };
    previewBtn.onclick=async()=>{
      if(!current()||localBusy||transferPendingWrite)return;
      if(!targetApp.checkValidity()||!targetSeller.checkValidity()||
         targetSeller.value===entry.seller_id){
        status.textContent='Geçerli ve farklı bir hedef mağaza ve başvuru kimliği girin.';
        return;
      }
      verified=null;localBusy=true;sync();
      const previewAt=++previewRevision,writeAt=transferWriteRevision,
        app=targetApp.value,seller=targetSeller.value;
      try{
        const params=new URLSearchParams({
          source_application_id:entry.application_id,source_seller_id:entry.seller_id,
          target_application_id:app,target_seller_id:seller
        });
        const result=await api('/platform/store-name-transfers?'+params.toString());
        if(!current()||previewAt!==previewRevision||writeAt!==transferWriteRevision||
           app!==targetApp.value||seller!==targetSeller.value)return;
        if(result?.source?.seller_id!==entry.seller_id||
           result?.source?.application_id!==entry.application_id||
           result?.target?.seller_id!==seller||result?.target?.application_id!==app||
           result?.source?.status!=='suspended'||
           typeof result.source.name!=='string'||typeof result.source.handle!=='string'||
           typeof result.target.organization_name!=='string'||typeof result.target.name!=='string')
          throw new Error('Hedef doğrulanamadı');
        verified=result;verifiedRevision=writeAt;
        status.textContent='Kaynak: '+result.source.organization_name+' / '+result.source.name+
          ' ('+result.source.handle+'). Hedef: '+
          result.target.organization_name+' / '+result.target.name+
          '. Ad ve URL hakkı dışında hiçbir veri taşınmayacak. Kaynak askıda kalacak.'+
          (transferUncertain?' Devir sonucu belirsiz; önceki denetim kaydı doğrulanmadan yeni karar gönderilemez.':'');
      }catch(e){
        if(!current()||previewAt!==previewRevision)return;
        if([401,403].includes(e?.httpStatus)){clearStoreApprovals();return}
        status.textContent='Kaynak/hedef yetkisi veya ad hakkı doğrulanamadı; bu önizleme karar oluşturmadı.';
      }finally{if(current()){localBusy=false;sync();}}
    };
    decideBtn.onclick=async()=>{
      if(!current()||localBusy||transferPendingWrite||transferUncertain||
         !verified||verifiedRevision!==transferWriteRevision)return;
      const explanation=reason.value.trim();
      if(explanation.length<10||explanation.length>500||
         [...explanation.matchAll(/[\\p{L}\\p{N}]/gu)].length<10){
        status.textContent='Önce hedefi doğrulayın; 10–500 karakterlik okunabilir gerekçe girin.';
        return;
      }
      const decision=verified;
      if(decision.target.application_id!==targetApp.value||decision.target.seller_id!==targetSeller.value)return;
      if(!window.confirm('Kaynak '+decision.source.name+' mağazasının ad ve URL hakkını '+
        decision.target.organization_name+' / '+decision.target.name+
        ' mağazasına devredilsin mi? Kaynak mağaza askıda kalır; geçmiş veriler devredilmez.'))return;
      if(!current()||localBusy||transferPendingWrite||transferUncertain||verified!==decision||
         verifiedRevision!==transferWriteRevision)return;
      const key='dastr_'+crypto.randomUUID().replaceAll('-','');
      localBusy=true;sync();
      try{
        await writeNameTransfer({
          transfer_id:key,source_application_id:decision.source.application_id,
          source_seller_id:decision.source.seller_id,
          target_application_id:decision.target.application_id,
          target_seller_id:decision.target.seller_id,
          expected_name:decision.source.name,expected_handle:decision.source.handle,
          reason:explanation
        });
        if(!current())return;
        verified=null;
        status.textContent='Ad hakkı kararı kaydedildi. Eski Store askıdadır; Owner yeni ad ve URL önerip ayrı onay almalıdır.';
        message.textContent=status.textContent;
        void refreshStoreApprovals(true);
      }catch(e){
        if(!current())return;
        verified=null;
        if(!transferUncertain&&[401,403].includes(e?.httpStatus)){clearStoreApprovals();return}
        status.textContent=transferUncertain?
          'Devir sonucu belirsiz ('+key+'). Yeniden göndermeyin; denetim kaydını ve güncel mağaza haklarını kontrol edin.':
          'Devir kararı reddedildi; hedefi yeniden doğrulayın.';
      }finally{if(current()){localBusy=false;sync();}}
    };
    row.append(reveal);list.append(box);
  }
  async function refreshStoreApprovals(keepOutcome=false){
    if(document.hidden||el('workspace').hidden)return;
    const seq=++storeApprovalRequest,epoch=viewEpoch;
    const panel=el('store-approval-panel'),list=el('store-approval-list'),
      suspendedList=el('store-reactivation-list'),message=el('store-approval-status');
    if(!keepOutcome)message.textContent='Mağazalar kontrol ediliyor…';
    try{
      const data=await api('/platform/stores?page='+storeApprovalPage);
      if(seq!==storeApprovalRequest||epoch!==viewEpoch||document.hidden)return;
      if(data.page!==storeApprovalPage||typeof data.has_more!=='boolean'||
         !Array.isArray(data.pending)||data.pending.length>30||
         !Array.isArray(data.suspended)||data.suspended.length>30||
         !Array.isArray(data.reconciliation)||data.reconciliation.length>30||
         !Array.isArray(data.release_pending)||data.release_pending.length>30||
         data.release_pending.some(row=>!/^daapp_[a-f0-9]{32}$/.test(row?.application_id)||
           !/^sel_[A-Za-z0-9_-]+$/.test(row?.seller_id)||
           !/^daorg_[A-Za-z0-9_-]{1,80}$/.test(row?.organization_id)||
           typeof row?.organization_name!=='string'||typeof row?.name!=='string'||
           typeof row?.on_hold!=='boolean')||
         data.suspended.some(row=>typeof row?.name_review_required!=='boolean'||
           !/^daapp_[a-f0-9]{32}$/.test(row?.application_id)||
           !/^sel_[A-Za-z0-9_-]+$/.test(row?.seller_id)||
           !/^daorg_[A-Za-z0-9_-]{1,80}$/.test(row?.organization_id)||
           typeof row?.organization_name!=='string'||typeof row?.name!=='string'||
           typeof row?.on_hold!=='boolean')||
         data.reconciliation.some(row=>!/^daapp_[a-f0-9]{32}$/.test(row?.application_id)||
           !/^sel_[A-Za-z0-9_-]+$/.test(row?.seller_id)||
           !/^daorg_[A-Za-z0-9_-]{1,80}$/.test(row?.organization_id)||
           typeof row?.organization_name!=='string'||typeof row?.name!=='string'||
           typeof row?.on_hold!=='boolean')||
         data.pending.some(row=>!/^daapp_[a-f0-9]{32}$/.test(row?.application_id)||
           !/^sel_[A-Za-z0-9_-]+$/.test(row?.seller_id)||
           !/^daorg_[A-Za-z0-9_-]{1,80}$/.test(row?.organization_id)||
           typeof row?.organization_name!=='string'||typeof row?.name!=='string'||
           typeof row?.on_hold!=='boolean'))
        throw new Error('Onay listesi doğrulanamadı');
      panel.hidden=false;list.replaceChildren();suspendedList.replaceChildren();
      el('store-approval-older').hidden=!data.has_more;
      el('store-approval-newer').hidden=storeApprovalPage===0;
      if(!keepOutcome)message.textContent=(data.pending.length||data.suspended.length||data.reconciliation.length||data.release_pending.length)?
        'Mağaza inceleme listesi (sayfa '+(storeApprovalPage+1)+'):':
        data.has_more?'Bu sayfada bekleyen mağaza yok; önceki başvurulara bakın.':'Bu sayfada onay bekleyen mağaza yok.';
      for(const entry of data.pending){
        const line=document.createElement('p'),button=document.createElement('button');
        line.textContent=entry.organization_name+' — '+entry.name+' — '+entry.seller_id+
          (entry.on_hold?' — Yeni mağaza başvuru hakkı kapalı; inceleme bekletiliyor.':'')+' ';
        button.type='button';button.textContent='Mağazayı onayla';
        button.disabled=entry.on_hold;
        button.onclick=async()=>{
          button.disabled=true;
          message.textContent='Mağaza onayı gönderiliyor…';
          try{
            const result=await api('/platform/stores',{method:'POST',
              body:JSON.stringify({application_id:entry.application_id,seller_id:entry.seller_id})});
            if(result.application_id!==entry.application_id||
               result.seller_id!==entry.seller_id||result.status!=='open'){
              const e=new Error('Onay sonucu doğrulanamadı; listeyi kontrol edin.');
              e.uncertain=true;throw e;
            }
            if(epoch!==viewEpoch||document.hidden)return;
            message.textContent='Mağaza onaylandı. Kuruluş yetkileri ayrıca denetlenir.';
            void refreshStoreApprovals(true);
          }catch(e){
            if(epoch!==viewEpoch||document.hidden)return;
            message.textContent=e.uncertain?
              'Onay sonucu belirsiz; yeniden göndermeyin, listeyi kontrol edin.':
              'Mağaza onaylanamadı: '+e.message;
            if(!e.uncertain)button.disabled=false;
          }
        };
        // A reasoned rejection remains available during a company
        // application pause. Approval remains disabled until policy reopens.
        const reason=document.createElement('textarea');
        reason.setAttribute('aria-label','Mağaza başvurusu ret gerekçesi');
        reason.maxLength=500;
        reason.placeholder='Ret gerekçesi (en az 10 karakter)';
        const reject=document.createElement('button');
        reject.type='button';reject.textContent='Gerekçeyle reddet';
        reject.dataset.storeReject='true';
        reject.onclick=async()=>{
          const explanation=reason.value.trim();
          if(explanation.length<10||explanation.length>500){
            message.textContent='Ret gerekçesi 10–500 karakter olmalıdır.';
            return;
          }
          reject.disabled=true;button.disabled=true;
          message.textContent='Mağaza başvurusu reddediliyor…';
          try{
            const result=await api('/platform/stores',{method:'POST',
              body:JSON.stringify({action:'reject',
                application_id:entry.application_id,seller_id:entry.seller_id,
                reason:explanation})});
            if(result.application_id!==entry.application_id||
               result.seller_id!==entry.seller_id||result.status!=='rejected'){
              const e=new Error('Ret sonucu doğrulanamadı; listeyi kontrol edin.');
              e.uncertain=true;throw e;
            }
            if(epoch!==viewEpoch||document.hidden)return;
            message.textContent='Mağaza başvurusu gerekçesiyle reddedildi; mevcut onaylı mağazalar etkilenmedi.';
            void refreshStoreApprovals(true);
          }catch(e){
            if(epoch!==viewEpoch||document.hidden)return;
            message.textContent=e.uncertain?
              'Ret sonucu belirsiz; yeniden göndermeyin, listeyi kontrol edin.':
              'Başvuru reddedilemedi: '+e.message;
            if(!e.uncertain){reject.disabled=false;button.disabled=entry.on_hold;}
          }
        };
        line.append(button,reason,reject);list.append(line);
      }
      for(const entry of data.suspended){
        const row=document.createElement('p'),button=document.createElement('button');
        row.textContent=entry.organization_name+' — '+entry.name+' — '+entry.seller_id+
          (entry.name_review_required?
            ' — Ad/URL hakkı doğrulanamadı. İsim veya yetki incelemesi tamamlanmadan bu mağaza açılamaz. ':' ');
        button.type='button';button.textContent='Askı nedeni giderildi, mağazayı yeniden aç';
        button.disabled=entry.name_review_required;
        button.onclick=async()=>{
          // Display state alone never grants native authority: POST performs
          // the current-name/Staff/Store checks again under the Seller lock.
          if(entry.name_review_required)return;
          if(!window.confirm('Askı nedeni giderildi mi? Bu mağazanın ad ve bağlantı hakkı denetlenip aynı Store kimliğiyle açılacaktır.'))return;
          button.disabled=true;message.textContent='Mağaza yeniden açma kararı gönderiliyor…';
          try{
            const result=await api('/platform/stores',{method:'POST',
              body:JSON.stringify({action:'unsuspend',
                application_id:entry.application_id,seller_id:entry.seller_id})});
            if(result.application_id!==entry.application_id||
               result.seller_id!==entry.seller_id||result.status!=='open'||
               result.action!=='unsuspend'){
              const err=new Error('Açma sonucu doğrulanamadı; listeyi kontrol edin.');
              err.uncertain=true;throw err;
            }
            if(epoch!==viewEpoch||document.hidden)return;
            message.textContent='Mağaza aynı kimlikle yeniden açıldı. Şirket ve mağaza yetkileri ayrıca denetlenir.';
            void refreshStoreApprovals(true);
          }catch(error){
            if(epoch!==viewEpoch||document.hidden)return;
            message.textContent=error.uncertain?
              'Açma sonucu belirsiz; yeniden göndermeyin, güncel listeyi kontrol edin.':
              'Mağaza açılamadı. Ad hakkı veya mağaza onayı değişmiş olabilir; yeniden inceleyin.';
            if(!error.uncertain)button.disabled=false;
          }
        };
        row.append(button);suspendedList.append(row);
        addExceptionalNameTransfer(entry,row,message,suspendedList);
      }
      // This is NOT a second Store opening. The native Store is still
      // suspended and a former claim is unresolved; only an authorized Staff
      // can close that uncertain intent under the shared Seller lock.
      for(const entry of data.release_pending){
        const row=document.createElement('p'),button=document.createElement('button');
        row.textContent=entry.organization_name+' — '+entry.name+
          ' — Mağaza hâlâ askıda; önceki açılma denemesi belirsiz. ';
        button.type='button';button.textContent='Önceki denemeyi güvenle kapat';
        button.onclick=async()=>{
          if(!window.confirm('Mağaza hâlâ askıda mı? Sistem önceki açılma isteğini denetim iziyle kapatır; mağazayı açmaz. Sonrasında ayrı bir yeniden açma kararı verilebilir.'))return;
          button.disabled=true;
          message.textContent='Mağazanın askıda olduğu ve önceki karar kaydı doğrulanıyor…';
          try{
            const result=await api('/platform/stores',{method:'POST',
              body:JSON.stringify({action:'release',
                application_id:entry.application_id,seller_id:entry.seller_id})});
            if(result.application_id!==entry.application_id||
               result.seller_id!==entry.seller_id||result.status!=='suspended'||
               result.action!=='release'){
              const err=new Error('Karar kaydının kapanması doğrulanamadı.');
              err.uncertain=true;throw err;
            }
            if(epoch!==viewEpoch||document.hidden)return;
            message.textContent='Önceki belirsiz deneme kayda geçirilerek kapatıldı. Mağaza hâlâ askıda; yetkili görevli yeni bir açma kararı verebilir.';
            void refreshStoreApprovals(true);
          }catch(error){
            if(epoch!==viewEpoch||document.hidden)return;
            message.textContent=error.uncertain?
              'Sonuç belirsiz; yeniden göndermeyin, güncel listeyi kontrol edin.':
              'Önceki işlem kapatılamadı; başka bir açılma işlemi devam ediyor olabilir. Mağazanın durumunu kontrol edin.';
            if(!error.uncertain)button.disabled=false;
          }
        };
        row.append(button);suspendedList.append(row);
      }
      for(const entry of data.reconciliation){
        const row=document.createElement('p'),button=document.createElement('button');
        row.textContent=entry.organization_name+' — '+entry.name+
          ' — Mağaza açık; tamamlanma denetim kaydı eksik. ';
        button.type='button';button.textContent='Açılma kararının kaydını doğrula';
        button.onclick=async()=>{
          if(!window.confirm('Mağazanın daha önce açıldığı ve kaynak kararının bulunduğu yeniden denetlenecek. Native açma tekrarlanmayacaktır.'))return;
          button.disabled=true;
          message.textContent='Önceki açılma kararı ve gerçek mağaza durumu doğrulanıyor…';
          try{
            const result=await api('/platform/stores',{method:'POST',
              body:JSON.stringify({action:'reconcile',
                application_id:entry.application_id,seller_id:entry.seller_id})});
            if(result.application_id!==entry.application_id||
               result.seller_id!==entry.seller_id||result.status!=='open'||
               result.action!=='reconcile'){
              const err=new Error('Kayıt tamamlama sonucu belirsiz.');
              err.uncertain=true;throw err;
            }
            if(epoch!==viewEpoch||document.hidden)return;
            message.textContent='Açılmış mağazanın karar kaydı ve Owner bildirimi tamamlandı.';
            void refreshStoreApprovals(true);
          }catch(error){
            if(epoch!==viewEpoch||document.hidden)return;
            message.textContent=error.uncertain?
              'Kayıt sonucu belirsiz; yeniden açma yapmayın, güncel listeyi kontrol edin.':
              'Kayıt tamamlanamadı; mağazanın güncel durumunu yetkili görevli incelemelidir.';
            if(!error.uncertain)button.disabled=false;
          }
        };
        row.append(button);suspendedList.append(row);
      }
    }catch(e){
      if(seq!==storeApprovalRequest||epoch!==viewEpoch)return;
      if([401,403].includes(e.httpStatus)){clearStoreApprovals();return}
      panel.hidden=false;list.replaceChildren();suspendedList.replaceChildren();
      message.textContent=keepOutcome?message.textContent+' Liste yenilenemedi.':'Onay listesi güvenli biçimde okunamadı.';
    }
  }
  if(el('store-approval-refresh'))el('store-approval-refresh').onclick=()=>{storeApprovalPage=0;void refreshStoreApprovals()};
  if(el('store-approval-older'))el('store-approval-older').onclick=()=>{
    if(storeApprovalPage<1000){storeApprovalPage++;void refreshStoreApprovals()}
  };
  if(el('store-approval-newer'))el('store-approval-newer').onclick=()=>{
    storeApprovalPage=0;void refreshStoreApprovals()
  };
  let renameReviewRequest=0,renameReviewPage=0;
  function clearStoreRenameReviews(){
    renameReviewRequest++;renameReviewPage=0;
    if(el('store-rename-review-panel'))el('store-rename-review-panel').hidden=true;
    if(el('store-rename-review-list'))el('store-rename-review-list').replaceChildren();
    if(el('store-rename-review-status'))el('store-rename-review-status').textContent='';
    if(el('store-rename-review-older'))el('store-rename-review-older').hidden=true;
    if(el('store-rename-review-newer'))el('store-rename-review-newer').hidden=true;
  }
  async function refreshStoreRenameReviews(keepOutcome=false){
    if(document.hidden||el('workspace').hidden)return;
    const seq=++renameReviewRequest,epoch=viewEpoch;
    const panel=el('store-rename-review-panel');
    const list=el('store-rename-review-list'),message=el('store-rename-review-status');
    if(!keepOutcome)message.textContent='İsim değişikliği başvuruları doğrulanıyor…';
    try{
      const data=await api('/platform/store-renames?page='+renameReviewPage);
      if(seq!==renameReviewRequest||epoch!==viewEpoch||document.hidden||
         el('workspace').hidden)return;
      if(data.page!==renameReviewPage||typeof data.has_more!=='boolean'||
         !Array.isArray(data.pending)||data.pending.length>20||
         data.pending.some(row=>
           !['pending_review','approving'].includes(row?.status)||
           !/^dasrn_[a-f0-9]{32}$/.test(row?.request_id)||
           !/^sel_[A-Za-z0-9_-]+$/.test(row?.seller_id)||
           !/^daorg_[A-Za-z0-9_-]{1,80}$/.test(row?.organization_id)||
           typeof row?.organization_name!=='string'||
           !['open','suspended'].includes(row?.seller_status)||
           typeof row?.old_name!=='string'||typeof row?.old_handle!=='string'||
           typeof row?.proposed_name!=='string'||typeof row?.proposed_handle!=='string'||
           row.old_name.length>300||row.proposed_name.length>300))
        throw new Error('Başvuru listesi doğrulanamadı');
      panel.hidden=false;list.replaceChildren();
      el('store-rename-review-older').hidden=!data.has_more;
      el('store-rename-review-newer').hidden=renameReviewPage===0;
      if(!keepOutcome)message.textContent=data.pending.length?
        'İnceleme bekleyen ad/bağlantı talepleri (sayfa '+(renameReviewPage+1)+'):':
        'Bu sayfada inceleme bekleyen ad değişikliği yok.';
      for(const entry of data.pending){
        const line=document.createElement('div'),summary=document.createElement('p');
        summary.textContent=entry.organization_name+
          (entry.seller_status==='suspended'?' — Askıda (isim onayı mağazayı açmaz)':'')+' — '+entry.old_name+
          ' / '+entry.old_handle+' → '+entry.proposed_name+
          ' / '+entry.proposed_handle;
        if(entry.status==='approving'){
          // Committed claim may already have reached native Mercur.
          // Staff may inspect, never retry or reject this uncertain write.
          summary.textContent+=' — Onay işlemi belirsiz. Yeniden onay veya ret göndermeyin; yetkili uzlaştırma gerekir.';
          line.append(summary);list.append(line);continue;
        }
        const reason=document.createElement('textarea');
        reason.maxLength=500;reason.placeholder='Ret gerekçesi (10–500 karakter)';
        reason.setAttribute('aria-label',entry.organization_name+' için değişiklik ret gerekçesi');
        const reject=document.createElement('button');
        reject.type='button';reject.textContent='Bu değişiklik talebini gerekçeyle reddet';
        reject.onclick=async()=>{
          const explanation=reason.value.trim();
          // Avoid escape ambiguity between the HTML template and UI test harness.
          const slash=String.fromCharCode(92);
          const readable=new RegExp('['+slash+'p{L}'+slash+'p{N}'+slash+'p{Extended_Pictographic}]','u');
          const invisible=new RegExp(slash+'p{Default_Ignorable_Code_Point}','gu');
          let readableCount=0;
          for(const {segment} of new Intl.Segmenter(undefined,{granularity:'grapheme'}).segment(explanation)){
            if(readable.test(segment.replace(invisible,'')))readableCount++;
          }
          if(explanation.length<10||explanation.length>500||readableCount<10){
            message.textContent='Ret gerekçesi en az 10 okunabilir karakter içermelidir (en fazla 500).';return;
          }
          reject.disabled=true;approve.disabled=true;message.textContent='Ret kararı saklanıyor…';
          try{
            const answer=await api('/platform/store-renames',{
              method:'POST',body:JSON.stringify({action:'reject',
                request_id:entry.request_id,seller_id:entry.seller_id,
                reason:explanation})
            });
            if(seq!==renameReviewRequest||epoch!==viewEpoch||document.hidden)return;
            if(answer.status!=='rejected'||answer.request_id!==entry.request_id||
               answer.seller_id!==entry.seller_id){
              const err=Error('Ret yanıtı doğrulanamadı');err.uncertain=true;throw err;
            }
            message.textContent='Talep reddedildi; mevcut mağaza adı ve bağlantısı değişmedi.';
            void refreshStoreRenameReviews(true);
          }catch(error){
            if(seq!==renameReviewRequest||epoch!==viewEpoch||document.hidden)return;
            message.textContent=error.uncertain?
              'Ret sonucu belirsiz; işlemi tekrarlamayın, listeyi yenileyin.':
              error.httpStatus===409?
                'Talep başka işlemle sonuçlandı; güncel listeyi okuyun.':
                'Ret işlemi doğrulanamadı: '+error.message;
            // After an uncertain outcome or security failure no retry
            // from stale UI; only a fresh staff-authorized read re-enables.
          }
        };
        const approve=document.createElement('button');
        approve.type='button';approve.textContent='Yeni ad ve bağlantıyı onayla';
        approve.setAttribute('aria-label',entry.organization_name+
          ' mağazasının ad ve bağlantı değişikliğini onayla');
        approve.onclick=async()=>{
          if(!confirm(entry.seller_status==='suspended'?
            'Yalnız ad ve bağlantı değişecek. Mağaza askıda kalacak; ayrı yeniden açma kararı gerekir. Eski bağlantı yönlendirilmez. Onaylıyor musunuz?':
            'Bu onay mağazanın adını ve URL bağlantısını birlikte değiştirir. Eski bağlantı yeni adrese yönlendirilmez. Onaylıyor musunuz?'))return;
          approve.disabled=true;reject.disabled=true;
          message.textContent='Mağaza adı ve bağlantısı onaylanıyor…';
          try{
            const answer=await api('/platform/store-renames',{
              method:'POST',body:JSON.stringify({action:'approve',
                request_id:entry.request_id,seller_id:entry.seller_id})
            });
            if(seq!==renameReviewRequest||epoch!==viewEpoch||document.hidden)return;
            if(answer.status!=='approved'||answer.request_id!==entry.request_id||
               answer.seller_id!==entry.seller_id){
              const err=Error('Onay yanıtı doğrulanamadı');err.uncertain=true;throw err;
            }
            message.textContent=entry.seller_status==='suspended'?
              'Yeni ad ve bağlantı onaylandı. Mağaza hâlâ askıda; ayrıca yeniden açma kararı gerekir.':
              'Mağazanın yeni adı ve bağlantısı etkinleşti. Eski bağlantıya yönlendirme yok.';
            void refreshStoreRenameReviews(true);
          }catch(error){
            if(seq!==renameReviewRequest||epoch!==viewEpoch||document.hidden)return;
            message.textContent=error.httpStatus===409?
              'Talep veya yeni ad artık uygun değil; güncel listeyi kontrol edin.':
              'Onay sonucu belirsiz; aynı işlemi tekrarlamayın. Yetkili listeden doğrulayın.';
            // Never re-enable a stale approval after an uncertain native write.
          }
        };
        line.append(summary,reason,reject,approve);list.append(line);
      }
    }catch(error){
      if(seq!==renameReviewRequest||epoch!==viewEpoch)return;
      clearStoreRenameReviews();
      if(![401,403].includes(error.httpStatus)){
        // Private rows stay erased; a fresh GET rechecks current Staff access.
        el('store-rename-review-panel').hidden=false;
        el('store-rename-review-status').textContent=
          'İsim değişikliği başvuruları şu anda doğrulanamıyor. Yeniden deneyin.';
      }
    }
  }
  if(el('store-rename-review-refresh'))el('store-rename-review-refresh').onclick=()=>{
    renameReviewPage=0;void refreshStoreRenameReviews();
  };
  if(el('store-rename-review-older'))el('store-rename-review-older').onclick=()=>{
    if(renameReviewPage<1000){renameReviewPage++;void refreshStoreRenameReviews()}
  };
  if(el('store-rename-review-newer'))el('store-rename-review-newer').onclick=()=>{
    renameReviewPage=0;void refreshStoreRenameReviews();
  };
`;
