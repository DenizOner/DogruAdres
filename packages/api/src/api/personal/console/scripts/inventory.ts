// Kişisel konsol istemci betiği: inventory.ts
export const scriptInventory: string = `  let inventoryRequest = 0;
  function clearInventory(){
    ++inventoryRequest;
    el('company-inventory-panel').hidden=true;
    el('company-inventory-list').replaceChildren();
    el('company-inventory-status').textContent='';
    if(typeof el('company-inventory-form').reset==='function')el('company-inventory-form').reset();
  }
  async function loadInventory(orgId,orgReq){
    if(orgReq!==organizationRequest||currentOrg!==orgId)return;
    const seq=++inventoryRequest;
    el('company-inventory-panel').hidden=false;
    el('company-inventory-list').replaceChildren();
    el('company-inventory-status').textContent='İç stok yükleniyor…';
    try{
      const data=await api('/organization/inventory?organization_id='+encodeURIComponent(orgId));
      if(seq!==inventoryRequest||orgReq!==organizationRequest||currentOrg!==orgId)return;
      const items=Array.isArray(data?.items)?data.items:[];
      el('company-inventory-status').textContent=items.length===0?'Henüz iç stok kaydı yok.':'';
      const list=el('company-inventory-list');
      list.replaceChildren();
      for(const item of items){
        const row=document.createElement('div');
        row.className='da-card da-card-compact';
        const title=document.createElement('strong');
        title.textContent=item.sku+' — '+item.title+' ('+item.quantity_on_hand+' '+item.unit+')';
        const meta=document.createElement('span');
        meta.className='da-muted-note';
        meta.textContent=item.warehouse_label?('Depo: '+item.warehouse_label):'';
        const actions=document.createElement('div');
        actions.className='da-action-row';
        const addBtn=document.createElement('button');
        addBtn.type='button';addBtn.className='da-btn da-btn-sm';
        addBtn.textContent='+1 Ekle';
        addBtn.onclick=async()=>{
          try{
            await api('/organization/inventory/'+encodeURIComponent(item.id)+'/adjust',{method:'POST',body:JSON.stringify({organization_id:orgId,delta:1,reason:'Konsol manuel stok artırımı'})});
            if(orgReq===organizationRequest&&currentOrg===orgId)void loadInventory(orgId,orgReq);
          }catch(err){if(orgReq===organizationRequest&&currentOrg===orgId)el('company-inventory-status').textContent=err?.message||'Stok güncellenemedi.';}
        };
        const subBtn=document.createElement('button');
        subBtn.type='button';subBtn.className='da-btn da-btn-sm';
        subBtn.textContent='-1 Düş';
        subBtn.disabled=Number(item.quantity_on_hand)<1;
        subBtn.onclick=async()=>{
          try{
            await api('/organization/inventory/'+encodeURIComponent(item.id)+'/adjust',{method:'POST',body:JSON.stringify({organization_id:orgId,delta:-1,reason:'Konsol manuel stok düşümü'})});
            if(orgReq===organizationRequest&&currentOrg===orgId)void loadInventory(orgId,orgReq);
          }catch(err){if(orgReq===organizationRequest&&currentOrg===orgId)el('company-inventory-status').textContent=err?.message||'Stok güncellenemedi.';}
        };
        actions.append(addBtn,subBtn);
        row.append(title,meta,actions);
        list.append(row);
      }
    }catch(err){
      if(seq!==inventoryRequest||orgReq!==organizationRequest||currentOrg!==orgId)return;
      el('company-inventory-list').replaceChildren();
      el('company-inventory-status').textContent=err?.message||'İç stok yüklenemedi.';
    }
  }
  el('company-inventory-form').onsubmit=async event=>{
    event.preventDefault();
    const orgId=currentOrg,orgReq=organizationRequest;
    if(!orgId)return;
    const fd=new FormData(event.target);
    try{
      await api('/organization/inventory',{method:'POST',body:JSON.stringify({
        organization_id:orgId,
        sku:String(fd.get('sku')||''),
        title:String(fd.get('title')||''),
        unit:String(fd.get('unit')||'adet'),
        quantity_on_hand:Number(fd.get('quantity_on_hand')||0),
        warehouse_label:String(fd.get('warehouse_label')||'')||null
      })});
      event.target.reset();
      if(orgReq===organizationRequest&&currentOrg===orgId)void loadInventory(orgId,orgReq);
    }catch(err){
      if(orgReq===organizationRequest&&currentOrg===orgId)el('company-inventory-status').textContent=err?.message||'İç stok eklenemedi.';
    }
  };
`;
