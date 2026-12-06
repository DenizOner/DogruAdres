import {createHash} from "node:crypto"
import {IdentityAccessDenied,IdentitySessions,isCurrentProtectedOwner,type SecuritySql} from "../../../sessions/identity-session"
import {ActorDelegation} from "../../../authorization/actor-delegation"

export type StoreRequest = Readonly<{
  organization_id:string; application_id:string; name:string;
  email:string; currency_code:string;
  // Present only for Owner-approved submission of a persisted private draft.
  // The existing direct Store application fingerprint is left unchanged.
  draft_id?:string; draft_version?:number
}>
export const storeRequestFingerprint=(request:StoreRequest)=>
  createHash("sha256").update(JSON.stringify([
    request.organization_id,request.name,request.email,request.currency_code,
    ...(request.draft_id===undefined?[]:["submitted-draft-v1",request.draft_id,request.draft_version])
  ])).digest("hex")

export async function eligibleOwner(db:SecuritySql,token:string,org:string){
  if(!/^daorg_[A-Za-z0-9_-]{1,80}$/.test(org))throw new IdentityAccessDenied()
  const s=await new IdentitySessions(db).current(token,true,false)
  if(!s)return null
  const scope=await new IdentitySessions(db).organizations(token,org,false)
  if(!scope||scope.person_id!==s.person_id||scope.organizations.length!==1||
     scope.organizations[0].role!=="owner")return null
  // Only the canonical active protected Owner can start a business Store.
  // isCurrentProtectedOwner also locks the actual membership row FOR SHARE
  // for the lifetime of the supplied transaction; a role label alone is not
  // an approval or an irrevocable native Seller credential.
  if(!await isCurrentProtectedOwner(db,s.person_id,org))return null
  // A company may be active with existing open Stores while NEW Store
  // applications are barred by the platform. SHARE holds through the native
  // creation transaction, serializing against the platform's toggle UPDATE.
  const policy=await db.execute(`select store_application_enabled from da_organization
    where id=? and status='active' and deleted_at is null for share`,[org])
  if(policy.length!==1||policy[0].store_application_enabled!==true)return null
  const bound=await new ActorDelegation(db).binding(token,"member")
  if(!bound || bound.binding.person_id!==s.person_id ||
     !bound.binding.auth_identity_id || !bound.binding.actor_id)return null
  return {person_id:s.person_id,actor_type:s.actor_type,actor_id:s.actor_id,
    member_id:bound.binding.actor_id as string,
    member_auth_identity_id:bound.binding.auth_identity_id as string}
}

export async function readStoreApplications(db:SecuritySql,token:string,org:string){
  const current=await new IdentitySessions(db).organizations(token,org,false)
  if(!current||current.organizations.length!==1||
    !["owner","admin"].includes(current.organizations[0].role))return null
  const rows=await db.execute(`select id,status,seller_id,created_at
    from da_store_application where organization_id=?
    order by created_at desc limit 30`,[org])
  if(!Array.isArray(rows)||rows.length>30)throw new IdentityAccessDenied()
  return rows.map(r=>({id:r.id,status:r.status,seller_id:r.seller_id,created_at:r.created_at}))
}
