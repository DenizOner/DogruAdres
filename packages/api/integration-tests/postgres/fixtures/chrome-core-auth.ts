/**
 * Shared authentication fixture helpers for Chrome Core acceptance shards.
 *
 * Keeps native email verification and person registration finalization
 * reusable across extracted shards without duplicating inline SQL.
 */
import { randomBytes } from "node:crypto"
import type { B06Chrome } from "../mfa-enrollment-ui-browser"

export type QueryFn = (sql: string, params?: unknown[]) => Promise<any[]>

export async function verifyAndFinalizePersonRegistration(
  q: QueryFn,
  browser: B06Chrome,
  input: {
    first_name: string
    last_name: string
    email: string
    mobile_phone: string
    password: string
    idPrefix?: string
  },
): Promise<number | null> {
  const authRows = await q(
    "select distinct a.id as auth_identity_id from provider_identity p " +
      "join auth_identity a on a.id=p.auth_identity_id " +
      "where p.entity_id=$1 and p.provider='emailpass' and p.deleted_at is null " +
      "and a.deleted_at is null order by a.id limit 2",
    [input.email],
  )
  if (authRows.length !== 1) return null

  const updated = await q(
    "update auth_verification set verified_at=coalesce(verified_at,now()) where entity_id=$1 and auth_identity_id=$2 and entity_type='email' and deleted_at is null returning id",
    [input.email, authRows[0].auth_identity_id],
  )
  if (updated.length === 0) {
    await q(
      "insert into auth_verification (id, auth_identity_id, entity_id, entity_type, code_provider, verified_at, requested_at, created_at, updated_at) " +
        "values ($1, $2, $3, 'email', 'token', now(), now(), now(), now())",
      [(input.idPrefix ?? "authver_") + randomBytes(8).toString("hex"), authRows[0].auth_identity_id, input.email],
    )
  }

  const status = await browser.callFunction(
    "async function(raw){const p=JSON.parse(raw);const r=await fetch('/personal/register',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(p)});return r.status}",
    JSON.stringify({
      first_name: input.first_name,
      last_name: input.last_name,
      email: input.email,
      mobile_phone: input.mobile_phone,
      password: input.password,
    }),
  )
  return status
}
