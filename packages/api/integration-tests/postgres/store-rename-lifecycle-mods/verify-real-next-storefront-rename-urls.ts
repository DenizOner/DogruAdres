import type { MedusaContainer } from "@medusajs/framework/types"
import type { StoreRenameQuery } from "./helpers"
import {assert, createRequire, ApiLoader, expressLoader, spawn, getFreePort, waitForLoopback, killProcess, mkdirSync, cpSync, copyFileSync, symlinkSync, existsSync, openSync, readFileSync, writeFileSync, closeSync, join, dirname, plainServer, createRegionsWorkflow} from "./helpers"

type B22Container = MedusaContainer
type StoreRenameHistoryRow = {
  old_name: string
  old_handle: string
  proposed_name: string
  proposed_handle: string
}
type NativeSellerRecord = {
  id: string
  handle: string
  name: string
}
type NativeSellerService = {
  listSellers(query: { id: string }): Promise<NativeSellerRecord[]>
}
type ScopedNativeRequest = {
  method: string
  path: string
  scope?: B22Container
}
type NativeResponse = {
  status(code: number): NativeResponse
  end(): void
}

export async function verifyRealNextStorefrontRenameUrls(
  container:B22Container,blockedOrigin:string,publishableKey:string,
  storeId:string,temporaryDirectory:string,
  q:StoreRenameQuery
):Promise<void>{
  const rows=await q("select old_name,old_handle,proposed_name,proposed_handle "+
    "from da_store_rename_request where seller_id=$1 and status='approved' "+
    "order by approved_at desc,id desc",[storeId]) as StoreRenameHistoryRow[]
  assert.ok(rows.length>=2,
    "Native Storefront proof requires at least two preserved approved renames")
  // Repeated A->B->C->B->D is valid history, not a provenance conflict.
  // The entire ordered chain must still be contiguous and immutable; never
  // force a fixed total or hide older rows to make the native URL test pass.
  for(let i=0;i<rows.length-1;i++){
    assert.equal(rows[i].old_name,rows[i+1].proposed_name,
      "Every newer approved name must descend from the preceding historical name")
    assert.equal(rows[i].old_handle,rows[i+1].proposed_handle,
      "Every newer approved URL must descend from the preceding historical URL")
  }
  const rename=rows[0]
  // MedusaContainer.resolve is intentionally generic and returns unknown when
  // the registration token is a string; assert only the native API this test
  // actually consumes instead of widening the container type.
  const sellerService=container.resolve("seller") as NativeSellerService
  const original=(await sellerService.listSellers({id:storeId}))[0]
  assert.equal(original.id,storeId)
  assert.equal(original.handle,rename.proposed_handle)
  assert.equal(original.name,rename.proposed_name)
  assert.notEqual(rename.old_handle,rename.proposed_handle)
  // The actual Storefront main layout checks country-to-Region mapping
  // before rendering any Seller page. Create a disposable supported Medusa
  // Region only if this isolated PG16 run does not already contain Germany.
  const regionService=container.resolve("region")
  const regions=await regionService.listRegions({},{relations:["countries"]})
  if(!regions.some(region=>region.countries?.some(country=>country.iso_2==="de"))){
    const {result:[testRegion]}=await createRegionsWorkflow(container).run({
      input:{regions:[{name:"B22 task-only Next HTTP locale",
        currency_code:"eur",countries:["de"],
        payment_providers:["pp_system_default"]}]}
    })
    assert.ok(testRegion?.id)
  }
  assert.match(rename.old_handle,/^[a-z0-9][a-z0-9-]*$/)
  assert.match(rename.proposed_handle,/^[a-z0-9][a-z0-9-]*$/)
  assert.match(blockedOrigin,/^http:\/\/127\.0\.0\.1:\d+$/)
  assert.ok(publishableKey.length>20)
  const liveIngress=await fetch(blockedOrigin+"/store/sellers?handle="+
    encodeURIComponent(rename.proposed_handle),{
    headers:{"x-publishable-api-key":publishableKey},
    redirect:"manual",signal:AbortSignal.timeout(15000)
  })
  assert.equal(liveIngress.status,401,
    "DoğruAdres native public Seller ingress stays denied by approved policy")

  // A private, disposable read-only native API proves the genuine Mercur
  // route and Next renderer without changing the product's 401 boundary.
  // Only public Seller/Offer/Region/Category GET routes may reach the disposable native loader; every other method/path is denied.
  const requireFramework=createRequire(require.resolve("@medusajs/framework"))
  const express=requireFramework("express")
  const nativeApp=express()
  nativeApp.disable("x-powered-by")
  nativeApp.use((req:ScopedNativeRequest,res:NativeResponse,next:()=>void)=>{
    if(req.method!=="GET"||
       !/^\/store\/(sellers|offers|regions|product-categories)(?:\/|$)/.test(req.path)){
      res.status(404).end();return
    }
    ;(req as ScopedNativeRequest).scope=container.createScope()
    next()
  })
  const nativeRuntime=await expressLoader({app:nativeApp,container})
  const nativeServer=plainServer(nativeApp)
  try{
    await new ApiLoader({app:nativeApp,container,sourceDir:[
      join(dirname(require.resolve("@medusajs/medusa")),"api"),
      join(dirname(require.resolve("@mercurjs/core")),"api")
    ]}).load()
    await new Promise<void>((resolve,reject)=>{
      nativeServer.once("error",reject)
      nativeServer.listen(0,"127.0.0.1",resolve)
    })
    const backendOrigin="http://127.0.0.1:"+
      (nativeServer.address() as {port:number}).port
    const nativeSeller=async(handle:string)=>{
    const url=backendOrigin+"/store/sellers?"+new URLSearchParams({
      handle,fields:"id,name,handle"
    })
    const response=await fetch(url,{redirect:"manual",
      headers:{"x-publishable-api-key":publishableKey},
      signal:AbortSignal.timeout(15000)})
    assert.equal(response.status,200,"Native public Seller query must succeed")
    const data=await response.json() as {sellers?:Array<{
      id:string;name:string;handle:string
    }>}
    assert.ok(Array.isArray(data.sellers),"Native Seller list response")
    return data.sellers!
  }
  assert.equal((await nativeSeller(rename.old_handle)).length,0,
    "The former Seller.handle may not resolve to a live Seller")
  const nativeNew=await nativeSeller(rename.proposed_handle)
  assert.equal(nativeNew.length,1)
  assert.equal(nativeNew[0].id,storeId)
  assert.equal(nativeNew[0].name,rename.proposed_name)

  // Next's first real Seller request initializes its country/Region middleware.
  // A favicon-only readiness probe does not exercise this actual dependency.
  // Verify the real installed Medusa GET and German country mapping before
  // attributing a transient 500 to Seller rename or weakening HTTP assertions.
  const nativeRegions=await fetch(backendOrigin+"/store/regions",{
    headers:{"x-publishable-api-key":publishableKey},
    signal:AbortSignal.timeout(15000)
  })
  assert.equal(nativeRegions.status,200,
    "Disposable native Medusa Regions GET must work before Next's first page")
  const regionBody=await nativeRegions.json() as {regions?:Array<{
    countries?:Array<{iso_2?:string}>
  }>}
  assert.ok(regionBody.regions?.some(region=>
    region.countries?.some(country=>country.iso_2==="de")),
    "Disposable native Medusa Regions GET must expose the real de locale")

  const root=join(process.cwd(),"../../apps/storefront")
  const snapshot=join(temporaryDirectory,"b22-real-next-storefront")
  mkdirSync(snapshot,{recursive:false,mode:0o700})
  cpSync(join(root,"src"),join(snapshot,"src"),{recursive:true})
  for(const name of ["package.json","tsconfig.json","postcss.config.mjs",
    "tailwind.config.ts","next.config.ts"])
    copyFileSync(join(root,name),join(snapshot,name))
  // Copy Next's generated type reference only when the workspace has it;
  // the disposable snapshot must not cause Next to mutate the source checkout.
  if(existsSync(join(root,"next-env.d.ts")))
    copyFileSync(join(root,"next-env.d.ts"),join(snapshot,"next-env.d.ts"))
  if(existsSync(join(root,"public")))
    symlinkSync(join(root,"public"),join(snapshot,"public"),"dir")
  const workspaceModules=join(root,"node_modules")
  const rootModules=join(process.cwd(),"../../node_modules")
  const installed=existsSync(workspaceModules)?workspaceModules:rootModules
  assert.ok(existsSync(installed),"Existing frozen-lockfile Next dependencies")
  symlinkSync(installed,join(snapshot,"node_modules"),"dir")

  const port=await getFreePort()
  const origin="http://127.0.0.1:"+port
  const logPath=join(temporaryDirectory,"b22-next-storefront.log")
  const fd=openSync(logPath,"wx",0o600)
  // Reuse B20's proven programmatic Next.js server setup rather than
  // launching the app's Turbopack development script from a scratch tree.
  const childScript=join(temporaryDirectory,"b22-next-server.cjs")
  writeFileSync(childScript,[
    "const fs=require('node:fs'),http=require('node:http'),path=require('node:path');",
    "const {createRequire}=require('node:module');",
    "const requireNext=createRequire(path.join(process.cwd(),'package.json'));",
    "const next=requireNext('next');",
    "const port=Number(process.env.B22_NEXT_PORT);",
    "const app=next({dev:true,dir:process.cwd(),hostname:'127.0.0.1',port});",
    "(async()=>{",
    "await app.prepare();",
    "const server=http.createServer(app.getRequestHandler());",
    "server.listen(port,'127.0.0.1');",
    "const close=async()=>{server.close();await app.close();process.exit(0)};",
    "process.on('SIGTERM',close);",
    "})().catch(error=>{console.error(error);process.exit(1)});"
  ].join("\n"),{flag:"wx",mode:0o600})
  const child=spawn("node",[childScript],{
    cwd:snapshot,
    stdio:["ignore",fd,fd],
    detached:process.platform!=="win32",
    // No auth cookie, Staff credential, DB URL, application secret, or
    // production configuration is forwarded to the public Next runtime.
    env:{PATH:process.env.PATH??"",HOME:process.env.HOME??"",
      NODE_ENV:"development",CI:"true",NEXT_TELEMETRY_DISABLED:"1",
      B22_NEXT_PORT:String(port),
      MEDUSA_BACKEND_URL:backendOrigin,
      NEXT_PUBLIC_MEDUSA_PUBLISHABLE_KEY:publishableKey,
      NEXT_PUBLIC_DEFAULT_REGION:"de",
      NEXT_PUBLIC_BASE_URL:origin,
      NEXT_PUBLIC_VENDOR_URL:origin,
      NEXT_PUBLIC_SITE_NAME:"B22 disposable Storefront"}
  })
  try{
  const readSafeNextDiagnostics=(html="")=>{
    const log=readFileSync(logPath,"utf8")
    const categories = [
      ["dependency-resolution",/Cannot find module|Module not found/i],
      ["next-compilation",/Failed to compile|Compilation failed|Build failed/i],
      ["port-conflict",/EADDRINUSE/i],
      ["backend-connection",/ECONNREFUSED|ECONNRESET|ETIMEDOUT|fetch failed/i],
      ["region-resolution",/No regions found|Region not found|Error fetching regions|Middleware\.ts: Error fetching regions/i],
      ["backend-http",/Status code:\s*[45]\d\d|Request failed/i],
      ["runtime-error",/TypeError:|ReferenceError:|SyntaxError:|RangeError:/i]
    ] as const
    const matchedCategories=categories
      .filter(([,pattern])=>pattern.test(log))
      .map(([name])=>name)
    // Emit only a few sanitized error headings. Never emit HTML, request URLs,
    // environment values, API keys, cookies, database URLs or raw stack dumps.
    const safeErrorLines=log.split(/\r?\n/)
      .filter(line=>/TypeError:|ReferenceError:|SyntaxError:|RangeError:|Error:|Failed to compile|Module not found|Cannot find module|No regions found|Region not found|Status code:/i.test(line))
      .map(line=>line
        .replaceAll("\u001b","")
        .replace(/https?:\/\/[^\s"'<>]+/g,"[URL]")
        .replace(/postgres(?:ql)?:\/\/[^\s"'<>]+/gi,"[DATABASE_URL]")
        .replace(/\bBearer\s+[^\s"'<>]+/gi,"Bearer [REDACTED]")
        .replace(/\bpk_[A-Za-z0-9_-]{12,}\b/g,"[PUBLISHABLE_KEY]")
        .replace(/[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}/g,"[EMAIL]")
        .replace(/\/home\/runner\/[^\s)]+/g,"[PATH]")
        .slice(0,320))
      .slice(-6)
    const digest=html.match(/"digest"\s*:\s*"([A-Za-z0-9_-]{6,80})"/)?.[1]??null
    return {categories:matchedCategories,safeErrorLines,nextErrorOverlay:html.includes("nextjs-portal"),errorDigest:digest}
  }
    try{
      await waitForLoopback(async()=>{
        if(child.exitCode!==null||child.signalCode!==null)
          throw new Error("Real Next.js process exited before startup")
        try{
          const response=await fetch(origin+"/favicon.ico",{
            redirect:"manual",signal:AbortSignal.timeout(2000)})
          await response.arrayBuffer()
          return response.status>=200
        }catch{return false}
      },90000,"B22 task-only actual Next.js startup")
    }catch{
      // Only a fixed non-sensitive error category is allowed out of this
      // ephemeral log. Do not expose request URLs, env, token or HTML.
      const diagnostics=readSafeNextDiagnostics()
      process.stderr.write("B22_NEXT_STARTUP_DIAGNOSTIC "+JSON.stringify(diagnostics)+"\n")
      throw new Error("Isolated Next.js startup failed; categories="+
        (diagnostics.categories.join(",")||"unclassified"))
    }
    const requestPage=async(handle:string)=>{
      const response=await fetch(origin+"/de/sellers/"+encodeURIComponent(handle),{
        redirect:"manual",
        headers:{accept:"text/html",
          "user-agent":"Mozilla/5.0 Chrome/120.0.0.0 Safari/537.36"},
        signal:AbortSignal.timeout(120000)
      })
      const html=await response.text()
      return {status:response.status,location:response.headers.get("location"),
        contentType:response.headers.get("content-type"),html}
    }
    const former=await requestPage(rename.old_handle)
    if(former.status!==404){
      // This is a read-only diagnostic of a disposable test process. Never
      // publish raw Next output, HTTP bodies, paths, tokens, or environment.
      const diagnostics=readSafeNextDiagnostics(former.html)
      // A fresh direct native Regions read distinguishes a Next rendering or
      // middleware fault from an unavailable local Medusa Region endpoint.
      const probe=await fetch(backendOrigin+"/store/regions",{
        headers:{"x-publishable-api-key":publishableKey},
        signal:AbortSignal.timeout(15000)
      }).then(response=>response.status).catch(()=>0)
      process.stderr.write("B22_NEXT_HTTP_DIAGNOSTIC "+JSON.stringify({
        requestedHandle:"former",status:former.status,redirectPresent:Boolean(former.location),
        contentType:former.contentType,nativeRegionsStatus:probe,...diagnostics
      })+"\n")
      throw new Error("Isolated legacy Store HTTP status "+former.status+
        " (expected 404, no redirect); next_categories="+
        (diagnostics.categories.join(",")||"unclassified")+
        "; native_regions_status="+probe)
    }
    assert.equal(former.location,null,"Former Store URL may not redirect")
    assert.equal(former.status,404,
      "Real Next.js HTTP must return 404, not streamed not-found HTTP 200")
    const current=await requestPage(rename.proposed_handle)
    if(current.status!==200){
      const diagnostics=readSafeNextDiagnostics(current.html)
      process.stderr.write("B22_NEXT_HTTP_DIAGNOSTIC "+JSON.stringify({
        requestedHandle:"current",status:current.status,
        redirectPresent:Boolean(current.location),contentType:current.contentType,
        ...diagnostics
      })+"\n")
    }
    assert.equal(current.location,null,"New Store URL may not redirect")
    assert.equal(current.status,200,"New Store URL must render HTTP 200")
    assert.match(current.contentType??"",/^text\/html/)
    assert.ok(current.html.includes(rename.proposed_name),
      "The currently approved Seller must render its actual name")
    const persisted=(await sellerService.listSellers({id:storeId}))[0]
    assert.equal(persisted.id,nativeNew[0].id)
    assert.equal(persisted.handle,rename.proposed_handle)
    process.stdout.write("PASS B22 isolated Next.js/native Mercur HTTP/PG16: ingress 401 preserved; old handle 404 no redirect; new handle 200 same Seller ID\n")
  }finally{
    if(child.pid){
      if(process.platform!=="win32"){
        try{process.kill(-child.pid,"SIGTERM")}catch{killProcess(child)}
      }else killProcess(child)
      await waitForLoopback(async()=>
        child.exitCode!==null||child.signalCode!==null,
        10000,"B22 isolated Next.js process shutdown")
    }
    closeSync(fd)
  }
  }finally{
    if(nativeServer.listening)
      await new Promise<void>(resolve=>nativeServer.close(()=>resolve()))
    await nativeRuntime.shutdown()
  }
}

/** Final-head real Chrome + native Medusa + isolated PG16 acceptance of the
 * previously saved Member draft. A separate helper keeps the existing large
 * B22 program inside TypeScript's per-function control-flow analysis limit.
 */

