import { canManageMembership, isOwnerDemotionAllowed, invitationTokenMatches, hashInvitationToken, deriveInvitationToken, verifiedEmailForActor } from "../authorization/security"
import { mayAcceptInvitation } from "../invitations/invitation-policy"
import { organizationActionAllowed } from "../authorization/role-action-policy"
import { DOGRUADRES_AUDIT_MODULE, jobPermissionSecuritySql } from "../service"
import { IdentityAccessDenied } from "../sessions/identity-session"
import type { Context } from "@medusajs/framework/types"
import type { FoundationAuditInput } from "../foundation-types"
import { PlatformStaffOperations } from "../platform/staff-grants"

type DiagnosticScenarioDetails = Record<string, unknown>;
const reportTestContext = (details: DiagnosticScenarioDetails): void => {
  const diagnostics = (globalThis as typeof globalThis & { __DA_TEST_DIAGNOSTICS__?: { reportTestContext: (testContext: unknown, details: DiagnosticScenarioDetails) => unknown } }).__DA_TEST_DIAGNOSTICS__;
  // The isolated Stryker Jest config intentionally omits diagnostic setup;
  // diagnostic reporting must never become a prerequisite for the tested contract.
  if (typeof diagnostics?.reportTestContext !== "function") return;
  diagnostics.reportTestContext(null, details);
};
describe("DogruAdres organization security rules", () => {
  it("constructs platform staff grant operations with the canonical typed audit writer", () => {
    const persistAudit = async (events: FoundationAuditInput[], context: Context): Promise<Array<{ id: string }>> => {
      void events
      void context
      return [{ id: "daaud_security_contract" }]
    }

    expect(new PlatformStaffOperations(persistAudit)).toBeInstanceOf(PlatformStaffOperations)
  })

  it("does not allow removing the final protected active Owner", () => {
    expect(isOwnerDemotionAllowed(1)).toBe(false)
    expect(isOwnerDemotionAllowed(2)).toBe(true)
  })

  it("allows ordinary role management only for active memberships", () => {
    expect(canManageMembership("active")).toBe(true)
    expect(canManageMembership("revoked")).toBe(false)
  })

  it("uses the server-owned module identifier for audit events", () => {
    reportTestContext({
      scenario: { name: "DogruAdres Access audit module identity", contract: "server-owned audit source identifier" },
      initialState: { auditModuleIdentifierMustBeServerOwned: true },
      inputData: { expectedModuleIdentifier: "dogruadres-access", sourceExport: "DOGRUADRES_AUDIT_MODULE" },
      intermediateGateResults: [{ gate: "audit-module-identifier", expected: "dogruadres-access", actual: DOGRUADRES_AUDIT_MODULE, status: DOGRUADRES_AUDIT_MODULE === "dogruadres-access" ? "PASS" : "FAIL" }],
      expected: { moduleIdentifier: "dogruadres-access" },
      actual: { moduleIdentifier: DOGRUADRES_AUDIT_MODULE },
    });

    expect(DOGRUADRES_AUDIT_MODULE).toBe("dogruadres-access")
  })

  it("fails closed when a Job Board SQL adapter has no injected transaction context", () => {
    expect(() => jobPermissionSecuritySql(undefined)).toThrow(IdentityAccessDenied)
  })

  it("requires pending, unexpired invitation and matching verified recipient", () => {
    const now = new Date("2026-10-17T10:00:00.000Z")
    const base = {
      status: "pending" as const,
      expiresAt: new Date("2026-10-18T10:00:00.000Z"),
      recipientEmail: "Buyer@example.test",
      verifiedEmail: "buyer@example.test",
      tokenMatches: true,
      now,
    }
    expect(mayAcceptInvitation(base)).toBe(true)
    expect(mayAcceptInvitation({ ...base, expiresAt: now })).toBe(false)
    expect(mayAcceptInvitation({ ...base, status: "accepted" })).toBe(false)
    expect(mayAcceptInvitation({ ...base, status: "revoked" })).toBe(false)
    expect(mayAcceptInvitation({ ...base, verifiedEmail: "other@example.test" })).toBe(false)
    expect(mayAcceptInvitation({ ...base, verifiedEmail: null })).toBe(false)
    expect(mayAcceptInvitation({ ...base, tokenMatches: false })).toBe(false)
  })

  it("compares invitation token digests without storing or returning plaintext", () => {
    const digest = hashInvitationToken("synthetic-one-time-token")
    expect(digest).not.toContain("synthetic-one-time-token")
    expect(invitationTokenMatches("synthetic-one-time-token", digest)).toBe(true)
    expect(invitationTokenMatches("different-token", digest)).toBe(false)
  })

  it("fails closed when the invitation secret is missing or shorter than 32 bytes", () => {
    const original = process.env.DOGRUADRES_INVITATION_SECRET
    try {
      delete process.env.DOGRUADRES_INVITATION_SECRET
      expect(() => deriveInvitationToken("invite_test")).toThrow("at least 32 bytes")
      process.env.DOGRUADRES_INVITATION_SECRET = "short"
      expect(() => deriveInvitationToken("invite_test")).toThrow("at least 32 bytes")
      process.env.DOGRUADRES_INVITATION_SECRET = "x".repeat(32)
      expect(deriveInvitationToken("invite_test")).toBeTruthy()
    } finally {
      if (original === undefined) delete process.env.DOGRUADRES_INVITATION_SECRET
      else process.env.DOGRUADRES_INVITATION_SECRET = original
    }
  })

  it("requires a verified email entity tied to the authenticated actor and provider", () => {
    const context = {
      actorType: "customer",
      actorId: "cus_test",
      authIdentityId: "auth_test",
      authProvider: "emailpass",
      authenticatedEmail: "person@example.test",
      providerIdentityEmail: "person@example.test",
      verifications: [{ entity_type: "email", entity_id: "Person@example.test", verified_at: new Date() }],
    }
    expect(verifiedEmailForActor(context)).toBe("person@example.test")
    expect(verifiedEmailForActor({ ...context, verifications: [{ ...context.verifications[0], entity_type: "invitation" }] })).toBeNull()
    expect(verifiedEmailForActor({ ...context, verifications: [{ ...context.verifications[0], verified_at: null }] })).toBeNull()
    expect(verifiedEmailForActor({ ...context, authenticatedEmail: "other@example.test" })).toBeNull()
    expect(verifiedEmailForActor({ ...context, providerIdentityEmail: "other@example.test" })).toBeNull()
    expect(verifiedEmailForActor({ ...context, verifications: [] })).toBeNull()
    expect(verifiedEmailForActor({ ...context, verifications: [{ ...context.verifications[0], deleted_at: new Date() }] })).toBeNull()
    expect(verifiedEmailForActor({ ...context, authProvider: undefined })).toBeNull()
  })
  it("protected Owner permissions stay fixed; legacy member grants remain separate", () => {
    const previous=process.env.DOGRUADRES_OWNER_ROLE_ACTIONS
    try {
      for(const setting of ["", "buyer.purchase,products.edit", "buyer.purchase,buyer.purchase", "unrecognized.action"]){
        process.env.DOGRUADRES_OWNER_ROLE_ACTIONS=setting
        for(const action of ["membership.manage","membership.list","buyer.purchase","products.edit"] as const)
          expect(organizationActionAllowed("owner",action,true,false)).toBe(true)
      }
      // An unprotected label or personal grant cannot manufacture Owner status.
      expect(organizationActionAllowed("owner","membership.manage",false,true)).toBe(false)
      expect(organizationActionAllowed("owner","membership.list",false,true)).toBe(false)
      expect(organizationActionAllowed("admin","membership.manage",false,true)).toBe(false)
      expect(organizationActionAllowed("member","membership.list",false,true)).toBe(false)
      expect(organizationActionAllowed("member","buyer.purchase",false,true)).toBe(true)
      expect(organizationActionAllowed("member","buyer.purchase",false,false)).toBe(false)
    }finally {
      if(previous===undefined)delete process.env.DOGRUADRES_OWNER_ROLE_ACTIONS
      else process.env.DOGRUADRES_OWNER_ROLE_ACTIONS=previous
    }
  })

})
