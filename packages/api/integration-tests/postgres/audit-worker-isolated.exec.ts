/**
 * B22 isolated audit-recovery fixture.
 *
 * Seeds canonical Organization membership/invitation events using the real
 * DogruAdres Access module APIs, then proves lost-ACK, natural PG lease expiry,
 * SIGKILL recovery and normal Medusa worker cron in its own disposable PG16 DB.
 * No event/outbox rows are synthesized with direct SQL.
 */
import assert from "node:assert/strict"
import { randomBytes } from "node:crypto"
import { Client } from "@medusajs/framework/pg"
import type { MedusaContainer } from "@medusajs/framework/types"
import { deriveInvitationToken } from "../../src/modules/dogruadres-access/authorization/security"
import { realAuditRelayRecovery } from "./audit-worker.exec"

type Actor = { actor_type: "user"; actor_id: string }
type TaskUser = { email: string; password: string; authIdentityId: string; actor: Actor }

type NativeAuthFixtureService = {
  register(provider: "emailpass", input: {
    body: { email: string; password: string }
  }): Promise<{ success: boolean; authIdentity?: { id: string } }>
  updateAuthIdentities(input: {
    id: string; app_metadata: { user_id: string }
  }): Promise<unknown>
  requestAuthVerification(input: {
    auth_identity_id: string
    entity_id: string
    entity_type: "email"
    code_provider: "token"
  }): Promise<{ code: unknown }>
  confirmAuthVerification(input: {
    auth_identity_id: string
    code: string
    code_provider: "token"
  }): Promise<unknown>
}

type NativeUserFixtureService = {
  createUsers(input: { email: string }): Promise<{ id: string }>
}

type FoundationAuditFixtureService = {
  provisionOrganization(input: {
    name: string; provisioned_by: Actor; initial_owners: Actor[]
  }): Promise<{ organization?: { id: string } }>
  resolvePersonForActor(actor: Actor): Promise<{ id: string } | null>
  getActiveMembership(personId: string, organizationId: string): Promise<{
    id: string; protected_owner?: boolean
  } | null>
  createOrganizationInvitation(input: {
    organization_id: string
    actor_person_id: string
    actor_type: Actor["actor_type"]
    actor_id: string
    email: string
    role: "member"
  }): Promise<{ id: string } | null>
  revokeOrganizationInvitation(input: {
    organization_id: string
    invitation_id: string
    actor_person_id: string
    actor_type: Actor["actor_type"]
    actor_id: string
  }): Promise<unknown>
  acceptOrganizationInvitation(input: {
    token: string; email: string; email_verified: boolean; actor: Actor
  }): Promise<{
    membership?: { id: string }
    invitation?: { status: string }
  }>
  changeMembership(input: {
    organization_id: string
    membership_id: string
    actor_person_id: string
    actor_type: Actor["actor_type"]
    actor_id: string
    status: "revoked"
  }): Promise<unknown>
}

type EligibleAuditOutboxEvent = {
  action: string
  role_context: string
  status: string
  attempt_count: number | string
  lease_token: string | null
}

export default async function({ container }: { container: MedusaContainer }) {
  const u = new URL(process.env.DATABASE_URL ?? "postgres://invalid/invalid")
  const auto = process.env.GITHUB_EVENT_NAME === "pull_request" &&
    process.env.B22_AUDIT_AUTO_SCOPE === "b22-audit"
  const dispatch = process.env.GITHUB_EVENT_NAME === "workflow_dispatch" &&
    process.env.B22_AUDIT_DISPATCH_SCOPE === "b22-audit"
  assert.ok(
    process.env.GITHUB_ACTIONS === "true" && process.env.CI === "true" &&
    process.env.GITHUB_REPOSITORY === "DenizOner/DogruAdres" &&
    (auto || dispatch) && process.env.PG_MFA_TEST_SCOPE === "b22-audit" &&
    process.env.PG_MFA_TEST_SENTINEL === "mfa-pg16-disposable-ci-v1" &&
    process.env.PG_MFA_NATIVE_TEST_DATABASE === u.pathname.slice(1) &&
    process.env.DOGRUADRES_IDENTITY_ENABLED === "true" &&
    process.env.DOGRUADRES_AUDIT_RELAY_TEST_PAUSE === "true" &&
    u.protocol === "postgres:" && u.hostname === "127.0.0.1" &&
    u.port === "5432" && u.username === "mfa_test" &&
    u.password === "ci-disposable-only-not-a-real-secret" &&
    /^\/mfa_cli_ci_[0-9a-f]{16}$/.test(u.pathname),
    "REFUSED: isolated audit fixture requires the exact task-owned PG16 CI database",
  )

  const pg = new Client({ connectionString: u.toString() })
  await pg.connect()
  const q = async (sql: string, args: unknown[] = []) => (await pg.query(sql, args)).rows
  try {
    const current = (await q("select current_database() as db, current_setting('server_version_num') as version"))[0]
    assert.equal(current.db, process.env.PG_MFA_NATIVE_TEST_DATABASE)
    assert.match(String(current.version), /^16\d{4}$/)

    const auth = container.resolve("auth") as NativeAuthFixtureService
    const users = container.resolve("user") as NativeUserFixtureService
    const foundation = container.resolve("dogruadresAccess") as FoundationAuditFixtureService
    const suffix = randomBytes(8).toString("hex")

    const createTaskUser = async (label: string): Promise<TaskUser> => {
      const email = "b22-audit-" + label + "-" + suffix + "@example.invalid"
      const password = randomBytes(32).toString("base64url")
      const user = await users.createUsers({ email })
      assert.ok(user?.id, "Native Medusa User creation failed")
      const registration = await auth.register("emailpass", { body: { email, password } })
      assert.ok(registration.success && registration.authIdentity?.id,
        "Native AuthIdentity registration failed")
      await auth.updateAuthIdentities({
        id: registration.authIdentity.id,
        app_metadata: { user_id: user.id },
      })
      return {
        email,
        password,
        authIdentityId: registration.authIdentity.id,
        actor: { actor_type: "user", actor_id: user.id },
      }
    }

    const owner = await createTaskUser("owner")
    const member = await createTaskUser("member")
    const revokedRecipient = "b22-audit-revoked-" + suffix + "@example.invalid"

    // The real module method creates a protected Owner, canonical Person and
    // Organization lifecycle audit/outbox rows in one native transaction.
    const provisioned = await foundation.provisionOrganization({
      name: "B22 isolated audit " + suffix,
      provisioned_by: owner.actor,
      initial_owners: [owner.actor],
    })
    assert.ok(provisioned.organization?.id)
    const ownerPerson = await foundation.resolvePersonForActor(owner.actor)
    assert.ok(ownerPerson?.id, "Provisioned Owner must resolve to one canonical Person")
    const organizationId = provisioned.organization.id
    const ownerMembership = await foundation.getActiveMembership(ownerPerson.id, organizationId)
    assert.ok(ownerMembership?.protected_owner === true,
      "Task fixture must contain a real protected Owner membership")

    const makeInvitation = async (email: string) => {
      const invitation = await foundation.createOrganizationInvitation({
        organization_id: organizationId,
        actor_person_id: ownerPerson.id,
        actor_type: owner.actor.actor_type,
        actor_id: owner.actor.actor_id,
        email,
        role: "member",
      })
      assert.ok(invitation?.id, "Native invitation creation failed")
      return invitation
    }

    // One invitation exercises both created and revoked events through
    // authorized service methods; a second is accepted by a verified actor.
    const revokedInvitation = await makeInvitation(revokedRecipient)
    await foundation.revokeOrganizationInvitation({
      organization_id: organizationId,
      invitation_id: revokedInvitation.id,
      actor_person_id: ownerPerson.id,
      actor_type: owner.actor.actor_type,
      actor_id: owner.actor.actor_id,
    })

    const acceptedInvitation = await makeInvitation(member.email)
    const proof = await auth.requestAuthVerification({
      auth_identity_id: member.authIdentityId,
      entity_id: member.email,
      entity_type: "email",
      code_provider: "token",
    })
    assert.ok(typeof proof.code === "string" && proof.code.length > 0,
      "Synthetic recipient email-verification token missing")
    await auth.confirmAuthVerification({
      auth_identity_id: member.authIdentityId,
      code: proof.code,
      code_provider: "token",
    })
    // First-use identity mapping normally happens before an invitation is
    // accepted. Provision a separate task-only bootstrap Organization so the
    // member's canonical Person/ActorMapping is committed by the real public
    // provisioning transaction before acceptance creates notification receipts.
    const memberIdentityOrg = await foundation.provisionOrganization({
      name: "B22 isolated audit member identity " + suffix,
      provisioned_by: member.actor,
      initial_owners: [member.actor],
    })
    assert.ok(memberIdentityOrg.organization?.id)
    const memberIdentity = await foundation.resolvePersonForActor(member.actor)
    assert.ok(memberIdentity?.id, "Verified Member must resolve to a committed canonical Person")
    const accepted = await foundation.acceptOrganizationInvitation({
      token: deriveInvitationToken(acceptedInvitation.id),
      email: member.email,
      email_verified: true,
      actor: member.actor,
    })
    assert.ok(accepted.membership?.id && accepted.invitation?.status === "accepted",
      "Native invitation acceptance did not create an active membership")
    const memberPerson = await foundation.resolvePersonForActor(member.actor)
    assert.ok(memberPerson?.id)
    const memberMembership = await foundation.getActiveMembership(memberPerson.id, organizationId)
    assert.ok(memberMembership?.id)
    assert.equal(memberMembership.id, accepted.membership.id)

    await foundation.changeMembership({
      organization_id: organizationId,
      membership_id: memberMembership.id,
      actor_person_id: ownerPerson.id,
      actor_type: owner.actor.actor_type,
      actor_id: owner.actor.actor_id,
      status: "revoked",
    })

    // Confirm that eligible events are real, pending, canonical event/outbox
    // pairs before invoking the crash/lease recovery test.
    const eligible = await q(
      `select e.action,e.role_context,o.status,o.attempt_count,o.lease_token
       from da_audit_event e
       join da_audit_outbox o on o.source_audit_event_id=e.id
       where e.organization_id=$1 and e.deleted_at is null and o.deleted_at is null
         and e.action=any($2::text[])
       order by e.occurred_at,e.id`,
      [organizationId, [
        "organization.membership_changed",
        "organization.invitation_created",
        "organization.invitation_revoked",
        "organization.invitation_accepted",
      ]],
    ) as EligibleAuditOutboxEvent[]
    const required = new Set([
      "organization.invitation_created",
      "organization.invitation_revoked",
      "organization.invitation_accepted",
      "organization.membership_changed",
    ])
    for (const action of required) {
      assert.ok(eligible.some((row: EligibleAuditOutboxEvent) => row.action === action),
        "Missing real API-created audit event: " + action)
    }
    assert.ok(eligible.length >= 4)
    const ineligible = eligible.filter((row: EligibleAuditOutboxEvent) =>
      !["owner", "admin", "member"].includes(row.role_context) ||
      row.status !== "pending" || Number(row.attempt_count) !== 0 || row.lease_token !== null)
    assert.equal(ineligible.length, 0,
      "Only genuine pending, unclaimed task events may seed recovery; observed " +
      JSON.stringify(ineligible.map(row => ({
        action: row.action,
        role_context: row.role_context,
        status: row.status,
        attempt_count: Number(row.attempt_count),
        has_lease: row.lease_token !== null,
      }))))

    process.stdout.write(
      "PASS B22 isolated audit fixture: native User/AuthIdentity, protected Owner, Organization, verified Member invitation, revoke and membership change; four canonical pending audit/outbox event types\n",
    )
    await realAuditRelayRecovery(container, q)
    process.stdout.write(
      "PASS B22 isolated audit recovery: lost ACK, natural 60s PG16 lease expiry, task-owned SIGKILL and native Medusa cron verified on a separate disposable database\n",
    )
  } finally {
    await pg.end()
  }
}
