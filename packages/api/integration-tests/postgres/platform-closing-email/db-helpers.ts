import assert from "node:assert/strict"
import { createServer } from "node:net"

type Pg = { unsafe(query:string,params?:readonly unknown[]):Promise<any[]>; begin<T>(work:(tx:Pg)=>Promise<T>):Promise<T> }

const url=new URL(process.env.PG_MFA_TEST_URL??"postgres://invalid/invalid")
if(process.env.CI!=="true" || process.env.GITHUB_ACTIONS!=="true" ||
  process.env.GITHUB_EVENT_NAME!=="pull_request" ||
  process.env.PG_MFA_TEST_SENTINEL!=="mfa-pg16-disposable-ci-v1" ||
  url.protocol!=="postgres:" || url.hostname!=="127.0.0.1" ||
  url.port!=="5432" || url.username!=="mfa_test" ||
  url.password!=="ci-disposable-only-not-a-real-secret" ||
  url.pathname!=="/mfa_ci_ephemeral")
  throw Error("REFUSED: B22 closing-email test requires task-only disposable PG16")
const sqlDriver=(globalThis as any).Bun?.SQL
if(typeof sqlDriver!=="function")throw Error("Bun native PG driver unavailable")
const db=new sqlDriver(url.toString())
// CI-only worker-pool override; the fixture's independent q() remains free
// to observe locks while the 2-slot worker pool is fully occupied.
let activeWorkerPool:Pg=db
const q=(statement:string,params:unknown[]=[])=>db.unsafe(statement,params)
function bind(tx:Pg,statement:string,params:unknown[]=[]){
  let n=0
  const sql=statement.replace(/\?/g,()=>"$"+(++n))
  assert.equal(n,params.length,"Bound SQL parameters")
  return tx.unsafe(sql,params)
}
async function insertOutbox(tx:Pg,id:string,item:any){
  const e=item.envelope,a=e.actor
  return bind(tx,"insert into da_audit_outbox "+
    "(id,source_audit_event_id,source_module,envelope_version,envelope,status) "+
    "values (?,?,?,?,"+
    "jsonb_build_object('version',?::integer,'source_module',?::text,"+
    "'source_audit_event_id',?::text,'organization_id',?::text,"+
    "'actor',jsonb_build_object('person_id',?::text,'type',?::text,'id',?::text,'role_context',?::text),"+
    "'action',?::text,'resource',?::text,'target_id',?::text,'occurred_at',?::text),?) returning *",[
    id,item.source_audit_event_id,item.source_module,item.envelope_version,
    e.version,e.source_module,e.source_audit_event_id,e.organization_id,
    a.person_id,a.type,a.id,a.role_context,
    e.action,e.resource,e.target_id,e.occurred_at,item.status
  ])
}
type TestBarrier={entered:Promise<void>;proceed:Promise<void>;
  arrive:()=>void;release:()=>void}
function testBarrier():TestBarrier{
  let arrive!:()=>void,release!:()=>void
  const entered=new Promise<void>(resolve=>{arrive=resolve})
  const proceed=new Promise<void>(resolve=>{release=resolve})
  return {entered,proceed,arrive,release}
}
async function waitForBarrier(p:Promise<void>,label:string){
  let timeout:ReturnType<typeof setTimeout>|undefined
  try{
    await Promise.race([p,new Promise<void>((_,reject)=>{
      timeout=setTimeout(()=>reject(Error("Timed out awaiting "+label)),10000)
    })])
  }finally{if(timeout)clearTimeout(timeout)}
}

export { db, q, bind, insertOutbox, testBarrier, waitForBarrier, activeWorkerPool }
export type { Pg }
