import {assert, B06Chrome, read, write} from "./helpers-platform-closing-appeal";
export async function verifyCrossSessionClosingReason(input:{
  browser:B06Chrome;staff:B06Chrome;reason:string;ownerOrgName:string;
  foreignOrgName:string;privatePath:string;
  ownerEmail:string;ownerPassword:string;ownerPersonId:string;
  foreignEmail:string;foreignPassword:string;foreignPersonId:string;
}):Promise<void>{
  const {browser,staff,reason,ownerOrgName,foreignOrgName,privatePath,
    ownerEmail,ownerPassword,ownerPersonId,
    foreignEmail,foreignPassword,foreignPersonId}=input
  assert.equal(await browser.eval("document.getElementById('store-platform-appeal-reason').textContent"),
    "Platform karar gerekçesi: "+reason)
  // Verify the outgoing Organization document is concealed by its real pagehide
  // handler before navigating to the separately rendered personal document.
  // Only a bounded boolean is carried across the test navigation, never the reason.
  await browser.callFunction("function(reason){sessionStorage.removeItem('__b22ClosingConcealed');window.addEventListener('pagehide',()=>{sessionStorage.setItem('__b22ClosingConcealed',String(document.getElementById('store-platform-appeal-reason').textContent===''&&document.getElementById('store-platform-appeal-panel').hidden&&!document.body.textContent.includes(reason)))},{once:true})}",reason)
  await browser.openWorkspace("/personal")
  assert.equal(await browser.eval("sessionStorage.getItem('__b22ClosingConcealed')"),"true")
  await browser.eval("sessionStorage.removeItem('__b22ClosingConcealed');true")
  // Simulate only the previous authenticated email-result DOM rendering.
  // No mailbox delivery or appeal timer is triggered by this synthetic canary.
  await browser.eval("(()=>{const panel=document.getElementById('platform-closing-email-link-panel');"+
    "panel.hidden=false;document.getElementById('platform-closing-email-link-status').textContent="+
    JSON.stringify("Mağaza kapatma kararının gerekçesi: "+reason)+
    ";document.getElementById('platform-closing-email-link-open').hidden=true;return true})()")
  const assertCleared=async()=>{
    const state=await browser.eval("({"+
      "ownerPresent:!!document.getElementById('store-platform-appeal-panel'),"+
      "ownerReason:document.getElementById('store-platform-appeal-reason')?.textContent??'',"+
      "ownerHidden:document.getElementById('store-platform-appeal-panel')?.hidden??true,"+
      "mailPresent:!!document.getElementById('platform-closing-email-link-panel'),"+
      "mailReason:document.getElementById('platform-closing-email-link-status')?.textContent??'',"+
      "mailHidden:document.getElementById('platform-closing-email-link-panel')?.hidden??true,"+
      "bodyHasReason:document.body.textContent.includes("+JSON.stringify(reason)+")})")
    const organization=await browser.eval("location.pathname.startsWith('/organization')")
    assert.deepEqual(state,{ownerPresent:organization,ownerReason:"",ownerHidden:true,
      mailPresent:!organization,mailReason:"",mailHidden:true,bodyHasReason:false},
      "No old private reason may survive in the page, even in hidden DOM")
  }
  const loginExisting=async(email:string,password:string,personId:string,
    otpSource:B06Chrome)=>{
    await browser.input("#login input[name=email]",email)
    await browser.input("#login input[name=password]",password)
    await browser.click("#login button")
    try{
      await browser.wait("!document.getElementById('challenge').hidden")
    }catch(err){
      const status=await browser.eval("document.getElementById('status')?.textContent||''")
      const loginHidden=await browser.eval("document.getElementById('login')?.hidden")
      const wsHidden=await browser.eval("document.getElementById('workspace')?.hidden")
      const recent=browser.http.slice(-6).map(r=>`${r.method} ${r.path} -> ${r.status}`).join("; ")
      throw new Error(`loginExisting(${personId}) challenge timeout; status=${JSON.stringify(status)} loginHidden=${loginHidden} wsHidden=${wsHidden} recent=[${recent}] (${err instanceof Error ? err.message : String(err)})`)
    }
    await browser.input("#challenge input[name=code]",await otpSource.nextLoginOtp())
    await browser.click("#challenge button")
    await browser.wait("!document.getElementById('workspace').hidden&&"+
      "document.getElementById('person').textContent==="+JSON.stringify("Person: "+personId))
  }
  await browser.click("#logout")
  await browser.wait("!document.getElementById('login').hidden&&"+
    "document.getElementById('workspace').hidden")
  await assertCleared()
  // This private route deliberately uses 403 for missing or unauthorized
  // sessions, not a distinct 401 that could disclose authentication state.
  assert.equal((await read(browser,privatePath)).status,403,
    "Anonymous access must receive the route's existing generic denial")
  await loginExisting(foreignEmail,foreignPassword,foreignPersonId,staff)
  await assertCleared()
  assert.equal((await read(browser,privatePath)).status,403,
    "Other Person must not read the first Owner's private closing")
  await browser.select(foreignOrgName,"owner")
  await assertCleared()
  await browser.click("#logout")
  await browser.wait("!document.getElementById('login').hidden&&"+
    "document.getElementById('workspace').hidden")
  await assertCleared()
  await loginExisting(ownerEmail,ownerPassword,ownerPersonId,browser)
  await browser.select(ownerOrgName,"owner")
  await browser.wait("!document.getElementById('store-platform-appeal-panel').hidden&&"+
    "document.getElementById('store-platform-appeal-reason').textContent==="+
    JSON.stringify("Platform karar gerekçesi: "+reason))
  assert.equal((await read(browser,privatePath)).status,200,
    "Only a new authorized Owner GET restores the private reason")
  process.stdout.write("PASS B22 Chrome/HTTPS/PG16: Owner A real private closing GET, split document pagehide and real logout clear old reason and synthetic email-result DOM; Person B real password+MFA login sees no private text and Gamma GET403; Owner A fresh login re-reads authorized reason\n")
}


/**
 * #307 P2: the same native Person is both platform Staff and a protected
 * Store Owner. Force a real Seller advisory wait, then start Staff for that
 * Person. Staff must wait for session/epoch behind Owner rather than hold
 * session while also waiting on Seller. Both real HTTPS mutations are denied
 * for an already-closed Store; no private data or ledger write may change.
 */
