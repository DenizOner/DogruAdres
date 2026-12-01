import type { Context } from "@medusajs/framework/types"
import { InjectTransactionManager, MedusaContext, MedusaError } from "@medusajs/framework/utils"
import { randomBytes, randomUUID } from "node:crypto"
import { canManageMembership, isOwnerDemotionAllowed, deriveInvitationToken, hashInvitationToken, invitationTokenMatches, normalizeEmail } from "./security"
import { mayAcceptInvitation } from "./invitation-policy"
import { IdentitySessions, securitySql, isCurrentProtectedOwner, IdentityAccessDenied, type SecuritySql } from "./identity-session"
import { organizationActionAllowed } from "./role-action-policy"
import { verifiedStoreDraftGrant } from "./store-application-draft"
import { DOGRUADRES_AUDIT_MODULE, type ActorReference, type ChangeMembershipInput, type FoundationAuditInput, type ProvisionOrganizationInput } from "./service"

const activeStatus = "active"
const supportedActorTypes = new Set(["user", "member", "customer"])
type AdvisoryLockManager = Readonly<{ execute: (query: string, parameters: string[]) => Promise<unknown> }>

export class OrganizationMembershipOperations {
  constructor(private svc: any) {}
  private persistAuditEventsWithOutbox_(input: FoundationAuditInput[], sharedContext: Context) {
    return this.svc.persistAuditEventsWithOutbox_(input, sharedContext)
  }
  private createOrganizations(data: any, ctx?: Context) { return this.svc.createOrganizations(data, ctx) }
  private listOrganizations(f: any, c?: any, ctx?: Context) { return this.svc.listOrganizations(f, c, ctx) }
  private createMemberships(data: any, ctx?: Context) { return this.svc.createMemberships(data, ctx) }
  private updateMemberships(data: any, ctx?: Context) { return this.svc.updateMemberships(data, ctx) }
  private listMemberships(f: any, c?: any, ctx?: Context) { return this.svc.listMemberships(f, c, ctx) }
  private createInvitations(data: any, ctx?: Context) { return this.svc.createInvitations(data, ctx) }
  private updateInvitations(data: any, ctx?: Context) { return this.svc.updateInvitations(data, ctx) }
  private listInvitations(f: any, c?: any, ctx?: Context) { return this.svc.listInvitations(f, c, ctx) }
  private createPeople(data: any, ctx?: Context) { return this.svc.createPeople(data, ctx) }
  private listPeople(f: any, c?: any, ctx?: Context) { return this.svc.listPeople(f, c, ctx) }
  private listActorMappings(f: any, c?: any, ctx?: Context) { return this.svc.listActorMappings(f, c, ctx) }
  private createActorMappings(data: any, ctx?: Context) { return this.svc.createActorMappings(data, ctx) }

  async readablePersonalOrganizations_(
    token:string,organizationId:string|undefined,touch:boolean,context:Context
  ){
    const db=securitySql(context.transactionManager)
    const result=await new IdentitySessions(db).organizations(token,organizationId,touch)
    if(!result)return null
    const visible: typeof result.organizations = []
    for(const item of result.organizations){
      if(item.role==="owner"){
        if(!organizationActionAllowed("owner","organization.read",
          await isCurrentProtectedOwner(db,result.person_id,item.id),false))continue
      }else if(item.role!=="admin"&&item.role!=="member")continue
      visible.push(item)
    }
    if(organizationId&&visible.length!==1)return null
    return {...result,organizations:visible}
  }

  @InjectTransactionManager()
  async personalOrganizations(token: string, organizationId?: string, @MedusaContext() context: Context = {}) {
    return this.readablePersonalOrganizations_(token,organizationId,true,context)
  }

  /** Current active Organization and protected Owner proof for privileged reads.
   * Ordinary Admin role alone is never a private management permission.
   */
  @InjectTransactionManager()
  async personalManagerOrganization(token:string,org:string,@MedusaContext() context:Context={}) {
    const db=securitySql(context.transactionManager)
    const decision=await new IdentitySessions(db).organizations(token,org)
    if(!decision||decision.organizations.length!==1)return null
    const role=decision.organizations[0].role
    if(role!=="owner" ||
       !await isCurrentProtectedOwner(db,decision.person_id,org))return null
    return decision
  }

  @InjectTransactionManager()
  async currentProtectedOwner(personId:string,org:string,@MedusaContext() context:Context={}) {
    return isCurrentProtectedOwner(securitySql(context.transactionManager),personId,org)
  }

  // Background privacy checks must not extend the user's idle session.
  @InjectTransactionManager()
  async observePersonalOrganizations(token: string, organizationId?: string, @MedusaContext() context: Context = {}) {
    return this.readablePersonalOrganizations_(token,organizationId,false,context)
  }

  @InjectTransactionManager()
  async personalStaff(token: string, task: string, resource: string, @MedusaContext() context: Context = {}) {
    return new IdentitySessions(securitySql(context.transactionManager)).staff(token, task, resource)
  }

  /**
   * Existing native Owner evidence checks, shared by ordinary provisioning
   * and approved B22 applications. Never infer ownership from an email,
   * an applicant-submitted Person ID, or unverified actor mapping.
   */
  async verifyProvisionOwnerActors_(
    sql:SecuritySql,owners:ActorReference[]
  ):Promise<Set<string>> {
    for (const owner of owners) {
      if (!supportedActorTypes.has(owner?.actor_type) || !owner?.actor_id) {
        throw new MedusaError(MedusaError.Types.INVALID_DATA, "Invalid initial Owner")
      }
    }

    // Deterministic advisory lock ordering matching AccountLinking (da-actor-link)
    // to serialize against concurrent linking/unlinking without deadlock.
    const actorLinkKeys = [...new Set(owners.map(o => `${o.actor_type}:${o.actor_id}`))].sort()
    for (const key of actorLinkKeys) {
      await sql.execute(`select pg_advisory_xact_lock(hashtext('da-actor-link'), hashtext(?))`, [key])
    }

    const ownerPersonIds = new Set<string>()
    for (const owner of owners) {
      // Step A: Inspect all active verified proofs with row-level shared locks.
      // Do not join with da_actor_mapping or da_person yet to avoid masking conflicting proofs.
      const loginProofs = await sql.execute(
        `select person_id from da_login_binding
         where actor_type=? and actor_id=? and verified_at is not null and revoked_at is null
         for share`,
        [owner.actor_type, owner.actor_id]
      )
      const secondaryProofs = await sql.execute(
        `select person_id from da_verified_actor_binding
         where actor_type=? and actor_id=? and verified_at is not null and revoked_at is null
         for share`,
        [owner.actor_type, owner.actor_id]
      )

      const proofRows = [...loginProofs, ...secondaryProofs]
      if (proofRows.length === 0) {
        throw new MedusaError(MedusaError.Types.INVALID_DATA, "Invalid initial Owner")
      }

      const distinctProofPersonIds = [...new Set(proofRows.map((r: any) => r.person_id))]
      if (distinctProofPersonIds.length !== 1) {
        // Conflicting active proofs pointing to multiple distinct Persons
        throw new MedusaError(MedusaError.Types.INVALID_DATA, "Invalid initial Owner")
      }
      const verifiedPersonId = distinctProofPersonIds[0]

      // Step B: Ensure active actor mapping exists and agrees with the verified Person.
      const mappings = await sql.execute(
        `select person_id, deleted_at from da_actor_mapping
         where actor_type=? and actor_id=?
         for share`,
        [owner.actor_type, owner.actor_id]
      )
      if (mappings.length !== 1 || mappings[0].deleted_at !== null || mappings[0].person_id !== verifiedPersonId) {
        throw new MedusaError(MedusaError.Types.INVALID_DATA, "Invalid initial Owner")
      }

      // Step C: Ensure the canonical Person is active (not disabled or deleted).
      const people = await sql.execute(
        `select id, disabled_at, deleted_at from da_person
         where id=?
         for share`,
        [verifiedPersonId]
      )
      if (people.length !== 1 || people[0].disabled_at !== null || people[0].deleted_at !== null) {
        throw new MedusaError(MedusaError.Types.INVALID_DATA, "Invalid initial Owner")
      }

      ownerPersonIds.add(verifiedPersonId)
    }

    if (ownerPersonIds.size !== owners.length) {
      throw new MedusaError(MedusaError.Types.INVALID_DATA, "Initial Owners must be distinct canonical Persons")
    }
    return ownerPersonIds
  }

    @InjectTransactionManager()
  async provisionPersonalOrganization(token: string, input: Omit<ProvisionOrganizationInput,"provisioned_by">, @MedusaContext() context:Context={}) {
    const sql=securitySql(context.transactionManager)
    const staff=await new IdentitySessions(sql).staff(token,"organization.provision","platform")
    if(!staff)throw new MedusaError(MedusaError.Types.FORBIDDEN,"Platform staff grant and strong authentication required")

    await this.verifyProvisionOwnerActors_(sql,input.initial_owners)
    const result=await this.provisionOrganization({...input,staff_grant_id:staff.grant_id,provisioned_by:{actor_type:staff.actor_type,actor_id:staff.actor_id}},context)
    // Generated MedusaService writes may still be pending in this transaction's
    // identity map. Flush before the raw SELECT/FK insert; commit stays owned here.
    const manager=context.transactionManager
    if(!manager || typeof manager!=="object" || !("flush" in manager) || typeof manager.flush!=="function")throw new Error("Foundation transaction manager unavailable")
    await manager.flush()
    await sql.execute(`insert into da_security_outbox(id,audit_event_id,created_at)
      select 'security_'||id,id,clock_timestamp() from da_audit_event where organization_id=?
      and action in ('organization.provisioned','organization.owner_assigned') on conflict(audit_event_id) do nothing`,[result.organization.id])
    return result
  }

  async ensureActorPerson_(
    actor: ActorReference,
    createdBy: ActorReference,
    sharedContext: Context
  ) {
    if (!supportedActorTypes.has(actor.actor_type) || !actor.actor_id) {
      throw new MedusaError(MedusaError.Types.FORBIDDEN, "Unsupported authenticated actor")
    }
    // First-use mapping and Person creation are one transaction. Serialize before
    // reading so a competing first use returns the committed canonical Person.
    await this.lockActor_(actor, sharedContext)
    const mappings = await this.listActorMappings(
      { actor_type: actor.actor_type, actor_id: actor.actor_id },
      { take: 2 },
      sharedContext
    )
    if (mappings.length > 1) throw new Error("Ambiguous actor mapping")
    if (mappings[0]) {
      const people = await this.listPeople({ id: mappings[0].person_id }, { take: 2 }, sharedContext)
      if (people.length !== 1 || people[0].disabled_at) throw new MedusaError(MedusaError.Types.FORBIDDEN, "Actor identity is unavailable")
      return people[0]
    }

    const [person] = await this.createPeople([{}], sharedContext)
    await this.createActorMappings([{
      actor_type: actor.actor_type,
      actor_id: actor.actor_id,
      person_id: person.id,
      created_by_actor_type: createdBy.actor_type,
      created_by_actor_id: createdBy.actor_id,
    }], sharedContext)
    return person
  }

  async resolvePersonForActor(actor: ActorReference) {
    if (!supportedActorTypes.has(actor.actor_type) || !actor.actor_id) return null
    const mappings = await this.listActorMappings(
      { actor_type: actor.actor_type, actor_id: actor.actor_id },
      { take: 2 }
    )
    if (mappings.length !== 1) return null
    const people = await this.listPeople({ id: mappings[0].person_id }, { take: 2 })
    if (people.length !== 1 || people[0].disabled_at) return null
    return people[0]
  }

  async getActiveMembership(personId: string, organizationId: string, sharedContext?: Context) {
    const memberships = await this.listMemberships(
      { person_id: personId, organization_id: organizationId, status: activeStatus },
      { take: 2 },
      sharedContext
    )
    return memberships.length === 1 ? memberships[0] : null
  }

  async getOrganization(organizationId: string, sharedContext?: Context) {
    const organizations = await this.listOrganizations({ id: organizationId }, { take: 2 }, sharedContext)
    return organizations.length === 1 ? organizations[0] : null
  }

  async getMembershipInOrganization(membershipId: string, organizationId: string, sharedContext?: Context) {
    const memberships = await this.listMemberships(
      { id: membershipId, organization_id: organizationId },
      { take: 2 },
      sharedContext
    )
    return memberships.length === 1 ? memberships[0] : null
  }

  async listOrganizationMemberships(organizationId: string) {
    return this.listMemberships({ organization_id: organizationId, status: "active" })
  }

  async getInvitationInOrganization(invitationId: string, organizationId: string, _sharedContext?: Context) {
    const invitations = await this.listInvitations(
      { id: invitationId, organization_id: organizationId },
      { take: 2 },
      _sharedContext
    )
    return invitations.length === 1 ? invitations[0] : null
  }

  actorLockKey_(actor: ActorReference) {
    return JSON.stringify([actor.actor_type, actor.actor_id])
  }

  async lockActor_(actor: ActorReference, sharedContext: Context) {
    const transactionManager = sharedContext.transactionManager as AdvisoryLockManager | undefined
    if (!transactionManager) throw new Error("Actor mapping changes require an active database transaction")
    await transactionManager.execute(
      "SELECT pg_advisory_xact_lock(hashtext('dogruadres-actor'), hashtext(?))",
      [this.actorLockKey_(actor)]
    )
  }

  async lockInvitation_(invitationId: string, sharedContext: Context) {
    const transactionManager = sharedContext.transactionManager as AdvisoryLockManager | undefined
    if (!transactionManager) throw new Error("Invitation changes require an active database transaction")
    // EntityManager.execute forwards the active transaction context. Calling
    // getConnection().execute directly acquires a lock in autocommit instead.
    await transactionManager.execute(
      "SELECT pg_advisory_xact_lock(hashtext('dogruadres-invitation'), hashtext(?))",
      [invitationId]
    )
  }

  async lockMembership_(personId: string, organizationId: string, sharedContext: Context) {
    const transactionManager = sharedContext.transactionManager as AdvisoryLockManager | undefined
    if (!transactionManager) throw new Error("Membership changes require an active database transaction")
    // Different invitations for one Person/Organization must serialize with each
    // other and ordinary membership changes. JSON tuple encoding avoids ambiguous
    // concatenation; hash collisions can only serialize otherwise unrelated pairs.
    // EntityManager.execute must use the active transaction, never autocommit.
    // Advisory order: acceptance takes invitation -> actor -> membership;
    // ordinary changes take Organization -> membership. Provisioning prelocks all
    // actors in sorted order, then takes no invitation/Organization/membership locks.
    // No path takes an earlier lock class after membership, avoiding a cycle.
    await transactionManager.execute(
      "SELECT pg_advisory_xact_lock(hashtext('dogruadres-membership'), hashtext(?))",
      [JSON.stringify([personId, organizationId])]
    )
  }

  @InjectTransactionManager()
  async provisionOrganization(
    input: ProvisionOrganizationInput,
    @MedusaContext() sharedContext: Context = {}
  ) {
    const name = input.name.trim()
    if (!name || !input.initial_owners.length) throw new MedusaError(MedusaError.Types.INVALID_DATA, "Organization name and at least one initial Owner are required")
    // Provisioning may resolve several actors. Acquire the complete set in one
    // deterministic order before ensureActorPerson_ re-enters those same locks,
    // including the provisioner: different Owner lists must not invert the order.
    const actorsToLock = new Map([input.provisioned_by, ...input.initial_owners].map((actor) => [this.actorLockKey_(actor), actor]))
    for (const key of [...actorsToLock.keys()].sort()) {
      await this.lockActor_(actorsToLock.get(key)!, sharedContext)
    }
    const provisioner = await this.ensureActorPerson_(input.provisioned_by, input.provisioned_by, sharedContext)
    const owners: Array<{ id: string }> = []
    for (const actor of input.initial_owners) {
      owners.push(await this.ensureActorPerson_(actor, input.provisioned_by, sharedContext))
    }
    const uniqueOwnerIds = new Set(owners.map((person) => person.id))
    if (uniqueOwnerIds.size !== owners.length) throw new MedusaError(MedusaError.Types.INVALID_DATA, "Initial Owners must be distinct canonical Persons")

    const [organization] = await this.createOrganizations([{ name, status: "active" }], sharedContext)
    const memberships = await this.createMemberships(
      owners.map((person) => ({
        organization_id: organization.id,
        person_id: person.id,
        role: "owner" as const,
        status: "active" as const,
        protected_owner: true,
      })),
      sharedContext
    )
    await this.persistAuditEventsWithOutbox_([
      {
        actor_id: input.provisioned_by.actor_id,
        actor_type: input.provisioned_by.actor_type,
        actor_person_id: provisioner.id,
        role_context: input.staff_grant_id ? "platform_staff" : "platform_administrator",
        organization_id: organization.id,
        action: "organization.provisioned",
        module: DOGRUADRES_AUDIT_MODULE,
        resource: "organization",
        target_id: organization.id,
        new_values: { name: organization.name, initial_owner_count: memberships.length, ...(input.staff_grant_id?{staff_grant_id:input.staff_grant_id,staff_task:(input.staff_task??"organization.provision"),staff_resource:"platform"}:{}) },
        occurred_at: new Date(),
      },
      ...memberships.map((membership, index) => ({
        actor_id: input.provisioned_by.actor_id,
        actor_type: input.provisioned_by.actor_type,
        actor_person_id: provisioner.id,
        role_context: input.staff_grant_id ? "platform_staff" : "platform_administrator",
        organization_id: organization.id,
        action: "organization.owner_assigned",
        module: DOGRUADRES_AUDIT_MODULE,
        resource: "membership",
        target_id: membership.id,
        new_values: { role: "owner", protected_owner: true, person_id: owners[index].id,
          ...(input.staff_grant_id?{staff_grant_id:input.staff_grant_id,staff_task:(input.staff_task??"organization.provision"),staff_resource:"platform"}:{}) },
        occurred_at: new Date(),
      })),
    ], sharedContext)
    return { organization, memberships }
  }

  @InjectTransactionManager()
  async changeMembership(
    input: ChangeMembershipInput,
    @MedusaContext() sharedContext: Context = {}
  ) {
    const transactionManager = sharedContext.transactionManager as AdvisoryLockManager | undefined
    if (!transactionManager) throw new Error("Membership changes require an active database transaction")
    await transactionManager.execute(
      "SELECT pg_advisory_xact_lock(hashtext('dogruadres-owner-change'), hashtext(?))",
      [input.organization_id]
    )
    const initialTarget = await this.getMembershipInOrganization(input.membership_id, input.organization_id, sharedContext)
    if (!initialTarget) throw new MedusaError(MedusaError.Types.NOT_FOUND, "Membership not found in the selected Organization")
    await this.lockMembership_(initialTarget.person_id, input.organization_id, sharedContext)
    // Waiting may have allowed an invitation to reactivate this membership.
    // Re-read persisted target and actor authorization before transition decisions.
    const actorMembership = await this.getActiveMembership(input.actor_person_id, input.organization_id, sharedContext)
    if (!actorMembership || !organizationActionAllowed(
          actorMembership.role,"membership.manage",
          actorMembership.role==="owner" && await isCurrentProtectedOwner(
            securitySql(sharedContext.transactionManager),input.actor_person_id,input.organization_id),false)) {
      throw new MedusaError(MedusaError.Types.FORBIDDEN, "Organization action permission is required")
    }
    const target = await this.getMembershipInOrganization(input.membership_id, input.organization_id, sharedContext)
    if (!target || target.person_id !== initialTarget.person_id) throw new MedusaError(MedusaError.Types.NOT_FOUND, "Membership not found in the selected Organization")
    if (!canManageMembership(target.status)) {
      throw new MedusaError(MedusaError.Types.FORBIDDEN, "Revoked membership can only be reactivated by accepting a fresh valid invitation")
    }

    const changesProtectedOwner = target.protected_owner || target.role === "owner" || input.role === "owner"
    if (changesProtectedOwner && !actorMembership.protected_owner) {
      throw new MedusaError(MedusaError.Types.FORBIDDEN, "Only a protected Owner can manage Owner status")
    }

    if (target.protected_owner && (input.role && input.role !== "owner" || input.status === "revoked")) {
      const ownerCount = await this.listMemberships({
        organization_id: input.organization_id,
        status: "active",
        role: "owner",
        protected_owner: true,
      }, {}, sharedContext)
      if (!isOwnerDemotionAllowed(ownerCount.length)) throw new MedusaError(MedusaError.Types.FORBIDDEN, "The last active protected Owner cannot be demoted or revoked")
      // Last-Owner protection alone is insufficient. The 30-day seniority and
      // 10+20 notice/appeal gates are not implemented on this ordinary
      // mutation route; reject before any role, audit or outbox write.
      throw new MedusaError(MedusaError.Types.FORBIDDEN,
        "Protected Owner reduction requires the approved safety workflow")
    }

    const nextRole = input.role ?? target.role
    const nextStatus = input.status ?? target.status
    const leavesOrdinaryMember=target.role==="member" &&
      (nextStatus!=="active" || nextRole!=="member")
    const membershipDb=securitySql(sharedContext.transactionManager)
    if(leavesOrdinaryMember){
      // A draft writer locks this membership FOR SHARE before acquiring its
      // per-Person grant lock. Lock the row first here (FOR UPDATE) to keep
      // concurrent Member-save / membership-revocation ordering acyclic.
      const locked=await membershipDb.execute(`select id from da_organization_membership
        where id=? and person_id=? and organization_id=? for update`,
        [target.id,target.person_id,input.organization_id])
      if(locked.length!==1)throw new IdentityAccessDenied()
      await membershipDb.execute(`select pg_advisory_xact_lock(
        hashtext('b22-store-draft-grant'),hashtext(?))`,
        [input.organization_id+":"+target.person_id])
    }
    const updated = await this.updateMemberships({
      id: target.id,
      role: nextRole,
      status: nextStatus,
      protected_owner: nextRole === "owner" && nextStatus === "active",
      revoked_at: nextStatus === "revoked" ? new Date() : null,
    }, sharedContext)
    const [membershipAudit] = await this.persistAuditEventsWithOutbox_([{
      actor_id: input.actor_id,
      actor_type: input.actor_type,
      actor_person_id: input.actor_person_id,
      role_context: actorMembership.role,
      organization_id: input.organization_id,
      action: "organization.membership_changed",
      module: DOGRUADRES_AUDIT_MODULE,
      resource: "membership",
      target_id: target.id,
      previous_values: { role: target.role, status: target.status, protected_owner: target.protected_owner },
      new_values: { role: nextRole, status: nextStatus, protected_owner: nextRole === "owner" && nextStatus === "active" },
      occurred_at: new Date(),
    }], sharedContext)
    const auditManager=sharedContext.transactionManager as {flush():Promise<void>}
    await auditManager.flush()
    await securitySql(sharedContext.transactionManager).execute(`insert into da_security_outbox(id,audit_event_id,created_at) values(?,?,clock_timestamp())`,['security_'+membershipAudit.id,membershipAudit.id])
    if(leavesOrdinaryMember){
      // Revocation/role exit is a terminal authorization event, not a
      // temporary pause: a later invitation accepting the SAME membership ID
      // cannot resurrect an old Store draft permission.
      // Older authorized migration-ledger scopes may run membership changes
      // before this B22 optional draft-permission table is installed. No row
      // means no draft grant can exist or authorize an action. Preserve the
      // pre-existing membership route instead of throwing undefined_table.
      const installed=await membershipDb.execute(`select
        to_regclass('public.da_organization_store_draft_permission') is not null
        as present`)
      if(installed.length!==1||typeof installed[0].present!=="boolean")
        throw new IdentityAccessDenied()
      if(installed[0].present){
      const activeDraftGrant=await membershipDb.execute(`select id from da_organization_store_draft_permission
        where person_id=? and organization_id=? and membership_id=?
          and permission='store.application.draft.manage' and revoked_at is null
        for update`,[target.person_id,input.organization_id,target.id])
      if(activeDraftGrant.length>1)throw new IdentityAccessDenied()
      if(activeDraftGrant.length===1){
        const grantId=activeDraftGrant[0].id
        if(typeof grantId!=="string"||!/^dasdpg_[A-Za-z0-9_-]+$/.test(grantId)||
           !await verifiedStoreDraftGrant(
             membershipDb,target.person_id,input.organization_id,target.id))
          throw new IdentityAccessDenied()
        const [grantAudit]=await this.persistAuditEventsWithOutbox_([{
          actor_id:input.actor_id,actor_type:input.actor_type,
          actor_person_id:input.actor_person_id,role_context:actorMembership.role,
          organization_id:input.organization_id,
          action:"organization.store_draft_permission_revoked",
          module:DOGRUADRES_AUDIT_MODULE,resource:"store-draft-permission",
          target_id:target.person_id,
          previous_values:{grant_id:grantId,person_id:target.person_id,
            membership_id:target.id,permission:"store.application.draft.manage"},
          new_values:{grant_id:grantId,status:"revoked",source:"membership_exit"},
          occurred_at:new Date()
        }],sharedContext)
        if(!grantAudit?.id)throw new IdentityAccessDenied()
        await auditManager.flush()
        const retired=await membershipDb.execute(`update da_organization_store_draft_permission
          set revoked_at=clock_timestamp() where id=? and revoked_at is null
          returning id`,[grantId])
        if(retired.length!==1)throw new IdentityAccessDenied()
        await membershipDb.execute(`insert into da_notification_receipt
          (id,person_id,audit_event_id) values (?,?,?)`,
          ["danot_"+randomUUID(),target.person_id,grantAudit.id])
      }
      }
    }
    return updated
  }

  @InjectTransactionManager()
  // @ts-ignore MedusaService template literal method clash
  async createOrganizationInvitation(
    input: Readonly<{ organization_id: string; actor_person_id: string; actor_type: string; actor_id: string; email: string; role: "admin" | "member" }>,
    @MedusaContext() sharedContext: Context = {}
  ) {
    // Workflow and direct module invocations cannot bypass the public
    // membership invitation schema to create a retired company Admin.
    if(input.role!=="member")
      throw new MedusaError(MedusaError.Types.FORBIDDEN,"Organization Admin invitations are not permitted")
    const actorMembership = await this.getActiveMembership(input.actor_person_id, input.organization_id, sharedContext)
    if (!actorMembership || !organizationActionAllowed(
          actorMembership.role,"invitation.manage",
          actorMembership.role==="owner" && await isCurrentProtectedOwner(
            securitySql(sharedContext.transactionManager),input.actor_person_id,input.organization_id),false)) {
      throw new MedusaError(MedusaError.Types.FORBIDDEN, "Organization action permission is required")
    }
    const organization = await this.getOrganization(input.organization_id, sharedContext)
    const people = await this.listPeople({ id: input.actor_person_id }, { take: 2 }, sharedContext)
    if (!organization || people.length !== 1) throw new MedusaError(MedusaError.Types.FORBIDDEN, "Invitation context could not be resolved")
    const recipient = normalizeEmail(input.email)
    if (!recipient || !recipient.includes("@")) throw new MedusaError(MedusaError.Types.INVALID_DATA, "A valid recipient email is required")

    // Serialize invitations for the same recipient/organization within this transaction.
    // Reuse a valid pending invitation on resend: revoking it before a new record or
    // email exists can strand the intended recipient when either operation fails.
    const transactionManager = sharedContext.transactionManager as AdvisoryLockManager | undefined
    if (!transactionManager) throw new Error("Invitation creation requires an active database transaction")
    await transactionManager.execute(
      "SELECT pg_advisory_xact_lock(hashtext('dogruadres-invite-recipient'), hashtext(?))",
      [JSON.stringify([organization.id, recipient])]
    )
    const pending = await this.listInvitations({
      organization_id: organization.id,
      recipient_email: recipient,
      status: "pending",
    }, { take: 100 }, sharedContext)
    if (pending.length >= 100) throw new Error("Invitation state requires authorized review")
    const active = pending.filter((item) => item.expires_at.getTime() > Date.now())
    if (active.length > 1) throw new Error("Multiple active invitations require authorized review")
    if (active.length === 1) {
      const existing = active[0]
      // A secret rotation may have invalidated this deterministic link.
      // Never report a resend as sent when the stored hash does not match.
      if (existing.role !== input.role ||
          !invitationTokenMatches(deriveInvitationToken(existing.id), existing.token_hash)) {
        throw new Error("Existing invitation cannot be safely resent")
      }
      return existing
    }

    // The placeholder is replaced inside this transaction. The plaintext token is
    // derived from the invitation id and is never returned by the workflow step.
    const [invitation] = await this.createInvitations([{
      organization_id: organization.id,
      created_by_person_id: people[0].id,
      recipient_email: recipient,
      role: input.role,
      token_hash: hashInvitationToken(randomBytes(32).toString("hex")),
      status: "pending",
      expires_at: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
    }], sharedContext)
    const token = deriveInvitationToken(invitation.id)
    const updated = await this.updateInvitations({ id: invitation.id, token_hash: hashInvitationToken(token) }, sharedContext)
    await this.persistAuditEventsWithOutbox_([{
      actor_id: input.actor_id,
      actor_type: input.actor_type,
      actor_person_id: input.actor_person_id,
      role_context: actorMembership.role,
      organization_id: organization.id,
      action: "organization.invitation_created",
      module: DOGRUADRES_AUDIT_MODULE,
      resource: "invitation",
      target_id: invitation.id,
      new_values: { role: input.role, expires_at: updated.expires_at },
      occurred_at: new Date(),
    }], sharedContext)
    return updated
  }

  @InjectTransactionManager()
  async revokeOrganizationInvitation(
    input: Readonly<{ organization_id: string; invitation_id: string; actor_person_id: string; actor_type: string; actor_id: string }>,
    @MedusaContext() sharedContext: Context = {}
  ) {
    const actorMembership = await this.getActiveMembership(input.actor_person_id, input.organization_id, sharedContext)
    if (!actorMembership || !organizationActionAllowed(
          actorMembership.role,"invitation.manage",
          actorMembership.role==="owner" && await isCurrentProtectedOwner(
            securitySql(sharedContext.transactionManager),input.actor_person_id,input.organization_id),false))
      throw new MedusaError(MedusaError.Types.FORBIDDEN, "Organization action permission is required")
    // Deny before reading a private invitation target.
    const invitation = await this.getInvitationInOrganization(input.invitation_id, input.organization_id, sharedContext)
    if (!invitation) throw new Error("Pending invitation not found")
    await this.lockInvitation_(invitation.id, sharedContext)
    const current = await this.getInvitationInOrganization(invitation.id, input.organization_id, sharedContext)
    if (!current || current.status !== "pending" || current.expires_at.getTime() <= Date.now()) throw new MedusaError(MedusaError.Types.NOT_FOUND, "Pending invitation not found")
    const updated = await this.updateInvitations({ id: current.id, status: "revoked", revoked_at: new Date() }, sharedContext)
    await this.persistAuditEventsWithOutbox_([{
      actor_id: input.actor_id,
      actor_type: input.actor_type,
      actor_person_id: input.actor_person_id,
      role_context: actorMembership.role,
      organization_id: input.organization_id,
      action: "organization.invitation_revoked",
      module: DOGRUADRES_AUDIT_MODULE,
      resource: "invitation",
      target_id: invitation.id,
      previous_values: { status: current.status },
      new_values: { status: "revoked" },
      occurred_at: new Date(),
    }], sharedContext)
    return updated
  }

  @InjectTransactionManager()
  async acceptOrganizationInvitation(
    input: Readonly<{ token: string; email: string; email_verified: boolean; actor: ActorReference }>,
    @MedusaContext() sharedContext: Context = {}
  ) {
    if (!input.email_verified) throw new MedusaError(MedusaError.Types.FORBIDDEN, "A verified recipient email is required")
    const email = normalizeEmail(input.email)
    const tokenHash = hashInvitationToken(input.token)
    const initialMatches = await this.listInvitations({ token_hash: tokenHash }, { take: 2 }, sharedContext)
    const initialInvitation = initialMatches.length === 1 ? initialMatches[0] : null
    if (!initialInvitation) throw new MedusaError(MedusaError.Types.FORBIDDEN, "Invitation is invalid, expired, revoked, or already used")
    await this.lockInvitation_(initialInvitation.id, sharedContext)
    const invitations = await this.listInvitations({ id: initialInvitation.id, token_hash: tokenHash }, { take: 2 }, sharedContext)
    const invitation = invitations.length === 1 ? invitations[0] : null
    if (!invitation || !mayAcceptInvitation({
      status: invitation.status,
      expiresAt: invitation.expires_at,
      recipientEmail: invitation.recipient_email,
      verifiedEmail: input.email_verified ? email : null,
      tokenMatches: invitationTokenMatches(input.token, invitation.token_hash),
      now: new Date(),
    })) {
      throw new MedusaError(MedusaError.Types.FORBIDDEN, "Invitation is invalid, expired, revoked, or already used")
    }
    // Historical pending Admin invitations are kept for Owner inspection
    // and revocation, but must never activate an obsolete higher role.
    if(invitation.role!=="member")
      throw new MedusaError(MedusaError.Types.FORBIDDEN,"Legacy Organization Admin invitations cannot be accepted")
    // The Organization can be suspended or soft-deleted after invitation
    // issuance. Lock its live row in this SAME transaction before touching
    // Person/membership/invitation. A concurrent suspension must serialize.
    const available = await securitySql(sharedContext.transactionManager).execute(`select id
      from da_organization where id=? and status='active' and deleted_at is null
      for share`,[invitation.organization_id])
    if(available.length!==1 || available[0].id!==invitation.organization_id)
      throw new MedusaError(MedusaError.Types.FORBIDDEN,"Invitation Organization is unavailable")
    const person = await this.ensureActorPerson_(input.actor, input.actor, sharedContext)
    await this.lockMembership_(person.id, invitation.organization_id, sharedContext)
    // Read after the shared lock: a different invitation may have activated the
    // same membership while we waited. Reject it before any membership/audit write.
    const existing = await this.listMemberships({ person_id: person.id, organization_id: invitation.organization_id }, { take: 2 }, sharedContext)
    if (existing.length > 1 || existing[0]?.status === "active") {
      throw new MedusaError(MedusaError.Types.FORBIDDEN, "An active membership for this Person and Organization already exists")
    }
    const [membership] = existing.length
      ? [await this.updateMemberships({
          id: existing[0].id,
          role: invitation.role,
          status: "active",
          protected_owner: false,
          revoked_at: null,
        }, sharedContext)]
      : await this.createMemberships([{
          person_id: person.id,
          organization_id: invitation.organization_id,
          role: invitation.role,
          status: "active",
          protected_owner: false,
        }], sharedContext)
    const accepted = await this.updateInvitations({
      id: invitation.id,
      status: "accepted",
      accepted_at: new Date(),
      accepted_by_person_id: person.id,
    }, sharedContext)
    await this.persistAuditEventsWithOutbox_([{
      actor_id: input.actor.actor_id,
      actor_type: input.actor.actor_type,
      actor_person_id: person.id,
      role_context: invitation.role,
      organization_id: invitation.organization_id,
      action: "organization.invitation_accepted",
      module: DOGRUADRES_AUDIT_MODULE,
      resource: "invitation",
      target_id: invitation.id,
      new_values: { status: accepted.status, membership_id: membership.id },
      occurred_at: new Date(),
    }], sharedContext)
    return { membership, invitation: accepted }
  }

}
