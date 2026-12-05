// Kişisel konsol istemci betiği alt modülü: stores/part-1.ts
export const scriptStoresPart1: string = `  function clearProductPermissions(){
    productPermissionRequest++;
    el('product-grants-panel').hidden=true;
    el('product-grants-list').replaceChildren();
    el('product-grants-status').textContent='';
    el('product-grants-effective').textContent='';
    const form=el('product-grants-form');
    // Fake DOMs in non-browser unit contracts may not implement querySelectorAll.
    if(typeof form.querySelectorAll==='function'){
      for(const select of form.querySelectorAll('select'))select.replaceChildren();
      for(const button of form.querySelectorAll('button'))button.disabled=true;
    }
  }
  function clearOrganizationStores(){
    clearStoreRename();
    clearStoreBlock();
    clearProductPermissions();
    clearBuyerPermissions();
    clearStoreDraftPermissions();
    clearBuyerContext();
    clearBuyerFollowList();
    clearProductDraft();
    storeRequest++;
    el('org-stores-panel').hidden=true;
    el('org-stores').replaceChildren();
    el('org-stores-status').textContent='';
    el('org-stores-refresh').hidden=true;
    applicationRequest++;
    el('store-application-panel').hidden=true;
    el('store-application-list').replaceChildren();
    el('store-application-status').textContent='';
    el('store-application-form').hidden=true;
    el('store-draft-form').hidden=true;
    const draftForm=el('store-draft-form');
    if(typeof draftForm.reset==='function')draftForm.reset();
    const draftSubmit=typeof draftForm.querySelector==='function'?draftForm.querySelector('button[type=submit]'):null;
    if(draftSubmit)draftSubmit.disabled=false;
    const form=el('store-application-form');
    if(typeof form.reset==='function')form.reset();
    const submit=typeof form.querySelector==='function'?form.querySelector('button'):null;
    if(submit)submit.disabled=false;
    applicationKey='';applicationRole='';storeDraftKey='';storeDraftVersion=0;
  }
`;
