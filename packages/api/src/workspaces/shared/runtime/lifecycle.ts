// Kişisel konsol istemci betiği: lifecycle.ts
export const scriptLifecycle: string = `  let idleTimeoutSeconds=1800,idleTimerId=null;
  function currentReturnPath(){
    const p=location&&typeof location.pathname==='string'?location.pathname:'/personal';
    const orgSlugPath=/^\\\/organization\\/[a-z0-9][a-z0-9-]{1,58}[a-z0-9]$/.test(p)||/^\\\/organization\\/daorg_[A-Za-z0-9_-]+$/.test(p);
    if(!orgSlugPath&&!['/personal','/personal/','/organization','/organization/','/platform','/platform/'].includes(p))return '/personal';
    return p+(typeof location.search==='string'?location.search:'')+(typeof location.hash==='string'?location.hash:'');
  }
  function clearIdleTimer(){
    if(idleTimerId!==null&&typeof clearTimeout==='function'){clearTimeout(idleTimerId);idleTimerId=null;}
  }
  function resetIdleTimer(){
    clearIdleTimer();
    if(el('workspace').hidden||typeof setTimeout!=='function')return;
    const ms=Math.max(60,Number(idleTimeoutSeconds)||1800)*1000;
    idleTimerId=setTimeout(()=>{if(!el('workspace').hidden)void idleLockSession();},ms);
  }
  if(typeof document.addEventListener==='function'){
    for(const ev of ['mousemove','mousedown','keydown','scroll','touchstart','click']){
      document.addEventListener(ev,resetIdleTimer,{passive:true});
    }
  }
  const DEFAULT_PERSONAL_APPEARANCE={ui_locale:'tr',display_currency:'TRY',navigation_country:'TR',theme_mode:'system'};
  let lastAcceptedPersonalAppearance={...DEFAULT_PERSONAL_APPEARANCE};
  function normalizePersonalAppearance(prefs){
    if(!prefs||typeof prefs!=='object')return null;
    const country=typeof prefs.navigation_country==='string'?prefs.navigation_country.trim().toUpperCase():'';
    return {
      ui_locale:['tr','en','ar'].includes(prefs.ui_locale)?prefs.ui_locale:'tr',
      display_currency:['TRY','USD','EUR'].includes(prefs.display_currency)?prefs.display_currency:'TRY',
      navigation_country:/^[A-Z]{2}$/.test(country)?country:'TR',
      theme_mode:['system','light','dark'].includes(prefs.theme_mode)?prefs.theme_mode:'system'
    };
  }
  function isCompletePersonalAppearance(prefs){
    return !!prefs&&typeof prefs==='object'&&
      ['tr','en','ar'].includes(prefs.ui_locale)&&
      ['TRY','USD','EUR'].includes(prefs.display_currency)&&
      typeof prefs.navigation_country==='string'&&/^[A-Z]{2}$/.test(prefs.navigation_country)&&
      ['system','light','dark'].includes(prefs.theme_mode);
  }
  function writeAppearanceCookie(prefs){
    if(typeof document!=='undefined'){
      try{document.cookie='da_appearance='+encodeURIComponent(JSON.stringify(prefs))+'; Path=/; Max-Age=31536000; SameSite=Lax';}catch{}
    }
  }
  function applyPersonalAppearance(prefs){
    const canonical=normalizePersonalAppearance(prefs);
    if(!canonical)return null;
    const loc=canonical.ui_locale;
    const theme=canonical.theme_mode;
    const prefersDark=typeof window!=='undefined'&&typeof window.matchMedia==='function'&&window.matchMedia('(prefers-color-scheme: dark)').matches;
    const resolvedTheme=theme==='system'?(prefersDark?'dark':'light'):theme;
    if(typeof document!=='undefined'&&document.documentElement){
      // Console copy remains Turkish until a complete locale resource is active.
      // Keep assistive-technology metadata aligned with the rendered content.
      document.documentElement.lang='tr-TR';
      document.documentElement.dir=loc==='ar'?'rtl':'ltr';
      document.documentElement.setAttribute('data-theme',resolvedTheme);
      document.documentElement.setAttribute('data-theme-mode',theme);
    }
    const form=el('personal-appearance-panel');
    if(form&&form.elements){
      if(form.elements.ui_locale)form.elements.ui_locale.value=loc;
      if(form.elements.display_currency)form.elements.display_currency.value=canonical.display_currency;
      if(form.elements.navigation_country&&Array.from(form.elements.navigation_country.options||[]).some(o=>o.value===canonical.navigation_country))form.elements.navigation_country.value=canonical.navigation_country;
      if(form.elements.theme_mode)form.elements.theme_mode.value=theme;
    }
    return canonical;
  }
  function readAppearanceCookie(){
    if(typeof document==='undefined'||typeof document.cookie!=='string')return null;
    const hit=document.cookie.split(';').map(s=>s.trim()).find(s=>s.startsWith('da_appearance='));
    if(!hit)return null;
    try{return JSON.parse(decodeURIComponent(hit.slice(14)));}catch{return null;}
  }
  {const saved=readAppearanceCookie();const applied=saved?applyPersonalAppearance(saved):null;if(applied)lastAcceptedPersonalAppearance=applied;}
  // The cookie is a pre-login helper; a complete server record is canonical after login.
  async function refreshPersonalAppearance(){
    if(typeof fetch!=='function')return;
    try{
      const r=await fetch('/personal/appearance',{credentials:'same-origin'});
      if(!r.ok)return;
      const d=await r.json().catch(()=>null);
      if(d&&isCompletePersonalAppearance(d.preferences)){
        const applied=applyPersonalAppearance(d.preferences);
        if(applied){lastAcceptedPersonalAppearance=applied;writeAppearanceCookie(applied);}
      }
    }catch{}
  }
  void refreshPersonalAppearance();
  if(el('personal-appearance-panel')){
    el('personal-appearance-panel').onsubmit=async e=>{
      e.preventDefault();
      const f=e.target;
      const prefs=normalizePersonalAppearance({
        ui_locale:f.elements.ui_locale?f.elements.ui_locale.value:'tr',
        display_currency:f.elements.display_currency?f.elements.display_currency.value:'TRY',
        navigation_country:f.elements.navigation_country?f.elements.navigation_country.value:'TR',
        theme_mode:f.elements.theme_mode?f.elements.theme_mode.value:'system'
      });
      const statusEl=el('personal-appearance-status');
      try{
        const r=await fetch('/personal/appearance',{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json','x-csrf-token':csrf},body:JSON.stringify(prefs)});
        if(!r.ok)throw new Error('save-failed');
        const d=await r.json().catch(()=>null);
        if(!d||!isCompletePersonalAppearance(d.preferences))throw new Error('invalid-save-response');
        const applied=applyPersonalAppearance(d.preferences);
        if(!applied)throw new Error('invalid-save-response');
        lastAcceptedPersonalAppearance=applied;
        writeAppearanceCookie(applied);
        statusEl.textContent='Kişisel görünüm tercihleri kaydedildi.';
      }catch{
        applyPersonalAppearance(lastAcceptedPersonalAppearance);
        statusEl.textContent='Tercihler sunucuya kaydedilemedi veya doğrulanamadı. Oturumunuzun güncel olduğundan emin olup yeniden deneyin.';
      }
    };
  }
  if(el('account-deletion-request-form')){
    el('account-deletion-request-form').onsubmit=async e=>{
      e.preventDefault();
      const form=e.target;
      const submitBtn=form.querySelector('button[type=submit]')||form.querySelector('button');
      if(submitBtn&&submitBtn.disabled)return;
      const epoch=viewEpoch,person=currentPersonId;
      if(submitBtn)submitBtn.disabled=true;
      const reason=form.elements.reason?form.elements.reason.value.trim():'';
      const statusEl=el('account-deletion-status');
      try{
        const r=await fetch('/personal/account-deletion',{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json','x-csrf-token':csrf},body:JSON.stringify({action:'request_deletion',...(reason?{reason}:{})})});
        const d=await r.json().catch(()=>({}));
        if(epoch!==viewEpoch||person!==currentPersonId)return;
        if(!r.ok)throw new Error(d.message||'Talep oluşturulamadı');
        form.reset();
        statusEl.textContent='Silme talebiniz alındı. Durumu aşağıda izleyebilirsiniz.';
        if(typeof refreshAccountDeletions==='function')await refreshAccountDeletions();
      }catch(err){
        if(epoch===viewEpoch&&person===currentPersonId)statusEl.textContent='Talep oluşturulamadı. Oturumunuzun güncel olduğundan emin olup yeniden deneyin.';
      }finally{if(submitBtn)submitBtn.disabled=false;}
    };
  }
  let accountDeletionRequestSeq=0;
  function clearAccountDeletions(){
    accountDeletionRequestSeq++;
    const listEl=el('account-deletion-list');if(listEl)listEl.replaceChildren();
    const statusEl=el('account-deletion-status');if(statusEl)statusEl.textContent='';
    const form=el('account-deletion-request-form');if(form&&typeof form.reset==='function')form.reset();
  }
  globalThis.clearAccountDeletions=clearAccountDeletions;
  async function refreshAccountDeletions(){
    const listEl=el('account-deletion-list');if(!listEl)return;
    // Mirror refreshNotificationPreferences lifetime guard: snapshot the
    // epoch+person now; a logout/lock/identity switch invalidates this
    // paint (stale cross-person DOM disclosure must be impossible).
    const epoch=viewEpoch,person=currentPersonId;
    if(!person||el('workspace').hidden)return;
    const req=++accountDeletionRequestSeq;
    const current=()=>req===accountDeletionRequestSeq&&epoch===viewEpoch&&person===currentPersonId;
    try{
      const r=await fetch('/personal/account-deletion',{credentials:'same-origin'});
      if(!current())return;
      if(!r.ok){clearAccountDeletions();return;}
      const d=await r.json();
      if(!current())return;
      listEl.replaceChildren();
      if(!d.deletions||!d.deletions.length){
        const li=document.createElement('li');li.textContent='Aktif silme talebiniz yok.';listEl.append(li);return;
      }
      for(const item of d.deletions){
        const li=document.createElement('li');
        const when=item.executed_at?'Tamamlandı: '+String(item.executed_at):'Oluşturuldu: '+String(item.created_at);
        li.textContent=item.state+' — '+when+(item.reason?' — Neden: '+item.reason:'');
        if(item.state==='requested'){
          const b=document.createElement('button');b.type='button';b.textContent='Talebi iptal et';
          b.onclick=async()=>{
            if(!current())return;
            b.disabled=true;
            try{
              const cr=await fetch('/personal/account-deletion',{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json','x-csrf-token':csrf},body:JSON.stringify({action:'cancel_deletion',request_id:item.id})});
              if(!current())return;
              if(!cr.ok)throw new Error('cancel failed');
              el('account-deletion-status').textContent='Silme talebi iptal edildi.';
              await refreshAccountDeletions();
            }catch{if(current())el('account-deletion-status').textContent='İptal başarısız. Yeniden deneyin.';}
          };
          li.append(document.createTextNode(' '));li.append(b);
        }
        listEl.append(li);
      }
    }catch{if(epoch===viewEpoch&&person===currentPersonId)clearAccountDeletions();}
  }
  globalThis.refreshAccountDeletions=refreshAccountDeletions;
  function setHidden(id,v){const n=el(id);if(n)n.hidden=v;}
  function setText(id,v){const n=el(id);if(n)n.textContent=v;}
  function concealPrivateView(preserveUnopenedClosingLink=false){
    setHidden('workspace',true);clearIdleTimer();
    clearNotifications();
    if(typeof clearCandidateJobs==='function')clearCandidateJobs();
    if(typeof clearOrganizationJobs==='function')clearOrganizationJobs();
    if(typeof clearPlatformJobModeration==='function')clearPlatformJobModeration();
    if(typeof clearCompanyLauncher==='function')clearCompanyLauncher();if(typeof clearPlatformLauncher==='function')clearPlatformLauncher();if(typeof clearContacts==='function')clearContacts();if(typeof clearInventory==='function')clearInventory();if(typeof clearCompanyVehicles==='function')clearCompanyVehicles();setHidden('company-vehicles-panel',true);if(typeof clearCompanyQuotes==='function')clearCompanyQuotes();setHidden('company-quotes-panel',true);
    viewEpoch++;organizationRequest++;timelineRequest++;currentOrg='';linkIntent='';csrf='';loadedScope='';mfaState=null;smtpSettings=null;mfaFlowActive=false;if(typeof clearMfaCodes==='function')clearMfaCodes();timelineCursor=null;timelineOrg='';
    if(typeof clearSmtp==='function')clearSmtp();
    if(typeof clearNameTransfer==='function')clearNameTransfer();
    if(typeof clearPlatformSessionPolicy==='function')clearPlatformSessionPolicy();
    if(typeof clearPlatformStorePolicy==='function')clearPlatformStorePolicy();
    if(typeof clearPrivateClosingEmailLink==='function')clearPrivateClosingEmailLink(preserveUnopenedClosingLink);
    if(typeof clearInvitationForm==='function')clearInvitationForm();
    currentPersonId='';
    if(typeof clearPersonMobile==='function')clearPersonMobile();if(typeof clearNotificationPreferences==='function')clearNotificationPreferences();if(typeof clearAccountDeletions==='function')clearAccountDeletions();if(typeof clearOrganizationDrafts==='function')clearOrganizationDrafts();
    if(typeof clearCandidateJobs==='function')clearCandidateJobs();
    if(typeof clearOrganizationJobs==='function')clearOrganizationJobs();
    if(typeof clearPlatformJobModeration==='function')clearPlatformJobModeration();
    setHidden('workspace',true);setHidden('session-lock',true);setHidden('invitation-section',true);setHidden('mfa-enrollment',true);setHidden('challenge',true);setHidden('audit-timeline-section',true);if(typeof clearMemberships==='function')clearMemberships();if(typeof clearOrganizationStores==='function')clearOrganizationStores();if(typeof clearStoreApprovals==='function')clearStoreApprovals();if(typeof clearPlatformClosings==='function')clearPlatformClosings();if(typeof clearPlatformClosingReviews==='function')clearPlatformClosingReviews();if(typeof clearStoreRenameReviews==='function')clearStoreRenameReviews();if(typeof clearPendingInvitations==='function')clearPendingInvitations();if(typeof clearOrganizationReviews==='function')clearOrganizationReviews();
    for(const id of ['detail','memberships','organizations','actor-result','provision-result','person','verification-email','bindings','invite-result','invitation-result','mfa-info','smtp-status','smtp-test-result','mfa-enroll-secret','audit-timeline-entries','audit-timeline-status']){const n=el(id);if(n)n.replaceChildren();}
    if(el('workspace'))for(const form of el('workspace').querySelectorAll('form'))form.reset();
    // #761/GAP-FND-614-8: enrollment/challenge forms live outside #workspace;
    // reset them too so stale codes/secrets never survive a scope change.
    for(const fid of ['mfa-enrollment','challenge']){const sec=el(fid);if(sec)for(const form of sec.querySelectorAll('form'))form.reset();}
    if(el('mfa-seed'))el('mfa-seed').value='';setHidden('invite-member',true);status('Erişim yeniden doğrulanıyor');
  }
  // Single gate for every in-page credential-form paint after a denial:
  // a locked session goes to the canonical lock screen first; only an
  // anonymous/expired visitor ever sees the login form.
  // Auth-establishing POSTs must survive a concurrent view revalidation:
  // api() fences responses by viewEpoch, and a focus/visibility-triggered
  // load() during the request would otherwise discard a successful
  // enrollment/challenge response ('Görünüm yenilendi'). Re-issue once on
  // exactly that fence; all other errors propagate unchanged.
  async function apiAuthRetry(path,options){
    try{return await api(path,options)}
    catch(e){
      if(e&&e.message==='Görünüm yenilendi')return await api(path,options);
      throw e;
    }
  }
  async function showLoginAfterLockCheck(){
    const epoch=viewEpoch;let locked=false;
    try{
      const lr=await fetch('/personal/lock',{credentials:'same-origin'});
      if(lr.ok){const ld=await lr.json();locked=!!(ld&&ld.locked===true)}
    }catch{}
    if(epoch!==viewEpoch)return false;
    if(locked&&typeof location.assign==='function'){location.assign('/lock-screen?return_to='+encodeURIComponent(currentReturnPath()));return true}
    sessionDecisionRendered=true;setHidden('da-session-loading',true);setHidden('login',false);setHidden('register-details',false);
    return false;
  }
  async function observeAccess(){
    if(observing||document.hidden||!el('workspace')||el('workspace').hidden)return;
    observing=true;const epoch=viewEpoch;
    try{const data=await api('organizations',{headers:{'x-da-observe':'1'}});
      if(epoch!==viewEpoch)return;
      if(loadedScope&&JSON.stringify(data)!==loadedScope){concealPrivateView();status('Erişim değişti. Güncel çalışma alanı için sayfayı yenileyin.')}
    }catch{if(epoch===viewEpoch){concealPrivateView();
      // concealPrivateView advances viewEpoch; snapshot the post-conceal
      // epoch so the lock check below still applies to this denial.
      const denialEpoch=viewEpoch;
      // DA-FOUNDATION-COMPLETE-02 §2.2: a locked session observed by the
      // poll must go to the canonical lock screen, not the in-page
      // email+password form. The lock GET is awaited before any form is
      // painted; only anonymous/expired visitors see the login form.
      let redirected=false;
      try{
        const lr=await fetch('/personal/lock',{credentials:'same-origin'});
        if(lr.ok){const ld=await lr.json();if(denialEpoch===viewEpoch&&ld&&ld.locked===true&&typeof location.assign==='function'){location.assign('/lock-screen?return_to='+encodeURIComponent(currentReturnPath()));redirected=true}}
      }catch{}
      if(denialEpoch===viewEpoch&&!redirected){setHidden('da-session-loading',true);setHidden('login',false);status('Erişim yeniden doğrulanmalı')}
    }}
    finally{observing=false}
  }
  if(typeof window!=='undefined'&&typeof window.addEventListener==='function'){
    window.addEventListener('pagehide',()=>concealPrivateView());
    window.addEventListener('pageshow',event=>{if(event.persisted){concealPrivateView();void load()}});
    window.addEventListener('focus',()=>{if(el('workspace')&&el('workspace').hidden&&loadedScope==='')void load();else void observeAccess()});
    window.addEventListener('popstate',()=>{concealPrivateView();void load()});
  }
  if(typeof document!=='undefined'&&typeof document.addEventListener==='function'){
    document.addEventListener('visibilitychange',()=>{if(document.hidden)concealPrivateView(true);else void load()});
  }
  if(typeof setInterval==='function')setInterval(()=>void observeAccess(),5000);
  if(el('personal-entry'))el('personal-entry').onclick=event=>{
    if(el('workspace').hidden)return;
    const node=event.target;
    const link=node instanceof Element?node.closest('a[href^="#"]'):null;
    if(!link||!el('personal-entry').contains(link))return;
    const hash=link.getAttribute('href');
    if(hash!=='#organizations-title'&&hash!=='#organization-draft-title'&&hash!=='#bindings'&&hash!=='#personal-appearance-panel')return;
    const heading=el(hash.slice(1));if(!heading)return;
    event.preventDefault();
    heading.scrollIntoView({block:'start'});
    heading.focus({preventScroll:true});
  };
  if(el('audit-timeline-refresh'))el('audit-timeline-refresh').onclick=async()=>{timelineCursor=null;await loadTimeline(currentOrg);};
  if(el('audit-timeline-next'))el('audit-timeline-next').onclick=async()=>{if(timelineCursor&&currentOrg)await loadTimeline(currentOrg,timelineCursor,true);};
  if(el('select-org'))el('select-org').onsubmit=async e=>{e.preventDefault();if(typeof selectOrg==='function')await selectOrg(new FormData(e.target).get('organization'))};
  if(typeof lockCurrentSession==='function'&&el('session-lock'))el('session-lock').onclick=lockCurrentSession;
  if(typeof logout==='function'&&el('logout'))el('logout').onclick=()=>logout(false);
  if(typeof logout==='function'&&el('logout-all'))el('logout-all').onclick=()=>logout(true);
  async function load(){if(document.hidden){concealPrivateView(true);return}if(mfaFlowActive)return;const epoch=++viewEpoch;if(el('workspace')&&el('workspace').hidden&&!sessionDecisionRendered){sessionDecisionRendered=true;setHidden('login',true);setHidden('register-details',true);setHidden('da-session-loading',false);}if(typeof clearOrganizationReviews==='function')clearOrganizationReviews();try{setHidden('smtp-platform',true);smtpSettings=null;const me=await api('session');if(platformMailLinkPreservedPerson&&
       platformMailLinkPreservedPerson!==me.person_id&&typeof clearPrivateClosingEmailLink==='function')clearPrivateClosingEmailLink();
    if(currentPersonId&&currentPersonId!==me.person_id){concealPrivateView();setHidden('da-session-loading',true);setHidden('login',false);status('Oturum kimliği değişti. Erişimi yeniden doğrulayın.');return}csrf=me.csrf_token;currentPersonId=me.person_id;if(typeof me.idle_timeout_seconds==='number'&&me.idle_timeout_seconds>=300)idleTimeoutSeconds=me.idle_timeout_seconds;setText('person','Person: '+me.person_id);const emailStatus=me.email_verification==='verified'?'E-posta: Native doğrulama kaydı mevcut.':me.email_verification==='not_verified'?'E-posta: Doğrulanmış kayıt bulunamadı.':'E-posta: Doğrulama durumu şu anda okunamıyor.';setText('verification-email',emailStatus);setText('personal-badge-email',emailStatus);
    const p=location&&typeof location.pathname==='string'?location.pathname:'/personal';
    const isOrgRoute=p.startsWith('/organization'),isPlatRoute=p.startsWith('/platform'),isPersRoute=!isOrgRoute&&!isPlatRoute;
    if(el('organizations')){
      const data=await api('organizations');loadedScope=JSON.stringify(data);
      el('organizations').replaceChildren();
      for(const o of data.organizations){
        const b=document.createElement('button');b.type='button';b.textContent=o.name+' — '+o.role;
        b.onclick=()=>{if(isOrgRoute&&typeof selectOrg==='function')void selectOrg(o.id);else location.assign('/organization/'+encodeURIComponent(o.slug||o.id));};
        el('organizations').append(b);
      }
      if(data.organizations.length===0){
        const empty=document.createElement('p');empty.className='da-hint';
        empty.textContent='Yetkili kuruluşunuz bulunmuyor. Yeni şirket başvurusu için aşağıdaki başvuru formunu kullanın.';
        el('organizations').append(empty);
      }
    }
    if(isPersRoute&&platformMailLinkToken&&!document.hidden&&
       (!platformMailLinkPreservedPerson||platformMailLinkPreservedPerson===me.person_id))
      setHidden('platform-closing-email-link-panel',false);
    setHidden('da-session-loading',true);mfaFlowActive=false;setHidden('login',true);setHidden('register-details',true);setHidden('session-lock',false);if(el('session-lock'))el('session-lock').disabled=false;setHidden('notification-bell',false);void notifications();void refreshPersonalAppearance();setHidden('workspace',false);resetIdleTimer();status('Oturum açık');
    if(isPersRoute){
      // A legacy personal URL must not retain or imply an Organization scope.
      const personalQuery=new URLSearchParams(location.search);
      if(personalQuery.has('organization')&&typeof history!=='undefined'&&typeof history.replaceState==='function'){
        personalQuery.delete('organization');const qs=personalQuery.toString();
        history.replaceState(null,'',location.pathname+(qs?'?'+qs:'')+location.hash);
      }
      if(typeof refreshOrganizationDrafts==='function')void refreshOrganizationDrafts();
      if(typeof refreshPersonMobile==='function')void refreshPersonMobile();
      if(typeof refreshNotificationPreferences==='function')void refreshNotificationPreferences().then(ok=>{
        if(ok&&epoch===viewEpoch&&new URLSearchParams(location.search).get('section')==='notification-preferences')focusNotificationPreferences();
      });
      if(typeof refreshAccountDeletions==='function')void refreshAccountDeletions();
      if(typeof links==='function')await links();
      if(typeof refreshMfa==='function')await refreshMfa();
      if(typeof loadPlatformLauncherEntry==='function')void loadPlatformLauncherEntry();
      const inviteToken=invitationToken;
      if(inviteToken){setHidden('invitation-section',false);setHidden('invitation-card',false);setHidden('invitation-mismatch-banner',true);setText('invitation-result','');}
      else{setHidden('invitation-section',true);}
    }else if(isOrgRoute){
      const pathSegment=location.pathname.split('/').filter(Boolean)[1];
      const selected=new URLSearchParams(location.search).get('organization')||pathSegment;
      if(selected&&typeof selectOrg==='function')await selectOrg(selected);
    }else if(isPlatRoute){
      if(typeof refreshMfa==='function')await refreshMfa();
      if(typeof refreshSmtp==='function')await refreshSmtp();
      if(typeof refreshPlatformSessionPolicy==='function')void refreshPlatformSessionPolicy();
      if(typeof refreshStoreApprovals==='function')void refreshStoreApprovals();
      if(typeof refreshPlatformClosings==='function')void refreshPlatformClosings();
      if(typeof refreshPlatformClosingReviews==='function')void refreshPlatformClosingReviews();
      if(typeof refreshStoreRenameReviews==='function')void refreshStoreRenameReviews();
      if(typeof refreshOrganizationReviews==='function')void refreshOrganizationReviews();
      if(typeof loadPlatformLauncher==='function')void loadPlatformLauncher();
    }    }catch{
      if(epoch!==viewEpoch)return;
      if(mfaFlowActive)return;
      // Preserve only a never-opened notice while anonymous; clear authenticated
      // private state before any further lock-status network request.
      concealPrivateView(!currentPersonId);
      const failureEpoch=viewEpoch;
      // DA-FOUNDATION-COMPLETE-02 §2.2: check the lock state BEFORE
      // painting any credential form. A locked session goes straight to
      // the canonical password-only lock screen; only a genuinely
      // anonymous/expired visitor sees the in-page login/register forms.
      if(typeof location.assign==='function'){
        try{
          const lr=await fetch('/personal/lock',{credentials:'same-origin'});
          if(lr.ok){
            const ld=await lr.json();
            if(failureEpoch!==viewEpoch)return;
            if(ld&&ld.locked){location.assign('/lock-screen?return_to='+encodeURIComponent(currentReturnPath()));return;}
          }
        }catch{}
      }
      if(failureEpoch!==viewEpoch)return;
      sessionDecisionRendered=true;setHidden('da-session-loading',true);setHidden('login',false);setHidden('register-details',false);
      if(el('register-details')&&(new URLSearchParams(location.search).get('action')==='register'||location.hash==='#register-details'||location.hash==='#register'))el('register-details').open=true;
      setHidden('mfa-seed-region',true);setHidden('mfa-management',true);setHidden('mfa-person',true);setHidden('mfa-platform',true);
      if(invitationToken){setHidden('invitation-section',false);setHidden('invitation-card',true);setHidden('invitation-mismatch-banner',false);setText('invitation-mismatch-text','Bu bağlantıyla mevcut oturumda devam edilemiyor. Uygun hesapla giriş yapın veya yeni davet isteyin.');}
      else setHidden('invitation-section',true);
      status('Giriş gerekli');
    }
  }
  async function updateMfaForm(form,body){
    const button=form.querySelector('button');button.disabled=true;
    let uncertain=false;
    try{
      const saved=await api('mfa',{method:'POST',body:JSON.stringify(body)});
      // #761/GAP-FND-614-10: "saved" requires a shaped server body; a bare
      // or malformed 200 is not a save confirmation.
      if(!saved||typeof saved!=='object'||Array.isArray(saved)
        ||(!saved.personal&&!saved.platform))
        throw new Error('MFA ayarı yanıtı doğrulanamadı; kayıt kontrolü gerekli.');
      await refreshMfa();if(!mfaState){await load();status('MFA ayarı kaydedildi. Güncel güvenlik politikası için yeniden giriş yapın.')}else status('MFA ayarı kaydedildi. Native faktör ve oturum geçişi ayrıca doğrulanmalıdır.');
    }catch(e){
      status(e.message);await refreshMfa();
      if(e.uncertain){uncertain=true;status('İşlemin sonucu belirsiz. Yeniden göndermeden önce kayıt kontrolü gerekli.');}
    }finally{
      // Re-enable only when fresh server policy still authorizes this control.
      // Ambiguous writes stay locked until their persisted result is reviewed.
      button.disabled=uncertain||!mfaState||
        (form===el('mfa-platform')
          ? !mfaState.can_manage_platform
          : mfaState.platform.platform_mode!=='optional');
    }
  }
  if(el('mfa-person'))el('mfa-person').onsubmit=async e=>{
    e.preventDefault();if(!mfaState||mfaState.platform.platform_mode!=='optional')return;
    await updateMfaForm(e.target,{
      action:'personal',user_enabled:new FormData(e.target).get('user_enabled')==='true',
      expected_version:mfaState.personal.version,
    });
  };
  if(el('mfa-platform'))el('mfa-platform').onsubmit=async e=>{
    e.preventDefault();if(!mfaState||!mfaState.can_manage_platform)return;
    if(!confirm('Platform MFA politikasını değiştirmek istiyor musunuz? Etkin native faktörler doğrulanmış kaldırma tamamlanmadan atlanamaz.'))return;
    await updateMfaForm(e.target,{
      action:'platform',platform_mode:new FormData(e.target).get('platform_mode'),
      expected_version:mfaState.platform.version,
    });
  };
  if(el('mfa-enroll-launch'))el('mfa-enroll-launch').onclick=()=>{
    if(!mfaState||mfaState.platform.platform_mode==='disabled'||mfaState.native_factor_state==='enabled')return;
    el('workspace').hidden=true;el('mfa-enrollment').hidden=false;mfaFlowActive=true;
    el('mfa-enroll-start').hidden=false;el('mfa-enroll-verify').hidden=true;
    el('mfa-enroll-start').reset();el('mfa-enroll-start').querySelector('button').disabled=false;
    el('mfa-enroll-secret').textContent='';el('mfa-seed').value='';el('mfa-seed-region').hidden=true;
    el('mfa-enroll-start').elements.setup_action.value=mfaState.native_factor_state==='pending'?'resume':'start';
    status('Kuruluma başlamak veya devam etmek için parolanızı yeniden girin.');
  };
  if(el('mfa-seed-toggle'))el('mfa-seed-toggle').onclick=()=>{el('mfa-seed').type=el('mfa-seed').type==='password'?'text':'password'};
  // #761/#614-5: safe exit from enrollment. Clears secret-bearing DOM state,
  // ends the enrollment-purpose session server-side, then re-logs in — the
  // only reconciliation path for an uncertain enrollment outcome.
  if(el('mfa-enroll-exit'))el('mfa-enroll-exit').onclick=async()=>{
    const button=el('mfa-enroll-exit');button.disabled=true;
    el('mfa-enroll-secret').textContent='';el('mfa-seed').value='';el('mfa-seed-region').hidden=true;
    el('mfa-enroll-verify').hidden=true;
    for(const form of el('mfa-enrollment').querySelectorAll('form'))form.reset();
    let failed=false;
    try{await api('session',{method:'DELETE'})}catch{failed=true}
    el('mfa-enrollment').hidden=true;mfaFlowActive=false;void showLoginAfterLockCheck();
    button.disabled=false;
    status(failed
      ?'Kurulum oturumu kapatılamadı; durumunuzu yeniden giriş yaparak kontrol edin.'
      :'Kurulumdan çıkıldı. Devam etmek için yeniden giriş yapın.');
  };
  el('mfa-enroll-start').onsubmit=async e=>{
    e.preventDefault();const button=e.target.querySelector('button');button.disabled=true;
    try{
      const values=Object.fromEntries(new FormData(e.target));
      const action=values.setup_action;
      delete values.setup_action;
      const data=await apiAuthRetry('mfa/enroll',{method:'POST',body:JSON.stringify({action,...values})});
      e.target.reset();
      if(data.reset){
        el('mfa-enroll-secret').textContent='';el('mfa-seed').value='';el('mfa-seed-region').hidden=true;
        el('mfa-enroll-verify').hidden=true;
        button.disabled=false;
        status('Bekleyen TOTP kurulumu sıfırlandı. Yeni kurulum için parolanızı yeniden doğrulayın.');
        // #761/GAP-FND-614-3 (workspace half): never keep stale pending
        // UI state after a confirmed reset — re-read server truth.
        if(typeof refreshMfa==='function')await refreshMfa();
        return;
      }
      // #761/GAP-FND-614-3 (workspace half): a start/resume body without
      // setup_required is not ready. Keep the button fenced and require
      // a server re-read before any verify step is offered.
      if(data.setup_required!==true){
        status('Kurulum sonucu doğrulanamadı. Durumu yenileyin; doğrulama istemi sunulmadan kurulumu hazır saymayın.');
        if(typeof refreshMfa==='function')await refreshMfa();
        return;
      }
      el('mfa-seed').value=data.resumed?'':(data.secret||data.otpauth_url||'');
      el('mfa-seed').type='password';el('mfa-seed-region').hidden=!!data.resumed;
      el('mfa-enroll-secret').textContent=data.resumed
        ? 'Önceki kimlik doğrulama uygulamanızdaki kodu girin. Önceki anahtar tekrar gösterilemez.'
        : 'Kurulum anahtarı yalnız bu ekranda maskeli gösterilir. Güvenli doğrulama uygulamanıza aktarın.';
      el('mfa-enroll-verify').hidden=false;
      status('TOTP doğrulaması gerekiyor. İşlemi tamamlamadan yeni yetki verilmez.');
    }catch(err){status(err.message);if(!err.uncertain)button.disabled=false}
  };
  el('mfa-enroll-verify').onsubmit=async e=>{
    e.preventDefault();const button=e.target.querySelector('button');button.disabled=true;
    try{
      const data=await apiAuthRetry('mfa/enroll',{method:'POST',body:JSON.stringify({
        action:'verify',...Object.fromEntries(new FormData(e.target)),
      })});
      csrf=data.csrf_token;
      el('mfa-enroll-secret').textContent='';el('mfa-seed').value='';el('mfa-seed-region').hidden=true;
      el('mfa-enroll-verify').hidden=true;el('mfa-enrollment').hidden=true;mfaFlowActive=false;
      e.target.reset();await load();
    }catch(err){status(err.message);if(!err.uncertain)button.disabled=false}
  };
  el('register').onsubmit=async e=>{
    e.preventDefault();
    const form=e.currentTarget,button=form.querySelector('button');
    if(button.disabled || document.hidden)return;
    button.disabled=true;
    const feedback=el('register-status');
    feedback.textContent='Kayıt kontrol ediliyor.';
    let definite=false;
    try{
      const data=Object.fromEntries(new FormData(form));
      const response=await fetch('/personal/register',{
        method:'POST',credentials:'omit',
        headers:{'content-type':'application/json'},
        body:JSON.stringify(data)
      });
      let result=null;
      try{result=await response.json()}catch{}
      if(response.ok&&result?.registered===true){
        definite=true;form.reset();el('register-details').open=false;
        status('Kişi hesabı kaydedildi. Mevcut giriş formundan oturum açın; gerekli MFA kurulumu girişte tamamlanır.');
        feedback.textContent='';
      }else if(response.status===400||response.status===403||response.status===409||response.status===429){
        definite=true;
        feedback.textContent=response.status===429
          ?'Çok fazla deneme yapıldı. Bir süre sonra yeniden deneyin.'
          :response.status===400?'Kayıt bilgileri geçersiz. Cep telefonu ve alanları kontrol edin.'
          :'Kayıt bu hesapla tamamlanamadı. Mevcut hesabınızla giriş yapın veya yetkili hesap bağlantısı yolunu kullanın.';
      }else{
        feedback.textContent='Kayıt sonucu doğrulanamadı. Aynı işlemi yeniden göndermeden önce giriş yaparak mevcut hesabı kontrol edin.';
      }
    }catch{
      feedback.textContent='Bağlantı koptu. Kayıt sonucu belirsiz; otomatik tekrar yapılmadı. Önce giriş yaparak hesabı kontrol edin.';
    }finally{if(definite)button.disabled=false}
  };
  el('login').onsubmit=async e=>{
    e.preventDefault();const button=e.target.querySelector('button');button.disabled=true;
    try{
      const data=await apiAuthRetry('session',{method:'POST',
        body:JSON.stringify(Object.fromEntries(new FormData(e.target)))});
      csrf=data.csrf_token;e.target.reset();
      if(data.challenge_required){
        mfaFlowActive=true;
        el('login').hidden=true;el('challenge').hidden=false;
        // Form reset does not fire change; sync the TOTP/recovery validator on every new challenge.
        el('challenge').elements.method.onchange();status('İkinci faktör gerekli');
      }else if(data.enrollment_required){
        mfaFlowActive=true;
        el('login').hidden=true;el('mfa-enrollment').hidden=false;
        el('mfa-enroll-start').hidden=false;el('mfa-enroll-verify').hidden=true;
        el('mfa-enroll-secret').textContent='';el('mfa-seed').value='';el('mfa-seed-region').hidden=true;
        el('mfa-enroll-start').reset();el('mfa-enroll-start').querySelector('button').disabled=false;
        status('MFA kurulumuna başlamak veya yarım kalan kuruluma devam etmek için parolanızı yeniden doğrulayın.');
      }else await load();
    }catch(e){status(e.message)}finally{button.disabled=false}
  };
  el('challenge').elements.method.onchange=()=>{
    const recovery=el('challenge').elements.method.value==='recovery_code';
    const field=el('challenge').elements.code;
    field.value='';field.inputMode=recovery?'text':'numeric';
    field.pattern=recovery?'[A-Za-z0-9-]{8,128}':'[0-9]{6}';
    field.autocomplete=recovery?'off':'one-time-code';
  };
  el('challenge').onsubmit=async e=>{e.preventDefault();try{const data=await apiAuthRetry('challenge',{method:'POST',body:JSON.stringify(Object.fromEntries(new FormData(e.target)))});csrf=data.csrf_token;e.target.reset();el('challenge').hidden=true;mfaFlowActive=false;await load()}catch(e){status(e.message)}};
  if(el('link-account'))el('link-account').onsubmit=async e=>{e.preventDefault();const b=e.target.querySelector('button');b.disabled=true;try{const values=Object.fromEntries(new FormData(e.target));const result=await api('links',{method:'POST',body:JSON.stringify({action:'begin',...values})});linkIntent=result.intent;e.target.reset();el('link-confirm').reset();el('link-confirm').querySelector('button').disabled=false;el('link-confirm').hidden=false;el('link-confirm').elements.code.required=result.challenge_required;status(result.challenge_required?'İkincil hesap için MFA gerekli':'İkincil sahiplik doğrulandı; bağlantıyı tamamlayın')}catch(err){status(err.message)}finally{b.disabled=false}};
  if(el('link-confirm'))el('link-confirm').onsubmit=async e=>{e.preventDefault();const b=e.target.querySelector('button');b.disabled=true;try{const code=new FormData(e.target).get('code');await api('links',{method:'POST',body:JSON.stringify({action:'complete',intent:linkIntent,...(code?{code}:{})})});linkIntent='';e.target.reset();e.target.hidden=true;await links();status('Hesap bağlantısı tamamlandı')}catch(err){status(err.message);if(!err.uncertain)b.disabled=false}};
  if(el('provision'))el('provision').onsubmit=async e=>{e.preventDefault();const b=e.target.querySelector('button'),v=new FormData(e.target);b.disabled=true;try{const result=await api('/platform',{method:'POST',body:JSON.stringify({name:v.get('name'),initial_owners:[{actor_type:v.get('type1'),actor_id:v.get('owner1')},{actor_type:v.get('type2'),actor_id:v.get('owner2')}]})});el('provision-result').textContent=JSON.stringify(result,null,2);status('Kuruluş oluşturuldu');e.target.reset()}catch(err){status(err.message);if(!err.uncertain)b.disabled=false}};
  if(el('seller'))el('seller').onsubmit=async e=>{
    e.preventDefault();
    const org=currentOrg,request=organizationRequest;
    const seller=String(new FormData(e.target).get('seller')||'');
    el('actor-result').textContent='';
    if(!org){status('Önce erişiminiz olan kuruluşu seçin.');return;}
    if(!/^sel_[A-Za-z0-9_-]+$/.test(seller)){status('Geçerli mağaza kimliği gerekli.');return;}
    try{
      // Native Member and Store membership do not establish legal Organization authority.
      const query=new URLSearchParams({type:'member',organization:org,seller});
      const result=await api('contexts?'+query.toString());
      if(request!==organizationRequest||currentOrg!==org||document.hidden)return;
      if(result.organization_id!==org||result.seller?.id!==seller)
        throw new Error('Güncel kuruluş-mağaza bağlamı doğrulanamadı');
      el('actor-result').textContent=JSON.stringify(result,null,2);
      status('Satıcı erişimi doğrulandı');
    }catch(error){
      if(request!==organizationRequest||currentOrg!==org||document.hidden)return;
      el('actor-result').textContent='';
      status(error.message);
    }
  };
  if(el('customer'))el('customer').onclick=async()=>{try{const result=await api('contexts?type=customer');el('actor-result').textContent=JSON.stringify(result,null,2);status('Müşteri bağlamı doğrulandı')}catch(e){el('actor-result').textContent='';status(e.message)}};
  if(el('mfa-recovery'))el('mfa-recovery').onclick=async()=>{
    if(!confirm('Yeni kodlar önceki kurtarma kodlarını geçersiz kılar. Devam edilsin mi?'))return;
    const button=el('mfa-recovery');button.disabled=true;clearMfaCodes();
    try{const data=await api('mfa/manage',{method:'POST',body:JSON.stringify({action:'recovery_codes'})});recoveryCodes=data.recovery_codes;el('mfa-codes').hidden=false;status('Kurtarma kodları oluşturuldu; yalnız bu ekranda gösterilebilir.');}
    catch(error){status(error.message);if(!error.uncertain)button.disabled=false}
  };
  if(el('mfa-codes-reveal'))el('mfa-codes-reveal').onclick=()=>{el('mfa-codes-value').textContent=recoveryCodes.join('\\n');el('mfa-codes-value').hidden=false};
  if(el('mfa-codes-clear'))el('mfa-codes-clear').onclick=()=>clearMfaCodes();
  if(el('mfa-disable'))el('mfa-disable').onsubmit=async event=>{
    event.preventDefault();if(!confirm('Native faktör kaldırılacak ve tüm oturumlar kapanacak. Devam edilsin mi?'))return;
    const button=event.target.querySelector('button');button.disabled=true;
    try{await api('mfa/manage',{method:'POST',body:JSON.stringify({action:'disable',...Object.fromEntries(new FormData(event.target))})});event.target.reset();clearMfaCodes();await load();status('Native faktör kaldırıldı; yeniden giriş yapın.');}
    catch(error){event.target.reset();status(error.message);if(!error.uncertain)button.disabled=false}
  };
  async function logout(all){
    let error=null;
    try{await api('session'+(all?'?all=true':''),{method:'DELETE'})}
    catch(e){error=e}
    finally{
      // Conceal the outgoing actor's private data even if logout is uncertain.
      concealPrivateView();
    }
    if(error){status('Çıkış doğrulanamadı. Sunucu oturumu hâlâ açık olabilir.');return}
    if(location.pathname!=='/personal'){
      location.assign('/personal');return;
    }
    history.replaceState(null,'','/personal');
    await load()
  }
  // Existing server-side single-session revocation is the lock authority.
  // api() checks viewEpoch, so this call must remain independent: the private
  // workspace is concealed before any response or old request can repaint it.
  async function idleLockSession(){
    const returnTo=currentReturnPath();
    const requestCsrf=csrf;
    clearIdleTimer();
    concealPrivateView();
    // DA-FOUNDATION-COMPLETE-02 §2.2: never paint the in-page
    // email+password login form while the lock PUT is in flight; a
    // confirmed lock navigates straight to the canonical lock screen.
    let locked=false;
    try{
      const response=await fetch('/personal/lock',{
        method:'PUT',credentials:'same-origin',
        headers:{'Content-Type':'application/json','x-csrf-token':requestCsrf}
      });
      if(response.ok){const result=await response.json();locked=result&&result.success===true}
      else{
        const lr=await fetch('/personal/lock',{credentials:'same-origin'});
        if(lr.ok){const ld=await lr.json();if(ld&&ld.locked===true)locked=true;}
      }
    }catch{}
    status(locked
      ?'Oturum bekleme süresi nedeniyle kilitlendi. Kilit ekranına yönlendiriliyorsunuz…'
      :'Kilitleme doğrulanamadı. Yeniden giriş yapın.');
    if(locked&&typeof location.assign==='function'){
      location.assign('/lock-screen?return_to='+encodeURIComponent(returnTo));
    }else if(!locked){
      el('login').reset();void showLoginAfterLockCheck();
    }
  }
  async function lockCurrentSession(){
    const button=el('session-lock');
    if(button.hidden||button.disabled)return;
    const requestCsrf=csrf;
    const returnTo=currentReturnPath();
    clearIdleTimer();
    button.disabled=true;
    concealPrivateView();
    // DA-FOUNDATION-COMPLETE-02 §2.2: manual lock must land on the single
    // canonical lock screen (password-only, no username), exactly like
    // the idle-lock path — never on the in-page email+password login form.
    let locked=false;
    try{
      const response=await fetch('/personal/session?action=lock',{
        method:'DELETE',credentials:'same-origin',
        headers:{'Content-Type':'application/json','x-csrf-token':requestCsrf}
      });
      if(response.ok){const result=await response.json();locked=result&&result.success===true}
    }catch{
      // An uncertain revoke must never be reported as a completed lock.
    }
    status(locked
      ?'Oturum kilitlendi. Kilit ekranına yönlendiriliyorsunuz…'
      :'Kilitleme doğrulanamadı. Sunucu oturumu hâlâ açık olabilir; yeniden giriş yapıp oturumu sonlandırın.');
    if(locked&&typeof location.assign==='function'){
      location.assign('/lock-screen?return_to='+encodeURIComponent(returnTo));
    }else if(!locked){
      el('login').reset();void showLoginAfterLockCheck();
    }
  }
  
  let smtpSettings=null;
`;

