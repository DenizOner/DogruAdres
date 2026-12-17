import type { Context } from "@medusajs/framework/types"
import { MedusaError } from "@medusajs/framework/utils"
import { randomBytes } from "node:crypto"
import {
  deriveInvitationToken,
  hashInvitationToken,
  invitationTokenMatches,
  normalizeEmail,
} from "../authorization/security"
import { mayAcceptInvitation } from "./invitation-policy"
import { securitySql, isCurrentProtectedOwner } from "../sessions/identity-session"
import { organizationActionAllowed } from "../authorization/role-action-policy"
import { insertNotificationReceipt } from "../notifications/notification-preferences"
import {
  DOGRUADRES_AUDIT_MODULE,
  type ActorReference,
  type FoundationAuditInput,
} from "../foundation-types"

type AdvisoryLockManager = Readonly<{ execute: (query: string, parameters: string[]) => Promise<unknown> }>

export class OrganizationInvitationOperations {
  constructor(
    private svc: any,
    private lockMembershipFn: (personId: string, organizationId: string, sharedContext: Context) => Promise<void>
  ) {}

  private persistAuditEventsWithOutbox_(input: FoundationAuditInput[], sharedContext: Context) {
    return this.svc.persistAuditEventsWithOutbox_(input, sharedContext)
  }
  private createMemberships(data: any, ctx?: Context) { return this.svc.createMemberships(data, ctx) }
  private updateMemberships(data: any, ctx?: Context) { return this.svc.updateMemberships(data, ctx) }
  private listMemberships(f: any, c?: any, ctx?: Context) { return this.svc.listMemberships(f, c, ctx) }
  private createInvitations(data: any, ctx?: Context) { return this.svc.createInvitations(data, ctx) }
  private updateInvitations(data: any, ctx?: Context) { return this.svc.updateInvitations(data, ctx) }
  private listInvitations(f: any, c?: any, ctx?: Context) { return this.svc.listInvitations(f, c, ctx) }
  private listPeople(f: any, c?: any, ctx?: Context) { return this.svc.listPeople(f, c, ctx) }

  async createOrganizationInvitation(
    input: Readonly<{
      organization_id: string
      actor_person_id: string
      actor_type: string
      actor_id: string
      email: string
      role: "admin" | "member"
    }>,
    sharedContext: Context = {}
  ) {
    // Workflow and direct module invocations cannot bypass the public
    // membership invitation schema to create a retired company Admin.
    if (input.role !== "member") {
      throw new MedusaError(MedusaError.Types.FORBIDDEN, "Organization Admin invitations are not permitted")
    }
    const actorMembership = await this.svc.getActiveMembership(input.actor_person_id, input.organization_id, sharedContext)
    if (
      !actorMembership ||
      !organizationActionAllowed(
        actorMembership.role,
        "invitation.manage",
        actorMembership.role === "owner" &&
          (await isCurrentProtectedOwner(
            securitySql(sharedContext.transactionManager),
            input.actor_person_id,
            input.organization_id
          )),
        false
      )
    ) {
      throw new MedusaError(MedusaError.Types.FORBIDDEN, "Organization action permission is required")
    }
    const organization = await this.svc.getOrganization(input.organization_id, sharedContext)
    const people = await this.listPeople({ id: input.actor_person_id }, { take: 2 }, sharedContext)
    if (!organization || people.length !== 1) {
      throw new MedusaError(MedusaError.Types.FORBIDDEN, "Invitation context could not be resolved")
    }
    const recipient = normalizeEmail(input.email)
    if (!recipient || !recipient.includes("@")) {
      throw new MedusaError(MedusaError.Types.INVALID_DATA, "A valid recipient email is required")
    }

    const transactionManager = sharedContext.transactionManager as AdvisoryLockManager | undefined
    if (!transactionManager) throw new Error("Invitation creation requires an active database transaction")
    await transactionManager.execute(
      "SELECT pg_advisory_xact_lock(hashtext('dogruadres-invite-recipient'), hashtext(?))",
      [JSON.stringify([organization.id, recipient])]
    )
    const pending = await this.listInvitations(
      {
        organization_id: organization.id,
        recipient_email: recipient,
        status: "pending",
      },
      { take: 100 },
      sharedContext
    )
    if (pending.length >= 100) throw new Error("Invitation state requires authorized review")
    const active = pending.filter((item: any) => item.expires_at.getTime() > Date.now())
    if (active.length > 1) throw new Error("Multiple active invitations require authorized review")
    if (active.length === 1) {
      const existing = active[0]
      if (
        existing.role !== input.role ||
        !invitationTokenMatches(deriveInvitationToken(existing.id), existing.token_hash)
      ) {
        throw new Error("Existing invitation cannot be safely resent")
      }
      return existing
    }

    const [invitation] = await this.createInvitations(
      [
        {
          organization_id: organization.id,
          created_by_person_id: people[0].id,
          recipient_email: recipient,
          role: input.role,
          token_hash: hashInvitationToken(randomBytes(32).toString("hex")),
          status: "pending",
          expires_at: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
        },
      ],
      sharedContext
    )
    const token = deriveInvitationToken(invitation.id)
    const updated = await this.updateInvitations(
      { id: invitation.id, token_hash: hashInvitationToken(token) },
      sharedContext
    )
    await this.persistAuditEventsWithOutbox_(
      [
        {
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
        },
      ],
      sharedContext
    )
    return updated
  }

  async revokeOrganizationInvitation(
    input: Readonly<{
      organization_id: string
      invitation_id: string
      actor_person_id: string
      actor_type: string
      actor_id: string
    }>,
    sharedContext: Context = {}
  ) {
    const actorMembership = await this.svc.getActiveMembership(input.actor_person_id, input.organization_id, sharedContext)
    if (
      !actorMembership ||
      !organizationActionAllowed(
        actorMembership.role,
        "invitation.manage",
        actorMembership.role === "owner" &&
          (await isCurrentProtectedOwner(
            securitySql(sharedContext.transactionManager),
            input.actor_person_id,
            input.organization_id
          )),
        false
      )
    ) {
      throw new MedusaError(MedusaError.Types.FORBIDDEN, "Organization action permission is required")
    }
    const invitation = await this.svc.getInvitationInOrganization(input.invitation_id, input.organization_id, sharedContext)
    if (!invitation) throw new Error("Pending invitation not found")
    await this.svc.lockInvitation_(invitation.id, sharedContext)
    const current = await this.svc.getInvitationInOrganization(invitation.id, input.organization_id, sharedContext)
    if (!current || current.status !== "pending" || current.expires_at.getTime() <= Date.now()) {
      throw new MedusaError(MedusaError.Types.NOT_FOUND, "Pending invitation not found")
    }
    const updated = await this.updateInvitations(
      { id: current.id, status: "revoked", revoked_at: new Date() },
      sharedContext
    )
    await this.persistAuditEventsWithOutbox_(
      [
        {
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
        },
      ],
      sharedContext
    )
    return updated
  }

  async acceptOrganizationInvitation(
    input: Readonly<{ token: string; email: string; email_verified: boolean; actor: ActorReference }>,
    sharedContext: Context = {}
  ) {
    if (!input.email_verified) {
      throw new MedusaError(MedusaError.Types.FORBIDDEN, "A verified recipient email is required")
    }
    const email = normalizeEmail(input.email)
    const tokenHash = hashInvitationToken(input.token)
    const initialMatches = await this.listInvitations({ token_hash: tokenHash }, { take: 2 }, sharedContext)
    const initialInvitation = initialMatches.length === 1 ? initialMatches[0] : null
    if (!initialInvitation) {
      throw new MedusaError(MedusaError.Types.FORBIDDEN, "Invitation is invalid, expired, revoked, or already used")
    }
    await this.svc.lockInvitation_(initialInvitation.id, sharedContext)
    const invitations = await this.listInvitations(
      { id: initialInvitation.id, token_hash: tokenHash },
      { take: 2 },
      sharedContext
    )
    const invitation = invitations.length === 1 ? invitations[0] : null
    if (
      !invitation ||
      !mayAcceptInvitation({
        status: invitation.status,
        expiresAt: invitation.expires_at,
        recipientEmail: invitation.recipient_email,
        verifiedEmail: input.email_verified ? email : null,
        tokenMatches: invitationTokenMatches(input.token, invitation.token_hash),
        now: new Date(),
      })
    ) {
      throw new MedusaError(MedusaError.Types.FORBIDDEN, "Invitation is invalid, expired, revoked, or already used")
    }
    if (invitation.role !== "member") {
      throw new MedusaError(MedusaError.Types.FORBIDDEN, "Legacy Organization Admin invitations cannot be accepted")
    }
    const available = await securitySql(sharedContext.transactionManager).execute(
      `select id
      from da_organization where id=? and status='active' and deleted_at is null
      for share`,
      [invitation.organization_id]
    )
    if (available.length !== 1 || available[0].id !== invitation.organization_id) {
      throw new MedusaError(MedusaError.Types.FORBIDDEN, "Invitation Organization is unavailable")
    }
    const person = await this.svc.ensureActorPerson_(input.actor, input.actor, sharedContext)
    await this.lockMembershipFn(person.id, invitation.organization_id, sharedContext)
    const existing = await this.listMemberships(
      { person_id: person.id, organization_id: invitation.organization_id },
      { take: 2 },
      sharedContext
    )
    if (existing.length > 1 || existing[0]?.status === "active") {
      throw new MedusaError(
        MedusaError.Types.FORBIDDEN,
        "An active membership for this Person and Organization already exists"
      )
    }
    const [membership] = existing.length
      ? [
          await this.updateMemberships(
            {
              id: existing[0].id,
              role: invitation.role,
              status: "active",
              protected_owner: false,
              revoked_at: null,
            },
            sharedContext
          ),
        ]
      : await this.createMemberships(
          [
            {
              person_id: person.id,
              organization_id: invitation.organization_id,
              role: invitation.role,
              status: "active",
              protected_owner: false,
            },
          ],
          sharedContext
        )
    const accepted = await this.updateInvitations(
      {
        id: invitation.id,
        status: "accepted",
        accepted_at: new Date(),
        accepted_by_person_id: person.id,
      },
      sharedContext
    )
    await this.persistAuditEventsWithOutbox_(
      [
        {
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
        },
      ],
      sharedContext
    )
    // #778 Slice 4: personal welcome receipt for the joined member (same tx).
    {
      const db = securitySql(sharedContext.transactionManager)
      const [joinedAudit] = await this.persistAuditEventsWithOutbox_(
        [
          {
            actor_id: input.actor.actor_id,
            actor_type: input.actor.actor_type,
            actor_person_id: person.id,
            role_context: invitation.role,
            organization_id: invitation.organization_id,
            action: "organization.membership_joined",
            module: DOGRUADRES_AUDIT_MODULE,
            resource: "membership",
            target_id: membership.id,
            new_values: { status: "active", membership_id: membership.id },
            occurred_at: new Date(),
          },
        ],
        sharedContext
      )
      // The raw notification receipt references the newly created audit row.
      // Flush Medusa's module entities through the same transaction manager
      // before issuing that FK-bearing SQL, matching changeMembership's
      // audit -> flush -> native SQL ordering. This does not commit the
      // transaction or weaken the audit/receipt foreign-key invariant.
      const auditManager = sharedContext.transactionManager as { flush(): Promise<void> }
      await auditManager.flush()
      await insertNotificationReceipt(db, person.id, joinedAudit.id)
    }
    return { membership, invitation: accepted }
  }
}
