// Kişisel konsol istemci betiği alt modülü: buyer/part-1.ts
export const scriptBuyerPart1: string = `  function clearBuyerFollowList(){
    buyerFollowRequest++;buyerFollowCursor=null;buyerFollowNext=null;
    el('buyer-follow-panel').hidden=true;
    el('buyer-follow-items').replaceChildren();
    el('buyer-follow-status').textContent='';
    el('buyer-follow-next').disabled=true;
  }
  async function buyerFollowList(org,request,after=null){
    if(request!==organizationRequest||currentOrg!==org||
       document.hidden||el('workspace').hidden)return;
    const seq=++buyerFollowRequest,panel=el('buyer-follow-panel');
    const root=el('buyer-follow-items'),message=el('buyer-follow-status');
    const next=el('buyer-follow-next');
    panel.hidden=true;root.replaceChildren();next.disabled=true;
    message.textContent='Bu işletmenin takipleri doğrulanıyor…';
    const current=()=>seq===buyerFollowRequest&&request===organizationRequest&&
      currentOrg===org&&!document.hidden&&!el('workspace').hidden;
    try{
      const q=new URLSearchParams({organization_id:org});
      if(after!==null)q.set('after',after);
      const data=await api('/organization/store-follows?'+q.toString());
      if(!current())return;
      if(data.organization_id!==org||!Array.isArray(data.stores)||
         data.stores.length>20||
         !(data.next_cursor===null||
           (typeof data.next_cursor==='string'&&
            /^sel_[A-Za-z0-9_-]+$/.test(data.next_cursor))))
        throw new Error('Takip listesi doğrulanamadı');
      let previous=after;
      for(const store of data.stores){
        if(typeof store.name!=='string'||store.name.trim()!==store.name||
           !store.name.length||store.name.length>120||
           (store.handle!==null&&(typeof store.handle!=='string'||
             !/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(store.handle)))||
           typeof store.seller_id!=='string'||
           !/^sel_[A-Za-z0-9_-]+$/.test(store.seller_id)||
           (previous!==null&&store.seller_id<=previous)||
           !Number.isSafeInteger(store.version)||store.version<1||
           store.version>=2147483647)
          throw new Error('Takip kaydı doğrulanamadı');
        previous=store.seller_id;
      }
      if((data.next_cursor!==null&&
          (!data.stores.length||
           data.next_cursor!==data.stores[data.stores.length-1].seller_id))||
         (data.stores.length<20&&data.next_cursor!==null))
        throw new Error('Takip sayfası doğrulanamadı');
      buyerFollowCursor=after;buyerFollowNext=data.next_cursor;
      for(const store of data.stores){
        const row=document.createElement('li'),button=document.createElement('button');
        const feedback=document.createElement('span');
        if(typeof row.append!=='function'||!button.dataset||
           typeof feedback.setAttribute!=='function')continue;
        const sellerId=store.seller_id,version=store.version;
        button.type='button';
        button.textContent='Takipten çık: '+store.name+
          (store.handle?' ('+store.handle+')':'');
        button.dataset.unfollowSellerId=sellerId;
        feedback.setAttribute('role','status');
        row.append(button,feedback);root.append(row);
        button.onclick=async()=>{
          if(!current()||button.disabled)return;
          button.disabled=true;feedback.textContent='Takipten çıkılıyor…';
          let uncertain=false;
          try{
            const result=await api('/organization/store-follows',{method:'POST',
              body:JSON.stringify({action:'unfollow',organization_id:org,
                seller_id:sellerId,expected_version:version})});
            if(!current())return;
            if(result.organization_id!==org||result.seller_id!==sellerId||
               result.following!==false||result.version!==version+1){
              const e=new Error('Takip sonucu doğrulanamadı');
              e.uncertain=true;throw e;
            }
            // Re-read authorized persistent state; do not infer another Store
            // became visible, or silently repeat an uncertain write.
            await buyerFollowList(org,request,after);
          }catch(error){
            if(!current())return;
            uncertain=!!error.uncertain;
            feedback.textContent=uncertain?
              'Sonuç belirsiz; yeniden göndermeyin. Takipleri yenileyerek kontrol edin.':
              error.httpStatus===409?
                'Takip değişmiş; takipleri yenileyerek kontrol edin.':
                'Takipten çıkılamadı. Güncel yetkiyi kontrol edin.';
          }finally{
            if(current()&&!uncertain)button.disabled=false;
          }
        };
      }
      panel.hidden=false;next.disabled=data.next_cursor===null;
      message.textContent=data.stores.length?
        'Bu işletmenin takip ettiği mağazalar listelendi.':
        'Bu sayfada takip edilen mağaza bulunmuyor.';
    }catch(error){
      if(!current())return;
      root.replaceChildren();panel.hidden=true;next.disabled=true;
      message.textContent='';
    }
  }
  el('buyer-follow-refresh').onclick=()=>{
    if(currentOrg)void buyerFollowList(currentOrg,organizationRequest);
  };
  el('buyer-follow-next').onclick=()=>{
    if(currentOrg&&buyerFollowNext&&!el('buyer-follow-panel').hidden)
      void buyerFollowList(currentOrg,organizationRequest,buyerFollowNext);
  };

  let buyerContextRequest=0,buyerCatalogRequest=0,buyerCatalogPage=0,buyerOrderRequest=0;
  function clearBuyerContext(){
    buyerContextRequest++;buyerCatalogRequest++;buyerOrderRequest++;buyerCatalogPage=0;
    const orderStatus=el('buyer-order-status'),orderItems=el('buyer-order-items');
    if(orderStatus)orderStatus.textContent='';
    if(orderItems)orderItems.replaceChildren();
    const orderForm=el('buyer-order-lookup');
    if(orderForm){
      if(typeof orderForm.reset==='function')orderForm.reset();
      else if(orderForm.elements?.order_group_id)orderForm.elements.order_group_id.value='';
    }
    el('buyer-catalog-prev').disabled=true;
    el('buyer-catalog-next').disabled=true;
    const catalog=el('buyer-catalog-panel');
    if(catalog)catalog.hidden=true;
    const items=el('buyer-catalog-items');
    if(items)items.replaceChildren();
    const catalogStatus=el('buyer-catalog-status');
    if(catalogStatus)catalogStatus.textContent='';
    const panel=el('buyer-context-panel');
    if(panel)panel.hidden=true;
    const statusEl=el('buyer-context-status');
    if(statusEl)statusEl.textContent='';
    const nativeStatus=el('buyer-customer-status');
    if(nativeStatus)nativeStatus.textContent='';
  }
  async function buyerContext(org,request){
    if(request!==organizationRequest||currentOrg!==org||
       document.hidden||el('workspace').hidden)return;
    const panel=el('buyer-context-panel'),statusEl=el('buyer-context-status');
    // Historical unit DOM stubs may not carry this new section.
    if(!panel||!statusEl)return;
    const seq=++buyerContextRequest;
    panel.hidden=true;
    statusEl.textContent='';
    try{
      const data=await api('/organization/buyer-context?organization_id='+encodeURIComponent(org));
      if(seq!==buyerContextRequest||request!==organizationRequest||
         currentOrg!==org||document.hidden||el('workspace').hidden)return;
      if(data.organization_id!==org||
         data.status!=='buyer_permission_verified'||data.checkout_ready!==false)
        throw new Error('Kuruluş satın alma yetkisi doğrulanamadı');
      statusEl.textContent='Bu kuruluş adına satın alma izniniz doğrulandı. Sepet ve ödeme henüz kullanıma açık değil.';
      panel.hidden=false;
      void buyerCatalog(org,request);
    }catch(e){
      if(seq!==buyerContextRequest||request!==organizationRequest||
         currentOrg!==org)return;
      statusEl.textContent='';
      panel.hidden=true;
    }
  }
  // Historical order detail requires a live, server-verified Buyer Organization
  // on EVERY lookup. The browser supplies only a selector, never native tokens.
  const buyerOrderForm=el('buyer-order-lookup');
  if(buyerOrderForm)buyerOrderForm.onsubmit=async event=>{
    event.preventDefault();
    const org=currentOrg,epoch=organizationRequest,seq=++buyerOrderRequest;
    const statusEl=el('buyer-order-status'),root=el('buyer-order-items');
    root.replaceChildren();
    statusEl.textContent='';
    if(!org||document.hidden||el('workspace').hidden||
       el('buyer-context-panel').hidden)return;
    const id=buyerOrderForm.elements.order_group_id.value.trim();
    if(!/^og_[A-Za-z0-9_-]{1,123}$/.test(id)){
      statusEl.textContent='Geçerli bir sipariş grubu kodu girin.';return;
    }
    const valid=()=>seq===buyerOrderRequest&&epoch===organizationRequest&&
      currentOrg===org&&!document.hidden&&!el('workspace').hidden&&
      !el('buyer-context-panel').hidden;
    statusEl.textContent='Sipariş ve kuruluş yetkisi denetleniyor…';
    try{
      const params=new URLSearchParams({organization_id:org,order_group_id:id});
      const data=await api('/organization/order-groups?'+params.toString());
      if(!valid())return;
      const group=data?.order_group;
      if(data.organization_id!==org||!group||group.id!==id||
         !Number.isSafeInteger(group.display_id)||!Array.isArray(group.orders)||
         group.orders.length<1||group.orders.length>50)
        throw Error('Order response invalid');
      const nodes=document.createDocumentFragment();
      for(const order of group.orders){
        if(!Number.isSafeInteger(order.display_id)||
           typeof order.status!=='string'||!Array.isArray(order.items)||
           order.items.length<1||order.items.length>100)
          throw Error('Order scope invalid');
        const li=document.createElement('li');
        li.textContent='Sipariş #'+order.display_id+' — Durum: '+order.status;
        const items=document.createElement('ul');
        for(const item of order.items){
          if(typeof item.title!=='string'||!Number.isSafeInteger(item.quantity))
            throw Error('Order item invalid');
          const line=document.createElement('li');
          line.textContent=item.title+' — '+item.quantity+' adet';
          items.append(line);
        }
        li.append(items);nodes.append(li);
      }
      root.replaceChildren(nodes);
      statusEl.textContent='Bu kuruluşa ait geçmiş sipariş doğrulandı.';
    }catch{
      if(!valid())return;
      root.replaceChildren();
      statusEl.textContent='Sipariş bulunamadı veya bu kuruluştan görüntüleme yetkiniz yok.';
    }
  };
  async function buyerCatalog(org,request,page=buyerCatalogPage){
    if(request!==organizationRequest||currentOrg!==org||document.hidden||
       el('workspace').hidden||el('buyer-context-panel').hidden||
       !Number.isInteger(page)||page<0||page>4)return;
    const panel=el('buyer-catalog-panel'),statusEl=el('buyer-catalog-status');
    const root=el('buyer-catalog-items'),seq=++buyerCatalogRequest;
    const previous=el('buyer-catalog-prev'),next=el('buyer-catalog-next');
    panel.hidden=true;root.replaceChildren();
    previous.disabled=true;next.disabled=true;
    statusEl.textContent='Yetkili mağaza ürünleri denetleniyor…';
    try{
      const query=new URLSearchParams({organization_id:org,page:String(page)});
      const data=await api('/organization/catalog?'+query.toString());
      if(seq!==buyerCatalogRequest||request!==organizationRequest||currentOrg!==org||
         document.hidden||el('workspace').hidden||
         el('buyer-context-panel').hidden)return;
      if(data.organization_id!==org||data.page!==page||
         data.prices_available!==false||data.checkout_ready!==false||
         !Array.isArray(data.stores)||data.stores.length>20)
        throw Error('Ürün kapsamı doğrulanamadı');
      for(const store of data.stores){
        if(typeof store.id!=='string'||typeof store.name!=='string'||
           !Array.isArray(store.products)||store.products.length>5)
          throw Error('Mağaza ürün kapsamı doğrulanamadı');
        for(const product of store.products){
          if(typeof product.title!=='string'||typeof product.product_id!=='string'||
             typeof product.offer_id!=='string')throw Error('Ürün kapsamı doğrulanamadı');
          const li=document.createElement('li');
          let line=store.name+' — '+product.title;
          if(product.list_price_try!==undefined){
            const price=product.list_price_try;
            if(!price||price.currency_code!=='try'||typeof price.amount!=='number'||
               !Number.isFinite(price.amount)||price.amount<=0||
               price.amount>1000000000||!/^\\d+(?:\\.\\d{1,2})?$/.test(String(price.amount)))
              throw Error('Liste fiyatı doğrulanamadı');
            line+=' — TRY referans liste fiyatı: '+
              new Intl.NumberFormat('tr-TR',{style:'currency',currency:'TRY'})
                .format(price.amount)+' (ödenecek tutar değil)';
          }
          if(product.buyer_reference_try!==undefined){
            const price=product.buyer_reference_try;
            if(!price||price.currency_code!=='try'||typeof price.amount!=='number'||
               !Number.isFinite(price.amount)||price.amount<=0||
               price.amount>1000000000||
               !/^[0-9]+(?:[.][0-9]{1,2})?$/.test(String(price.amount))||
               product.list_price_try===undefined)
              throw Error('Bu işletmeye özel fiyat doğrulanamadı');
            line+=' — Bu işletmeye özel TRY referans fiyatı: '+
              new Intl.NumberFormat('tr-TR',{style:'currency',currency:'TRY'})
                .format(price.amount)+' (ödenecek tutar değil)';
          }
          li.textContent=line;
          if(typeof li.append==='function'&&typeof document.createElement==='function'){
            const canonBtn=document.createElement('button');
            const canonInfo=document.createElement('span');
            if(canonBtn.dataset&&typeof canonInfo.setAttribute==='function'){
              canonBtn.type='button';
              canonBtn.textContent='Kanonik Kart & Geçmiş';
              if(canonBtn.style)canonBtn.style.marginLeft='0.5rem';
              canonInfo.setAttribute('role','status');
              canonBtn.onclick=async()=>{
                if(seq!==buyerCatalogRequest||request!==organizationRequest||currentOrg!==org)return;
                canonInfo.textContent=' Yükleniyor…';
                try{
                  const cq=new URLSearchParams({organization_id:org,product_id:product.product_id});
                  const canon=await api('/organization/catalog/canonical?'+cq.toString());
                  if(seq!==buyerCatalogRequest||request!==organizationRequest||currentOrg!==org)return;
                  const offersCount=Array.isArray(canon?.offers)?canon.offers.length:0;
                  const histCount=Array.isArray(canon?.purchase_history)?canon.purchase_history.length:0;
                  const mergedFrom=canon?.canonical_product?.resolved_from_product_id?(' (birleştirilen: '+canon.canonical_product.resolved_from_product_id+')'):'';
                  canonInfo.textContent=' Kanonik: '+String(canon?.canonical_product?.title||product.title)+mergedFrom+' — Teklifler: '+offersCount+', Kuruluş geçmişi: '+histCount;
                }catch(err){
                  if(seq!==buyerCatalogRequest||request!==organizationRequest||currentOrg!==org)return;
                  canonInfo.textContent=' '+(err?.message||'Kanonik ürün yüklenemedi.');
                }
              };
              li.append(canonBtn,canonInfo);
            }
          }
          root.append(li);
        }
        // A follow belongs to the selected Buyer Organization, not to
        // this Person or to a Medusa Customer account. Unauthorized Members
        // never receive a follow button; Server authorizes every mutation.
        const followRow=document.createElement('li');
        const button=document.createElement('button');
        const feedback=document.createElement('span');
        // Keep the older minimal DOM test harness and non-interactive
        // renderers on the existing read-only catalog path.
        if(typeof followRow.append!=='function'||!button.dataset||
           typeof feedback.setAttribute!=='function')continue;
        button.type='button';button.disabled=true;
        button.textContent='Mağaza takip durumu kontrol ediliyor';
        feedback.setAttribute('role','status');
        followRow.append(button,feedback);root.append(followRow);
        const current=()=>seq===buyerCatalogRequest&&
          request===organizationRequest&&currentOrg===org&&
          !document.hidden&&!el('workspace').hidden&&
          !el('buyer-context-panel').hidden;
        const sellerId=store.id;
        button.dataset.followSellerId=sellerId;
        void (async()=>{
          try{
            const q=new URLSearchParams({organization_id:org,seller_id:sellerId});
            const state=await api('/organization/store-follows?'+q.toString());
            if(!current())return;
            if(state.organization_id!==org||state.seller_id!==sellerId||
               typeof state.following!=='boolean'||!Number.isSafeInteger(state.version)||
               state.version<0||state.version>=2147483647)
              throw new Error('Takip durumu doğrulanamadı');
            let following=state.following,version=state.version;
            const label=()=>button.textContent=following?
              store.name+' mağazasını takipten çık':
              store.name+' mağazasını takip et';
            label();button.disabled=false;
            button.onclick=async()=>{
              if(!current()||button.disabled)return;
              const action=following?'unfollow':'follow';
              const oldVersion=version;
              button.disabled=true;feedback.textContent='Takip işlemi kaydediliyor…';
              let uncertain=false;
              try{
                const result=await api('/organization/store-follows',{method:'POST',
                  body:JSON.stringify({action,organization_id:org,
                    seller_id:sellerId,expected_version:oldVersion})});
                if(!current())return;
                if(result.organization_id!==org||result.seller_id!==sellerId||
                   result.following!==(action==='follow')||
                   result.version!==oldVersion+1){
                  // A successful write may return a malformed 200 response.
                  // Keep the button disabled until a fresh authorized GET.
                  const mismatch=new Error('Takip sonucu doğrulanamadı');
                  mismatch.uncertain=true;
                  throw mismatch;
                }
                following=result.following;version=result.version;label();
                feedback.textContent=following?
                  'Bu işletme mağazayı takip ediyor. Özel fiyat veya ödeme hakkı verilmedi.':
                  'Bu işletme mağazayı takipten çıktı.';
              }catch(error){
                if(!current())return;
                uncertain=!!error.uncertain;
                feedback.textContent=uncertain?
                  'Sonuç belirsiz; yeniden göndermeyin. Ürünleri güncelleyerek kontrol edin.':
                  error.httpStatus===409?
                    'Takip durumu değişmiş; Ürünleri güncelleyerek kontrol edin.':
                    'Takip işlemi reddedildi. Güncel yetkiyi ve mağazayı kontrol edin.';
              }finally{
                if(current()&&!uncertain)button.disabled=false;
              }
            };
          }catch(error){
            if(current())followRow.remove();
          }
        })();
      }
      buyerCatalogPage=page;
      previous.disabled=page===0;next.disabled=page===4;
      statusEl.textContent='Mağaza dilimi '+(page+1)+'/5. '+
        (root.children.length
          ? 'İzinli ürünler ve varsa mağazaya özel TRY referansları gösteriliyor.'
          : 'Bu dilimde gösterilebilir ürün yok; diğer dilimler ayrıca kontrol edilebilir.')+
        ' Vergi, kur dönüşümü ve ödeme kapalıdır.';
      panel.hidden=false;
    }catch(e){
      if(seq!==buyerCatalogRequest||request!==organizationRequest||currentOrg!==org)return;
      root.replaceChildren();panel.hidden=true;
      previous.disabled=true;next.disabled=true;
      statusEl.textContent='';
    }
  }
  el('buyer-catalog-prev').onclick=()=>{
    if(currentOrg&&buyerCatalogPage>0&&!el('buyer-catalog-panel').hidden)
      void buyerCatalog(currentOrg,organizationRequest,buyerCatalogPage-1);
  };
  el('buyer-catalog-next').onclick=()=>{
    if(currentOrg&&buyerCatalogPage<4&&!el('buyer-catalog-panel').hidden)
      void buyerCatalog(currentOrg,organizationRequest,buyerCatalogPage+1);
  };
  el('buyer-catalog-refresh').onclick=()=>{
    if(currentOrg)void buyerCatalog(currentOrg,organizationRequest);
  };
  el('buyer-context-refresh').onclick=()=>{
    if(currentOrg)void buyerContext(currentOrg,organizationRequest);
  };
  el('buyer-customer-check').onclick=async()=>{
    const org=currentOrg,request=organizationRequest;
    const statusEl=el('buyer-customer-status');
    if(!org||document.hidden||el('workspace').hidden||
       el('buyer-context-panel').hidden)return;
    statusEl.textContent='Müşteri bağı kontrol ediliyor…';
    try{
      const result=await api('/organization/buyer-context?organization_id='+
        encodeURIComponent(org)+'&customer=verified');
      if(org!==currentOrg||request!==organizationRequest||
         document.hidden||el('workspace').hidden)return;
      if(result.organization_id!==org||result.status!=='buyer_customer_verified'||
         result.checkout_ready!==false)throw new Error('Müşteri bağı doğrulanamadı');
      statusEl.textContent='Kuruluş izni ve mevcut müşteri bağınız doğrulandı. Sepet ve ödeme hâlâ kapalı.';
    }catch(e){
      if(org===currentOrg&&request===organizationRequest)
        statusEl.textContent='Müşteri bağı doğrulanamadı. Bu kuruluş adına alışverişe geçilemiyor.';
    }
  };
  let buyerPermissionRequest=0;
  function clearBuyerPermissions(){
    buyerPermissionRequest++;
    el('buyer-grants-panel').hidden=true;
    el('buyer-grants-list').replaceChildren();
    el('buyer-grants-status').textContent='';
    const f=el('buyer-grants-form');
    if(typeof f.querySelectorAll==='function'){
      for(const select of f.querySelectorAll('select'))
        if(typeof select.replaceChildren==='function')select.replaceChildren();
      for(const button of f.querySelectorAll('button'))button.disabled=true;
    }
  }
  async function buyerPermissions(org,request,keepOutcome=false){
    if(request!==organizationRequest||currentOrg!==org||document.hidden||
       el('workspace').hidden)return;
    const seq=++buyerPermissionRequest,statusEl=el('buyer-grants-status');
    const form=el('buyer-grants-form'),root=el('buyer-grants-list');
    if(!form||!form.elements||typeof form.elements.namedItem!=='function')return;`;
