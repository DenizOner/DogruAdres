// Şirket çalışma alanı istemci betiği: insan kaynakları (İK).
// Sunucu yanıtları yetki kapılı olduğundan hassas alanlar (ücret/belge)
// yalnız API bunları döndürürse görünür; istemci gizlemek güvenlik değildir.
// This browser-interpreted workspace script is validated by the required B22 Chrome acceptance suite.
/* istanbul ignore next */
export const scriptHr: string = `  let hrSelectedEmployee=null;
  let hrLoadedFor=null;
  let hrListCursorStack=[];
  let hrListNextCursor=null;
  let hrListCurrentCursor=null;
  let hrListSearch='';
  let hrContactsCache=[];
  let hrContactsFor=null;
  async function hrApi(path,opts){ return api(path,opts); }
  function hrOrg(){ try{ return (typeof currentOrg!=='undefined'&&currentOrg)?currentOrg:null; }catch(e){ return null; } }
  function hrEmployeeLabel(e){
    const parts=[];
    parts.push(e.display_name||e.employee_number);
    if(e.company_alias)parts.push('('+e.company_alias+')');
    parts.push('No: '+e.employee_number);
    const roleLine=[e.department_name,e.title_name].filter(Boolean).join(' / ');
    if(roleLine)parts.push(roleLine);
    if(e.email)parts.push(e.email);
    if(e.phone)parts.push(e.phone);
    parts.push(e.has_account_link?'hesabı bağlı':'hesapsız çalışan');
    parts.push(e.status==='left'?'ayrıldı':'aktif');
    return parts.join(' — ');
  }
  function hrUpdatePager(){
    const prev=el('hr-prev'); const next=el('hr-next');
    if(prev)prev.disabled=hrListCursorStack.length===0;
    if(next)next.disabled=!hrListNextCursor;
  }
  async function loadHr(org,cursor){
    const panel=el('hr-panel'); if(!panel||!org)return;
    panel.hidden=false;
    const list=el('hr-employees'); list.replaceChildren(); list.ariaBusy='true';
    el('hr-status').textContent='Çalışanlar yükleniyor…';
    try{
      let path='/organization/hr?organization='+encodeURIComponent(org)+'&limit=30';
      if(cursor)path+='&cursor='+encodeURIComponent(cursor);
      if(hrListSearch)path+='&search='+encodeURIComponent(hrListSearch);
      const data=await hrApi(path);
      if(hrOrg()!==org)return;
      list.replaceChildren();
      if(!data||!Array.isArray(data.employees))throw new Error('Invalid HR response');
      for(const e of data.employees){
        const row=document.createElement('div');
        row.style.cssText='display:flex;gap:.5rem;flex-wrap:wrap;align-items:center;padding:.5rem 0;border-bottom:1px solid var(--da-line-light)';
        const label=document.createElement('span');
        label.textContent=hrEmployeeLabel(e);
        label.style.flex='1 1 14rem';
        const btn=document.createElement('button');btn.type='button';btn.textContent='Detayı aç';
        btn.onclick=()=>loadHrDetail(org,e.id);
        row.append(label,btn); list.append(row);
      }
      hrListNextCursor=data.next_cursor||null;
      hrListCurrentCursor=cursor||null;
      hrUpdatePager();
      el('hr-status').textContent=data.employees.length?'Çalışan listesi güncellendi.':'Kayıtlı çalışan bulunmuyor.';
    }catch(err){
      list.replaceChildren();
      el('hr-status').textContent=[401,403,404].includes(err.httpStatus)?'İK listesini görüntüleme izniniz yok.':'Çalışan listesi yüklenemedi. Yeniden deneyin.';
    }finally{ list.ariaBusy='false'; }
  }
  function hrResetList(org){ hrListCursorStack=[]; hrListNextCursor=null; return loadHr(org,null); }
  function hrRenderContactOptions(){
    const sel=el('hr-contact-id'); if(!sel)return;
    const q=((el('hr-contact-filter')||{}).value||'').trim().toLocaleLowerCase('tr');
    const current=sel.value;
    sel.replaceChildren();
    const ph=document.createElement('option');ph.value='';ph.textContent='Rehber kişisi seçin';sel.append(ph);
    for(const c of hrContactsCache){
      const label=[c.display_name,c.company_alias?'('+c.company_alias+')':'',c.business_email||'',c.business_phone||''].filter(Boolean).join(' · ');
      if(q&&label.toLocaleLowerCase('tr').indexOf(q)<0&&c.id.indexOf(q)<0)continue;
      const o=document.createElement('option');o.value=c.id;o.textContent=label;sel.append(o);
    }
    if(current&&[...sel.options].some(o=>o.value===current))sel.value=current;
  }
  async function loadHrContacts(org){
    if(!org||hrContactsFor===org)return;
    hrContactsFor=org;
    hrContactsCache=[];
    try{
      let cursor=null;
      for(let page=0;page<5;page++){
        let path='/organization/contacts?organization_id='+encodeURIComponent(org)+'&status=active&limit=100';
        if(cursor)path+='&cursor='+encodeURIComponent(cursor);
        const data=await hrApi(path);
        const rows=Array.isArray(data&&data.contacts)?data.contacts:[];
        for(const c of rows)if(c&&c.id)hrContactsCache.push(c);
        cursor=data&&data.page&&data.page.next_cursor?data.page.next_cursor:null;
        if(!cursor||!rows.length)break;
      }
    }catch(err){ hrContactsCache=[]; }
    if(hrOrg()!==org)return;
    hrRenderContactOptions();
  }
  let hrLookupsCache={departments:[],titles:[],leaveTypes:[]};
  let hrLookupsFor=null;
  let hrSelfTypesCache=[];
  function hrLeaveTypeLabel(t){ const isHours=t.unit==='hours'||t.unit==='hour'; return t.name+' ('+(isHours?'saat':'gün')+(isHours?'':', 1 gün='+(t.minutes_per_day||'?')+' dk')+(t.paid===false?', ücretsiz':'')+')'; }
  function hrFillNamedSelect(selectId,items,placeholder,activeOnly){
    const sel=el(selectId); if(!sel)return;
    const cur=sel.value; sel.replaceChildren();
    const ph=document.createElement('option');ph.value='';ph.textContent=placeholder;sel.append(ph);
    for(const it of items){
      if(activeOnly&&it.status&&it.status!=='active')continue;
      const o=document.createElement('option');o.value=it.id;o.textContent=it.name;sel.append(o);
    }
    if(cur&&[...sel.options].some(o=>o.value===cur))sel.value=cur;
  }
  function hrFillArchiveSelect(){
    const kindEl=el('hr-archive-kind'); const kind=kindEl?kindEl.value:'department';
    hrFillNamedSelect('hr-archive-id',kind==='department'?hrLookupsCache.departments:hrLookupsCache.titles,'Öğe seçin',false);
  }
  function hrFillRenameSelect(){
    const kindEl=el('hr-rename-kind'); const kind=kindEl?kindEl.value:'department';
    hrFillNamedSelect('hr-rename-id',kind==='department'?hrLookupsCache.departments:hrLookupsCache.titles,'Öğe seçin',false);
  }
  function hrSyncLeaveQuantity(typeSelectId,halfWrapId,minutesWrapId,hintId,types){
    const sel=el(typeSelectId); const hint=el(hintId);
    const halfWrap=el(halfWrapId); const minWrap=el(minutesWrapId);
    const list=types||hrLookupsCache.leaveTypes;
    const t=list.find(x=>x.id===(sel?sel.value:''))||null;
    const isHours=t&&(t.unit==='hours'||t.unit==='hour');
    if(halfWrap)halfWrap.hidden=!t||isHours;
    if(minWrap)minWrap.hidden=!isHours;
    if(hint)hint.textContent=!t?'':(isHours?('Birim: saat'+(t.paid===false?' (ücretsiz)':'')):('Birim: gün — 1 gün '+(t.minutes_per_day||'?')+' dakika'+(t.paid===false?' (ücretsiz)':'')));
    return t;
  }
  async function loadHrStores(org){
    const sel=el('hr-period-store'); if(!sel||!org)return;
    try{
      const data=await hrApi('/organization/stores?organization='+encodeURIComponent(org));
      if(hrOrg()!==org)return;
      const rows=Array.isArray(data&&data.stores)?data.stores:[];
      sel.replaceChildren();
      const none=document.createElement('option');none.value='';none.textContent='(bağlama)';sel.append(none);
      for(const s of rows){
        if(!s||!s.id)continue;
        const o=document.createElement('option');o.value=s.id;
        o.textContent=s.name||s.handle||s.id;
        sel.append(o);
      }
    }catch(err){ /* optional field: leave placeholder only */ }
  }
  async function loadHrLookups(org,force){
    if(!org)return;
    if(!force&&hrLookupsFor===org){ hrSyncLeaveQuantity('hr-leave-type','hr-leave-half-wrap','hr-leave-minutes-wrap','hr-leave-unit-hint'); return; }
    hrLookupsFor=org;
    try{
      const data=await hrApi('/organization/hr?organization='+encodeURIComponent(org)+'&mode=lookups');
      if(hrOrg()!==org)return;
      hrLookupsCache={
        departments:Array.isArray(data.departments)?data.departments:[],
        titles:Array.isArray(data.titles)?data.titles:[],
        leaveTypes:Array.isArray(data.leaveTypes)?data.leaveTypes:[],
      };
    }catch(err){ hrLookupsCache={departments:[],titles:[],leaveTypes:[]}; }
    const typeSel=el('hr-leave-type');
    if(typeSel){
      typeSel.replaceChildren();
      for(const t of hrLookupsCache.leaveTypes){ const o=document.createElement('option');o.value=t.id;o.textContent=hrLeaveTypeLabel(t);typeSel.append(o); }
    }
    const balSel=el('hr-balance-type');
    if(balSel){
      balSel.replaceChildren();
      for(const t of hrLookupsCache.leaveTypes){ const o=document.createElement('option');o.value=t.id;o.textContent=hrLeaveTypeLabel(t);balSel.append(o); }
    }
    hrFillNamedSelect('hr-period-department',hrLookupsCache.departments,'(seçme)',true);
    hrFillNamedSelect('hr-period-title',hrLookupsCache.titles,'(seçme)',true);
    hrFillArchiveSelect();
    hrFillRenameSelect();
    hrSyncLeaveQuantity('hr-leave-type','hr-leave-half-wrap','hr-leave-minutes-wrap','hr-leave-unit-hint');
    hrSyncBalanceHint();
  }
  function hrSyncBalanceHint(){
    const sel=el('hr-balance-type'); const hint=el('hr-balance-unit-hint'); const lab=el('hr-balance-amount-label');
    const t=hrLookupsCache.leaveTypes.find(x=>x.id===(sel?sel.value:''))||null;
    const isHours=t&&(t.unit==='hours'||t.unit==='hour');
    if(lab)lab.firstChild.textContent=isHours?'Miktar (saat) ':'Miktar (gün) ';
    if(hint)hint.textContent=!t?'':(isHours?'1 birim = 60 dakika':('1 birim = '+(t.minutes_per_day||'?')+' dakika'));
  }
  function hrReadUpload(inputId){
    return new Promise((resolve,reject)=>{
      const input=el(inputId);
      const file=input&&input.files&&input.files.length?input.files[0]:null;
      if(!file){ reject(new Error('dosya seçilmedi')); return; }
      if(file.size>10*1024*1024){ reject(new Error('dosya 10 MB sınırını aşıyor')); return; }
      const reader=new FileReader();
      reader.onload=()=>{
        const text=String(reader.result||'');
        const comma=text.indexOf(',');
        resolve({filename:file.name,file_base64:comma>=0?text.slice(comma+1):text});
      };
      reader.onerror=()=>reject(new Error('dosya okunamadı'));
      reader.readAsDataURL(file);
    });
  }
  async function hrViewDocument(org,documentId,versionNumber,title){
    try{
      const data=await hrApi('/organization/hr?organization='+encodeURIComponent(org)+'&mode=document&document_id='+encodeURIComponent(documentId)+(versionNumber?'&version='+encodeURIComponent(versionNumber):''));
      if(!data||!data.content_base64)throw new Error('içerik yok');
      const bin=atob(data.content_base64);
      const bytes=new Uint8Array(bin.length);
      for(let i=0;i<bin.length;i++)bytes[i]=bin.charCodeAt(i);
      const blob=new Blob([bytes],{type:data.mime_type||'application/octet-stream'});
      const url=URL.createObjectURL(blob);
      const a=document.createElement('a');
      a.href=url; a.download=title||('belge-'+documentId);
      document.body.append(a); a.click(); a.remove();
      setTimeout(()=>URL.revokeObjectURL(url),5000);
      el('hr-detail-status').textContent='Belge indiriliyor.';
    }catch(err){ el('hr-detail-status').textContent='Belge görüntülenemedi. Yetkinizi kontrol edin.'; }
  }
  async function loadHrDetail(org,employeeId){
    hrSelectedEmployee=employeeId;
    const box=el('hr-detail'); const body=el('hr-detail-body');
    box.hidden=false; body.textContent='Detay yükleniyor…';
    try{
      const detail=await hrApi('/organization/hr?organization='+encodeURIComponent(org)+'&mode=detail&employee_id='+encodeURIComponent(employeeId));
      const leave=await hrApi('/organization/hr?organization='+encodeURIComponent(org)+'&mode=leave&employee_id='+encodeURIComponent(employeeId)).catch(()=>null);
      if(hrOrg()!==org)return;
      body.replaceChildren();
      const lines=[];
      lines.push('Çalışan numarası: '+detail.employee_number);
      lines.push('Durum: '+(detail.status==='left'?'Ayrıldı':'Aktif'));
      lines.push('Dönemler: '+(detail.periods||[]).map(p=>(p.start_date||'')+' → '+(p.end_date||'sürüyor')+((p.department_name||p.title_name||p.work_type)?' ('+[p.department_name,p.title_name,p.work_type].filter(Boolean).join(' / ')+')':'')+(p.store_id?' [mağaza bağlı]':'')).join('; ')||'yok');
      if(Array.isArray(detail.compensation)){
        const basisLabels={hourly:'saatlik',daily:'günlük',weekly:'haftalık',monthly:'aylık'};
        if(detail.compensation.length){
          for(const c of detail.compensation){
            const amount=(Number(c.amount_minor||0)/100).toLocaleString('tr-TR',{minimumFractionDigits:2,maximumFractionDigits:2});
            lines.push('Ücret: '+(c.kind==='gross'?'Brüt':'Net')+' — '+(basisLabels[c.basis]||'baz belirtilmemiş')+' — '+amount+' '+c.currency+' — '+(String(c.effective_from||'').slice(0,10))+' → '+(c.effective_to?String(c.effective_to).slice(0,10):'sürüyor'));
          }
        }else lines.push('Ücret kayıtları: yok');
      }
      if(Array.isArray(detail.documents))lines.push('Belgeler: '+detail.documents.length+' belge');
      const periodSel=el('hr-doc-period');
      if(periodSel){
        periodSel.replaceChildren();
        const none=document.createElement('option');none.value='';none.textContent='(bağlama)';periodSel.append(none);
        for(const p of (detail.periods||[])){
          if(!p.id)continue;
          const o=document.createElement('option');o.value=p.id;
          o.textContent=(p.start_date||'')+' → '+(p.end_date||'sürüyor');
          periodSel.append(o);
        }
      }
      if(leave)lines.push('İzin bakiyeleri: '+(leave.balances||[]).map(b=>{ const t=hrLookupsCache.leaveTypes.find(x=>x.id===b.leave_type_id); const unit=b.unit||(t?t.unit:null); const mpd=b.minutes_per_day||(t?t.minutes_per_day:null); const isHours=unit==='hours'||unit==='hour'; const conv=isHours?(b.balance_minutes/60+' saat ('+b.balance_minutes+' dk)'):((mpd?(b.balance_minutes/mpd):b.balance_minutes)+' gün ('+b.balance_minutes+' dk)'); return b.leave_type_name+': '+conv; }).join(', ')||'kayıt yok');
      for(const line of lines){ const p=document.createElement('p');p.style.margin='.25rem 0';p.textContent=line;body.append(p); }
      if(Array.isArray(detail.documents)){
        const todayStr=new Date().toISOString().slice(0,10);
        const soonStr=new Date(Date.now()+30*86400000).toISOString().slice(0,10);
        for(const d of detail.documents){
          const head=document.createElement('p');head.style.cssText='margin:.5rem 0 .15rem;font-weight:700';
          let validity='';
          if(d.valid_to){
            const vt=String(d.valid_to).slice(0,10);
            validity=' — geçerlilik bitişi: '+vt+(vt<todayStr?' (Süresi doldu)':(vt<=soonStr?' (Dolmak üzere)':''));
          }
          head.textContent='Belge: '+d.title+' ('+d.category+') — '+(d.status==='archived'?'arşivde':'aktif')+validity;
          body.append(head);
          for(const v of (d.versions||[])){
            const row=document.createElement('div');row.style.cssText='display:flex;gap:.5rem;flex-wrap:wrap;align-items:center;margin:.1rem 0 .1rem 1rem';
            const lab=document.createElement('span');
            lab.textContent='Versiyon '+v.version_number+' — '+(v.content_type||'tür bilinmiyor')+(v.size_bytes?' — '+v.size_bytes+' bayt':'')+(v.scanned?' — tarandı':' — taranmadı (görüntülenemez)');
            lab.style.flex='1 1 14rem';
            const view=document.createElement('button');view.type='button';view.textContent='Görüntüle';
            view.disabled=!v.scanned;
            view.addEventListener('click',()=>hrViewDocument(org,d.id,v.version_number,d.title));
            row.append(lab,view);body.append(row);
          }
        }
      }
      if(leave&&(leave.requests||[]).length){
        for(const r of leave.requests.filter(x=>x.status==='pending'||x.status==='approved')){
          const row=document.createElement('div');row.style.cssText='display:flex;gap:.5rem;flex-wrap:wrap;align-items:center';
          const s=document.createElement('span');s.textContent=(r.status==='pending'?'Bekleyen izin talebi: ':'Onaylı izin talebi: ')+r.id;s.style.flex='1 1 12rem';
          const cancel=document.createElement('button');cancel.type='button';cancel.textContent='İptal et';
          cancel.onclick=async()=>{ try{ await hrApi('/organization/hr',{method:'POST',body:JSON.stringify({action:'cancel_leave',organization_id:org,request_id:r.id})}); el('hr-detail-status').textContent='İzin talebi iptal edildi.'; if(hrSelectedEmployee)loadHrDetail(org,hrSelectedEmployee); }catch(err){ el('hr-detail-status').textContent='İzin talebi iptal edilemedi.'; } };
          row.append(s);
          if(r.status==='pending'){
            const ok=document.createElement('button');ok.type='button';ok.textContent='Onayla';
            const no=document.createElement('button');no.type='button';no.textContent='Reddet';
            ok.onclick=()=>decideHrLeave(org,r.id,'approve');
            no.onclick=()=>decideHrLeave(org,r.id,'reject');
            row.append(ok,no);
          }
          row.append(cancel); body.append(row);
        }
      }
      loadHrLookups(org);
    }catch(err){
      body.textContent=[401,403,404].includes(err.httpStatus)?'Çalışan detayını görüntüleme izniniz yok.':'Detay yüklenemedi. Yeniden deneyin.';
    }
  }
  async function decideHrLeave(org,requestId,decision){
    try{
      await hrApi('/organization/hr',{method:'POST',body:JSON.stringify({action:'decide_leave',organization_id:org,request_id:requestId,decision})});
      el('hr-detail-status').textContent='İzin kararı kaydedildi.';
      if(hrSelectedEmployee)loadHrDetail(org,hrSelectedEmployee);
    }catch(err){ el('hr-detail-status').textContent='Karar kaydedilemedi.'; }
  }
  const hrGroupActionLabels={'hr.employees.read':'Çalışanları görme','hr.employees.create':'Çalışan oluşturma','hr.employees.update':'Çalışan güncelleme','hr.periods.manage':'İstihdam dönemleri','hr.departments.manage':'Departmanlar','hr.titles.manage':'Unvanlar','hr.compensation.read':'Ücret kayıtlarını görme','hr.compensation.manage':'Ücret kayıtlarını yönetme','hr.leave.read':'İzinleri görme','hr.leave.create':'İzin talebi','hr.leave.decide':'İzin onaylama','hr.leave.balance':'İzin bakiyesi','hr.documents.read':'Belgeleri görme','hr.documents.manage':'Belgeleri yönetme','hr.config.manage':'İK yapılandırması','hr.audit.read':'İK denetim kayıtları','job.listings.manage':'İlan oluşturma ve düzenleme','job.applications.read':'İlan başvurularını görüntüleme','job.applications.manage':'Başvuru durumunu yönetme'};
  let hrGroupsCache=[];
  let hrGroupMembersCache=[];
  let hrGroupMembersFor=null;
  function hrGroupActionLabel(a){ return hrGroupActionLabels[a]||a; }
  function hrMemberLabel(m){
    const name=m.display_name||m.person_name||m.name||'';
    const parts=[name||m.membership_id];
    if(m.company_alias)parts.push('('+m.company_alias+')');
    if(m.role==='owner')parts.push('Owner');
    if(m.status&&m.status!=='active')parts.push('('+m.status+')');
    return parts.join(' ');
  }
  function hrUpdateGroupPreviews(){
    const createPrev=el('hr-group-create-preview');
    if(createPrev){ const sel=hrCheckedActions('hr-group-create-actions').map(hrGroupActionLabel); createPrev.textContent=sel.length?('Oluşturulacak şirket yetkileri: '+sel.join(', ')):'Seçili yetki yok — grup yetkisiz oluşturulacak.'; }
    const editPrev=el('hr-group-edit-preview');
    if(editPrev){ const sel=hrCheckedActions('hr-group-edit-actions').map(hrGroupActionLabel); editPrev.textContent=sel.length?('Kaydedilecek şirket yetkileri: '+sel.join(', ')):'Kaydedilecek ek yetki yok — gruptaki seçili modül yetkileri kaldırılacak.'; }
  }
  function hrRenderGroupActions(containerId,selected){
    const host=el(containerId); if(!host)return; host.replaceChildren();
    for(const key of Object.keys(hrGroupActionLabels)){
      const lab=document.createElement('label'); lab.style.cssText='display:inline-flex;gap:.25rem;align-items:center;font-size:.8125rem';
      const cb=document.createElement('input'); cb.type='checkbox'; cb.value=key; cb.checked=selected.includes(key);
      cb.addEventListener('change',()=>hrUpdateGroupPreviews());
      const span=document.createElement('span'); span.textContent=hrGroupActionLabel(key);
      lab.append(cb,span); host.append(lab);
    }
    hrUpdateGroupPreviews();
  }
  function hrCheckedActions(containerId){
    const host=el(containerId); if(!host)return [];
    return [...host.querySelectorAll('input[type=checkbox]')].filter(c=>c.checked).map(c=>c.value);
  }
  function hrFillMemberSelect(selectId,placeholder){
    const sel=el(selectId); if(!sel)return; const cur=sel.value; sel.replaceChildren();
    const ph=document.createElement('option'); ph.value=''; ph.textContent=placeholder; sel.append(ph);
    for(const m of hrGroupMembersCache){ const o=document.createElement('option'); o.value=m.membership_id; o.textContent=hrMemberLabel(m); sel.append(o); }
    if(cur&&[...sel.options].some(o=>o.value===cur))sel.value=cur;
  }
  function hrFillGroupSelect(selectId){
    const sel=el(selectId); if(!sel)return; const cur=sel.value; sel.replaceChildren();
    const ph=document.createElement('option'); ph.value=''; ph.textContent='Grup seçin'; sel.append(ph);
    for(const g of hrGroupsCache){
      const o=document.createElement('option'); o.value=g.id;
      o.textContent=g.name+(g.is_system_owner_group?' (korunan Owner grubu)':'');
      if(g.is_system_owner_group)o.disabled=true;
      sel.append(o);
    }
    if(cur&&[...sel.options].some(o=>o.value===cur&&!o.disabled))sel.value=cur;
  }
  function hrMemberNameById(mid){
    const m=hrGroupMembersCache.find(x=>x.membership_id===mid);
    return m?hrMemberLabel(m):mid;
  }
  async function loadHrGroupMembers(org){
    if(!org||hrGroupMembersFor===org)return;
    hrGroupMembersFor=org; hrGroupMembersCache=[];
    try{
      let cursor=null;
      for(let page=0;page<3;page++){
        let path='/organization/memberships?organization='+encodeURIComponent(org)+'&mode=employees&limit=100';
        if(cursor)path+='&cursor='+encodeURIComponent(cursor);
        const data=await hrApi(path);
        const rows=Array.isArray(data&&data.employees)?data.employees:[];
        for(const r of rows)if(r&&r.membership_id)hrGroupMembersCache.push(r);
        cursor=data&&data.next_cursor?data.next_cursor:null;
        if(!cursor||!rows.length)break;
      }
    }catch(err){ hrGroupMembersCache=[]; }
    if(hrOrg()!==org){ hrGroupMembersCache=[]; hrGroupMembersFor=null; return; }
    hrFillMemberSelect('hr-group-member-person','Üye seçin');
    hrFillMemberSelect('hr-personal-member','Üye seçin');
    hrFillMemberSelect('hr-effective-member','Üye seçin');
  }
  async function loadHrGroups(org){
    const host=el('hr-groups-list'); if(!host)return;
    try{
      const data=await hrApi('/organization/permission-groups?organization='+encodeURIComponent(org));
      if(hrOrg()!==org)return;
      hrGroupsCache=Array.isArray(data.groups)?data.groups:[];
      host.replaceChildren();
      for(const g of hrGroupsCache){
        const row=document.createElement('div');
        row.style.cssText='display:flex;gap:.5rem;flex-wrap:wrap;align-items:center;padding:.35rem 0;border-bottom:1px solid var(--da-line-light)';
        const label=document.createElement('span');
        const hrActions=(g.actions||[]).filter(a=>String(a).startsWith('hr.')||String(a).startsWith('job.'));
        const members=(g.member_membership_ids||[]).map(hrMemberNameById);
        label.textContent=g.name+' — '+(g.is_system_owner_group?'korunan Owner grubu':'normal grup')+' — yetkiler: '+(hrActions.map(hrGroupActionLabel).join(', ')||'şirket modül yetkisi yok')+' — üyeler: '+(members.join(', ')||'yok');
        label.style.flex='1 1 16rem'; label.style.fontSize='.875rem';
        row.append(label);
        if(!g.is_system_owner_group){
          const editBtn=document.createElement('button'); editBtn.type='button'; editBtn.textContent='Düzenle';
          editBtn.addEventListener('click',()=>{
            const sel=el('hr-group-edit-select'); if(sel)sel.value=g.id;
            const nm=el('hr-group-edit-name'); if(nm)nm.value=g.name;
            hrRenderGroupActions('hr-group-edit-actions',hrActions);
            if(nm)nm.focus();
          });
          const delBtn=document.createElement('button'); delBtn.type='button'; delBtn.textContent='Sil';
          delBtn.addEventListener('click',async()=>{
            if(!window.confirm('“'+g.name+'” grubu silinecek. Üyeler bu gruptaki yetkilerini kaybedecek. Emin misiniz?'))return;
            try{
              await hrApi('/organization/permission-groups',{method:'POST',body:JSON.stringify({action:'delete_group',organization_id:org,group_id:g.id,expected_version:g.version})});
              el('hr-groups-status').textContent='Grup silindi.';
              loadHrGroups(org);
            }catch(err){ el('hr-groups-status').textContent='Grup silinemedi. Liste yenilendi.'; loadHrGroups(org); }
          });
          row.append(editBtn,delBtn);
        }
        host.append(row);
      }
      if(!hrGroupsCache.length)host.textContent='Grup bulunmuyor.';
      hrFillGroupSelect('hr-group-edit-select');
      hrFillGroupSelect('hr-group-member-group');
      // Re-sync the edit form from the fresh cache so a stale tab can never
      // resubmit outdated name/actions under a fresh optimistic version.
      const editSel=el('hr-group-edit-select');
      const editName=el('hr-group-edit-name');
      const editCurrent=hrGroupsCache.find(x=>x.id===(editSel?editSel.value:''));
      if(editCurrent){
        if(editName)editName.value=editCurrent.name;
        hrRenderGroupActions('hr-group-edit-actions',(editCurrent.actions||[]).filter(a=>String(a).startsWith('hr.')||String(a).startsWith('job.')));
      }else{
        if(editName)editName.value='';
        hrRenderGroupActions('hr-group-edit-actions',[]);
      }
      const fieldset=el('hr-groups-fieldset'); if(fieldset)fieldset.disabled=false;
    }catch(err){
      hrGroupsCache=[];
      host.textContent='Yetki grupları yalnız Owner tarafından görüntülenebilir.';
      const fieldset=el('hr-groups-fieldset'); if(fieldset)fieldset.disabled=true;
    }
    hrRenderGroupActions('hr-group-create-actions',[]);
  }
  async function loadHrEffective(org,membershipId){
    const host=el('hr-effective-results'); if(!host)return;
    host.replaceChildren();
    if(!membershipId){ host.textContent='Önce bir üye seçin.'; return; }
    try{
      const data=await hrApi('/organization/permission-groups?organization='+encodeURIComponent(org)+'&membership_id='+encodeURIComponent(membershipId));
      if(hrOrg()!==org)return;
      const eff=data.effective||{};
      const head=document.createElement('p'); head.style.cssText='margin:.25rem 0;font-weight:700';
      head.textContent='Etkin yetkiler — '+hrMemberNameById(eff.membership_id||membershipId)+' — kapsam: '+(eff.scope==='organization'?'Şirket':'')+' — durum: '+(eff.status||'')+(eff.protected_owner?' — korunan Owner':'');
      host.append(head);
      for(const p of (eff.permissions||[])){
        const line=document.createElement('p'); line.style.cssText='margin:.15rem 0;font-size:.8125rem';
        let sourceText='Kaynak yok';
        if(p.source==='owner')sourceText='Owner koruması';
        else if(p.source==='personal-deny')sourceText='Kişisel engel';
        else if(p.source==='personal-allow')sourceText='Kişisel izin';
        else if(p.source==='group')sourceText='Grup: '+((p.via_groups||[]).map(g=>g.name).join(', '));
        else if(p.source==='inactive-membership')sourceText='Üyelik aktif değil';
        line.textContent=hrGroupActionLabel(p.action)+' — '+(p.allowed?'İzinli':'Yetkisiz')+' — '+sourceText+(p.personal_mode?' — kişisel: '+p.personal_mode:'');
        host.append(line);
      }
      if(!(eff.permissions||[]).length)host.textContent='Etkin yetki kaydı bulunamadı.';
    }catch(err){ host.textContent='Etkin yetkiler görüntülenemedi. Yalnız Owner işlem yapabilir.'; }
  }
  async function loadHrSelf(org){
    const panel=el('hr-self-panel'); if(!panel||!org)return;
    try{
      const data=await hrApi('/organization/hr?organization='+encodeURIComponent(org)+'&mode=self');
      if(hrOrg()!==org)return;
      panel.hidden=false;
      const body=el('hr-self-body'); body.replaceChildren();
      const e=data.employee||{};
      hrSelfTypesCache=Array.isArray((data.leave||{}).types)?data.leave.types:[];
      const lines=['Çalışan numarası: '+e.employee_number,'Durum: '+(e.status==='left'?'Ayrıldı':'Aktif')];
      lines.push('Dönemlerim: '+((e.periods||[]).map(p=>(p.start_date||'')+' → '+(p.end_date||'sürüyor')+((p.department_name||p.title_name||p.work_type)?' ('+[p.department_name,p.title_name,p.work_type].filter(Boolean).join(' / ')+')':'')).join('; ')||'yok'));
      lines.push('İzin bakiyelerim: '+(((data.leave||{}).balances||[]).map(b=>{
        const isHours=b.unit==='hour';
        const conv=isHours?(b.balance_minutes/60+' saat ('+b.balance_minutes+' dk)'):((b.minutes_per_day?(b.balance_minutes/b.minutes_per_day):b.balance_minutes)+' gün ('+b.balance_minutes+' dk)');
        return b.leave_type_name+': '+conv;
      }).join(', '))||'kayıt yok');
      for(const line of lines){ const p=document.createElement('p');p.style.margin='.25rem 0';p.textContent=line;body.append(p); }
      const statusLabels={pending:'Bekliyor',approved:'Onaylandı',rejected:'Reddedildi',cancelled:'İptal edildi'};
      const typeNameById={}; for(const t of hrSelfTypesCache)typeNameById[t.id]=t.name;
      for(const r of ((data.leave||{}).requests||[])){
        const p=document.createElement('p');p.style.cssText='margin:.25rem 0;font-size:.8125rem';
        let text=(typeNameById[r.leave_type_id]||'İzin')+' — '+String(r.starts_at||'').slice(0,10)+' → '+String(r.ends_at||'').slice(0,10)+' — '+(statusLabels[r.status]||r.status)+' — '+r.quantity_minutes+' dk';
        if(r.reason)text+=' — gerekçe: '+r.reason;
        if(r.decision_reason)text+=' — karar gerekçesi: '+r.decision_reason;
        p.textContent=text; body.append(p);
      }
      const typeSel=el('hr-self-leave-type');
      if(typeSel){
        typeSel.replaceChildren();
        for(const t of hrSelfTypesCache){ const o=document.createElement('option');o.value=t.id;o.textContent=hrLeaveTypeLabel(t);typeSel.append(o); }
      }
      hrSyncLeaveQuantity('hr-self-leave-type','hr-self-leave-half-wrap','hr-self-leave-minutes-wrap','hr-self-leave-unit-hint',hrSelfTypesCache);
    }catch(err){
      // #657: a failed/denied self load must never leave the previous
      // organization's personal data (or another employee's) on screen.
      const body=el('hr-self-body'); if(body)body.replaceChildren();
      hrSelfTypesCache=[];
      const typeSel=el('hr-self-leave-type'); if(typeSel)typeSel.replaceChildren();
      const panel=el('hr-self-panel'); if(panel)panel.hidden=true;
    }
  }
  function hrClearSensitivePanels(){
    // #657: switching organization (or losing access) drops every
    // employee-scoped rendering immediately — amounts and documents from
    // the previous context must not linger until the next fetch settles.
    // Loaders additionally discard completions whose captured org no
    // longer matches the workspace org (generation guard below).
    hrSelectedEmployee=null;
    const detailBody=el('hr-detail-body'); if(detailBody)detailBody.replaceChildren();
    const detailStatus=el('hr-detail-status'); if(detailStatus)detailStatus.textContent='';
    const selfBody=el('hr-self-body'); if(selfBody)selfBody.replaceChildren();
    hrSelfTypesCache=[];
    const typeSel=el('hr-self-leave-type'); if(typeSel)typeSel.replaceChildren();
    const docPeriod=el('hr-doc-period'); if(docPeriod)docPeriod.replaceChildren();
    const groupsList=el('hr-groups-list'); if(groupsList)groupsList.replaceChildren();
    const effResults=el('hr-effective-results'); if(effResults)effResults.replaceChildren();
    hrGroupsCache=[];
    hrGroupMembersCache=[]; hrGroupMembersFor=null;
    hrLookupsCache={departments:[],titles:[],leaveTypes:[]}; hrLookupsFor=null;
    for(const sid of ['hr-group-edit-select','hr-group-member-group','hr-group-member-person','hr-personal-member','hr-effective-member','hr-period-department','hr-period-title','hr-period-store','hr-leave-type','hr-balance-type','hr-archive-id','hr-rename-id']){
      const s=el(sid); if(s)s.replaceChildren();
    }
  }
  function hrClearAll(){
    hrSelectedEmployee=null;
    hrLoadedFor=null;
    hrListCursorStack=[]; hrListNextCursor=null; hrListCurrentCursor=null; hrListSearch='';
    hrContactsCache=[]; hrContactsFor=null;
    hrLookupsCache={departments:[],titles:[],leaveTypes:[]}; hrLookupsFor=null;
    hrSelfTypesCache=[];
    const panels=['hr-panel','hr-self-panel','hr-groups-panel','hr-effective-panel','hr-detail-panel','hr-lookups-panel','hr-stores-panel'];
    for(const id of panels){const p=el(id); if(p)p.hidden=true; }
    const lists=['hr-employees','hr-self-body','hr-groups-body','hr-effective-body','hr-detail-body','hr-lookups-body','hr-stores-body'];
    for(const id of lists){const l=el(id); if(l)l.replaceChildren(); }
    const status=el('hr-status'); if(status)status.textContent='';
    const contactSel=el('hr-contact-id'); if(contactSel)contactSel.replaceChildren();
    const contactFilter=el('hr-contact-filter'); if(contactFilter)contactFilter.value='';
    const searchInput=el('hr-search'); if(searchInput)searchInput.value='';
  }
  function initHr(){
    const org=hrOrg();
    if(!org){ hrClearAll(); return; }
    if(document.getElementById('hr-panel')&&hrLoadedFor!==org){ hrLoadedFor=org; hrClearSensitivePanels(); hrResetList(org); loadHrContacts(org); loadHrGroupMembers(org); loadHrGroups(org); loadHrLookups(org); loadHrStores(org); }
  }
  if(typeof document!=='undefined'&&typeof document.addEventListener==='function')document.addEventListener('DOMContentLoaded',()=>{
    const create=el('hr-create-form');
    if(create)create.addEventListener('submit',async(ev)=>{
      ev.preventDefault(); const org=hrOrg(); if(!org)return;
      try{
        await hrApi('/organization/hr',{method:'POST',body:JSON.stringify({action:'create_employee',organization_id:org,org_contact_id:el('hr-contact-id').value.trim(),employee_number:el('hr-employee-number').value.trim()})});
        el('hr-status').textContent='Çalışan kaydedildi. Giriş hesabı oluşturulmadı.';
        hrResetList(org);
      }catch(err){ el('hr-status').textContent='Çalışan kaydedilemedi. Rehber kişisini ve yetkinizi kontrol edin.'; }
    });
    const refresh=el('hr-refresh');
    if(refresh)refresh.addEventListener('click',()=>{ const org=hrOrg(); if(org){ hrContactsFor=null; loadHrContacts(org); hrGroupMembersFor=null; loadHrGroupMembers(org); hrResetList(org); loadHrGroups(org); } });
    const searchForm=el('hr-search-form');
    if(searchForm)searchForm.addEventListener('submit',async(ev)=>{ ev.preventDefault(); const org=hrOrg(); if(!org)return; hrListSearch=((el('hr-search')||{}).value||'').trim(); hrListCursorStack=[]; loadHr(org,null); });
    const searchClear=el('hr-search-clear');
    if(searchClear)searchClear.addEventListener('click',()=>{ const org=hrOrg(); const inp=el('hr-search'); if(inp)inp.value=''; hrListSearch=''; hrListCursorStack=[]; if(org)loadHr(org,null); });
    const prevBtn=el('hr-prev');
    if(prevBtn)prevBtn.addEventListener('click',()=>{ const org=hrOrg(); if(!org||hrListCursorStack.length===0)return; loadHr(org,hrListCursorStack.pop()); });
    const nextBtn=el('hr-next');
    if(nextBtn)nextBtn.addEventListener('click',()=>{ const org=hrOrg(); if(!org||!hrListNextCursor)return; hrListCursorStack.push(hrListCurrentCursor); loadHr(org,hrListNextCursor); });
    const contactFilter=el('hr-contact-filter');
    if(contactFilter)contactFilter.addEventListener('input',()=>hrRenderContactOptions());
    const period=el('hr-period-form');
    if(period)period.addEventListener('submit',async(ev)=>{
      ev.preventDefault(); const org=hrOrg(); if(!org||!hrSelectedEmployee)return;
      try{
        await hrApi('/organization/hr',{method:'POST',body:JSON.stringify({action:'open_period',organization_id:org,employee_id:hrSelectedEmployee,start_date:el('hr-period-start').value,department_id:el('hr-period-department').value||null,title_id:el('hr-period-title').value||null,work_type:el('hr-period-worktype').value.trim()||null,store_id:el('hr-period-store').value||null})});
        el('hr-detail-status').textContent='İstihdam dönemi açıldı.';
        loadHrDetail(org,hrSelectedEmployee);
      }catch(err){ el('hr-detail-status').textContent='Dönem açılamadı. Tarih ve seçimleri kontrol edin.'; }
    });
    const leaveTypeSel=el('hr-leave-type');
    if(leaveTypeSel)leaveTypeSel.addEventListener('change',()=>hrSyncLeaveQuantity('hr-leave-type','hr-leave-half-wrap','hr-leave-minutes-wrap','hr-leave-unit-hint'));
    const leave=el('hr-leave-form');
    if(leave)leave.addEventListener('submit',async(ev)=>{
      ev.preventDefault(); const org=hrOrg(); if(!org||!hrSelectedEmployee)return;
      try{
        const t=hrLookupsCache.leaveTypes.find(x=>x.id===el('hr-leave-type').value);
        const isHours=t&&(t.unit==='hours'||t.unit==='hour');
        const payload={action:'create_leave_request',organization_id:org,employee_id:hrSelectedEmployee,leave_type_id:el('hr-leave-type').value,starts_at:el('hr-leave-start').value,ends_at:el('hr-leave-end').value,unit:isHours?'hour':'day',reason:el('hr-leave-reason').value.trim()||null};
        if(isHours)payload.minutes=Number(el('hr-leave-minutes').value);
        else if(el('hr-leave-half').value)payload.half_day=el('hr-leave-half').value;
        await hrApi('/organization/hr',{method:'POST',body:JSON.stringify(payload)});
        el('hr-detail-status').textContent='İzin talebi oluşturuldu.';
        loadHrDetail(org,hrSelectedEmployee);
      }catch(err){ el('hr-detail-status').textContent='İzin talebi oluşturulamadı.'; }
    });
    hrRenderGroupActions('hr-group-create-actions',[]);
    hrRenderGroupActions('hr-group-edit-actions',[]);
    const groupEditSelect=el('hr-group-edit-select');
    if(groupEditSelect)groupEditSelect.addEventListener('change',()=>{
      const g=hrGroupsCache.find(x=>x.id===groupEditSelect.value);
      const nm=el('hr-group-edit-name'); if(nm)nm.value=g?g.name:'';
      hrRenderGroupActions('hr-group-edit-actions',g?(g.actions||[]).filter(a=>String(a).startsWith('hr.')||String(a).startsWith('job.')):[]);
    });
    const groupCreate=el('hr-group-create-form');
    if(groupCreate)groupCreate.addEventListener('submit',async(ev)=>{
      ev.preventDefault(); const org=hrOrg(); if(!org)return;
      try{
        await hrApi('/organization/permission-groups',{method:'POST',body:JSON.stringify({action:'create_group',organization_id:org,name:el('hr-group-name').value.trim(),actions:hrCheckedActions('hr-group-create-actions')})});
        el('hr-groups-status').textContent='Grup oluşturuldu.';
        loadHrGroups(org);
      }catch(err){ el('hr-groups-status').textContent='Grup oluşturulamadı. Yalnız Owner işlem yapabilir.'; }
    });
    const groupEdit=el('hr-group-edit-form');
    if(groupEdit)groupEdit.addEventListener('submit',async(ev)=>{
      ev.preventDefault(); const org=hrOrg(); if(!org)return;
      const groupId=el('hr-group-edit-select').value;
      const current=hrGroupsCache.find(x=>x.id===groupId);
      if(!current){ el('hr-groups-status').textContent='Önce bir grup seçin.'; return; }
      try{
        const preserved=(current.actions||[]).filter(a=>!String(a).startsWith('hr.')&&!String(a).startsWith('job.'));
        const actions=[...new Set([...hrCheckedActions('hr-group-edit-actions'),...preserved])];
        await hrApi('/organization/permission-groups',{method:'POST',body:JSON.stringify({action:'update_group',organization_id:org,group_id:groupId,name:el('hr-group-edit-name').value.trim(),actions:actions,expected_version:current.version})});
        el('hr-groups-status').textContent='Grup güncellendi.';
        loadHrGroups(org);
      }catch(err){ el('hr-groups-status').textContent='Grup güncellenemedi. Liste yenilendi; güncel değerlerle tekrar gönderin.'; loadHrGroups(org); }
    });
    const groupMember=el('hr-group-member-form');
    if(groupMember)groupMember.addEventListener('submit',async(ev)=>{
      ev.preventDefault(); const org=hrOrg(); if(!org)return;
      try{
        await hrApi('/organization/permission-groups',{method:'POST',body:JSON.stringify({action:'change_group_member',organization_id:org,group_id:el('hr-group-member-group').value,membership_id:el('hr-group-member-person').value,change:el('hr-group-change').value})});
        el('hr-groups-status').textContent='Grup üyeliği güncellendi.';
        loadHrGroups(org);
      }catch(err){ el('hr-groups-status').textContent='Grup üyeliği güncellenemedi.'; }
    });
    const personal=el('hr-personal-form');
    if(personal)personal.addEventListener('submit',async(ev)=>{
      ev.preventDefault(); const org=hrOrg(); if(!org)return;
      const membershipId=el('hr-personal-member').value;
      try{
        await hrApi('/organization/permission-groups',{method:'POST',body:JSON.stringify({action:'set_personal_permission',organization_id:org,membership_id:membershipId,permission_action:el('hr-personal-action').value,mode:el('hr-personal-mode').value})});
        el('hr-groups-status').textContent='Kişisel istisna kaydedildi.';
        const effSel=el('hr-effective-member');
        if(effSel&&effSel.value===membershipId)loadHrEffective(org,membershipId);
      }catch(err){ el('hr-groups-status').textContent='Kişisel istisna kaydedilemedi.'; }
    });
    const effectiveShow=el('hr-effective-show');
    if(effectiveShow)effectiveShow.addEventListener('click',()=>{ const org=hrOrg(); if(!org)return; loadHrEffective(org,el('hr-effective-member').value); });
    const selfLeaveTypeSel=el('hr-self-leave-type');
    if(selfLeaveTypeSel)selfLeaveTypeSel.addEventListener('change',()=>hrSyncLeaveQuantity('hr-self-leave-type','hr-self-leave-half-wrap','hr-self-leave-minutes-wrap','hr-self-leave-unit-hint',hrSelfTypesCache));
    const selfLeave=el('hr-self-leave-form');
    if(selfLeave)selfLeave.addEventListener('submit',async(ev)=>{
      ev.preventDefault(); const org=hrOrg(); if(!org)return;
      try{
        const t=hrSelfTypesCache.find(x=>x.id===el('hr-self-leave-type').value);
        const isHours=t&&(t.unit==='hours'||t.unit==='hour');
        const payload={action:'create_leave_request_self',organization_id:org,leave_type_id:el('hr-self-leave-type').value,starts_at:el('hr-self-leave-start').value,ends_at:el('hr-self-leave-end').value,unit:isHours?'hour':'day',reason:el('hr-self-leave-reason').value.trim()||null};
        if(isHours)payload.minutes=Number(el('hr-self-leave-minutes').value);
        else if(el('hr-self-leave-half').value)payload.half_day=el('hr-self-leave-half').value;
        await hrApi('/organization/hr',{method:'POST',body:JSON.stringify(payload)});
        el('hr-self-status').textContent='İzin talebiniz gönderildi.';
        loadHrSelf(org);
      }catch(err){ el('hr-self-status').textContent='İzin talebi gönderilemedi.'; }
    });
    const bindHrSubmit=(id,fn)=>{ const f=el(id); if(f)f.addEventListener('submit',async(ev)=>{ ev.preventDefault(); const org=hrOrg(); if(!org)return; try{ await fn(org); }catch(err){ const s=el('hr-detail-status'); if(s)s.textContent='İşlem tamamlanamadı. Yetkinizi ve bilgileri kontrol edin.'; } }); };
    bindHrSubmit('hr-link-form',async(org)=>{
      await hrApi('/organization/hr',{method:'POST',body:JSON.stringify({action:'link_person',organization_id:org,employee_id:hrSelectedEmployee,person_id:el('hr-link-person').value.trim()})});
      el('hr-detail-status').textContent='Çalışan kartınız bağlandı.';
      if(hrSelectedEmployee)loadHrDetail(org,hrSelectedEmployee);
    });
    bindHrSubmit('hr-close-form',async(org)=>{
      await hrApi('/organization/hr',{method:'POST',body:JSON.stringify({action:'close_period',organization_id:org,period_id:el('hr-close-period').value.trim(),end_date:el('hr-close-date').value})});
      el('hr-detail-status').textContent='İstihdam dönemi kapatıldı.';
      hrResetList(org); if(hrSelectedEmployee)loadHrDetail(org,hrSelectedEmployee);
    });
    bindHrSubmit('hr-comp-form',async(org)=>{
      await hrApi('/organization/hr',{method:'POST',body:JSON.stringify({action:'create_compensation',organization_id:org,employee_id:hrSelectedEmployee,kind:el('hr-comp-kind').value,basis:el('hr-comp-basis').value,amount_minor:Number(el('hr-comp-amount').value),currency:el('hr-comp-currency').value.trim().toUpperCase(),effective_from:el('hr-comp-from').value})});
      el('hr-detail-status').textContent='Ücret kaydı eklendi.';
      if(hrSelectedEmployee)loadHrDetail(org,hrSelectedEmployee);
    });
    const balanceTypeSel=el('hr-balance-type');
    if(balanceTypeSel)balanceTypeSel.addEventListener('change',()=>hrSyncBalanceHint());
    bindHrSubmit('hr-balance-form',async(org)=>{
      const t=hrLookupsCache.leaveTypes.find(x=>x.id===el('hr-balance-type').value);
      const isHours=t&&(t.unit==='hours'||t.unit==='hour');
      const factor=isHours?60:(t&&t.minutes_per_day?t.minutes_per_day:0);
      const raw=Number(el('hr-balance-amount').value);
      const minutes=raw*factor;
      const rounded=Math.round(minutes);
      if(!t||!Number.isFinite(minutes)||Math.abs(minutes-rounded)>1e-9){ el('hr-detail-status').textContent='Miktar izin türü birimiyle tam dakika karşılığına çevrilemiyor.'; return; }
      await hrApi('/organization/hr',{method:'POST',body:JSON.stringify({action:'adjust_balance',organization_id:org,employee_id:hrSelectedEmployee,leave_type_id:el('hr-balance-type').value,kind:el('hr-balance-kind').value,amount_minutes:rounded,reason:el('hr-balance-reason').value.trim()})});
      el('hr-detail-status').textContent='İzin bakiyesi kaydedildi.';
      if(hrSelectedEmployee)loadHrDetail(org,hrSelectedEmployee);
    });
    bindHrSubmit('hr-doc-form',async(org)=>{
      const upload=await hrReadUpload('hr-doc-file');
      await hrApi('/organization/hr',{method:'POST',body:JSON.stringify({action:'create_document',organization_id:org,employee_id:hrSelectedEmployee,title:el('hr-doc-title').value.trim(),category:el('hr-doc-category').value,employment_period_id:el('hr-doc-period').value||null,valid_from:el('hr-doc-valid-from').value||null,valid_to:el('hr-doc-valid-to').value||null,filename:upload.filename,file_base64:upload.file_base64})});
      el('hr-detail-status').textContent='Belge eklendi ve virüs taramasından geçirildi.';
      if(hrSelectedEmployee)loadHrDetail(org,hrSelectedEmployee);
    });
    bindHrSubmit('hr-doc-action-form',async(org)=>{
      const upload=await hrReadUpload('hr-doc-version-file');
      await hrApi('/organization/hr',{method:'POST',body:JSON.stringify({action:'add_document_version',organization_id:org,document_id:el('hr-doc-action-id').value.trim(),filename:upload.filename,file_base64:upload.file_base64})});
      el('hr-detail-status').textContent='Belge versiyonu eklendi ve virüs taramasından geçirildi.';
      if(hrSelectedEmployee)loadHrDetail(org,hrSelectedEmployee);
    });
    const docArchive=el('hr-doc-archive-btn');
    if(docArchive)docArchive.addEventListener('click',async()=>{ const org=hrOrg(); if(!org)return; try{ await hrApi('/organization/hr',{method:'POST',body:JSON.stringify({action:'archive_document',organization_id:org,document_id:el('hr-doc-action-id').value.trim()})}); el('hr-detail-status').textContent='Belge arşive kaldırıldı.'; if(hrSelectedEmployee)loadHrDetail(org,hrSelectedEmployee); }catch(err){ el('hr-detail-status').textContent='Belge arşive kaldırılamadı.'; } });
    const docRestore=el('hr-doc-restore-btn');
    if(docRestore)docRestore.addEventListener('click',async()=>{ const org=hrOrg(); if(!org)return; try{ await hrApi('/organization/hr',{method:'POST',body:JSON.stringify({action:'restore_document',organization_id:org,document_id:el('hr-doc-action-id').value.trim()})}); el('hr-detail-status').textContent='Belge geri yüklendi.'; if(hrSelectedEmployee)loadHrDetail(org,hrSelectedEmployee); }catch(err){ el('hr-detail-status').textContent='Belge geri yüklenemedi.'; } });
    bindHrSubmit('hr-dept-form',async(org)=>{
      await hrApi('/organization/hr',{method:'POST',body:JSON.stringify({action:'create_department',organization_id:org,name:el('hr-dept-name').value.trim()})});
      el('hr-status').textContent='Departman eklendi.';
      loadHrLookups(org,true);
    });
    bindHrSubmit('hr-title-form',async(org)=>{
      await hrApi('/organization/hr',{method:'POST',body:JSON.stringify({action:'create_title',organization_id:org,name:el('hr-title-name').value.trim()})});
      el('hr-status').textContent='Unvan eklendi.';
      loadHrLookups(org,true);
    });
    const leaveTypeUnitSel=el('hr-leave-type-unit');
    if(leaveTypeUnitSel)leaveTypeUnitSel.addEventListener('change',()=>{
      const wrap=el('hr-leave-type-mpd-wrap'); const inp=el('hr-leave-type-mpd');
      const isDays=leaveTypeUnitSel.value==='days';
      if(wrap)wrap.hidden=!isDays;
      if(inp)inp.required=isDays;
    });
    bindHrSubmit('hr-leave-type-form',async(org)=>{
      const unit=el('hr-leave-type-unit').value;
      const payload={action:'create_leave_type',organization_id:org,name:el('hr-leave-type-name').value.trim(),unit:unit,paid:!!(el('hr-leave-type-paid')&&el('hr-leave-type-paid').checked)};
      if(unit==='days')payload.minutes_per_day=Number(el('hr-leave-type-mpd').value);
      await hrApi('/organization/hr',{method:'POST',body:JSON.stringify(payload)});
      el('hr-status').textContent='İzin türü eklendi.';
      loadHrLookups(org,true);
    });
    const archiveKindSel=el('hr-archive-kind');
    if(archiveKindSel)archiveKindSel.addEventListener('change',()=>hrFillArchiveSelect());
    bindHrSubmit('hr-archive-list-form',async(org)=>{
      const kind=el('hr-archive-kind').value; const id=el('hr-archive-id').value;
      await hrApi('/organization/hr',{method:'POST',body:JSON.stringify({action:kind==='department'?'archive_department':'archive_title',organization_id:org,[kind==='department'?'department_id':'title_id']:id})});
      el('hr-status').textContent='Kayıt arşive kaldırıldı.';
      loadHrLookups(org,true);
    });
    const renameKindSel=el('hr-rename-kind');
    if(renameKindSel)renameKindSel.addEventListener('change',()=>hrFillRenameSelect());
    bindHrSubmit('hr-rename-list-form',async(org)=>{
      const kind=el('hr-rename-kind').value; const id=el('hr-rename-id').value;
      await hrApi('/organization/hr',{method:'POST',body:JSON.stringify({action:kind==='department'?'rename_department':'rename_title',organization_id:org,[kind==='department'?'department_id':'title_id']:id,name:el('hr-rename-name').value.trim()})});
      el('hr-status').textContent='Kayıt yeniden adlandırıldı.';
      loadHrLookups(org,true);
    });
    setInterval(initHr,700);
  });
`;
