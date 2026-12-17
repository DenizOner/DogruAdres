/**
 * B22 independent Redis Cart recovery fixture.
 * Runs only in a random disposable PostgreSQL 16 database and job-owned Redis.
 */
import assert from "node:assert/strict"
import { randomBytes } from "node:crypto"
import { createServer as plainServer } from "node:http"
import { createRequire } from "node:module"
import { dirname, join } from "node:path"
import { Client } from "@medusajs/framework/pg"
import { approveSellerWorkflow, createOffersWorkflow, createProductsWorkflow, linkSellerRegionsWorkflow } from "@mercurjs/core/workflows"
import { createShippingProfilesWorkflow } from "@medusajs/medusa/core-flows"
import { createPersonalHttpApp } from "../../src/scripts/personal-http-runtime"
import { otp } from "./managed-chrome-browser"
import { runB22NativeRedisCartCrashRecovery } from "./store-commerce-multiorg.accept"

function cookies(response: Response): string[] {
  const headers=response.headers as Headers & {getSetCookie?:()=>string[]}
  return headers.getSetCookie?.() ?? [response.headers.get("set-cookie") ?? ""]
}
function cookie(response: Response,name:string):string {
  const entry=cookies(response).find(x=>x.split(";",1)[0]?.startsWith(name+"="))
  assert.ok(entry,"Missing native personal session cookie "+name)
  return entry.split(";",1)[0]
}

export default async function({container}:any) {
  const u=new URL(process.env.DATABASE_URL ?? "postgres://invalid/invalid")
  const auto=process.env.GITHUB_EVENT_NAME==="pull_request" && process.env.B22_REDIS_AUTO_SCOPE==="b22-redis"
  const dispatch=process.env.GITHUB_EVENT_NAME==="workflow_dispatch" && process.env.B22_REDIS_DISPATCH_SCOPE==="b22-redis"
  assert.ok(process.env.CI==="true" && process.env.GITHUB_ACTIONS==="true" &&
    process.env.GITHUB_REPOSITORY==="DenizOner/DogruAdres" && (auto||dispatch) &&
    process.env.PG_MFA_TEST_SCOPE==="b22-redis" &&
    process.env.PG_MFA_TEST_SENTINEL==="mfa-pg16-disposable-ci-v1" &&
    process.env.PG_MFA_NATIVE_TEST_DATABASE===u.pathname.slice(1) &&
    /^mfa_cli_ci_[a-f0-9]{16}$/.test(u.pathname.slice(1)) &&
    u.hostname==="127.0.0.1" && u.port==="5432" && u.username==="mfa_test" &&
    u.password==="ci-disposable-only-not-a-real-secret" &&
    process.env.DOGRUADRES_IDENTITY_ENABLED==="true" &&
    process.env.DOGRUADRES_MFA_RUNTIME_ENABLED==="true" &&
    process.env.DOGRUADRES_MFA_SETTINGS_ENABLED==="true" &&
    process.env.DOGRUADRES_MFA_ENROLLMENT_ENABLED==="true" &&
    process.env.DOGRUADRES_B22_PG_LOCK_TEST!=="true" &&
    process.env.DOGRUADRES_B22_REDIS_LOCK_TEST!=="true",
    "REFUSED: isolated Redis fixture requires its exact disposable CI scope and PG16 DB")

  const pg=new Client({connectionString:u.toString()})
  await pg.connect()
  const q=async(sql:string,args:unknown[]=[])=>(await pg.query(sql,args)).rows
  const suffix=randomBytes(8).toString("hex")
  let app:Awaited<ReturnType<typeof createPersonalHttpApp>>|undefined
  let server:ReturnType<typeof plainServer>|undefined

  try {
    const db=(await q("select current_database() as db,current_setting('server_version_num') as version"))[0]
    assert.equal(db.db,process.env.PG_MFA_NATIVE_TEST_DATABASE)
    assert.match(String(db.version),/^16\\d{4}$/)
    assert.equal((await q("select mfa_activated from da_session_policy where id='current'"))[0]?.mfa_activated,true)
    const auth=container.resolve("auth") as any
    const users=container.resolve("user") as any
    const foundation=container.resolve("dogruadresAccess") as any
    const native=container.resolve("seller") as any
    const customerService=container.resolve("customer") as any
    const cartService=container.resolve("cart") as any
    const query=container.resolve("query") as any

    // Additional fixture and native checkout logic are appended below.
    assert.ok(auth && users && foundation && native && customerService && cartService && query)
    process.stdout.write("PASS B22 isolated Redis bootstrap: native modules and task-owned PG16 are ready\\n")
  } finally {
    if(server) await new Promise<void>(resolve=>server!.close(()=>resolve()))
    if(app) await app.close()
    await pg.end()
  }
}
