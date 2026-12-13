import type { Context } from "@medusajs/framework/types"
import { MedusaError } from "@medusajs/framework/utils"
import { canManageMembership, isOwnerDemotionAllowed } from "../authorization/security"
import { IdentitySessions, securitySql, isCurrentProtectedOwner, IdentityAccessDenied, type SecuritySql } from "../sessions/identity-session"
import { organizationActionAllowed } from "../authorization/role-action-policy"
import { insertNotificationReceipt, queueDigestIfEligible } from "../notifications/notification-preferences"
import { verifiedStoreDraftGrant } from "../commerce/stores/applications/store-application-draft"
import { DOGRUADRES_AUDIT_MODULE, type ActorReference, type ChangeMembershipInput, type FoundationAuditInput, type ProvisionOrganizationInput } from "../foundation-types"
import { OrganizationInvitationOperations } from "../invitations/organization-invitation-operations"
import { isValidOrganizationSlug, organizationSlugBase, organizationSlugCandidate } from "../organizations/organization-slug"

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
  async personalOrganizations(token: string, organizationId?: string, context: Context = {}) {
    return this.readablePersonalOrganizations_(token,organizationId,true,context)
  }

  /** Current active Organization and protected Owner proof for privileged reads.
   * Ordinary Admin role alone is never a private management permission.
   */
  async personalManagerOrganization(token:string,org:string,context:Context={}) {
    const db=securitySql(context.transactionManager)
    const decision=await new IdentitySessions(db).organizations(token,org)
    if(!decision||decision.organizations.length!==1)return null
    const role=decision.organizations[0].role
    if(role!=="owner" ||
       !await isCurrentProtectedOwner(db,decision.person_id,org))return null
    return decision
  }
  async currentProtectedOwner(personId:string,org:string,context:Context={}) {
    return isCurrentProtectedOwner(securitySql(context.transactionManager),personId,org)
  }

  // Background privacy checks must not extend the user's idle session.
  async observePersonalOrganizations(token: string, organizationId?: string, context: Context = {}) {
    return this.readablePersonalOrganizations_(token,organizationId,false,context)
  }
  async personalStaff(token: string, task: string, resource: string, context: Context = {}) {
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
  async provisionPersonalOrganization(token: string, input: Omit<ProvisionOrganizationInput,"provisioned_by">, context:Context={}) {
    const sql=securitySql(context.transactionManager)
    const staff=await new IdentitySessions(sql).staff(token,"organization.provision","platform")
    if(!staff)throw new MedusaError(MedusaError.Types.FORBIDDEN,"Platform staff grant and strong authentication required")

    await this.verifyProvisionOwnerActors_(sql,input.initial_owners)
    const result=await this.svc.provisionOrganization({...input,staff_grant_id:staff.grant_id,provisioned_by:{actor_type:staff.actor_type,actor_id:staff.actor_id}},context)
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
  async provisionOrganization(
    input: ProvisionOrganizationInput,
    sharedContext: Context = {}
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
    const provisioner = await this.svc.ensureActorPerson_(input.provisioned_by, input.provisioned_by, sharedContext)
    const owners: Array<{ id: string }> = []
    for (const actor of input.initial_owners) {
      owners.push(await this.svc.ensureActorPerson_(actor, input.provisioned_by, sharedContext))
    }
    const uniqueOwnerIds = new Set(owners.map((person) => person.id))
    if (uniqueOwnerIds.size !== owners.length) throw new MedusaError(MedusaError.Types.INVALID_DATA, "Initial Owners must be distinct canonical Persons")

    if (input.slug !== undefined && !isValidOrganizationSlug(input.slug)) throw new MedusaError(MedusaError.Types.INVALID_DATA, "Invalid Organization slug")
    // The slug is permanent and unique. Allocations serialize on the global
    // slug lock below; the unique index remains the backstop if a writer
    // ever bypasses this lock.
    const slugPreference = input.slug_preference && isValidOrganizationSlug(input.slug_preference) ? input.slug_preference : undefined
    let slug = input.slug ?? slugPreference ?? organizationSlugBase(name)
    const slugManager = sharedContext.transactionManager as AdvisoryLockManager | undefined
    if (!slugManager || typeof slugManager.execute !== "function") throw new MedusaError(MedusaError.Types.INVALID_DATA, "Organization slug allocation requires an active database transaction")
    const effectiveBase = slugPreference ?? organizationSlugBase(name)
    // Serialize ALL slug allocations on one lock: candidate families from
    // different bases can overlap (e.g. "Atlas" -> atlas-2 while "Atlas 2"
    // also derives atlas-2), so per-base locks would race to the unique
    // index. Provisioning is rare, so global serialization is cheap.
    await slugManager.execute("SELECT pg_advisory_xact_lock(hashtext('da-organization-slug'), 0)", [])
    // Load the whole candidate family, including truncated stems: a taken
    // 60-char preference suffixes as <first-58>-2, which a full-length
    // `preference-%` pattern would miss. The 50-char prefix covers every
    // truncated variant while staying narrow.
    const existing = await slugManager.execute("select slug from da_organization where slug=? or slug=? or slug like ?", [effectiveBase, slug, `${effectiveBase.slice(0, 50)}%`]) as Array<{ slug?: unknown }>
    const taken = new Set(existing.map((row) => row.slug).filter((value): value is string => typeof value === "string"))
    if (input.slug) {
      if (taken.has(input.slug)) throw new MedusaError(MedusaError.Types.INVALID_DATA, "Organization slug is already in use")
    } else {
      slug = organizationSlugCandidate(effectiveBase, taken)
    }
    let organization
    try {
      [organization] = await this.createOrganizations([{ name, slug, status: "active" }], sharedContext)
    } catch (error) {
      const code = (error as { code?: unknown })?.code
      const message = error instanceof Error ? error.message : ""
      if (code === "23505" || /duplicate key|da_organization.*slug/i.test(message)) throw new MedusaError(MedusaError.Types.INVALID_DATA, "Organization slug is already in use")
      throw error
    }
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
        new_values: { name: organization.name, slug: organization.slug ?? slug, initial_owner_count: memberships.length, ...(input.staff_grant_id?{staff_grant_id:input.staff_grant_id,staff_task:(input.staff_task??"organization.provision"),staff_resource:"platform"}:{}) },
        occurred_at: new Date(),
      },
      ...memberships.map((membership: any, index: number) => ({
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
  async changeMembership(
    input: ChangeMembershipInput,
    sharedContext: Context = {}
  ) {
    const transactionManager = sharedContext.transactionManager as AdvisoryLockManager | undefined
    if (!transactionManager) throw new Error("Membership changes require an active database transaction")
    await transactionManager.execute(
      "SELECT pg_advisory_xact_lock(hashtext('dogruadres-owner-change'), hashtext(?))",
      [input.organization_id]
    )
    const initialTarget = await this.svc.getMembershipInOrganization(input.membership_id, input.organization_id, sharedContext)
    if (!initialTarget) throw new MedusaError(MedusaError.Types.NOT_FOUND, "Membership not found in the selected Organization")
    await this.lockMembership_(initialTarget.person_id, input.organization_id, sharedContext)
    // Waiting may have allowed an invitation to reactivate this membership.
    // Re-read persisted target and actor authorization before transition decisions.
    const actorMembership = await this.svc.getActiveMembership(input.actor_person_id, input.organization_id, sharedContext)
    if (!actorMembership || !organizationActionAllowed(
          actorMembership.role,"membership.manage",
          actorMembership.role==="owner" && await isCurrentProtectedOwner(
            securitySql(sharedContext.transactionManager),input.actor_person_id,input.organization_id),false)) {
      throw new MedusaError(MedusaError.Types.FORBIDDEN, "Organization action permission is required")
    }
    const target = await this.svc.getMembershipInOrganization(input.membership_id, input.organization_id, sharedContext)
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
    // #778 GAP F1: KM retirement keys on entering revoked (any prior role),
    // never on role promotion; draft cascade below keeps its own predicate.
    const entersRevoked=nextStatus==="revoked" && target.status!=="revoked"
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
    // KM-15 (#780): entering revoked is a terminal authorization event for
    // the TARGET Person's live sessions too. Bump the person's security
    // epoch in this transaction so every existing browser session fails
    // closed on its next current()/organizations() read instead of
    // lingering as a live personal session that only org-scoped joins
    // happen to exclude. Same-transaction + same audit trail; the target
    // re-authenticates with their canonical credentials afterwards.
    if(entersRevoked){
      // F1 (#780): the security row is created lazily at first session;
      // a never-logged-in member has none. Upsert instead of failing the
      // whole revoke — a person without a security row holds no valid
      // session anyway, so the bump buys no extra security by denying.
      // KM-15 scope refinement (B22 regression): the epoch is PERSON-wide,
      // so bump only when the person has no remaining active membership
      // anywhere. With another active Organization, the org-scoped joins
      // already fail the revoked org closed per-request; killing the
      // whole personal session would break the legitimate multi-org
      // access model (tek Person, coklu bagimsiz kurulus uyelikleri, #217).
      const remaining=await membershipDb.execute(`select count(*)::int as n
        from da_organization_membership
        where person_id=? and status='active' and deleted_at is null`,[target.person_id])
      if(Number((remaining as any[])[0]?.n ?? 1)===0){
        const epochBumped=await membershipDb.execute(`insert into da_person_security(person_id,epoch)
          values (?,1) on conflict (person_id) do update set epoch=da_person_security.epoch+1
          returning epoch`,[target.person_id])
        if(epochBumped.length!==1)throw new IdentityAccessDenied()
      }
    }
    // #778 Slice 3 + KM-18 (#780): notify the affected member (not the
    // actor) in the same tx — receipt AND digest queue, same pattern as
    // buyer/product grant changes. Mandatory security-affecting changes
    // are never digest-suppressed for critical categories (preferences
    // layer enforces), so the member always learns of the change.
    if(target.person_id!==input.actor_person_id){
      await insertNotificationReceipt(membershipDb, target.person_id, membershipAudit.id)
      await queueDigestIfEligible(membershipDb, {
        person_id: target.person_id, organization_id: input.organization_id,
        category: "organization_membership", event_action: membershipAudit.action,
        audit_event_id: membershipAudit.id, summary_key: "membership_changed",
      })
    }
    if(entersRevoked){
      // #778 Slice 4: KM group memberships and personal permissions also
      // retire on ordinary-member exit, so a later re-invitation accepting
      // the SAME membership row starts from a clean permission slate
      // (old allows must never silently resurrect). Table-guarded like the
      // draft-grant cascade below; audited in this transaction.
      const kmInstalled=await membershipDb.execute(`select
        to_regclass('public.da_organization_permission_group_member') is not null
        as present`)
      if(kmInstalled.length!==1||typeof kmInstalled[0].present!=="boolean")
        throw new IdentityAccessDenied()
      if(kmInstalled[0].present){
        const kmRows=await membershipDb.execute(`select
          (select count(*)::int from da_organization_permission_group_member
            where membership_id=? and deleted_at is null) as group_count,
          (select count(*)::int from da_organization_personal_permission
            where membership_id=? and deleted_at is null) as override_count`,
          [target.id,target.id])
        const groupCount=Number((kmRows as any[])[0]?.group_count ?? 0)
        const overrideCount=Number((kmRows as any[])[0]?.override_count ?? 0)
        if(groupCount>0||overrideCount>0){
          const [kmAudit]=await this.persistAuditEventsWithOutbox_([{
            actor_id:input.actor_id,actor_type:input.actor_type,
            actor_person_id:input.actor_person_id,role_context:actorMembership.role,
            organization_id:input.organization_id,
            action:"organization.membership_permissions_retired",
            module:DOGRUADRES_AUDIT_MODULE,resource:"membership",
            target_id:target.id,
            previous_values:{group_memberships:groupCount,personal_permissions:overrideCount},
            new_values:{group_memberships:0,personal_permissions:0,source:"membership_exit"},
            occurred_at:new Date()
          }],sharedContext)
          if(!kmAudit?.id)throw new IdentityAccessDenied()
          await auditManager.flush()
          await membershipDb.execute(`update da_organization_permission_group_member
            set deleted_at=clock_timestamp() where membership_id=? and deleted_at is null`,[target.id])
          await membershipDb.execute(`update da_organization_personal_permission
            set deleted_at=clock_timestamp() where membership_id=? and deleted_at is null`,[target.id])
          await insertNotificationReceipt(membershipDb, target.person_id, kmAudit.id)
        }
      }
    }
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
        await insertNotificationReceipt(membershipDb, target.person_id, grantAudit.id)
      }
      }
    }
    return updated
  }
  private invitationOps_() {
    return new OrganizationInvitationOperations(
      this.svc,
      (personId, orgId, ctx) => this.lockMembership_(personId, orgId, ctx)
    )
  }
  // @ts-ignore MedusaService template literal method clash
  createOrganizationInvitation(
    input: Readonly<{ organization_id: string; actor_person_id: string; actor_type: string; actor_id: string; email: string; role: "admin" | "member" }>,
    sharedContext: Context = {}
  ) {
    return this.invitationOps_().createOrganizationInvitation(input, sharedContext)
  }
  revokeOrganizationInvitation(
    input: Readonly<{ organization_id: string; invitation_id: string; actor_person_id: string; actor_type: string; actor_id: string }>,
    sharedContext: Context = {}
  ) {
    return this.invitationOps_().revokeOrganizationInvitation(input, sharedContext)
  }
  acceptOrganizationInvitation(
    input: Readonly<{ token: string; email: string; email_verified: boolean; actor: ActorReference }>,
    sharedContext: Context = {}
  ) {
    return this.invitationOps_().acceptOrganizationInvitation(input, sharedContext)
  }

}
