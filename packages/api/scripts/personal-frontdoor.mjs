import http from 'node:http'
import https from 'node:https'
import {readFileSync} from 'node:fs'
import {createRequire} from 'node:module'
import {pathToFileURL} from 'node:url'
// Node 24's supported type-stripping loads these CJS .ts contracts via createRequire without MODULE_TYPELESS_PACKAGE_JSON reparsing.
const require=createRequire(import.meta.url)
const {ingressConfig}=require('../src/infrastructure/config/ingress-config.ts')
const {signVisitorRateSource,VISITOR_RATE_HEADER}=require('../src/infrastructure/http/visitor-rate-source.ts')

/** Closed method/path relay, never a general-purpose reverse proxy. */
// #482: legacy /personal/* company routes moved to /organization/* (and
// /personal/platform/* to /platform/*). The API stubs return 410 Gone and
// the relay forwards these paths to them (see allowedPublicRequest).
const LEGACY_GONE_PREFIXES={
  '/personal/vehicles':'/organization/vehicles','/personal/memberships':'/organization/memberships',
  '/personal/invitations':'/organization/invitations','/personal/audit-timeline':'/organization/audit-timeline',
  '/personal/notifications':'/organization/notifications','/personal/catalog':'/organization/catalog',
  '/personal/buyer-context':'/organization/buyer-context','/personal/buyer-permissions':'/organization/buyer-permissions',
  '/personal/order-groups':'/organization/order-groups','/personal/return-requests':'/organization/return-requests',
  '/personal/stores':'/organization/stores','/personal/store-applications':'/organization/store-applications',
  '/personal/store-buyer-blocks':'/organization/store-buyer-blocks',
  '/personal/store-draft-permissions':'/organization/store-draft-permissions',
  '/personal/store-follows':'/organization/store-follows',
  '/personal/store-member-connections':'/organization/store-member-connections',
  '/personal/store-owner-closing':'/organization/store-owner-closing',
  '/personal/store-owner-pause':'/organization/store-owner-pause',
  '/personal/store-platform-closing':'/organization/store-platform-closing',
  '/personal/store-platform-closing-email-visit':'/organization/store-platform-closing-email-visit',
  '/personal/store-platform-closing-final-review':'/organization/store-platform-closing-final-review',
  '/personal/store-price-groups':'/organization/store-price-groups',
  '/personal/store-product-permissions':'/organization/store-product-permissions',
  '/personal/store-rename-requests':'/organization/store-rename-requests','/personal/platform':'/platform',
}
export function legacyGoneRequest(method,path){
  // Exact collection paths only (the API stub roots). Subpaths and
  // trailing-slash variants keep the standard ingress denial.
  if(!['GET','POST','PUT','PATCH','DELETE'].includes(method))return null
  return LEGACY_GONE_PREFIXES[path]??null
}
export function allowedPublicRequest(method,path){
  // Legacy moved routes relay to their API stubs, which answer 410 Gone;
  // the relay contract (route exports == relayed paths) stays intact.
  if(legacyGoneRequest(method,path))return true
  const personal={
    '/personal':['GET'], '/personal/session':['GET','POST','DELETE'],
    '/personal/lock':['GET','POST','PUT','DELETE'],
    '/personal/challenge':['POST'], '/personal/register':['POST'], '/personal/organizations':['GET'],
    '/personal/profile':['GET','POST'],
    '/personal/jobs':['GET'],
    '/personal/job-profile':['GET','POST'],
    '/personal/account-deletion':['GET','POST'], '/personal/email-change':['POST'],     '/personal/exceptional-recovery':['POST'], '/personal/appearance':['GET','POST'],
    '/personal/notification-preferences':['GET','POST'],
    '/personal/organization-applications':['GET','POST'],
    '/personal/mfa':['GET','POST'], '/personal/mfa/enroll':['GET','POST'], '/personal/mfa/manage':['POST'],
    '/personal/contexts':['GET'],
    '/personal/links':['GET','POST'],
    '/personal/launcher':['GET','POST'],
  }
  if(personal[path]?.includes(method))return true
  // #482 Aşama 1–2: Organization-scoped routes; extended per phase of the routing refactor.
  const organization={
    '/organization':['GET'],
    '/organization/vehicles':['GET','POST','PATCH','DELETE'],
    '/organization/vehicles/contacts':['GET','POST','DELETE'],
    '/organization/vehicles/orders':['GET','POST','DELETE'],
    '/organization/quotes':['GET','POST','PATCH','DELETE'],
    '/organization/quotes/export':['GET'],
    '/organization/profile':['GET','PATCH'],
    '/organization/memberships':['GET','POST'],
    '/organization/permission-groups':['GET','POST'],
    '/organization/owner-removals':['GET','POST'],
    '/organization/hr':['GET','POST'],
    '/organization/jobs':['GET','POST'],
    '/organization/invitations':['GET','POST'],
    '/organization/launcher':['GET','POST'],
    '/organization/audit-timeline':['GET'],
    '/organization/notifications':['GET','POST'],
    // #482 Aşama 3: Store routes moved from /personal/ to /organization/
    '/organization/store-applications':['GET','POST'],
    '/organization/store-follows':['GET','POST'],
    '/organization/store-buyer-blocks':['POST'],
    '/organization/store-draft-permissions':['GET','POST'],
    '/organization/store-owner-pause':['GET','POST'],
    '/organization/store-owner-closing':['GET','POST'],
    '/organization/store-platform-closing':['GET','POST'],
    '/organization/store-platform-closing-email-visit':['POST'],
    '/organization/store-platform-closing-final-review':['POST'],
    '/organization/store-rename-requests':['GET','POST'],
    '/organization/store-member-connections':['POST'],
    '/organization/product-drafts':['GET','POST'],
    '/organization/store-price-groups':['GET','POST'],
    '/organization/store-product-permissions':['GET','POST'],
    '/organization/stores':['GET'],
    // #482 Aşama 4: Buyer/catalog routes moved from /personal/ to /organization/
    '/organization/catalog':['GET'],
    '/organization/catalog/canonical':['GET'],
    '/organization/contacts':['GET','POST'],
    '/organization/contacts/candidates':['GET'],
    '/organization/contacts/merge':['GET','POST'],
    '/organization/contacts/import':['POST'],
    '/organization/inventory':['GET','POST'],
    '/organization/buyer-context':['GET','POST'],
    '/organization/buyer-permissions':['GET','POST'],
    '/organization/order-groups':['GET'],
    '/organization/return-requests':['GET'],
  }
  if(organization[path]?.includes(method))return true
  // #482 Aşama 5: Platform prefix routes moved from /personal/platform/* to /platform/*
  const platform={
    '/platform':['GET','POST'],
    '/platform/session-policy':['GET','POST'],
    '/platform/smtp':['GET','POST'],
    '/platform/staff-grants':['GET','POST'],
    '/platform/jobs':['GET','POST'],
    '/platform/launcher':['GET','POST'],
    '/platform/stores':['GET','POST'],
    '/platform/store-renames':['GET','POST'],
    '/platform/store-name-transfers':['GET','POST'],
    '/platform/store-closings':['GET','POST'],
    '/platform/store-closing-reviews':['GET','POST'],
    '/platform/store-closing-email-readiness':['GET'],
    '/platform/store-application-policy':['GET','POST'],
    '/platform/organization-applications':['GET','POST'],
    '/platform/catalog-merges':['GET','POST'],
  }
  if(platform[path]?.includes(method))return true
  if(/^\/personal\/jobs\/dajob_[A-Za-z0-9_-]{1,80}$/.test(path) && ['GET','POST'].includes(method))return true
  if(/^\/organization\/contacts\/dacnt_[A-Za-z0-9_-]{1,80}$/.test(path) && ['GET','POST','DELETE'].includes(method))return true
if(/^\/organization\/contacts\/dacnt_[A-Za-z0-9_-]{1,80}\/detail$/.test(path) && method==='GET')return true
  if(/^\/organization\/inventory\/daii_[A-Za-z0-9_-]{1,80}\/(adjust|transfer-to-offer)$/.test(path) && method==='POST')return true
  if(/^\/organization\/(?!(?:store-[a-z0-9-]+|memberships|invitations|vehicles|quotes|profile|launcher|audit-timeline|notifications|catalog|contacts|inventory|buyer-context|buyer-permissions|order-groups|return-requests|product-drafts|stores|permission-groups|owner-removals|hr|jobs)$)(?:[a-z0-9][a-z0-9-]{1,58}[a-z0-9]|daorg_[A-Za-z0-9_-]{1,80})$/.test(path) && method==='GET')return true
  if(/^\/platform\/catalog-merges\/dacpm_[A-Za-z0-9_-]{1,80}\/unmerge$/.test(path) && method==='POST')return true
  // #217 closed AI4B: no unscoped catalog or seller/offer/search relay.
  // Region bootstrap supports the existing welcome/login locale middleware;
  // it contains no authenticated Buyer Organization pricing decision.
  const dashboard=/^\/dashboard(?:\/.*)?$/
  if(method==='GET' && (path==='/store/regions'||['/cloud/auth','/health'].includes(path)||dashboard.test(path)))return true
  if(['GET','POST','OPTIONS'].includes(method) && path==='/auth/verify-email')return true
  if(method==='POST' && (path==='/auth/verification/confirm'||/^\/auth\/(user|member|customer)\/emailpass\/(reset-password|update)$/.test(path)))return true
  if(method==='GET' && path==='/admin/api-keys')return 'machine'
  return false
}
// Never reflect arbitrary Origin or an unrestricted CORS wildcard. The
// storefront must be explicitly included in Medusa's configured STORE_CORS.
function verifiedStorefrontOrigin(origin,env) {
  if(typeof origin!=='string'||!origin)return null
  return (env.STORE_CORS??'').split(',').some(entry=>{
    const allowed=entry.trim()
    try{
      const url=new URL(allowed)
      const local=env.NODE_ENV!=='production' && url.protocol==='http:' &&
        ['localhost','127.0.0.1','[::1]'].includes(url.hostname)
      return allowed===url.origin && allowed===origin &&
        (url.protocol==='https:'||local)
    }catch{return false}
  })?origin:null
}
export function startFrontdoor(env=process.env){
  const config=ingressConfig(env),upstream=config.privateOrigin
  const handler=async(req,res)=>{
    res.setHeader('Cache-Control','no-store')
    res.setHeader('Referrer-Policy','no-referrer')
    if(config.tls)res.setHeader('Strict-Transport-Security','max-age=31536000')
    try{
      const raw=req.url??'',authority=new URL(config.publicOrigin).host
      const securityHeaders=['host','origin','authorization','cookie','content-length','transfer-encoding']
      const names=req.rawHeaders.filter((_,i)=>i%2===0).map(v=>v.toLowerCase())
      const duplicate=securityHeaders.some(name=>names.filter(v=>v===name).length>1)
      const pathOnly=raw.split('?')[0]
      if(!raw.startsWith('/')||/[\\#]/.test(raw)||/%/.test(pathOnly)||raw.includes('//')||pathOnly.split('/').includes('..')||req.headers.host!==authority||duplicate){res.writeHead(400).end();return}
      const url=new URL(raw,config.publicOrigin)
      if(url.origin!==config.publicOrigin){res.writeHead(400).end();return}
      const mode=allowedPublicRequest(req.method,url.pathname)
      if(!mode || mode==='machine'&&!/^Basic /i.test(req.headers.authorization??'')){res.writeHead(401,{'Content-Type':'application/json'}).end('{"message":"Public ingress denied"}');return}
      const verifyEmail=url.pathname==='/auth/verify-email'
      const requestedOrigin=req.headers.origin
      const storeOrigin=verifyEmail?verifiedStorefrontOrigin(requestedOrigin,env):null
      if(verifyEmail && requestedOrigin && !storeOrigin){res.writeHead(403).end();return}
      if(req.method==='OPTIONS'){
        // No general OPTIONS proxy: the one single-use email token workflow
        // only needs a POST JSON browser preflight from a configured storefront.
        const method=req.headers['access-control-request-method']
        const asked=req.headers['access-control-request-headers']
        const requestedHeaders=typeof asked==='string'?asked.split(',').map(x=>x.trim().toLowerCase()):[]
        if(!verifyEmail||!storeOrigin||method!=='POST'||
          requestedHeaders.some(x=>!['content-type','accept'].includes(x))||
          requestedHeaders.includes('')){
          res.writeHead(403).end();return
        }
        res.setHeader('Access-Control-Allow-Origin',storeOrigin)
        res.setHeader('Vary','Origin')
        res.setHeader('Access-Control-Allow-Methods','GET, POST')
        res.setHeader('Access-Control-Allow-Headers','content-type, accept')
        res.writeHead(204).end();return
      }
      if(storeOrigin){
        res.setHeader('Access-Control-Allow-Origin',storeOrigin)
        res.setHeader('Vary','Origin')
      }
      // Both private AI4B catalogue and historical order summary need
      // their own fixed privacy metadata at the public HTTPS boundary.
      // Never blindly forward arbitrary upstream Vary or X-Robots-Tag.
      // #482 Aşama 4: /organization/catalog and /organization/order-groups carry the same
      // privacy contract as their /personal/ predecessors (410 stubs).
      if(req.method==='GET'&&
         ['/organization/catalog','/organization/order-groups'].includes(url.pathname)){
        res.setHeader('Vary','Cookie')
        res.setHeader('X-Robots-Tag','noindex, nofollow, noarchive')
      }
      const headers={}
      for(const key of ['origin','content-type','cookie','x-csrf-token','x-publishable-api-key'])if(typeof req.headers[key]==='string')headers[key]=req.headers[key]
      // Only purpose-bound password reset and scoped machine auth need this
      // header. No browser actor header or seller context is forwarded.
      if(mode==='machine'||url.pathname.endsWith('/emailpass/update'))headers.authorization=req.headers.authorization??''
      // Rate-limit source is derived ONLY from the public TLS socket. Never
      // forward incoming X-Forwarded-For or an incoming visitor-rate header.
      // The short-lived proof contains no raw client address and uses the
      // existing cookie secret with a distinct cryptographic purpose.
      if(req.method==='POST'&&['/personal/session','/personal/register','/personal/lock'].includes(url.pathname))
        headers[VISITOR_RATE_HEADER]=signVisitorRateSource(
          req.socket.remoteAddress,env.COOKIE_SECRET??'',req.method,url.pathname)
      // The privacy observer retains the same session authorization as normal reads.
      if(req.method==='GET'&&url.pathname==='/personal/organizations'&&req.headers['x-da-observe']==='1')headers['x-da-observe']='1'
      const chunks=[];let size=0
      for await(const chunk of req){size+=chunk.length;if(size>65536){res.writeHead(413).end();return}chunks.push(chunk)}
      const upstreamPath=url.pathname==='/dashboard'?'/dashboard/':url.pathname
      const response=await fetch(upstream+upstreamPath+url.search,{method:req.method,headers,redirect:'manual',signal:AbortSignal.timeout(config.upstreamTimeoutMs),...(size?{body:Buffer.concat(chunks)}:{})})
      // Do not rewrite auth payloads to hide tokens. Only routes whose native
      // contracts are safe are reachable at all; redirects fail closed.
      if(response.status>=300&&response.status<400){
        const loc=response.headers.get('location')??''
        if(loc.endsWith('/dashboard/')||loc==='/dashboard/'){res.writeHead(302,{'Location':'/dashboard/'}).end();return}
        res.writeHead(502).end();return
      }
      for(const key of ['content-type','content-security-policy','x-content-type-options'])if(response.headers.has(key))res.setHeader(key,response.headers.get(key))
      const cookies=response.headers.getSetCookie();if(cookies.length)res.setHeader('Set-Cookie',cookies)
      res.writeHead(response.status);res.end(Buffer.from(await response.arrayBuffer()))
    }catch(err){if(!res.headersSent)res.writeHead(503,{'Content-Type':'application/json'});res.end('{"message":"Service unavailable"}')}
  }
  const server=config.tls?https.createServer({key:readFileSync(config.key),cert:readFileSync(config.cert),minVersion:'TLSv1.2'},handler):http.createServer(handler)
  server.requestTimeout=20000;server.headersTimeout=10000
  server.listen(config.port,config.host,()=>console.log('Validated front door listener ready'))
  return server
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)startFrontdoor()
