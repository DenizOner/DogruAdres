import assert from "node:assert/strict"
import {createHash,randomBytes} from "node:crypto"
import {createServer as createSmtpConnectTrap} from "node:net"
import {encryptSmtpPassword} from "../../src/modules/dogruadres-access/notifications/smtp/smtp-crypto"
import {Client} from "@medusajs/framework/pg"
import {until} from "./managed-chrome-browser"
import {B06Chrome} from "./mfa-enrollment-ui-browser"
import {otp} from "./managed-chrome-browser"
import {verifyB20CompanyLauncher} from "./company-launcher.accept"
import {runPlatformClosingEmailTick} from "../../src/jobs/dogruadres-platform-closing-email"

export type Db=(sql:string,params?:unknown[])=>Promise<any[]>

const read=async(browser:B06Chrome,path:string)=>browser.callFunction(
  "async function(path){const r=await fetch(path,{cache:'no-store'});return {status:r.status,body:await r.json()}}",
  path)
const write=async(browser:B06Chrome,path:string,payload:unknown,badCsrf=false)=>
  browser.callFunction("async function(args){const v=JSON.parse(args);"+
  "const s=await(await fetch('/personal/session')).json();"+
  "const r=await fetch(v.path,{method:'POST',headers:{'content-type':'application/json',"+
  "'x-csrf-token':v.bad?'wrong':s.csrf_token},body:JSON.stringify(v.payload)});"+
  "return {status:r.status,body:await r.json()}}",
  JSON.stringify({path,payload,bad:badCsrf}))

export {
  assert, createHash, randomBytes, createSmtpConnectTrap, encryptSmtpPassword,
  Client, until, B06Chrome, otp, verifyB20CompanyLauncher, runPlatformClosingEmailTick,
  read, write
}
