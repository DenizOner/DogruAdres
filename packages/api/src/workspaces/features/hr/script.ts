// Şirket çalışma alanı istemci betiği: insan kaynakları (İK).
// Sunucu yanıtları yetki kapılı olduğundan hassas alanlar (ücret/belge)
// yalnız API bunları döndürürse görünür; istemci gizlemek güvenlik değildir.
export const scriptHr: string = `  let hrSelectedEmployee=null;
  let hrLoadedFor=null;
  async function hrApi(path,opts){ return api(path,opts); }
  function hrOrg(){ try{ return (typeof currentOrg!=='undefined'&&currentOrg)?currentOrg:null; }catch(e){ return null; } }
  async function loadHr(org){
    const panel=el('hr-panel'); if(!panel||!org)return;
    panel.hidden=false;
    const list=el('hr-employees'); list.replaceChildren(); list.ariaBusy='true';
    el('hr-status').textContent='Çalışanlar yükleniyor…';
    try{
      const data=await hrApi('/organization/hr?organization='+encodeURIComponent(org)+'&limit=100');
      list.replaceChildren();
      if(!data||!Array.isArray(data.employees))throw new Error('Invalid HR response');
      for(const e of data.employees){
        const row=document.createElement('div');
        row.style.cssText='display:flex;gap:.5rem;flex-wrap:wrap;align-items:center;padding:.5rem 0;border-bottom:1px solid var(--da-line-light)';
        const label=document.createElement('span');
        label.textContent=e.employee_number+' — '+(e.has_account_link?'hesabı bağlı':'hesapsız çalışan')+' — '+(e.status==='left'?'ayrıldı':'aktif');
        label.style.flex='1 1 14rem';
        const btn=document.createElement('button');btn.type='button';btn.textContent='Detayı aç';
        btn.onclick=()=>loadHrDetail(org,e.id);
        row.append(label,btn); list.append(row);
      }
      el('hr-status').textContent=data.employees.length?'Çalışan listesi güncellendi.':'Kayıtlı çalışan bulunmuyor.';
    }catch(err){
      list.replaceChildren();
      el('hr-status').textContent=[401,403,404].includes(err.httpStatus)?'İK listesini görüntüleme izniniz yok.':'Çalışan listesi yüklenemedi. Yeniden deneyin.';
    }finally{ list.ariaBusy='false'; }
  }
  async function loadHrLeaveTypes(org){
    const sel=el('hr-leave-type'); if(!sel)return;
    try{
      const data=await hrApi('/organization/hr?organization='+encodeURIComponent(org)+'&mode=lookups');
      sel.replaceChildren();
      for(const t of (data.leaveTypes||[])){
        const o=document.createElement('option');o.value=t.id;o.textContent=t.name;sel.append(o);
      }
    }catch(err){ sel.replaceChildren(); }
  }
  async function loadHrDetail(org,employeeId){
    hrSelectedEmployee=employeeId;
    const box=el('hr-detail'); const body=el('hr-detail-body');
    box.hidden=false; body.textContent='Detay yükleniyor…';
    try{
      const detail=await hrApi('/organization/hr?organization='+encodeURIComponent(org)+'&mode=detail&employee_id='+encodeURIComponent(employeeId));
      const leave=await hrApi('/organization/hr?organization='+encodeURIComponent(org)+'&mode=leave&employee_id='+encodeURIComponent(employeeId)).catch(()=>null);
      body.replaceChildren();
      const lines=[];
      lines.push('Çalışan numarası: '+detail.employee_number);
      lines.push('Durum: '+(detail.status==='left'?'Ayrıldı':'Aktif'));
      lines.push('Dönemler: '+(detail.periods||[]).map(p=>(p.start_date||'')+' → '+(p.end_date||'sürüyor')+((p.department_name||p.title_name)?' ('+[p.department_name,p.title_name].filter(Boolean).join(' / ')+')':'')).join('; ')||'yok');
      if(Array.isArray(detail.compensation))lines.push('Ücret kayıtları: '+detail.compensation.length+' kayıt (ayrıntı yalnız yetkili kullanıcıda)');
      if(Array.isArray(detail.documents))lines.push('Belgeler: '+detail.documents.length+' belge');
      if(leave)lines.push('İzin bakiyeleri (dakika): '+(leave.balances||[]).map(b=>b.leave_type_name+': '+b.balance_minutes).join(', ')||'kayıt yok');
      for(const line of lines){ const p=document.createElement('p');p.style.margin='.25rem 0';p.textContent=line;body.append(p); }
      if(leave&&(leave.requests||[]).length){
        for(const r of leave.requests.filter(x=>x.status==='pending')){
          const row=document.createElement('div');row.style.cssText='display:flex;gap:.5rem;flex-wrap:wrap;align-items:center';
          const s=document.createElement('span');s.textContent='Bekleyen izin talebi: '+r.id;s.style.flex='1 1 12rem';
          const ok=document.createElement('button');ok.type='button';ok.textContent='Onayla';
          const no=document.createElement('button');no.type='button';no.textContent='Reddet';
          ok.onclick=()=>decideHrLeave(org,r.id,'approve');
          no.onclick=()=>decideHrLeave(org,r.id,'reject');
          row.append(s,ok,no); body.append(row);
        }
      }
      loadHrLeaveTypes(org);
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
  async function loadHrGroups(org){
    const host=el('hr-groups-list'); if(!host)return;
    try{
      const data=await hrApi('/organization/permission-groups?organization='+encodeURIComponent(org));
      host.replaceChildren();
      for(const g of (data.groups||[])){
        const p=document.createElement('p');p.style.margin='.25rem 0';p.style.fontSize='.875rem';
        p.textContent=g.name+' — '+(g.is_system_owner_group?'korunan Owner grubu':'normal grup')+' — yetkiler: '+((g.actions||[]).filter(a=>String(a).startsWith('hr.')).join(', ')||'İK yetkisi yok');
        host.append(p);
      }
      if(!(data.groups||[]).length)host.textContent='Grup bulunmuyor.';
    }catch(err){ host.textContent='Yetki grupları yalnız Owner tarafından görüntülenebilir.'; }
  }
  async function loadHrSelf(org){
    const panel=el('hr-self-panel'); if(!panel||!org)return;
    try{
      const data=await hrApi('/organization/hr?organization='+encodeURIComponent(org)+'&mode=self');
      panel.hidden=false;
      const body=el('hr-self-body'); body.replaceChildren();
      const e=data.employee||{};
      const lines=['Çalışan numarası: '+e.employee_number,'Durum: '+(e.status==='left'?'Ayrıldı':'Aktif')];
      lines.push('İzin bakiyelerim (dakika): '+((data.leave||{}).balances||[]).map(b=>b.leave_type_name+': '+b.balance_minutes).join(', ')||'kayıt yok');
      for(const line of lines){ const p=document.createElement('p');p.style.margin='.25rem 0';p.textContent=line;body.append(p); }
    }catch(err){ /* hesapsız veya bağlı olmayan çalışanlarda panel gizli kalır */ }
  }
  function initHr(){
    const org=hrOrg();
    if(!org)return;
    if(document.getElementById('hr-panel')&&hrLoadedFor!==org){ hrLoadedFor=org; loadHr(org); loadHrGroups(org); }
    if(document.getElementById('hr-self-panel')&&org!==initHr._selfFor){ initHr._selfFor=org; loadHrSelf(org); }
  }
  if(typeof document!=='undefined'&&typeof document.addEventListener==='function')document.addEventListener('DOMContentLoaded',()=>{
    const create=el('hr-create-form');
    if(create)create.addEventListener('submit',async(ev)=>{
      ev.preventDefault(); const org=hrOrg(); if(!org)return;
      try{
        await hrApi('/organization/hr',{method:'POST',body:JSON.stringify({action:'create_employee',organization_id:org,org_contact_id:el('hr-contact-id').value.trim(),employee_number:el('hr-employee-number').value.trim()})});
        el('hr-status').textContent='Çalışan kaydedildi. Giriş hesabı oluşturulmadı.';
        loadHr(org);
      }catch(err){ el('hr-status').textContent='Çalışan kaydedilemedi. Rehber kimliğini ve yetkinizi kontrol edin.'; }
    });
    const refresh=el('hr-refresh');
    if(refresh)refresh.addEventListener('click',()=>{ const org=hrOrg(); if(org)loadHr(org); });
    const period=el('hr-period-form');
    if(period)period.addEventListener('submit',async(ev)=>{
      ev.preventDefault(); const org=hrOrg(); if(!org||!hrSelectedEmployee)return;
      try{
        await hrApi('/organization/hr',{method:'POST',body:JSON.stringify({action:'open_period',organization_id:org,employee_id:hrSelectedEmployee,start_date:el('hr-period-start').value,department_id:el('hr-period-department').value.trim()||null,title_id:el('hr-period-title').value.trim()||null})});
        el('hr-detail-status').textContent='İstihdam dönemi açıldı.';
        loadHrDetail(org,hrSelectedEmployee);
      }catch(err){ el('hr-detail-status').textContent='Dönem açılamadı. Tarih aralığını kontrol edin.'; }
    });
    const leave=el('hr-leave-form');
    if(leave)leave.addEventListener('submit',async(ev)=>{
      ev.preventDefault(); const org=hrOrg(); if(!org||!hrSelectedEmployee)return;
      try{
        await hrApi('/organization/hr',{method:'POST',body:JSON.stringify({action:'create_leave_request',organization_id:org,employee_id:hrSelectedEmployee,leave_type_id:el('hr-leave-type').value,starts_at:el('hr-leave-start').value,ends_at:el('hr-leave-end').value})});
        el('hr-detail-status').textContent='İzin talebi oluşturuldu.';
        loadHrDetail(org,hrSelectedEmployee);
      }catch(err){ el('hr-detail-status').textContent='İzin talebi oluşturulamadı.'; }
    });
    const groupCreate=el('hr-group-create-form');
    if(groupCreate)groupCreate.addEventListener('submit',async(ev)=>{
      ev.preventDefault(); const org=hrOrg(); if(!org)return;
      try{
        await hrApi('/organization/permission-groups',{method:'POST',body:JSON.stringify({action:'create_group',organization_id:org,name:el('hr-group-name').value.trim(),actions:['hr.employees.read','hr.leave.read','hr.leave.create']})});
        el('hr-groups-status').textContent='Grup oluşturuldu.';
        loadHrGroups(org);
      }catch(err){ el('hr-groups-status').textContent='Grup oluşturulamadı. Yalnız Owner işlem yapabilir.'; }
    });
    const groupMember=el('hr-group-member-form');
    if(groupMember)groupMember.addEventListener('submit',async(ev)=>{
      ev.preventDefault(); const org=hrOrg(); if(!org)return;
      try{
        await hrApi('/organization/permission-groups',{method:'POST',body:JSON.stringify({action:'change_group_member',organization_id:org,group_id:el('hr-group-id').value.trim(),membership_id:el('hr-group-membership').value.trim(),change:el('hr-group-change').value})});
        el('hr-groups-status').textContent='Grup üyeliği güncellendi.';
        loadHrGroups(org);
      }catch(err){ el('hr-groups-status').textContent='Grup üyeliği güncellenemedi.'; }
    });
    const personal=el('hr-personal-form');
    if(personal)personal.addEventListener('submit',async(ev)=>{
      ev.preventDefault(); const org=hrOrg(); if(!org)return;
      try{
        await hrApi('/organization/permission-groups',{method:'POST',body:JSON.stringify({action:'set_personal_permission',organization_id:org,membership_id:el('hr-personal-membership').value.trim(),permission_action:el('hr-personal-action').value,mode:el('hr-personal-mode').value})});
        el('hr-groups-status').textContent='Kişisel istisna kaydedildi.';
      }catch(err){ el('hr-groups-status').textContent='Kişisel istisna kaydedilemedi.'; }
    });
    const selfLeave=el('hr-self-leave-form');
    if(selfLeave)selfLeave.addEventListener('submit',async(ev)=>{
      ev.preventDefault(); const org=hrOrg(); if(!org)return;
      try{
        await hrApi('/organization/hr',{method:'POST',body:JSON.stringify({action:'create_leave_request_self',organization_id:org,leave_type_id:el('hr-self-leave-type').value.trim(),starts_at:el('hr-self-leave-start').value,ends_at:el('hr-self-leave-end').value})});
        el('hr-self-status').textContent='İzin talebiniz gönderildi.';
        loadHrSelf(org);
      }catch(err){ el('hr-self-status').textContent='İzin talebi gönderilemedi.'; }
    });
    setInterval(initHr,700);
  });
`;
