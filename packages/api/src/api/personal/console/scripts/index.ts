import { consoleEarlyTokenScript } from "./token-capture";
import { scriptApiClient } from "./api-client";
import { scriptNotifications } from "./notifications";
import { scriptOrganizationsDrafts } from "./organizations-drafts";
import { scriptOrganizationsSelect } from "./organizations-select";
import { scriptMemberships } from "./memberships";
import { scriptAudit } from "./audit";
import { scriptStores } from "./stores";
import { scriptBuyer } from "./buyer";
import { scriptContacts } from "./contacts";
import { scriptInventory } from "./inventory";
import { scriptVehicles } from "./vehicles";
import { scriptQuotes } from "./quotes";
import { scriptInvitations } from "./invitations";
import { scriptLaunchers } from "./launchers";
import { scriptPlatform } from "./platform";
import { scriptPlatformStoreReviews } from "./platform-store-reviews";
import { scriptPlatformOrganizationReviews } from "./platform-organization-reviews";
import { scriptOrganizationClosingOwner } from "./organization-closing-owner";
import { scriptPlatformExtras } from "./platform-extras";
import { scriptProfile } from "./profile";
import { scriptMfa } from "./mfa";
import { scriptLifecycle } from "./lifecycle";
import { scriptInitialization } from "./initialization";

export const personalConsoleScripts: string = [
  scriptApiClient,
  scriptNotifications,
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
  scriptOrganizationsSelect,
  scriptMemberships,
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
  scriptPlatform,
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
