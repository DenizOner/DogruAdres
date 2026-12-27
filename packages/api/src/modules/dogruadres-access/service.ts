/// <reference lib="es2022.intl" />
import { claimAuditDelivery, loadClaimedAuditEvent, acknowledgeAuditDelivery, deferAuditDelivery, quarantineAuditDelivery, type DeliveryManager } from "./audit/audit-delivery"
import type { OutboxClaim, DeliveryErrorCode } from "../dogruadres-audit-index/delivery-policy"
import {
  InjectTransactionManager,
  MedusaContext,
  MedusaService,
} from "@medusajs/framework/utils"
import type { Context } from "@medusajs/framework/types"

import { ActorMapping, AuditEvent, AuditOutbox, Invitation, Membership, Organization, OwnerRemoval, Person, PersonAppearance, PersonDeletionRequest, PersonEmailChange, PersonRecoveryRequest, PermissionGroup, PermissionGroupMembership, PersonalPermission, requireRegisteredModel } from "./models"

import { IdentitySessions, securitySql, type BrowserMfaPurpose, type SecuritySql } from "./sessions/identity-session"
import { type MfaAuditActor } from "./mfa/mfa-persistence"
import { type MfaPlatformMode } from "./mfa/mfa-policy"
import { generateJwtToken } from "@medusajs/framework/utils"
import { ActorDelegation } from './authorization/actor-delegation'
import { StoreOwnerLifecycleOperations } from './commerce/stores/lifecycle/store-owner-lifecycle'
import { StoreLifecycleOperations } from './commerce/stores/lifecycle/store-lifecycle'
import { StoreRenameOperations } from './commerce/stores/naming/store-rename'
import { StoreApplicationOperations } from './commerce/stores/applications/store-application-operations'
import { StoreProductPermissionOperations } from './commerce/products/store-product-permissions'
import { BuyerOperations } from './commerce/buyer/buyer-operations'
import { RehberPermissionOperations } from './commerce/rehber/rehber-permission-operations'
import { authorizedRehberOrganizationDecision } from './commerce/rehber/rehber-permission'
import { authorizedHrOrganizationDecision, resolveHrTargetMembership, verifiedActiveHrMembership, type HrPermission } from './commerce/hr/hr-permission'
import { authorizedJobOrganizationDecision, type JobPermission } from "./commerce/job/job-permission"
import { ProductDraftOperations } from './commerce/products/product-draft-operations'
import { LauncherOperations } from './launchers/launcher-operations'
import { NativeMfaOperations } from './mfa/native-mfa-operations'
import { SmtpOperations } from './notifications/smtp/smtp-operations'
import {AccountLinking,type VerifiedSecondary} from './identity/account-linking'
import {
  type UpdateSmtpSettingsInput,
} from "./notifications/smtp/smtp-settings"
import { PersonalNotifications } from "./notifications/personal-notifications"
import { PersonalNotificationPreferences } from "./notifications/notification-preferences"
import { STORE_RENAME_RISK_VERSION } from "./commerce/stores/naming/store-name-policy"
import type { StoreRequest } from "./commerce/stores/applications/store-application"
import { type StoreDraftInput } from "./commerce/stores/applications/store-application-draft"
import {
  listOrganizationDrafts,
  organizationSlugAvailability,
  saveOrganizationDraft,
  withdrawOrganizationDraft,
  saveOrganizationDocument,
  submitOrganizationApplication,
  readOrganizationApplicationDocument,
  readOrganizationApplicationReviewPreview,
  listSubmittedOrganizationApplications,
  type ReviewApplicationPayload,
  type DraftPayload,
  type WithdrawDraftPayload,
  type UploadDocumentPayload,
  type SubmitApplicationPayload,
  type OrganizationDraftCursor,
} from "./organizations/applications/organization-application"

import { OrganizationMembershipOperations } from "./memberships/organization-membership-operations"
import { PlatformStaffOperations } from "./platform/staff-grants"
import { PermissionGroupOperations } from "./authorization/permission-groups"
import { OwnerRemovalOperations } from "./authorization/owner-removals"
import { AccountLifecycleOperations } from "./platform/account-lifecycle"
import { EmailChangeOperations } from "./platform/email-change"
import { ExceptionalRecoveryOperations } from "./platform/exceptional-recovery"
import { AppearancePreferencesOperations } from "./platform/appearance-preferences"
import { IdentityCoreOperations } from "./identity/identity-core-operations"
import { DOGRUADRES_AUDIT_MODULE, type ActorReference, type ChangeMembershipInput, type FoundationAuditInput, type ProvisionOrganizationInput } from "./foundation-types"

export { DOGRUADRES_AUDIT_MODULE, type ActorReference, type ChangeMembershipInput, type FoundationAuditInput, type ProvisionOrganizationInput }

// Historical invitation contact may distinguish Members only if SQL
// accepts it as a conservative ASCII address. The database computes the
// single normalized value for BOTH Owner-visible contact and the cross-page
// grant/revoke collision comparisons; never run a second JS validator over
// the result. New invitations retain their native Medusa/Zod ingress check.
// The C collation gives POSIX ASCII ranges stable meaning across locales.

// An exceptional name RIGHT can override only its source Store's approved
// OLD-name hold. It never waives an in-flight approval, unrelated Store hold,
// native collision, application claim or the recipient's current authorization.
// The source must have physically vacated BOTH native name and URL and the
// assigned-right decision must have its intact canonical audit/outbox.

/** Builds the Job Board SQL port only from the decorator-injected transaction. */
export function jobPermissionSecuritySql(context?: Context): SecuritySql {
  return securitySql(context?.transactionManager)
}

export default class DogruAdresAccessModuleService extends MedusaService({ PersonAppearance: requireRegisteredModel("PersonAppearance", PersonAppearance),
  Person,
  ActorMapping,
  Organization,
  Membership,
  PermissionGroup,
  PermissionGroupMembership,
  PersonalPermission,
  OwnerRemoval,
  PersonDeletionRequest,
  PersonEmailChange,
  PersonRecoveryRequest,
  Invitation,
  AuditEvent,
  AuditOutbox,
}) {
  private identityCore_() { return new IdentityCoreOperations(this) }
  private persistAuditEventsWithOutbox_(input: FoundationAuditInput[], sharedContext: Context) { return this.identityCore_().persistAuditEventsWithOutbox(input, sharedContext) }
  private auditDeliveryManager_(context: Context): DeliveryManager { if (!context.transactionManager) throw new Error("FOUNDATION_DELIVERY_TRANSACTION_REQUIRED"); return context.transactionManager as unknown as DeliveryManager }

  @InjectTransactionManager()
  async claimFoundationAuditOutbox(@MedusaContext() context: Context = {}) { return claimAuditDelivery(this.auditDeliveryManager_(context)) }
  @InjectTransactionManager() async readClaimedFoundationAudit(claim: OutboxClaim, @MedusaContext() context: Context = {}) { return loadClaimedAuditEvent(this.auditDeliveryManager_(context), claim) }
  @InjectTransactionManager() async acknowledgeFoundationAudit(claim: OutboxClaim, @MedusaContext() context: Context = {}) { return acknowledgeAuditDelivery(this.auditDeliveryManager_(context), claim) }
  @InjectTransactionManager() async deferFoundationAudit(claim: OutboxClaim, code: DeliveryErrorCode, @MedusaContext() context: Context = {}) { return deferAuditDelivery(this.auditDeliveryManager_(context), claim, code) }
  @InjectTransactionManager() async quarantineFoundationAudit(claim: OutboxClaim, code: DeliveryErrorCode, @MedusaContext() context: Context = {}) { return quarantineAuditDelivery(this.auditDeliveryManager_(context), claim, code) }
  @InjectTransactionManager() async personalLinkPrimary(token:string,@MedusaContext() context:Context={}) {return new AccountLinking(securitySql(context.transactionManager)).primary(token)}
  @InjectTransactionManager() async beginActorLink(token:string,proof:VerifiedSecondary,challenge:string|null,@MedusaContext() context:Context={}) {return new AccountLinking(securitySql(context.transactionManager)).begin(token,proof,challenge)}
  @InjectTransactionManager() async readActorLink(token:string,intent:string,@MedusaContext() context:Context={}) {return new AccountLinking(securitySql(context.transactionManager)).read(token,intent)}
  @InjectTransactionManager() async completeActorLink(token:string,intent:string,proof:VerifiedSecondary,challenge:string|null,@MedusaContext() context:Context={}) {return new AccountLinking(securitySql(context.transactionManager)).complete(token,intent,proof,challenge)}
  @InjectTransactionManager() async unlinkActor(token:string,id:string,@MedusaContext() context:Context={}) {return new AccountLinking(securitySql(context.transactionManager)).unlink(token,id)}
  @InjectTransactionManager() async personalActorLinks(token:string,@MedusaContext() context:Context={}) { return this.identityCore_().personalActorLinks(token, context) }
  @InjectTransactionManager() async personalActorBinding(token:string,type:string,@MedusaContext() context:Context={}) { return (await new ActorDelegation(securitySql(context.transactionManager)).binding(token,type))?.binding??null }
  @InjectTransactionManager() async personalActorCredential(token:string,type:string,identity:{id:string;app_metadata?:Record<string,unknown>},http:Parameters<typeof generateJwtToken>[1],@MedusaContext() context:Context={}) { return new ActorDelegation(securitySql(context.transactionManager)).credential(token,type,identity,http) }
  @InjectTransactionManager() async personalMemberships(token:string,org:string,@MedusaContext() context:Context={}) { return this.identityCore_().personalMemberships(token, org, context) }
  @InjectTransactionManager() async personalMembershipsPage(token:string,org:string,opts:{limit:number;offset:number;q?:string;status?:"active"|"revoked";role?:"owner"|"admin"|"member"},@MedusaContext() context:Context={}) { return this.identityCore_().personalMembershipsPage(token, org, opts, context) }
  @InjectTransactionManager() async personalPersonDisplayFields(org:string,personIds:string[],@MedusaContext() context:Context={}) { return this.identityCore_().personalPersonDisplayFields(org, personIds, context) }
  @InjectTransactionManager() async personalEmployeeList(token:string,org:string,opts:{search:string|null;cursor:string|null;limit:number;includeRevoked:boolean},@MedusaContext() context:Context={}) { return this.identityCore_().personalEmployeeList(token, org, opts, context) }
  @InjectTransactionManager() async personalSetMembershipAlias(token:string,org:string,membership:string,alias:string|null,@MedusaContext() context:Context={}) { return this.identityCore_().personalSetMembershipAlias(token, org, membership, alias, context) }
  // #779 G03: official company master data (quote document source).
  @InjectTransactionManager() async personalOrganizationProfile(token:string,org:string,@MedusaContext() context:Context={}) { return this.identityCore_().personalOrganizationProfile(token, org, context) }
  @InjectTransactionManager() async personalUpdateOrganizationProfile(token:string,org:string,patch:Record<string,string|null>,@MedusaContext() context:Context={}) { return this.identityCore_().personalUpdateOrganizationProfile(token, org, patch, context) }
  @InjectTransactionManager() async personalRevokeMembership(token:string,org:string,membership:string,@MedusaContext() context:Context={}) { return this.identityCore_().personalRevokeMembership(token, org, membership, context) }
  @InjectTransactionManager() async personalChangeMembershipRole(token:string,org:string,membership:string,role:'member'|'admin',@MedusaContext() context:Context={}) { return this.identityCore_().personalChangeMembershipRole(token, org, membership, role, context) }
  @InjectTransactionManager() async personalManageProtectedOwner(token: string, org: string, membership: string, role: 'owner' | 'admin', @MedusaContext() context: Context = {}) { return this.identityCore_().personalManageProtectedOwner(token, org, membership, role, context) }
  @InjectTransactionManager() async personalMachineGrant(apiKeyId:string,method:string,resource:string,@MedusaContext() context:Context={}) { return (await securitySql(context.transactionManager).execute(`select id from da_machine_grant where api_key_id=? and method=? and resource=? and revoked_at is null`,[apiKeyId,method,resource])).length===1 }
  @InjectTransactionManager() async renewPersonalNativeCredential(token:string,identity:{id:string;app_metadata?:Record<string,unknown>},http:Parameters<typeof generateJwtToken>[1],@MedusaContext() context:Context={}) { return new IdentitySessions(securitySql(context.transactionManager)).renewNative(token,identity,http) }
  @InjectTransactionManager() async personalNativeCredential(hash:string,@MedusaContext() context:Context={}) { return new IdentitySessions(securitySql(context.transactionManager)).native(hash) }
  @InjectTransactionManager() async personalLoginAttempt(subjectHash:string, addressHash:string, @MedusaContext() context:Context={}) { return this.identityCore_().personalLoginAttempt(subjectHash, addressHash, context) }
  @InjectTransactionManager() async pendingPersonalChallenge(authId:string, challengeId:string, @MedusaContext() context:Context={}) { return new IdentitySessions(securitySql(context.transactionManager)).pending(authId,challengeId) }
  @InjectTransactionManager() async readPersonalChallenge(token:string, @MedusaContext() context:Context={}) { return new IdentitySessions(securitySql(context.transactionManager)).challenge(token) }
  @InjectTransactionManager() async completePersonalChallenge(token:string, completedAt:Date, @MedusaContext() context:Context={}) { return new IdentitySessions(securitySql(context.transactionManager)).complete(token,completedAt) }
  @InjectTransactionManager() async openPersonalSession(authIdentityId: string, purpose:BrowserMfaPurpose="legacy", expectedRevision?:Readonly<{platform:number;person:number}>, @MedusaContext() context: Context = {}) { return new IdentitySessions(securitySql(context.transactionManager)).create(authIdentityId,null,purpose,expectedRevision) }
  @InjectTransactionManager() async personalMfaRuntimeActivation(@MedusaContext() context:Context={}) { return this.identityCore_().personalMfaRuntimeActivation(context) }
  @InjectTransactionManager() async personalLoginMfaDecision(authIdentityId:string, nativeFactorState:"enabled"|"pending"|"not_enrolled", @MedusaContext() context: Context = {}) { return this.identityCore_().personalLoginMfaDecision(authIdentityId, nativeFactorState, context) }
  @InjectTransactionManager() async personalEnrollmentSession(token:string,@MedusaContext() context:Context={}) { return new IdentitySessions(securitySql(context.transactionManager)).enrollment(token) }
  @InjectTransactionManager() async personalEnrollmentMfaSettings(token:string,@MedusaContext() context:Context={}) { return this.identityCore_().personalEnrollmentMfaSettings(token, context) }
  @InjectTransactionManager() async personalSession(token: string, @MedusaContext() context: Context = {}) { return new IdentitySessions(securitySql(context.transactionManager)).current(token) }
  @InjectTransactionManager() async closePersonalSession(token: string, all: boolean, @MedusaContext() context: Context = {}) { return new IdentitySessions(securitySql(context.transactionManager)).logout(token, all) }
  // Manual lock keeps the browser session unlockable (status='locked'),
  // exactly like the idle lock; it must never revoke the session it locks.
  @InjectTransactionManager() async lockPersonalSession(token: string, @MedusaContext() context: Context = {}) { return new IdentitySessions(securitySql(context.transactionManager)).idleLock(token) }
  @InjectTransactionManager() async lockPersonalSessionIdle(token: string, @MedusaContext() context: Context = {}) { return new IdentitySessions(securitySql(context.transactionManager)).idleLock(token) }
  @InjectTransactionManager() async personalLockState(token: string, @MedusaContext() context: Context = {}) { return new IdentitySessions(securitySql(context.transactionManager)).lockState(token) }
  @InjectTransactionManager() async unlockPersonalSession(token: string, expectedAuthIdentityId: string, @MedusaContext() context: Context = {}) { return new IdentitySessions(securitySql(context.transactionManager)).unlock(token, expectedAuthIdentityId) }
  @InjectTransactionManager() async personalSessionPolicy(token: string, @MedusaContext() context: Context = {}) { return new IdentitySessions(securitySql(context.transactionManager)).sessionPolicy(token) }
  @InjectTransactionManager() async updatePersonalSessionPolicy(token: string, idleTimeoutSeconds: number, expectedVersion: number, @MedusaContext() context: Context = {}) { return new IdentitySessions(securitySql(context.transactionManager)).updateSessionPolicy(token, idleTimeoutSeconds, expectedVersion) }
  @InjectTransactionManager() async personalOrganizationApplicationDrafts(token:string,cursor?:OrganizationDraftCursor,@MedusaContext() context:Context={}) { return listOrganizationDrafts(securitySql(context.transactionManager),token,cursor) }
  @InjectTransactionManager() async personalOrganizationSlugAvailability(token:string,slug:string,@MedusaContext() context:Context={}) { return organizationSlugAvailability(securitySql(context.transactionManager),token,slug) }
  @InjectTransactionManager() async personalSaveOrganizationApplicationDraft(token:string,input:DraftPayload,@MedusaContext() context:Context={}) { return saveOrganizationDraft(securitySql(context.transactionManager),token,input) }
  @InjectTransactionManager() async personalWithdrawOrganizationApplicationDraft(token:string,input:WithdrawDraftPayload,@MedusaContext() context:Context={}) { return withdrawOrganizationDraft(securitySql(context.transactionManager),token,input) }
  @InjectTransactionManager() async personalSaveOrganizationApplicationDocument(token:string,input:UploadDocumentPayload,overrideRoot?:string,@MedusaContext() context:Context={}) { return saveOrganizationDocument(securitySql(context.transactionManager),token,input,overrideRoot) }
  @InjectTransactionManager() async personalSubmitOrganizationApplication(token:string,input:SubmitApplicationPayload,overrideRoot?:string,@MedusaContext() context:Context={}) { return submitOrganizationApplication(securitySql(context.transactionManager),token,input,overrideRoot) }
  @InjectTransactionManager() async personalReadOrganizationApplicationDocument(token:string,applicationId:string,overrideRoot?:string,@MedusaContext() context:Context={}) { return readOrganizationApplicationDocument(securitySql(context.transactionManager),token,applicationId,overrideRoot) }
  @InjectTransactionManager() async personalReadOrganizationApplicationReviewPreview(token:string,applicationId:string,@MedusaContext() context:Context={}) { return readOrganizationApplicationReviewPreview(securitySql(context.transactionManager),token,applicationId) }
  @InjectTransactionManager() async personalSubmittedOrganizationApplications(token:string,cursor?:OrganizationDraftCursor,tab?:"active"|"processed",@MedusaContext() context:Context={}) { return listSubmittedOrganizationApplications(securitySql(context.transactionManager),token,cursor,tab) }
  @InjectTransactionManager() async personalReviewOrganizationApplication(token:string,input:ReviewApplicationPayload,@MedusaContext() context:Context={}) { return this.identityCore_().personalReviewOrganizationApplication(token, input, context) }
  @InjectTransactionManager() async personalNotifications(token: string, offset: number, organization?: string, @MedusaContext() context: Context = {}) { return new PersonalNotifications(securitySql(context.transactionManager)).list(token, offset, organization) }
  @InjectTransactionManager() async readPersonalNotification(token: string, id: string, organization?: string, @MedusaContext() context: Context = {}) { return new PersonalNotifications(securitySql(context.transactionManager)).read(token, id, organization) }
  @InjectTransactionManager() async personalNotificationPreferences(token: string, @MedusaContext() context: Context = {}) { return new PersonalNotificationPreferences(securitySql(context.transactionManager)).get(token) }
  @InjectTransactionManager() async savePersonalNotificationPreferences(token: string, input: { action: "update"; preferences: unknown; expected_version: number } | { action: "reset_defaults"; expected_version: number }, @MedusaContext() context: Context = {}) { return new PersonalNotificationPreferences(securitySql(context.transactionManager)).update(token, input, async (events) => { await this.persistAuditEventsWithOutbox_(events, context) }, DOGRUADRES_AUDIT_MODULE) }
  @InjectTransactionManager() async personalRegisterCustomer(authIdentityId: string, customerId: string, mobile: string, displayName: string, @MedusaContext() context: Context = {}) { return this.identityCore_().personalRegisterCustomer(authIdentityId, customerId, mobile, displayName, context) }
  @InjectTransactionManager() async personalMobile(token: string, @MedusaContext() context: Context = {}) { return this.identityCore_().personalMobile(token, context) }
  @InjectTransactionManager() async personalSaveMobile(token: string, mobile: string, expectedVersion: number, @MedusaContext() context: Context = {}) { return this.identityCore_().personalSaveMobile(token, mobile, expectedVersion, context) }
  private orgMembership_() { return new OrganizationMembershipOperations(this) }
  private readablePersonalOrganizations_(...args: Parameters<OrganizationMembershipOperations["readablePersonalOrganizations_"]>) { return this.orgMembership_().readablePersonalOrganizations_(...args) }
  @InjectTransactionManager()
  personalOrganizations(token: string, organizationId?: string, @MedusaContext() context: Context = {}) { return this.orgMembership_().personalOrganizations(token, organizationId, context) }
  @InjectTransactionManager()
  personalManagerOrganization(token: string, org: string, @MedusaContext() context: Context = {}) { return this.orgMembership_().personalManagerOrganization(token, org, context) }
  @InjectTransactionManager()
  currentProtectedOwner(personId: string, org: string, @MedusaContext() context: Context = {}) { return this.orgMembership_().currentProtectedOwner(personId, org, context) }
  @InjectTransactionManager()
  observePersonalOrganizations(token: string, organizationId?: string, @MedusaContext() context: Context = {}) { return this.orgMembership_().observePersonalOrganizations(token, organizationId, context) }
  @InjectTransactionManager()
  personalStaff(token: string, task: string, resource: string, @MedusaContext() context: Context = {}) { return this.orgMembership_().personalStaff(token, task, resource, context) }
  private staffGrants_() { return new PlatformStaffOperations(this.persistAuditEventsWithOutbox_.bind(this)) }
  @InjectTransactionManager() async personalAssignStaffGrant(token:string,input:{person_id:string;task:import("./platform/staff-grants").PlatformStaffTask;expires_at?:string|null;reason:string}, @MedusaContext() context:Context={}) { return this.staffGrants_().personalAssignStaffGrant(token, input, context) }
  @InjectTransactionManager() async personalRevokeStaffGrant(token:string,input:{grant_id:string;reason?:string}, @MedusaContext() context:Context={}) { return this.staffGrants_().personalRevokeStaffGrant(token, input, context) }
  @InjectTransactionManager() async personalListStaffGrants(token:string, @MedusaContext() context:Context={}) { return this.staffGrants_().personalListStaffGrants(token, context) }
  @InjectTransactionManager() async personalListPersons(token:string,opts:{limit:number;offset:number;q?:string}, @MedusaContext() context:Context={}) { return this.staffGrants_().personalListPersons(token, opts, context) }
  @InjectTransactionManager()
  provisionPersonalOrganization(token: string, input: Omit<ProvisionOrganizationInput, "provisioned_by">, @MedusaContext() context: Context = {}) { return this.orgMembership_().provisionPersonalOrganization(token, input, context) }
  verifyProvisionOwnerActors_(...args: Parameters<OrganizationMembershipOperations["verifyProvisionOwnerActors_"]>) { return this.orgMembership_().verifyProvisionOwnerActors_(...args) }
  ensureActorPerson_(...args: Parameters<OrganizationMembershipOperations["ensureActorPerson_"]>) { return this.orgMembership_().ensureActorPerson_(...args) }
  lockInvitation_(...args: Parameters<OrganizationMembershipOperations["lockInvitation_"]>) { return this.orgMembership_().lockInvitation_(...args) }
  resolvePersonForActor(...args: Parameters<OrganizationMembershipOperations["resolvePersonForActor"]>) { return this.orgMembership_().resolvePersonForActor(...args) }
  getActiveMembership(personId: string, organizationId: string, sharedContext: Context = {}) { return this.orgMembership_().getActiveMembership(personId, organizationId, sharedContext) }
  getOrganization(organizationId: string, sharedContext: Context = {}) { return this.orgMembership_().getOrganization(organizationId, sharedContext) }
  getMembershipInOrganization(membershipId: string, organizationId: string, sharedContext: Context = {}) { return this.orgMembership_().getMembershipInOrganization(membershipId, organizationId, sharedContext) }
  listOrganizationMemberships(...args: Parameters<OrganizationMembershipOperations["listOrganizationMemberships"]>) { return this.orgMembership_().listOrganizationMemberships(...args) }
  getInvitationInOrganization(...args: Parameters<OrganizationMembershipOperations["getInvitationInOrganization"]>) { return this.orgMembership_().getInvitationInOrganization(...args) }
  @InjectTransactionManager()
  provisionOrganization(input: ProvisionOrganizationInput, @MedusaContext() sharedContext: Context = {}) { return this.orgMembership_().provisionOrganization(input, sharedContext) }
  @InjectTransactionManager()
  changeMembership(input: ChangeMembershipInput, @MedusaContext() sharedContext: Context = {}) { return this.orgMembership_().changeMembership(input, sharedContext) }
  @InjectTransactionManager()
  createOrganizationInvitation(input: Parameters<OrganizationMembershipOperations["createOrganizationInvitation"]>[0], @MedusaContext() sharedContext?: Context) { return this.orgMembership_().createOrganizationInvitation(input, sharedContext!) }
  @InjectTransactionManager()
  revokeOrganizationInvitation(input: Parameters<OrganizationMembershipOperations["revokeOrganizationInvitation"]>[0], @MedusaContext() sharedContext?: Context) { return this.orgMembership_().revokeOrganizationInvitation(input, sharedContext!) }
  @InjectTransactionManager()
  acceptOrganizationInvitation(input: Parameters<OrganizationMembershipOperations["acceptOrganizationInvitation"]>[0], @MedusaContext() sharedContext?: Context) { return this.orgMembership_().acceptOrganizationInvitation(input, sharedContext!) }
  private nativeMfa_(context: Context) {
    return new NativeMfaOperations(
      securitySql(context.transactionManager),
      context
    )
  }

  private smtpOperations_(context: Context) {
    return new SmtpOperations(
      securitySql(context.transactionManager),
      context
    )
  }

  private storeApplication_(context: Context) {
    return new StoreApplicationOperations(
      securitySql(context.transactionManager),
      this.persistAuditEventsWithOutbox_.bind(this),
      this.personalReviewableStoreApplications.bind(this),
      context
    )
  }

  private storeProductPermissions_(context: Context) {
    return new StoreProductPermissionOperations(
      securitySql(context.transactionManager),
      this.persistAuditEventsWithOutbox_.bind(this),
      context
    )
  }

  private buyerOperations_(context: Context) {
    return new BuyerOperations(
      securitySql(context.transactionManager),
      this.persistAuditEventsWithOutbox_.bind(this),
      context
    )
  }

  private storeRename_(context: Context) {
    return new StoreRenameOperations(
      securitySql(context.transactionManager),
      this.persistAuditEventsWithOutbox_.bind(this),
      context
    )
  }

  private async ownerPauseSessionPrelock_(db: SecuritySql, token: string) {
    return StoreOwnerLifecycleOperations.defaultOwnerPauseSessionPrelock_(db, token)
  }

  private async ownerPauseScope_(db: SecuritySql, token: string, organizationId: string, sellerId: string, personFirst = false) {
    return StoreOwnerLifecycleOperations.defaultOwnerPauseScope_(db, token, organizationId, sellerId, personFirst)
  }

  private storeLifecycle_(context: Context) {
    return new StoreLifecycleOperations(
      securitySql(context.transactionManager),
      this.persistAuditEventsWithOutbox_.bind(this),
      context,
      this.ownerPauseSessionPrelock_.bind(this),
      this.ownerPauseScope_.bind(this)
    )
  }

  private productDrafts_(context: Context) {
    return new ProductDraftOperations(
      securitySql(context.transactionManager),
      this.persistAuditEventsWithOutbox_.bind(this),
      (token, orgId, _managerOnly, ctx) => this.readablePersonalOrganizations_(token, orgId, false, ctx),
      context
    )
  }

  private launchers_(context: Context) {
    return new LauncherOperations(
      securitySql(context.transactionManager),
      (token, orgId, _touch, ctx) => this.readablePersonalOrganizations_(token, orgId, false, ctx),
      context
    )
  }
  @InjectTransactionManager()
  async personalOwnerStorePauseState(token:string,organizationId:string,sellerId:string, @MedusaContext() context:Context={}) { return this.storeLifecycle_(context).personalOwnerStorePauseState(token, organizationId, sellerId, context) }
  @InjectTransactionManager()
  async personalOwnerStorePauseChange(token:string,input:{ organization_id:string;seller_id:string;action:"pause"|"resume"; request_id:string;expected_version:number },@MedusaContext() context:Context={}) { return this.storeLifecycle_(context).personalOwnerStorePauseChange(token, input, context) }
  @InjectTransactionManager()
  async storeOwnerPauseAcceptingOrders(sellerIds:string[], @MedusaContext() context:Context={}):Promise<boolean> { return this.storeLifecycle_(context).storeOwnerPauseAcceptingOrders(sellerIds, context) }
  @InjectTransactionManager()
  async personalOwnerClosingState(token:string,organizationId:string,sellerId:string, @MedusaContext() context:Context={}) { return this.storeLifecycle_(context).personalOwnerClosingState(token, organizationId, sellerId, context) }
  @InjectTransactionManager()
  async personalOwnerClosingChange(token:string,input:{ organization_id:string;seller_id:string;action:"start"|"withdraw"; request_id:string;expected_version:number;consequences_acknowledged?:boolean },@MedusaContext() context:Context={}) { return this.storeLifecycle_(context).personalOwnerClosingChange(token, input, context) }
  @InjectTransactionManager()
  async personalReviewablePlatformStoreClosings(token:string,page=0, @MedusaContext() context:Context={}, target?:{organization_id:string;seller_id:string}) { return this.storeLifecycle_(context).personalReviewablePlatformStoreClosings(token, page, context, target) }
  @InjectTransactionManager()
  async personalStartPlatformStoreClosing(token:string,input:{ organization_id:string;seller_id:string;request_id:string;reason:string },@MedusaContext() context:Context={}) { return this.storeLifecycle_(context).personalStartPlatformStoreClosing(token, input, context) }
  @InjectTransactionManager()
  async settlePlatformClosingAdminFallback(@MedusaContext() context:Context={}) { return this.storeLifecycle_(context).settlePlatformClosingAdminFallback(context) }
  @InjectTransactionManager()
  async personalPlatformStoreClosingEmailAudience(token:string,organizationId:string, sellerId:string,@MedusaContext() context:Context={}) { return this.storeLifecycle_(context).personalPlatformStoreClosingEmailAudience(token, organizationId, sellerId, context) }
  @InjectTransactionManager()
  async personalPlatformStoreClosingEmailProgress(token:string,organizationId:string, sellerId:string,@MedusaContext() context:Context={}) { return this.storeLifecycle_(context).personalPlatformStoreClosingEmailProgress(token, organizationId, sellerId, context) }
  @InjectTransactionManager()
  async personalPlatformStoreClosingEmailLinkVisit( token:string,linkToken:string,@MedusaContext() context:Context={} ) { return this.storeLifecycle_(context).personalPlatformStoreClosingEmailLinkVisit(token, linkToken, context) }
  @InjectTransactionManager()
  async personalPlatformStoreClosingState(token:string,organizationId:string, sellerId:string,@MedusaContext() context:Context={}) { return this.storeLifecycle_(context).personalPlatformStoreClosingState(token, organizationId, sellerId, context) }
  @InjectTransactionManager()
  async personalAppealPlatformStoreClosing(token:string,input:{ organization_id:string;seller_id:string;request_id:string; expected_version:number;reason:string },@MedusaContext() context:Context={}) { return this.storeLifecycle_(context).personalAppealPlatformStoreClosing(token, input, context) }
  @InjectTransactionManager()
  async personalRequestPlatformStoreClosingFinalReview(token:string,input:{ organization_id:string;seller_id:string;request_id:string; expected_version:number;reason:string },@MedusaContext() context:Context={}) { return this.storeLifecycle_(context).personalRequestPlatformStoreClosingFinalReview(token, input, context) }
  @InjectTransactionManager()
  async personalReviewablePlatformClosingAppeals(token:string,page=0, @MedusaContext() context:Context={}) { return this.storeLifecycle_(context).personalReviewablePlatformClosingAppeals(token, page, context) }
  @InjectTransactionManager()
  async personalDecidePlatformClosingAppeal(token:string,input:{ organization_id:string;seller_id:string;source_request_id:string; request_id:string;decision:"accepted"|"rejected";reason:string },@MedusaContext() context:Context={}) { return this.storeLifecycle_(context).personalDecidePlatformClosingAppeal(token, input, context) }
  @InjectTransactionManager()
  async personalAssignSuspendedStoreNameRight(token:string,input:{ transfer_id:string;source_application_id:string;source_seller_id:string; target_application_id:string;target_seller_id:string; expected_name:string;expected_handle:string;reason:string },@MedusaContext() context:Context={}) { return this.storeRename_(context).personalAssignSuspendedStoreNameRight(token, input, context) }
  @InjectTransactionManager()
  async personalCurrentSuspendedStoreName(token:string,target:{ application_id:string;seller_id:string;expected_status?:"open" },@MedusaContext() context:Context={}) { return this.storeRename_(context).personalCurrentSuspendedStoreName(token, target, context) }
  @InjectTransactionManager()
  async personalClaimStoreReactivation(token:string,input:{ application_id:string;seller_id:string;organization_id:string; name:string;handle:string },@MedusaContext() context:Context={}) { return this.storeRename_(context).personalClaimStoreReactivation(token, input, context) }
  @InjectTransactionManager()
  async personalUnresolvedStoreReactivationClaim(token:string,target:{ application_id:string;seller_id:string },@MedusaContext() context:Context={}) { return this.storeRename_(context).personalUnresolvedStoreReactivationClaim(token, target, context) }
  @InjectTransactionManager()
  async personalReleaseSuspendedStoreReactivationClaim(token:string,target:{ application_id:string;seller_id:string },@MedusaContext() context:Context={}) { return this.storeRename_(context).personalReleaseSuspendedStoreReactivationClaim(token, target, context) }
  @InjectTransactionManager()
  async personalRecordStoreReactivation(token:string,target:{ application_id:string;seller_id:string;organization_id:string; name:string;handle:string;claim_audit_id:string },@MedusaContext() context:Context={}) { return this.storeRename_(context).personalRecordStoreReactivation(token, target, context) }
  @InjectTransactionManager()
  async personalRecordStoreApplicationRejection(token:string,target:{ application_id:string;seller_id:string;reason:string },@MedusaContext() context:Context={}) { return this.storeRename_(context).personalRecordStoreApplicationRejection(token, target, context) }
  @InjectTransactionManager()
  async personalReviewableStoreApplications(token:string, target?:{application_id:string;seller_id:string}, @MedusaContext() context:Context={}, page=0) { return this.storeRename_(context).personalReviewableStoreApplications(token, target, context, page) }
  @InjectTransactionManager()
  async personalReviewableStoreRenameRequests(token:string,page=0, @MedusaContext() context:Context={}) { return this.storeRename_(context).personalReviewableStoreRenameRequests(token, page, context) }
  @InjectTransactionManager()
  async personalRejectStoreRenameRequest(token:string,input:{ request_id:string;seller_id:string;reason:string },@MedusaContext() context:Context={}) { return this.storeRename_(context).personalRejectStoreRenameRequest(token, input, context) }
  @InjectTransactionManager()
  async personalClaimStoreRenameApproval(token:string,input:{ request_id:string;seller_id:string },@MedusaContext() context:Context={}) { return this.storeRename_(context).personalClaimStoreRenameApproval(token, input, context) }
  @InjectTransactionManager()
  async personalWithStoreRenameApprovalStaffLock<T>(token:string,input:{ request_id:string;seller_id:string },execute:(data:{name:string;handle:string},context:Context)=>Promise<T>, @MedusaContext() context:Context={}):Promise<T|null> { return this.storeRename_(context).personalWithStoreRenameApprovalStaffLock(token, input, execute, context) as Promise<T | null> }
  @InjectTransactionManager()
  async personalRecordStoreRenameApproval(token:string,input:{ request_id:string;seller_id:string },@MedusaContext() context:Context={}) { return this.storeRename_(context).personalRecordStoreRenameApproval(token, input, context) }
  @InjectTransactionManager()
  async personalRequestStoreRename(token:string,input:{ request_id:string;organization_id:string;seller_id:string; name:string;handle:string;risk_acknowledged:true; risk_version:typeof STORE_RENAME_RISK_VERSION },@MedusaContext() context:Context={}) { return this.storeRename_(context).personalRequestStoreRename(token, input, context) }
  @InjectTransactionManager()
  async personalWithdrawStoreRenameRequest(token:string,input:{ request_id:string;organization_id:string;seller_id:string },@MedusaContext() context:Context={}) { return this.storeRename_(context).personalWithdrawStoreRenameRequest(token, input, context) }
  @InjectTransactionManager()
  async personalStoreRenameCandidateIds(token:string,organizationId:string, @MedusaContext() context:Context={}) { return this.storeRename_(context).personalStoreRenameCandidateIds(token, organizationId, context) }
  @InjectTransactionManager()
  async personalStoreRenameRequests(token:string,organizationId:string,sellerId:string, @MedusaContext() context:Context={}) { return this.storeRename_(context).personalStoreRenameRequests(token, organizationId, sellerId, context) }
  @InjectTransactionManager()
  async personalStoreApplications(token:string,org:string,@MedusaContext() context:Context={}) { return this.storeApplication_(context).personalStoreApplications(token, org, context) }
  @InjectTransactionManager()
  async personalSaveStoreApplicationDraft(token:string,input:StoreDraftInput, @MedusaContext() context:Context={}) { return this.storeApplication_(context).personalSaveStoreApplicationDraft(token, input, context) }
  @InjectTransactionManager()
  async personalListStoreDraftPermissions(token:string,org:string,after:string|null=null, @MedusaContext() context:Context={}) { return this.storeApplication_(context).personalListStoreDraftPermissions(token, org, after, context) }
  @InjectTransactionManager()
  async personalChangeStoreDraftPermission( token:string,input:{action:"grant"|"revoke";organization_id:string;membership_id:string}, @MedusaContext() context:Context={} ) { return this.storeApplication_(context).personalChangeStoreDraftPermission(token, input, context) }
  @InjectTransactionManager()
  async personalPlatformStoreApplicationRight(token:string,org:string, @MedusaContext() context:Context={}) { return this.storeApplication_(context).personalPlatformStoreApplicationRight(token, org, context) }
  @InjectTransactionManager()
  async personalSetStoreApplicationRight(token:string,input:{ organization_id:string;expected_enabled:boolean;expected_version:number;enabled:boolean;reason:string },@MedusaContext() context:Context={}) { return this.storeApplication_(context).personalSetStoreApplicationRight(token, input, context) }
  @InjectTransactionManager()
  async personalPrepareStoreApplicationFromDraft(token:string,input:{ organization_id:string;draft_id:string;expected_version:number;application_id:string },@MedusaContext() context:Context={}):Promise<StoreRequest|{conflict:true}|null> { return this.storeApplication_(context).personalPrepareStoreApplicationFromDraft(token, input, context) }
  @InjectTransactionManager()
  async personalWithStoreApplicationOwnerLock<T>( token:string,input:StoreRequest,execute:(context:Context)=>Promise<T>, @MedusaContext() context:Context={} ):Promise<T|null> { return this.storeApplication_(context).personalWithStoreApplicationOwnerLock(token, input, execute, context) }
  @InjectTransactionManager()
  async reserveStoreApplication(token:string,input:StoreRequest,@MedusaContext() context:Context={}) { return this.storeApplication_(context).reserveStoreApplication(token, input, context) }
  @InjectTransactionManager()
  async claimStoreApplication(token:string,input:StoreRequest,@MedusaContext() context:Context={}) { return this.storeApplication_(context).claimStoreApplication(token, input, context) }
  @InjectTransactionManager()
  async finishStoreApplication(token:string,input:StoreRequest,sellerId:string, @MedusaContext() context:Context={}) { return this.storeApplication_(context).finishStoreApplication(token, input, sellerId, context) }
  @InjectTransactionManager()
  async personalWithStoreApprovalStaffLock<T>( token:string,target:{application_id:string;seller_id:string;decision?:"reject"|"unsuspend"|"reconcile"|"release"}, execute:(context:Context)=>Promise<T>,@MedusaContext() context:Context={} ):Promise<T|null> { return this.storeApplication_(context).personalWithStoreApprovalStaffLock(token, target, execute, context) }
  @InjectTransactionManager()
  async personalLegalSellerIds(token: string, organizationId: string, @MedusaContext() context: Context = {}) { return this.storeProductPermissions_(context).personalLegalSellerIds(token, organizationId, context) }
  @InjectTransactionManager()
  async personalChangeStoreProductPermission( token:string,input:{action:"grant"|"revoke";organization_id:string;seller_id:string;membership_id:string}, @MedusaContext() context:Context={} ) { return this.storeProductPermissions_(context).personalChangeStoreProductPermission(token, input, context) }
  @InjectTransactionManager()
  async personalWithStoreMemberConnectionLock( token:string, input:{organization_id:string;seller_id:string;membership_id:string}, execute:(memberId:string,context:Context)=>Promise<{created:boolean}>, @MedusaContext() context:Context={} ):Promise<{created:boolean}|null> { return this.storeProductPermissions_(context).personalWithStoreMemberConnectionLock(token, input, execute, context) }
  @InjectTransactionManager()
  async personalListStoreProductPermissions(token:string,organizationId:string, @MedusaContext() context:Context={}) { return this.storeProductPermissions_(context).personalListStoreProductPermissions(token, organizationId, context) }
  @InjectTransactionManager()
  async personalChangeBuyerPermission( token:string,input:{action:"grant"|"revoke";organization_id:string;membership_id:string}, @MedusaContext() context:Context={} ) { return this.buyerOperations_(context).personalChangeBuyerPermission(token, input, context) }
  @InjectTransactionManager()
  async personalListBuyerPermissions( token:string,organizationId:string,@MedusaContext() context:Context={} ) { return this.buyerOperations_(context).personalListBuyerPermissions(token, organizationId, context) }
  private rehberPermissionOperations_(context: Context) {
    return new RehberPermissionOperations(
      securitySql(context.transactionManager),
      this.persistAuditEventsWithOutbox_.bind(this),
      context
    )
  }
  @InjectTransactionManager()
  async personalChangeRehberPermission( token:string,input:{action:"grant"|"revoke";organization_id:string;membership_id:string;permission:"contacts.read"|"contacts.create"|"contacts.update"|"contacts.archive"|"contacts.delete"|"contacts.merge"|"contacts.identity.link"|"contacts.sensitive.read"|"contacts.sensitive.manage"|"contacts.import"}, @MedusaContext() context:Context={} ) { return this.rehberPermissionOperations_(context).personalChangeRehberPermission(token, input, context) }
  @InjectTransactionManager()
  async personalListRehberPermissions( token:string,organizationId:string,@MedusaContext() context:Context={} ) { return this.rehberPermissionOperations_(context).personalListRehberPermissions(token, organizationId, context) }
  @InjectTransactionManager()
  async personalAuthorizedRehberDecision( token:string,organizationId:string,action:"contacts.read"|"contacts.manage"|"contacts.create"|"contacts.update"|"contacts.archive"|"contacts.delete"|"contacts.merge"|"contacts.identity.link"|"contacts.sensitive.read"|"contacts.sensitive.manage"|"contacts.import", @MedusaContext() context:Context={} ) { return authorizedRehberOrganizationDecision(securitySql(context.transactionManager), token, organizationId, action) }
  /**
   * This is deliberately not @InjectTransactionManager: the Job Board service
   * supplies its active transaction manager. Opening or decorating an
   * independent transaction here would break the atomic authorization boundary.
   */
  async personalLockJobAuthorizationScope(personId:string,organizationId:string,context:Context={}):Promise<boolean>{
    if(!/^daprs_[A-Za-z0-9_-]{1,80}$/.test(personId)||!/^daorg_[A-Za-z0-9_-]{1,80}$/.test(organizationId))return false
    const db=securitySql(context.transactionManager)
    // Keep the Access lock order: Organization permission groups first, then
    // the exact Person×Organization membership. All grant-changing paths use
    // these same transaction-scoped advisory locks.
    await db.execute("select pg_advisory_xact_lock(hashtext('da-permission-group'),hashtext(?))",[organizationId])
    await db.execute("select pg_advisory_xact_lock(hashtext('dogruadres-membership'),hashtext(?))",[JSON.stringify([personId,organizationId])])
    return true
  }
  @InjectTransactionManager() async personalAuthorizedJobDecision(token:string,organizationId:string,action:JobPermission,@MedusaContext() context?:Context) { return authorizedJobOrganizationDecision(jobPermissionSecuritySql(context),token,organizationId,action) }
  @InjectTransactionManager()
  async personalAuthorizedHrDecision( token:string,organizationId:string,action:HrPermission, @MedusaContext() context:Context={} ) { return authorizedHrOrganizationDecision(securitySql(context.transactionManager), token, organizationId, action) }
  @InjectTransactionManager()
  async personalVerifiedHrMembership( token:string,organizationId:string, @MedusaContext() context:Context={} ) { return verifiedActiveHrMembership(securitySql(context.transactionManager), token, organizationId) }
  @InjectTransactionManager()
  async personalResolveHrTargetMembership( token:string,organizationId:string,targetPersonId:string, @MedusaContext() context:Context={} ) { return resolveHrTargetMembership(securitySql(context.transactionManager), token, organizationId, targetPersonId) }
  @InjectTransactionManager()
  async personalChangeStoreBuyerBlock( token:string,input:{action:"block"|"unblock";organization_id:string; seller_id:string;buyer_organization_id:string}, @MedusaContext() context:Context={} ) { return this.buyerOperations_(context).personalChangeStoreBuyerBlock(token, input, context) }
  @InjectTransactionManager()
  async personalStorePriceGroupAccess( token:string,input:{action:"grant"|"revoke"|"read";organization_id:string; seller_id:string;buyer_organization_id:string;customer_group_id:string; member_binding_id:string;member_actor_id:string;member_person_id:string}, @MedusaContext() context:Context={} ) { return this.buyerOperations_(context).personalStorePriceGroupAccess(token, input, context) }
  @InjectTransactionManager()
  async personalBuyerStorePriceGroupIds( token:string,buyerOrganizationId:string,sellerId:string, @MedusaContext() context:Context={} ) { return this.buyerOperations_(context).personalBuyerStorePriceGroupIds(token, buyerOrganizationId, sellerId, context) }
  @InjectTransactionManager()
  async personalStoreBuyerBlockDecision( token:string,buyerOrganizationId:string,sellerIds:string[], @MedusaContext() context:Context={} ) { return this.buyerOperations_(context).personalStoreBuyerBlockDecision(token, buyerOrganizationId, sellerIds, context) }
  @InjectTransactionManager()
  async personalBuyerStoreFollowState( token:string,organizationId:string,sellerId:string, @MedusaContext() context:Context={} ) { return this.buyerOperations_(context).personalBuyerStoreFollowState(token, organizationId, sellerId, context) }
  @InjectTransactionManager()
  async personalBuyerStoreFollows( token:string,organizationId:string,after:string|undefined, @MedusaContext() context:Context={} ) { return this.buyerOperations_(context).personalBuyerStoreFollows(token, organizationId, after, context) }
  @InjectTransactionManager()
  async personalChangeBuyerStoreFollow( token:string,input:{action:"follow"|"unfollow";organization_id:string; seller_id:string;expected_version:number}, @MedusaContext() context:Context={} ) { return this.buyerOperations_(context).personalChangeBuyerStoreFollow(token, input, context) }
  @InjectTransactionManager()
  async personalBuyerOrganization( token:string,organizationId:string,@MedusaContext() context:Context={} ) { return this.buyerOperations_(context).personalBuyerOrganization(token, organizationId, context) }
  @InjectTransactionManager()
  async personalBuyerOrganizationDecision( token:string,organizationId:string,@MedusaContext() context:Context={} ) { return this.buyerOperations_(context).personalBuyerOrganizationDecision(token, organizationId, context) }
  @InjectTransactionManager()
  async personalClaimBuyerCart( token:string,organizationId:string,cartId:string,customerId:string, @MedusaContext() context:Context={} ) { return this.buyerOperations_(context).personalClaimBuyerCart(token, organizationId, cartId, customerId, context) }
  @InjectTransactionManager()
  async personalBuyerCartAttribution( token:string,organizationId:string,cartId:string,customerId:string, @MedusaContext() context:Context={} ) { return this.buyerOperations_(context).personalBuyerCartAttribution(token, organizationId, cartId, customerId, context) }
  @InjectTransactionManager()
  async authorizeBuyerCheckout( cartId:string, customerId:string, sellerIds:string[], @MedusaContext() context:Context={} ):Promise<boolean> { return this.buyerOperations_(context).authorizeBuyerCheckout(cartId, customerId, sellerIds, context) }
  @InjectTransactionManager()
  async personalProductDraftScope( token:string,organizationId:string,sellerId:string, @MedusaContext() context:Context={} ) { return this.productDrafts_(context).personalProductDraftScope(token, organizationId, sellerId, context) }
  @InjectTransactionManager()
  async personalProductDraftCandidates( token:string,organizationId:string,@MedusaContext() context:Context={} ) { return this.productDrafts_(context).personalProductDraftCandidates(token, organizationId, context) }
  @InjectTransactionManager()
  async personalProductDraftReceipt( token:string,organizationId:string,sellerId:string,requestId:string, @MedusaContext() context:Context={} ) { return this.productDrafts_(context).personalProductDraftReceipt(token, organizationId, sellerId, requestId, context) }
  @InjectTransactionManager()
  async personalWithProductDraftPermissionLock<T>( token:string,input:{organization_id:string;seller_id:string}, execute:(context:Context)=>Promise<T>,@MedusaContext() context:Context={} ):Promise<T|null> { return this.productDrafts_(context).personalWithProductDraftPermissionLock(token, input, execute, context) }
  @InjectTransactionManager()
  async personalReserveProductDraft( token:string,input:{request_id:string;organization_id:string;seller_id:string;title:string}, @MedusaContext() context:Context={} ) { return this.productDrafts_(context).personalReserveProductDraft(token, input, context) }
  @InjectTransactionManager()
  async personalCompleteProductDraft( token:string,input:{request_id:string;organization_id:string;seller_id:string;title:string}, productId:string,@MedusaContext() context:Context={} ) { return this.productDrafts_(context).personalCompleteProductDraft(token, input, productId, context) }
  @InjectTransactionManager()
  async personalCompanyLauncher( token:string,org:string,@MedusaContext() context:Context={} ) { return this.launchers_(context).personalCompanyLauncher(token, org, context) }
  @InjectTransactionManager()
  async personalSaveCompanyLauncher( token:string,input:{organization:string;app_ids:string[]; collapsed_ids:string[];expected_version:number}, @MedusaContext() context:Context={} ) { return this.launchers_(context).personalSaveCompanyLauncher(token, input, context) }
  @InjectTransactionManager()
  async personalPlatformLauncher( token: string, @MedusaContext() context: Context = {} ) { return this.launchers_(context).personalPlatformLauncher(token, context) }
  @InjectTransactionManager()
  async personalSavePlatformLauncher( token: string, input: { app_ids: string[]; collapsed_ids: string[]; expected_version: number }, @MedusaContext() context: Context = {} ) { return this.launchers_(context).personalSavePlatformLauncher(token, input, context) }
  @InjectTransactionManager()
  async getLauncherPreference(token: string, @MedusaContext() context: Context = {}) { return this.launchers_(context).getLauncherPreference(token, context) }
  @InjectTransactionManager()
  async saveLauncherPreference( token: string, rawAppIds: string[], rawCollapsedIds: string[], expectedVersion: number, @MedusaContext() context: Context = {} ) { return this.launchers_(context).saveLauncherPreference(token, rawAppIds, rawCollapsedIds, expectedVersion, context) }
  @InjectTransactionManager()
  async personalBeginMfaEnrollment(token:string,authIdentityId:string,factorId:string,@MedusaContext() context:Context={}) { return this.nativeMfa_(context).personalBeginMfaEnrollment(token, authIdentityId, factorId, context) }
  @InjectTransactionManager()
  async personalRevokePendingMfaEnrollment(token:string,factorId:string,@MedusaContext() context:Context={}) { return this.nativeMfa_(context).personalRevokePendingMfaEnrollment(token, factorId, context) }
  @InjectTransactionManager()
  async personalClaimMfaVerification(token:string,ticket:string,@MedusaContext() context:Context={}) { return this.nativeMfa_(context).personalClaimMfaVerification(token, ticket, context) }
  @InjectTransactionManager()
  async personalCompleteMfaEnrollment(token:string,ticket:string,factorId:string,@MedusaContext() context:Context={}) { return this.nativeMfa_(context).personalCompleteMfaEnrollment(token, ticket, factorId, context) }
  @InjectTransactionManager()
  async personalMfaSettings(token: string, @MedusaContext() context: Context = {}) { return this.nativeMfa_(context).personalMfaSettings(token, context) }
  @InjectTransactionManager()
  async personalSetMfaPreference(token: string, enabled: boolean, expectedVersion: number, @MedusaContext() context: Context = {}) { return this.nativeMfa_(context).personalSetMfaPreference(token, enabled, expectedVersion, context) }
  @InjectTransactionManager()
  async personalManageNativeMfa(token:string,action:"recovery_codes"|"disable",operation:(identityId:string)=>Promise<unknown>,@MedusaContext() context:Context={}) { return this.nativeMfa_(context).personalManageNativeMfa(token, action, operation, context) }
  @InjectTransactionManager()
  async personalPrepareNativeMfaDisable(token:string,@MedusaContext() context:Context={}) { return this.nativeMfa_(context).personalPrepareNativeMfaDisable(token, context) }
  @InjectTransactionManager()
  async personalCompletePreparedNativeMfaDisable( prepared:Readonly<{session_id:string;person_id:string;auth_identity_id:string;actor_type:MfaAuditActor["actor_type"];actor_id:string}>, operation:(identityId:string)=>Promise<unknown>, @MedusaContext() context:Context={} ) { return this.nativeMfa_(context).personalCompletePreparedNativeMfaDisable(prepared, operation, context) }
  @InjectTransactionManager()
  async personalSetPlatformMfaMode(token: string, mode: MfaPlatformMode, expectedVersion: number, @MedusaContext() context: Context = {}) { return this.nativeMfa_(context).personalSetPlatformMfaMode(token, mode, expectedVersion, context) }
  @InjectTransactionManager()
  async getActiveSmtpConfig(@MedusaContext() context: Context = {}) { return this.smtpOperations_(context).getActiveSmtpConfig(context) }
  @InjectTransactionManager()
  async personalPlatformSmtpSettings(token: string, @MedusaContext() context: Context = {}) { return this.smtpOperations_(context).personalPlatformSmtpSettings(token, context) }
  @InjectTransactionManager()
  async personalUpdatePlatformSmtpSettings( token: string, input: UpdateSmtpSettingsInput, @MedusaContext() context: Context = {} ) { return this.smtpOperations_(context).personalUpdatePlatformSmtpSettings(token, input, context) }
  @InjectTransactionManager()
  async personalTestPlatformSmtpSettings( token: string, targetRecipient: string, candidateSettings?: Partial<UpdateSmtpSettingsInput>, @MedusaContext() context: Context = {} ) { return this.smtpOperations_(context).personalTestPlatformSmtpSettings(token, targetRecipient, candidateSettings, context) }
  private permissionGroups_() { return new PermissionGroupOperations(this, this.persistAuditEventsWithOutbox_.bind(this)) }
  private ownerRemovals_() { return new OwnerRemovalOperations(this, this.persistAuditEventsWithOutbox_.bind(this)) }
  private accountLifecycle_() { return new AccountLifecycleOperations(this, this.persistAuditEventsWithOutbox_.bind(this)) }
  private emailChange_(container?: unknown) { return new EmailChangeOperations(container, this.persistAuditEventsWithOutbox_.bind(this)) }
  @InjectTransactionManager() async personalRequestEmailChange(token:string,input:{new_email:string}, @MedusaContext() context?:Context, container?: unknown) { return this.emailChange_(container).personalRequestEmailChange(token, input, context!, container) }
  @InjectTransactionManager() async personalApplyEmailChange(token:string,input:{change_id:string;verify_token:string;verified_email?:string}, @MedusaContext() context?:Context, container?: unknown) { return this.emailChange_(container).personalApplyEmailChange(token, input, context!, container) }
  @InjectTransactionManager() async personalCancelEmailChange(token:string,input:{change_id:string}, @MedusaContext() context:Context={}) { return this.emailChange_().personalCancelEmailChange(token, input, context) }
  private exceptionalRecovery_() { return new ExceptionalRecoveryOperations(this, this.persistAuditEventsWithOutbox_.bind(this)) }
  @InjectTransactionManager() async personalRequestExceptionalRecovery(token:string, @MedusaContext() context:Context={}) { return this.exceptionalRecovery_().personalRequestExceptionalRecovery(token, context) }
  @InjectTransactionManager() async personalProveExceptionalRecovery(token:string,input:{request_id:string}, @MedusaContext() context:Context={}) { return this.exceptionalRecovery_().personalProveExceptionalRecovery(token, input, context) }
  @InjectTransactionManager() async personalDecideExceptionalRecovery(token:string,input:{request_id:string;outcome:"approved"|"rejected";reason?:string}, @MedusaContext() context:Context={}) { return this.exceptionalRecovery_().personalDecideExceptionalRecovery(token, input, context) }
  @InjectTransactionManager() async personalConsumeExceptionalRecovery(token:string,input:{request_id:string}, @MedusaContext() context?:Context, container?: unknown) { return this.exceptionalRecovery_().personalConsumeExceptionalRecovery(token, input, context!, container) }
  @InjectTransactionManager() async personalCancelExceptionalRecovery(token:string,input:{request_id:string}, @MedusaContext() context:Context={}) { return this.exceptionalRecovery_().personalCancelExceptionalRecovery(token, input, context) }
  @InjectTransactionManager() async personalListExceptionalRecoveries(token:string, @MedusaContext() context:Context={}) { return this.exceptionalRecovery_().personalListExceptionalRecoveries(token, context) }
  private appearance_() { return new AppearancePreferencesOperations(this) }

  @InjectTransactionManager() async personalAppearance(token: string, @MedusaContext() context?: Context) { return this.appearance_().personalAppearance(token, context) }
  @InjectTransactionManager() async personalSaveAppearance(token: string, input: Partial<import("./platform/appearance-preferences").AppearancePreferences>, @MedusaContext() context?: Context) { return this.appearance_().personalSaveAppearance(token, input, context) }
  @InjectTransactionManager() async personalSuspendAccount(token:string,input:{person_id:string;reason:string}, @MedusaContext() context:Context={}) { return this.accountLifecycle_().personalSuspendAccount(token, input, context) }
  @InjectTransactionManager() async personalReactivateAccount(token:string,input:{person_id:string;reason:string}, @MedusaContext() context:Context={}) { return this.accountLifecycle_().personalReactivateAccount(token, input, context) }
  @InjectTransactionManager() async personalRequestAccountDeletion(token:string,input:{reason?:string}, @MedusaContext() context:Context={}) { return this.accountLifecycle_().personalRequestAccountDeletion(token, input, context) }
  @InjectTransactionManager() async personalListOwnAccountDeletions(token:string, @MedusaContext() context:Context={}) { return this.accountLifecycle_().personalListOwnAccountDeletions(token, context) }
  @InjectTransactionManager() async personalCancelAccountDeletion(token:string,input:{request_id:string}, @MedusaContext() context:Context={}) { return this.accountLifecycle_().personalCancelAccountDeletion(token, input, context) }
  @InjectTransactionManager() async personalProcessAccountDeletion(token:string,input:{request_id:string}, @MedusaContext() context:Context={}) { return this.accountLifecycle_().personalProcessAccountDeletion(token, input, context) }
  @InjectTransactionManager() async personalListAccountDeletions(token:string, @MedusaContext() context:Context={}) { return this.accountLifecycle_().personalListAccountDeletions(token, context) }
  @InjectTransactionManager() async personalInitiateOwnerRemoval(token:string,input:{organization_id:string;membership_id:string;reason:string}, @MedusaContext() context:Context={}) { return this.ownerRemovals_().personalInitiateOwnerRemoval(token, input, context) }
  @InjectTransactionManager() async personalObjectOwnerRemoval(token:string,input:{removal_id:string}, @MedusaContext() context:Context={}) { return this.ownerRemovals_().personalObjectOwnerRemoval(token, input, context) }
  @InjectTransactionManager() async personalExecuteOwnerRemoval(token:string,input:{removal_id:string}, @MedusaContext() context:Context={}) { return this.ownerRemovals_().personalExecuteOwnerRemoval(token, input, context) }
  @InjectTransactionManager() async personalRequestOwnerRemovalReview(token:string,input:{removal_id:string;reason?:string}, @MedusaContext() context:Context={}) { return this.ownerRemovals_().personalRequestOwnerRemovalReview(token, input, context) }
  @InjectTransactionManager() async personalDecideOwnerRemovalReview(token:string,input:{removal_id:string;outcome:"upheld"|"reversed";reason?:string}, @MedusaContext() context:Context={}) { return this.ownerRemovals_().personalDecideOwnerRemovalReview(token, input, context) }
  @InjectTransactionManager() async personalListOwnerRemovals(token:string,organizationId:string, @MedusaContext() context:Context={}) { return this.ownerRemovals_().personalListOwnerRemovals(token, organizationId, context) }
  @InjectTransactionManager() async personalListPermissionGroups(token:string,organizationId:string, @MedusaContext() context:Context={}) { return this.permissionGroups_().personalListPermissionGroups(token, organizationId, context) }
  @InjectTransactionManager() async personalCreatePermissionGroup(token:string,input:{organization_id:string;name:string;actions:import("./authorization/role-action-policy").OrganizationAction[]}, @MedusaContext() context:Context={}) { return this.permissionGroups_().personalCreatePermissionGroup(token, input, context) }
  @InjectTransactionManager() async personalUpdatePermissionGroup(token:string,input:{organization_id:string;group_id:string;name?:string;actions?:import("./authorization/role-action-policy").OrganizationAction[];expected_version:number}, @MedusaContext() context:Context={}) { return this.permissionGroups_().personalUpdatePermissionGroup(token, input, context) }
  @InjectTransactionManager() async personalDeletePermissionGroup(token:string,input:{organization_id:string;group_id:string;expected_version:number}, @MedusaContext() context:Context={}) { return this.permissionGroups_().personalDeletePermissionGroup(token, input, context) }
  @InjectTransactionManager() async personalChangePermissionGroupMembership(token:string,input:{action:"add"|"remove";organization_id:string;group_id:string;membership_id:string}, @MedusaContext() context:Context={}) { return this.permissionGroups_().personalChangePermissionGroupMembership(token, input, context) }
  @InjectTransactionManager() async personalSetPersonalPermission(token:string,input:{organization_id:string;membership_id:string;action:import("./authorization/role-action-policy").OrganizationAction;mode:import("./authorization/role-action-policy").PersonalPermissionMode}, @MedusaContext() context:Context={}) { return this.permissionGroups_().personalSetPersonalPermission(token, input, context) }
  @InjectTransactionManager() async personalEffectivePermission(membershipId:string,action:import("./authorization/role-action-policy").OrganizationAction, @MedusaContext() context:Context={}) { return this.permissionGroups_().personalEffectivePermission(securitySql(context.transactionManager), membershipId, action) }
  @InjectTransactionManager() async personalListEffectivePermissions(token:string,organizationId:string,membershipId:string, @MedusaContext() context:Context={}) { return this.permissionGroups_().personalListEffectivePermissions(token, organizationId, membershipId, context) }
}
