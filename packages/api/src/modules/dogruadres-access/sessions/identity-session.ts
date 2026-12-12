import { createCipheriv, createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from "node:crypto"
import { generateJwtToken } from "@medusajs/framework/utils"
import { DEFAULT_SESSION_POLICY, evaluateSessionEligibility, parseSessionPolicy, proposePolicyRevision } from "./session-policy"

export type SecuritySql = { execute(sql: string, parameters?: unknown[]): Promise<any[]> }
export function securitySql(manager: unknown): SecuritySql {
  if (!manager || typeof manager !== "object" || !("execute" in manager) || typeof manager.execute !== "function") throw new IdentityAccessDenied()
  const execute = manager.execute.bind(manager)
  return { execute: async (sql, parameters) => {
    const rows = await execute(sql,parameters)
    if (!Array.isArray(rows)) throw new IdentityAccessDenied()
    return rows
  } }
}
export const digest = (value: string) => createHash("sha256").update(value).digest("hex")
export const opaque = () => randomBytes(32).toString("base64url")
export function csrfToken(token: string): string {
  const key = process.env.COOKIE_SECRET
  if (!key || Buffer.byteLength(key)<32) throw new IdentityAccessDenied()
  return createHmac("sha256",key).update("dogruadres-csrf:"+token).digest("base64url")
}
export class IdentityAccessDenied extends Error { constructor() { super("Access denied");this.name="IdentityAccessDenied" } }

export const mfaRuntimeEnforced = () =>
  process.env.DOGRUADRES_IDENTITY_ENABLED === "true" &&
  process.env.DOGRUADRES_MFA_SETTINGS_ENABLED === "true" &&
  process.env.DOGRUADRES_MFA_ENROLLMENT_ENABLED === "true" &&
  process.env.DOGRUADRES_MFA_RUNTIME_ENABLED === "true"
export type BrowserMfaPurpose = "legacy" | "mfa_enroll" | "full"
type MfaRevision = Readonly<{platform:number;person:number}>
type PendingChallengeState = Readonly<{
  personId:string; epoch:string; activated:boolean; revisions:MfaRevision|null
}>
function revision(value:unknown):number {
  if(!Number.isSafeInteger(value) || (value as number)<0 || (value as number)>2147483647)
    throw new IdentityAccessDenied()
  return value as number
}


/** Foundation-owned tables only. Caller MUST supply this module's transaction manager.
 * No email lookup, ambient browser identity, cross-module manager or cached grant.
 */
/** Canonical protected Owner proof for inherited business actions.
 * Callers also verify the live browser/Person/Organization scope.
 */
export async function isCurrentProtectedOwner(
  db:SecuritySql,personId:string,organizationId:string
):Promise<boolean>{
  if(!/^daprs_[A-Za-z0-9_-]+$/.test(personId)||
     !/^daorg_[A-Za-z0-9_-]{1,80}$/.test(organizationId))throw new IdentityAccessDenied()
  const rows=await db.execute(`select m.id from da_organization_membership m
    join da_person p on p.id=m.person_id and p.disabled_at is null and p.deleted_at is null
    join da_organization o on o.id=m.organization_id and o.status='active' and o.deleted_at is null
    where m.person_id=? and m.organization_id=? and m.role='owner'
      and m.protected_owner=true and m.status='active'
      and m.revoked_at is null and m.deleted_at is null for share of m`,
    [personId,organizationId])
  if(rows.length>1||rows.some(r=>typeof r.id!=="string"||!r.id))throw new IdentityAccessDenied()
  return rows.length===1
}

export class IdentitySessions {
  constructor(private readonly db: SecuritySql) {}

  private async audit(person: string, actorType: string, actorId: string, action: string, target: string) {
    const id = `daaud_${randomUUID()}`
    await this.db.execute(`insert into da_audit_event
      (id,actor_person_id,actor_type,actor_id,action,module,resource,target_id,occurred_at,created_at,updated_at)
      values (?,?,?,?,?,'dogruadres-access','identity-session',?,clock_timestamp(),now(),now())`,
    [id, person, actorType, actorId, action, target])
    await this.db.execute(`insert into da_security_outbox(id,audit_event_id,created_at) values (?,?,now())`, [randomUUID(), id])
    return id
  }

  async create(
    authIdentityId: string,
    strongAt: Date | null = null,
    purpose: BrowserMfaPurpose = "legacy",
    expectedRevision?: MfaRevision
  ) {
    if(mfaRuntimeEnforced() && purpose==="legacy")throw new IdentityAccessDenied()
    if(!["legacy","mfa_enroll","full"].includes(purpose) ||
       (purpose==="legacy" && expectedRevision) ||
       (purpose==="mfa_enroll" && strongAt))throw new IdentityAccessDenied()
    const rows = await this.db.execute(`select b.*,p.disabled_at from da_login_binding b
      join da_person p on p.id=b.person_id and p.deleted_at is null
      join da_actor_mapping a on a.person_id=p.id and a.actor_type=b.actor_type and a.actor_id=b.actor_id and a.deleted_at is null
      where b.auth_identity_id=? and b.revoked_at is null and b.verified_at is not null for update of b,p`, [authIdentityId])
    if (rows.length !== 1 || rows[0].disabled_at) throw new IdentityAccessDenied()
    const b = rows[0]
    await this.db.execute(`insert into da_person_security(person_id,epoch) values (?,0) on conflict do nothing`, [b.person_id])
    const [security] = await this.db.execute(`select epoch from da_person_security where person_id=? for update`, [b.person_id])
    let stamp:MfaRevision|null=null
    if(purpose!=="legacy"){
      stamp=await this.mfaRevision(b.person_id)
      if(expectedRevision && (stamp.platform!==expectedRevision.platform ||
         stamp.person!==expectedRevision.person))throw new IdentityAccessDenied()
    }
    const token = opaque(), csrf = csrfToken(token)
    await this.db.execute(`insert into da_browser_session
      (id,person_id,auth_identity_id,actor_type,actor_id,epoch,csrf_hash,status,created_at,last_activity_at,last_strong_auth_at,mfa_purpose,mfa_platform_version,mfa_person_version)
      values (?,?,?,?,?,?,?,'active',?,?,?,?,?,?)`,
    [digest(token), b.person_id, authIdentityId, b.actor_type, b.actor_id, security.epoch, digest(csrf),
      strongAt??new Date(),strongAt??new Date(),strongAt,purpose,stamp?.platform??null,stamp?.person??null])
    await this.audit(b.person_id,b.actor_type,b.actor_id,"session.created",digest(token))
    return { token, csrf }
  }

  private async mfaRevision(personId:string):Promise<MfaRevision>{
    const rows=await this.db.execute(`select
      coalesce((select version from da_mfa_policy where id='current'),0) as platform,
      coalesce((select version from da_person_mfa_preference where person_id=?),0) as person,
      coalesce((select to_jsonb(q)->>'mfa_activated' from da_session_policy q where q.id='current'),'false') as mfa_activated`,
      [personId])
    // No full / enrollment-only sessions before the DBA-owned immutable
    // activation latch has been explicitly armed in a reviewed rollout.
    if(rows.length!==1 || rows[0].mfa_activated!=="true")throw new IdentityAccessDenied()
    return {platform:revision(rows[0].platform),person:revision(rows[0].person)}
  }
  /**
   * Contact writes must acquire the canonical Person row before security /
   * session locks. Session creation already locks Person before security;
   * reversing that order can deadlock when a user signs in concurrently.
   * This preliminary lookup grants NO authority: currentHash below performs
   * the full fresh session, epoch, MFA and actor-binding checks.
   */
  // Preliminary Person row lock is NOT an authorization decision. Always
  // perform full live session/epoch/MFA/actor checks after it.
  async currentWithPersonLock(token: string, sensitive: boolean, touch: boolean,
    share=false) {
    if (!/^[A-Za-z0-9_-]{43}$/.test(token)) throw new IdentityAccessDenied()
    const hash=digest(token)
    // GET/draft reads only need a shared Person lock: this still serializes
    // against mobile writes, but remains compatible with audit FK KEY SHARE
    // while a closing POST holds its already-established session lock.
    const personLock=share?"for share of p":"for update of p"
    const rows=await this.db.execute(`select p.id from da_browser_session s
      join da_person p on p.id=s.person_id and p.deleted_at is null and p.disabled_at is null
      where s.id=? and s.status='active' ${personLock}`,[hash])
    if(rows.length!==1 || typeof rows[0].id!=="string")return null
    const session=await this.currentHash(hash,sensitive,touch)
    return session?.person_id===rows[0].id ? session : null
  }

  async currentForPersonWrite(token: string) {
    return this.currentWithPersonLock(token,true,true)
  }

  async current(token: string, sensitive = false, touch = true) {
    if (!/^[A-Za-z0-9_-]{43}$/.test(token)) throw new IdentityAccessDenied()
    return this.currentHash(digest(token),sensitive,touch)
  }
  /**
   * Strict setup-only accessor: never grants Person/Organization/Staff access
   * to mfa_enroll. A normal full session may also enroll another factor
   * after fresh password proof and exact CSRF, without downgrading scope.
   */
  async enrollment(token:string){
    if(!mfaRuntimeEnforced())return null
    if(!/^[A-Za-z0-9_-]{43}$/.test(token))throw new IdentityAccessDenied()
    return this.currentHash(digest(token),false,false,true)
  }
  private async currentHash(hash:string,sensitive=false,touch=true,allowEnrollment=false) {
    const rows = await this.db.execute(`select s.*, p.disabled_at, e.epoch as current_epoch,
      extract(epoch from clock_timestamp())*1000 as now_ms
      from da_browser_session s join da_person p on p.id=s.person_id and p.deleted_at is null
      join da_person_security e on e.person_id=p.id
      join da_login_binding b on b.auth_identity_id=s.auth_identity_id and b.person_id=s.person_id
        and b.actor_type=s.actor_type and b.actor_id=s.actor_id and b.revoked_at is null and b.verified_at is not null
      join da_actor_mapping a on a.person_id=s.person_id and a.actor_type=s.actor_type and a.actor_id=s.actor_id and a.deleted_at is null
      where s.id=? for update of s,e`, [hash])
    if (rows.length !== 1) throw new IdentityAccessDenied()
    const s = rows[0]
    // to_jsonb(q) permits existing protected M0 databases to keep working
    // BEFORE Migration20261022012000 is applied. Once activated, a flag
    // rollback cannot bypass MFA; instead no browser scope is authorized.
    const policies = await this.db.execute(`select q.idle_timeout_seconds,q.absolute_lifetime_seconds,q.recent_auth_seconds,
      coalesce(to_jsonb(q)->>'mfa_activated','false') as mfa_activated
      from da_session_policy q where q.id='current' for share`)
    if (policies.length !== 1) throw new IdentityAccessDenied()
    // Session-policy parser has an intentionally exact three-field contract.
    // The independent, irreversible MFA latch must NEVER be fed into it.
    const policy = parseSessionPolicy({
      idle_timeout_seconds:policies[0].idle_timeout_seconds,
      absolute_lifetime_seconds:policies[0].absolute_lifetime_seconds,
      recent_auth_seconds:policies[0].recent_auth_seconds,
    })
    if (s.status === "locked") return null
    const result = evaluateSessionEligibility({
      created_at_ms: new Date(s.created_at).getTime(), last_activity_at_ms: new Date(s.last_activity_at).getTime(),
      last_strong_auth_at_ms: s.last_strong_auth_at ? new Date(s.last_strong_auth_at).getTime() : null,
      status: s.status,
    }, policy, Math.floor(Number(s.now_ms)), sensitive)
    if (s.disabled_at || String(s.epoch) !== String(s.current_epoch) || result.session_status === "expired") {
      if (!s.disabled_at && String(s.epoch) === String(s.current_epoch) && result.outcome === "expired_idle") {
        await this.db.execute(`update da_browser_session set status=case when status='active' then 'locked' else status end, locked_at=coalesce(locked_at,clock_timestamp()) where id=?`, [s.id])
        await this.audit(s.person_id, s.actor_type, s.actor_id, "session.locked", s.id)
        return null
      }
      await this.db.execute(`update da_browser_session set status=case when status='active' then ? else status end where id=?`,
        [result.session_status === "expired" ? "expired" : "revoked",s.id])
      return null // Commit terminal state; throwing would roll it back.
    }
    if (!result.permitted) return null
    const marker=policies[0].mfa_activated
    if(marker!=="true" && marker!=="false")throw new IdentityAccessDenied()
    const activated=marker==="true"
    // Irreversible DB latch and process rollout config must agree. Any
    // downgrade, partial rollout or missing migration DENIES access.
    if(mfaRuntimeEnforced()!==activated)return null
    if(activated){
      if(s.mfa_purpose!=="full" && !(allowEnrollment && s.mfa_purpose==="mfa_enroll"))
        return null
      const now=await this.mfaRevision(s.person_id)
      if(revision(s.mfa_platform_version)!==now.platform ||
         revision(s.mfa_person_version)!==now.person)return null
    }else if(allowEnrollment)return null
    if (touch) await this.db.execute(`update da_browser_session set last_activity_at=clock_timestamp() where id=? and status='active'`, [s.id])
    return { id:s.id, person_id:s.person_id, auth_identity_id:s.auth_identity_id, actor_type:s.actor_type, actor_id:s.actor_id, csrf_hash:s.csrf_hash,
      last_strong_auth_at:s.last_strong_auth_at, now_ms:Math.floor(Number(s.now_ms)),
      mfa_purpose:s.mfa_purpose, idle_timeout_seconds:policy.idle_timeout_seconds }
  }

  async logout(token: string, all: boolean, lock = false) {
    if (lock && all) throw new IdentityAccessDenied()
    let s: { id: string; person_id: string; actor_type: string; actor_id: string } | null =
      mfaRuntimeEnforced()
        ? (await this.current(token,false,false)) ?? (await this.enrollment(token))
        : await this.current(token,false,false)
    if (!s && !lock) {
      const locked = await this.lockState(token)
      if (locked) {
        s = { id: digest(token), person_id: locked.person_id, actor_type: locked.actor_type, actor_id: locked.actor_id }
      }
    }
    if (!s) return
    if (all) await this.db.execute(`update da_person_security set epoch=epoch+1 where person_id=?`,[s.person_id])
    await this.db.execute(`update da_browser_session set status='revoked' where status in ('active','locked') and ${all ? "person_id" : "id"}=?`,[all?s.person_id:s.id])
    const event = await this.audit(s.person_id,s.actor_type,s.actor_id,lock?"session.locked":all?"session.all_revoked":"session.revoked",s.id)
    if (lock) await this.db.execute(`insert into da_notification_receipt(id,person_id,audit_event_id) values (?,?,?)`,
      [`danot_${randomUUID()}`,s.person_id,event])
  }

  async idleLock(token: string) {
    const s = mfaRuntimeEnforced()
      ? (await this.current(token,false,false)) ?? (await this.enrollment(token))
      : await this.current(token,false,false)
    if (!s) return false
    await this.db.execute(`update da_browser_session set status='locked', locked_at=clock_timestamp() where status='active' and id=?`, [s.id])
    const event = await this.audit(s.person_id, s.actor_type, s.actor_id, "session.locked", s.id)
    await this.db.execute(`insert into da_notification_receipt(id,person_id,audit_event_id) values (?,?,?)`,
      [`danot_${randomUUID()}`, s.person_id, event])
    return true
  }

  async organizations(token: string, organizationId?: string, touch = true) {
    const s = await this.current(token, false, touch)
    if (!s) return null
    // One statement is the observation point L for these Foundation-owned reads.
    // s.actor_type and s.actor_id are included so callers with a verified mutation
    // context (e.g. Vehicle Policy A adapter) can attribute the operation without a
    // second round-trip. The session JOIN already enforces these columns are live.
    const rows = await this.db.execute(`select o.id,o.slug,o.name,m.id as membership_id,m.role,m.protected_owner,s.actor_type,s.actor_id from da_organization o
      join da_organization_membership m on m.organization_id=o.id
      join da_person p on p.id=m.person_id
      join da_browser_session s on s.person_id=p.id and s.id=? and s.status='active'
      join da_person_security e on e.person_id=p.id and e.epoch=s.epoch
      join da_login_binding b on b.auth_identity_id=s.auth_identity_id and b.person_id=p.id and b.actor_type=s.actor_type and b.actor_id=s.actor_id and b.revoked_at is null and b.verified_at is not null
      join da_actor_mapping a on a.person_id=p.id and a.actor_type=s.actor_type and a.actor_id=s.actor_id and a.deleted_at is null
      join da_session_policy q on q.id='current'
      where p.id=? and p.disabled_at is null and p.deleted_at is null and o.status='active' and o.deleted_at is null
      and statement_timestamp()<s.created_at+q.absolute_lifetime_seconds*interval '1 second'
      and statement_timestamp()<s.last_activity_at+q.idle_timeout_seconds*interval '1 second'
      and m.status='active' and m.deleted_at is null ${organizationId ? "and (o.id=? or o.slug=?)" : ""} order by o.id`,
    organizationId ? [s.id,s.person_id,organizationId,organizationId] : [s.id,s.person_id])
    if (new Set(rows.map(r=>r.id)).size !== rows.length || (organizationId && rows.length !== 1)) return null
    return { person_id:s.person_id, actor_type:rows[0]?.actor_type as string|undefined, actor_id:rows[0]?.actor_id as string|undefined, organizations: rows }
  }

  /** Single-statement MVCC snapshot decision for Policy A buyer.purchase authorization. */
  async buyerOrganizationDecision(token: string, organizationId: string): Promise<{
    person_id: string
    organization_id: string
    actor_type: string
    actor_id: string
    role: string
    protected_owner: boolean
    has_buyer_grant: boolean
  } | null> {
    if (!/^daorg_[A-Za-z0-9_-]{1,80}$/.test(organizationId)) throw new IdentityAccessDenied()
    const s = await this.current(token, false, false)
    if (!s) return null
    const rows = await this.db.execute(
      `select o.id, m.role, m.protected_owner, s.actor_type, s.actor_id,
        exists(
          select 1 from da_organization_buyer_permission g
          join da_audit_event ae on ae.id = g.source_audit_event_id
            and ae.deleted_at is null and ae.module = 'dogruadres-access'
            and ae.actor_person_id = g.issued_by_person_id
            and ae.organization_id = g.organization_id
            and ae.target_id = g.person_id
            and ae.action = 'organization.buyer_permission_granted'
            and ae.resource = 'buyer-permission'
            and ae.new_values->>'grant_id' = g.id
            and ae.new_values->>'person_id' = g.person_id
            and ae.new_values->>'permission' = g.permission
          join da_audit_outbox ax on ax.source_audit_event_id = ae.id
            and ax.source_module = 'dogruadres-access' and ax.deleted_at is null
          where g.person_id = p.id and g.organization_id = o.id
            and g.permission = 'buyer.purchase' and g.revoked_at is null
            and (g.expires_at is null or g.expires_at > statement_timestamp())
        ) as has_buyer_grant
      from da_organization o
      join da_organization_membership m on m.organization_id = o.id
      join da_person p on p.id = m.person_id
      join da_browser_session s on s.person_id = p.id and s.id = ? and s.status = 'active'
      join da_person_security e on e.person_id = p.id and e.epoch = s.epoch
      join da_login_binding b on b.auth_identity_id = s.auth_identity_id and b.person_id = p.id
        and b.actor_type = s.actor_type and b.actor_id = s.actor_id
        and b.revoked_at is null and b.verified_at is not null
      join da_actor_mapping a on a.person_id = p.id
        and a.actor_type = s.actor_type and a.actor_id = s.actor_id and a.deleted_at is null
      join da_session_policy q on q.id = 'current'
      where p.id = ? and p.disabled_at is null and p.deleted_at is null
        and o.id = ? and o.status = 'active' and o.deleted_at is null
        and m.status = 'active' and m.revoked_at is null and m.deleted_at is null
        and statement_timestamp() < s.created_at + q.absolute_lifetime_seconds * interval '1 second'
        and statement_timestamp() < s.last_activity_at + q.idle_timeout_seconds * interval '1 second'
      for share of m`,
      [s.id, s.person_id, organizationId]
    )
    if (rows.length !== 1) return null
    const row = rows[0]
    return {
      person_id: s.person_id,
      organization_id: organizationId,
      actor_type: typeof row.actor_type === "string" ? row.actor_type : "",
      actor_id: typeof row.actor_id === "string" ? row.actor_id : "",
      role: typeof row.role === "string" ? row.role : "",
      protected_owner: row.protected_owner === true,
      has_buyer_grant: row.has_buyer_grant === true,
    }
  }

  async staff(token: string, task: string, resource: string) {
    const s = await this.current(token, true)
    if (!s) return null
    const rows = await this.db.execute(`select g.id from da_platform_staff_grant g join da_person p on p.id=g.person_id
      join da_browser_session s on s.person_id=p.id and s.id=? and s.status='active'
      join da_person_security e on e.person_id=p.id and e.epoch=s.epoch
      join da_login_binding b on b.auth_identity_id=s.auth_identity_id and b.person_id=p.id and b.actor_type=s.actor_type and b.actor_id=s.actor_id and b.revoked_at is null and b.verified_at is not null
      join da_actor_mapping a on a.person_id=p.id and a.actor_type=s.actor_type and a.actor_id=s.actor_id and a.deleted_at is null
      join da_session_policy q on q.id='current'
      where g.person_id=? and g.task=? and g.resource=? and g.revoked_at is null
      and statement_timestamp()<s.created_at+q.absolute_lifetime_seconds*interval '1 second'
      and statement_timestamp()<s.last_activity_at+q.idle_timeout_seconds*interval '1 second'
      and s.last_strong_auth_at is not null and statement_timestamp()<s.last_strong_auth_at+q.recent_auth_seconds*interval '1 second'
      and p.disabled_at is null and p.deleted_at is null and (g.expires_at is null or g.expires_at>clock_timestamp())`,
    [s.id,s.person_id,task,resource])
    return rows.length === 1 ? {...s,grant_id:rows[0].id} : null
  }

  /**
   * A pending native MFA ticket keeps the existing 43-char opaque cookie and
   * SHA-256 primary key. Its 128-bit random nonce + 128-bit keyed tag bind the
   * issuing Person, verified native identity/challenge, current MFA versions,
   * activation and logout-all epoch. No stored columns, client claims or
   * changes to native Medusa factor identifiers are required.
   */
  private async pendingChallengeState(authIdentityId:string, initializeEpoch:boolean):Promise<PendingChallengeState> {
    if(typeof authIdentityId!=="string" || !authIdentityId)throw new IdentityAccessDenied()
    // Keep canonical Person -> security lock order used by create(). Both
    // getters run within the same module transaction (@InjectTransactionManager).
    const bindings=await this.db.execute(`select b.*,p.disabled_at from da_login_binding b
      join da_person p on p.id=b.person_id and p.deleted_at is null
      join da_actor_mapping a on a.person_id=p.id and a.actor_type=b.actor_type and a.actor_id=b.actor_id and a.deleted_at is null
      where b.auth_identity_id=? and b.revoked_at is null and b.verified_at is not null for update of b,p`,[authIdentityId])
    if(bindings.length!==1 || bindings[0].disabled_at ||
       typeof bindings[0].person_id!=="string" || !bindings[0].person_id)throw new IdentityAccessDenied()
    const personId=bindings[0].person_id as string
    if(initializeEpoch)
      await this.db.execute(`insert into da_person_security(person_id,epoch) values (?,0) on conflict do nothing`,[personId])
    const security=await this.db.execute(`select epoch from da_person_security where person_id=? for update`,[personId])
    if(security.length!==1 || (typeof security[0].epoch==="number" &&
       !Number.isSafeInteger(security[0].epoch)))throw new IdentityAccessDenied()
    const epoch=String(security[0].epoch)
    if(!/^(0|[1-9][0-9]*)$/.test(epoch))throw new IdentityAccessDenied()
    // Policy/preference mutations acquire these same transaction advisory
    // locks after their session/epoch authorization checks. Acquire after
    // Person/security to preserve that lock order and avoid TOCTOU at create.
    await this.db.execute(`select pg_advisory_xact_lock(hashtext('dogruadres-mfa-platform'))`)
    await this.db.execute(`select pg_advisory_xact_lock(hashtext('dogruadres-mfa-person'),hashtext(?))`,[personId])
    const latch=await this.db.execute(`select coalesce(to_jsonb(q)->>'mfa_activated','false') as mfa_activated
      from da_session_policy q where q.id='current' for share`)
    if(latch.length!==1 || !["true","false"].includes(latch[0].mfa_activated))throw new IdentityAccessDenied()
    const activated=latch[0].mfa_activated==="true"
    if(activated!==mfaRuntimeEnforced())throw new IdentityAccessDenied()
    const revisions=activated?await this.mfaRevision(personId):null
    return {personId,epoch,activated,revisions}
  }

  private pendingTicketTag(nonce:Buffer,authIdentityId:string,challengeId:string,state:PendingChallengeState) {
    const secret=process.env.COOKIE_SECRET
    if(!secret || Buffer.byteLength(secret)<32)throw new IdentityAccessDenied()
    return createHmac("sha256",secret)
      .update("dogruadres-pending-native-mfa-v1:").update(nonce)
      .update(JSON.stringify([authIdentityId,challengeId,state.personId,state.epoch,
        state.activated,state.revisions?.platform??null,state.revisions?.person??null]))
      .digest().subarray(0,16)
  }

  private pendingTicketMatches(token:string,authIdentityId:string,challengeId:string,state:PendingChallengeState):boolean {
    if(!/^[A-Za-z0-9_-]{43}$/.test(token))return false
    const bytes=Buffer.from(token,"base64url")
    if(bytes.length!==32 || bytes.toString("base64url")!==token)return false
    return timingSafeEqual(bytes.subarray(16),this.pendingTicketTag(
      bytes.subarray(0,16),authIdentityId,challengeId,state))
  }

  async pending(authIdentityId:string, challengeId:string) {
    if(typeof challengeId!=="string" || !challengeId)throw new IdentityAccessDenied()
    const state=await this.pendingChallengeState(authIdentityId,true)
    const nonce=randomBytes(16)
    const token=Buffer.concat([nonce,this.pendingTicketTag(nonce,authIdentityId,challengeId,state)]).toString("base64url")
    await this.db.execute(`insert into da_login_challenge(id,auth_identity_id,challenge_id,expires_at) values (?,?,?,clock_timestamp()+interval '5 minutes')`,[digest(token),authIdentityId,challengeId])
    return {token,csrf:csrfToken(token)}
  }
  async renewNative(token:string,identity:{id:string;app_metadata?:Record<string,unknown>},http:Parameters<typeof generateJwtToken>[1]) {
    // current() locks the session and Person epoch for the entire module
    // transaction. Concurrent renewal/logout cannot install an unbound token.
    const s=await this.current(token,false,false)
    if(!s)return null // Preserve any terminal expiry written by current().
    if(identity.id!==s.auth_identity_id || identity.app_metadata?.[s.actor_type+"_id"]!==s.actor_id)throw new IdentityAccessDenied()
    const rows=await this.db.execute(`select token_hash,expires_at from da_native_credential where session_id=? and retired_at is null`,[s.id])
    if(rows.length>1)throw new IdentityAccessDenied()
    if(rows.length===1 && new Date(rows[0].expires_at).getTime()>s.now_ms+60000)return {renewed:false}
    const key=process.env.COOKIE_SECRET
    if(!key || Buffer.byteLength(key)<32)throw new IdentityAccessDenied()
    const issuedAt=Math.floor(s.now_ms/1000),expiresAt=issuedAt+900
    // Never carry a caller-supplied duration, iat or strong-auth claim forward.
    const jwt=generateJwtToken({jti:randomUUID(),iat:issuedAt,actor_id:s.actor_id,actor_type:s.actor_type,
      auth_identity_id:s.auth_identity_id,auth_provider:"emailpass",app_metadata:identity.app_metadata,
      mfa_enabled:!!s.last_strong_auth_at,mfa_challenge_completed_at:s.last_strong_auth_at?new Date(s.last_strong_auth_at).toISOString():null},
      {...http,expiresIn:900,jwtOptions:{...http.jwtOptions,expiresIn:900}})
    const iv=randomBytes(12),cipher=createCipheriv("aes-256-gcm",createHash("sha256").update("native-credential:"+key).digest(),iv)
    const value=Buffer.concat([cipher.update(jwt,"utf8"),cipher.final()])
    const ciphertext=[iv,cipher.getAuthTag(),value].map(b=>b.toString("base64url")).join(".")
    await this.db.execute(`update da_native_credential set retired_at=clock_timestamp() where session_id=? and retired_at is null`,[s.id])
    await this.db.execute(`insert into da_native_credential(token_hash,session_id,ciphertext,expires_at) values (?,?,?,?)`,[digest(jwt),s.id,ciphertext,new Date(expiresAt*1000)])
    return {renewed:true} // No actor credential crosses the API response boundary.
  }
  async native(tokenHash:string) {
    if(!/^[a-f0-9]{64}$/.test(tokenHash))return null
    const rows=await this.db.execute(`select session_id from da_native_credential where token_hash=? and retired_at is null and expires_at>clock_timestamp()`,[tokenHash])
    if(rows.length===0){
      const delegated=await this.db.execute(`select c.session_id from da_actor_credential c where c.token_hash=? and c.retired_at is null and c.expires_at>clock_timestamp()`,[tokenHash])
      if(delegated.length!==1)return null
      const session=await this.currentHash(delegated[0].session_id)
      if(!session)return null
      const current=await this.db.execute(`select b.actor_type,b.actor_id from da_actor_credential c join da_verified_actor_binding b on b.id=c.binding_id and b.person_id=? and b.revoked_at is null join da_actor_mapping a on a.person_id=b.person_id and a.actor_type=b.actor_type and a.actor_id=b.actor_id and a.deleted_at is null where c.token_hash=? and c.session_id=? and c.retired_at is null and c.expires_at>clock_timestamp()`,[session.person_id,tokenHash,session.id])
      return current.length===1?{...session,actor_type:current[0].actor_type,actor_id:current[0].actor_id}:null
    }
    if(rows.length!==1)return null
    const session=await this.currentHash(rows[0].session_id)
    if(!session)return null
    // currentHash may have waited behind renewal/logout. Re-read after its
    // session/epoch lock; a retired credential cannot regain authority from the
    // earlier unlocked ledger observation. Rotation takes this same lock.
    const current=await this.db.execute(`select token_hash from da_native_credential where token_hash=? and session_id=? and retired_at is null and expires_at>clock_timestamp()`,[tokenHash,session.id])
    return current.length===1?session:null
  }
  async challenge(token:string) {
    if(!/^[A-Za-z0-9_-]{43}$/.test(token))return null
    const rows=await this.db.execute(`select auth_identity_id,challenge_id from da_login_challenge where id=? and consumed_at is null and expires_at>clock_timestamp()`,[digest(token)])
    if(rows.length!==1)return null
    try {
      const state=await this.pendingChallengeState(rows[0].auth_identity_id,false)
      return this.pendingTicketMatches(token,rows[0].auth_identity_id,rows[0].challenge_id,state)?rows[0]:null
    }catch(error) {
      if(error instanceof IdentityAccessDenied)return null
      throw error // DB failures remain service-unavailable, never an authorization success.
    }
  }
  async complete(token:string,completedAt:Date) {
    if(!/^[A-Za-z0-9_-]{43}$/.test(token) ||
       !(completedAt instanceof Date) || !Number.isFinite(completedAt.getTime()) ||
       completedAt.getTime()>Date.now())throw new IdentityAccessDenied()
    const rows=await this.db.execute(`update da_login_challenge set consumed_at=clock_timestamp()
      where id=? and consumed_at is null and expires_at>clock_timestamp()
      returning auth_identity_id,challenge_id`,[digest(token)])
    if(rows.length!==1)throw new IdentityAccessDenied()
    // The transaction rolls back consumed_at on denial; no session/audit/outbox
    // is inserted. This second check also closes the native-verify time gap.
    const state=await this.pendingChallengeState(rows[0].auth_identity_id,false)
    if(!this.pendingTicketMatches(token,rows[0].auth_identity_id,rows[0].challenge_id,state))
      throw new IdentityAccessDenied()
    // create() rechecks the revision under the same Person/security and policy
    // advisory locks before inserting a new session. Epoch cannot advance
    // while this module transaction holds its security row FOR UPDATE.
    return this.create(rows[0].auth_identity_id,completedAt,
      state.activated?"full":"legacy",state.revisions??undefined)
  }

  async lockState(token: string, forUpdate = false) {
    if (!/^[A-Za-z0-9_-]{43}$/.test(token)) return null
    const hash = digest(token)
    const lockClause = forUpdate ? "for update of s,e" : "for share of s,e"
    const rows = await this.db.execute(`select s.id, s.person_id, s.auth_identity_id, s.actor_type, s.actor_id,
      s.epoch, s.status, s.created_at, s.last_strong_auth_at, s.mfa_purpose,
      s.mfa_platform_version, s.mfa_person_version,
      p.display_name, p.disabled_at, e.epoch as current_epoch,
      extract(epoch from clock_timestamp())*1000 as now_ms
      from da_browser_session s
      join da_person p on p.id=s.person_id and p.deleted_at is null
      join da_person_security e on e.person_id=p.id
      join da_login_binding b on b.auth_identity_id=s.auth_identity_id and b.person_id=s.person_id
        and b.actor_type=s.actor_type and b.actor_id=s.actor_id and b.revoked_at is null and b.verified_at is not null
      join da_actor_mapping a on a.person_id=s.person_id and a.actor_type=s.actor_type and a.actor_id=s.actor_id and a.deleted_at is null
      where s.id=? and s.status in ('active','locked') ${lockClause}`, [hash])
    if (rows.length !== 1) return null
    const s = rows[0]
    if (s.disabled_at || String(s.epoch) !== String(s.current_epoch)) return null
    const policies = await this.db.execute(`select q.idle_timeout_seconds,q.absolute_lifetime_seconds,q.recent_auth_seconds,
      coalesce(to_jsonb(q)->>'mfa_activated','false') as mfa_activated
      from da_session_policy q where q.id='current' for share`)
    if (policies.length !== 1) return null
    const marker = policies[0].mfa_activated
    if (marker !== "true" && marker !== "false") throw new IdentityAccessDenied()
    const activated = marker === "true"
    if (mfaRuntimeEnforced() !== activated) return null
    const policy = parseSessionPolicy({
      idle_timeout_seconds: policies[0].idle_timeout_seconds,
      absolute_lifetime_seconds: policies[0].absolute_lifetime_seconds,
      recent_auth_seconds: policies[0].recent_auth_seconds,
    })
    const nowMs = Math.floor(Number(s.now_ms))
    const createdMs = new Date(s.created_at).getTime()
    const strongMs = s.last_strong_auth_at ? new Date(s.last_strong_auth_at).getTime() : null
    let mfaExpired = nowMs - createdMs >= policy.absolute_lifetime_seconds * 1000
    if (activated) {
      const nowRev = await this.mfaRevision(s.person_id)
      if (s.mfa_purpose !== "full" ||
          (strongMs !== null && nowMs - strongMs >= policy.absolute_lifetime_seconds * 1000) ||
          revision(s.mfa_platform_version) !== nowRev.platform ||
          revision(s.mfa_person_version) !== nowRev.person) {
        mfaExpired = true
      }
    }
    return {
      person_id: s.person_id as string,
      auth_identity_id: s.auth_identity_id as string,
      actor_type: s.actor_type as string,
      actor_id: s.actor_id as string,
      status: s.status as "active" | "locked",
      display_name: typeof s.display_name === "string" ? s.display_name : "",
      mfa_expired: mfaExpired,
    }
  }

  async unlock(token: string, expectedAuthIdentityId: string) {
    if (!/^[A-Za-z0-9_-]{43}$/.test(token)) throw new IdentityAccessDenied()
    const state = await this.lockState(token, true)
    if (!state || state.auth_identity_id !== expectedAuthIdentityId || state.mfa_expired) {
      throw new IdentityAccessDenied()
    }
    const hash = digest(token)
    const updated = await this.db.execute(
      `update da_browser_session set status='active', locked_at=null, last_activity_at=clock_timestamp()
       where id=? and status in ('active','locked') returning id`,
      [hash]
    )
    if (updated.length !== 1) throw new IdentityAccessDenied()
    await this.audit(state.person_id, state.actor_type, state.actor_id, "session.unlocked", hash)
    return { token, csrf: csrfToken(token), person_id: state.person_id }
  }

  async sessionPolicy(token: string) {
    const s = await this.staff(token, "security.mfa.manage", "platform")
    if (!s) return null
    const rows = await this.db.execute(
      `select version, idle_timeout_seconds, absolute_lifetime_seconds, recent_auth_seconds
       from da_session_policy where id='current' for share`
    )
    if (rows.length !== 1) return null
    return {
      version: Number(rows[0].version),
      idle_timeout_seconds: Number(rows[0].idle_timeout_seconds),
      absolute_lifetime_seconds: Number(rows[0].absolute_lifetime_seconds),
      recent_auth_seconds: Number(rows[0].recent_auth_seconds),
    }
  }

  async updateSessionPolicy(token: string, idleTimeoutSeconds: number, expectedVersion: number) {
    await this.db.execute(`select pg_advisory_xact_lock(hashtext('dogruadres-session-policy'))`)
    const s = await this.staff(token, "security.mfa.manage", "platform")
    if (!s) return null
    const rows = await this.db.execute(
      `select version, idle_timeout_seconds, absolute_lifetime_seconds, recent_auth_seconds
       from da_session_policy where id='current' for update`
    )
    if (rows.length !== 1) throw new IdentityAccessDenied()
    const currentVersion = Number(rows[0].version)
    if (currentVersion !== expectedVersion) {
      return { status: "conflict" as const }
    }
    const currentPolicy = {
      idle_timeout_seconds: Number(rows[0].idle_timeout_seconds),
      absolute_lifetime_seconds: Number(rows[0].absolute_lifetime_seconds),
      recent_auth_seconds: Number(rows[0].recent_auth_seconds),
    }
    const revisionResult = proposePolicyRevision(
      currentPolicy,
      { ...currentPolicy, idle_timeout_seconds: idleTimeoutSeconds },
      currentVersion
    )
    if (revisionResult.changed) {
      await this.db.execute(
        `update da_session_policy set idle_timeout_seconds=?, version=? where id='current' and version=?`,
        [revisionResult.policy.idle_timeout_seconds, revisionResult.version, currentVersion]
      )
      await this.audit(s.person_id, s.actor_type, s.actor_id, "session_policy.updated", String(revisionResult.version))
    }
    return {
      status: "updated" as const,
      version: revisionResult.version,
      idle_timeout_seconds: revisionResult.policy.idle_timeout_seconds,
      absolute_lifetime_seconds: revisionResult.policy.absolute_lifetime_seconds,
      recent_auth_seconds: revisionResult.policy.recent_auth_seconds,
    }
  }
}

export { DEFAULT_SESSION_POLICY }
