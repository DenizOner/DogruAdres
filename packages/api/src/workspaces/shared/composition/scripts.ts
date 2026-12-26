import { consoleEarlyTokenScript } from "../runtime/token-capture";
import { scriptApiClient } from "../runtime/api-client";
import { scriptNotifications } from "../../features/notifications/script";
import { scriptOrganizationsDrafts } from "../../personal/organizations/drafts";
import { scriptOrganizationsSelect } from "../../organization/selection";
import { scriptMemberships } from "../../features/memberships/script";
import { scriptHr } from "../../features/hr/script";
import { scriptCandidateJobs, scriptOrganizationJobs, scriptPlatformJobs } from "../../features/jobs/script";
import { scriptAudit } from "../../features/audit/script";
import { scriptStores } from "../../features/stores/script";
import { scriptBuyer } from "../../features/buyer/script";
import { scriptContacts } from "../../features/contacts/script";
import { scriptInventory } from "../../features/inventory/script";
import { scriptVehicles } from "../../features/vehicles/script";
import { scriptQuotes } from "../../features/quotes/script";
import { scriptInvitations } from "../../features/invitations/script";
import { scriptLaunchers } from "../../features/launchers/script";
import { scriptPlatform } from "../../platform/script";
import { scriptPlatformStoreReviews } from "../../platform/store-reviews";
import { scriptPlatformOrganizationReviews } from "../../platform/organization-reviews";
import { scriptOrganizationClosingOwner } from "../../organization/store-closing-owner";
import { scriptPlatformExtras } from "../../platform/extras";
import { scriptProfile } from "../../personal/profile";
import { scriptMfa } from "../../features/mfa/script";
import { scriptLifecycle } from "../runtime/lifecycle";
import { scriptInitialization } from "../runtime/initialization";

export const personalConsoleScripts: string = [
  scriptApiClient,
  scriptNotifications,
  scriptHr,
  scriptCandidateJobs,
  scriptOrganizationsDrafts,
  scriptInvitations,
  scriptLaunchers,
  scriptProfile,
  scriptMfa,
  scriptLifecycle,
  scriptInitialization,
].join("\n");

export const organizationConsoleScripts: string = [
  scriptApiClient,
  scriptNotifications,
  scriptInvitations,
  scriptLaunchers,
  scriptOrganizationJobs,
  scriptOrganizationsSelect,
  scriptMemberships,
  scriptHr,
  scriptCandidateJobs,
  scriptOrganizationJobs,
  scriptPlatformJobs,
  scriptAudit,
  scriptStores,
  scriptOrganizationClosingOwner,
  scriptBuyer,
  scriptContacts,
  scriptInventory,
  scriptVehicles,
  scriptQuotes,
  scriptMfa,
  scriptLifecycle,
  scriptInitialization,
].join("\n");

export const platformConsoleScripts: string = [
  scriptApiClient,
  scriptNotifications,
  scriptInvitations,
  scriptLaunchers,
  scriptCandidateJobs,
  scriptOrganizationJobs,
  scriptPlatformJobs,
  scriptPlatform,
  scriptPlatformJobs,
  scriptPlatformStoreReviews,
  scriptPlatformOrganizationReviews,
  scriptPlatformExtras,
  scriptMfa,
  scriptLifecycle,
  scriptInitialization,
].join("\n");

export const consoleScripts: string = [
  scriptApiClient,
  scriptNotifications,
  scriptOrganizationsDrafts,
  scriptOrganizationsSelect,
  scriptMemberships,
  scriptHr,
  scriptAudit,
  scriptStores,
  scriptOrganizationClosingOwner,
  scriptBuyer,
  scriptContacts,
  scriptInventory,
  scriptVehicles,
  scriptQuotes,
  scriptInvitations,
  scriptLaunchers,
  scriptPlatform,
  scriptPlatformStoreReviews,
  scriptPlatformOrganizationReviews,
  scriptPlatformExtras,
  scriptProfile,
  scriptMfa,
  scriptLifecycle,
  scriptInitialization,
].join("\n");

export {
  consoleEarlyTokenScript,
  scriptApiClient,
  scriptNotifications,
  scriptOrganizationsDrafts,
  scriptOrganizationsSelect,
  scriptMemberships,
  scriptHr,
  scriptAudit,
  scriptStores,
  scriptOrganizationClosingOwner,
  scriptBuyer,
  scriptContacts,
  scriptInventory,
  scriptVehicles,
  scriptQuotes,
  scriptInvitations,
  scriptLaunchers,
  scriptPlatform,
  scriptPlatformStoreReviews,
  scriptPlatformOrganizationReviews,
  scriptPlatformExtras,
  scriptProfile,
  scriptMfa,
  scriptLifecycle,
  scriptInitialization,
};
