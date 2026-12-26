import { renderShellHeader, htmlShellHeader } from "../shell/header";
import { htmlAuth } from "../../features/identity/auth-html";
import { htmlProfileSecurity, htmlPlatformSecurity } from "../../features/identity/profile-security-html";
import { htmlInvitations } from "../../features/invitations/html";
import {
  htmlPersonalOrgDrafts,
  htmlClosingEmailRecipient,
  htmlPlatformPanels,
  htmlOrganizationsList,
  htmlOrganizationLauncherAndDetail,
  htmlPlatformClosingPanels,
  htmlCompanyModules,
  htmlOrganizationsLaunchers,
} from "./organizations-launchers";
import { htmlOrgMemberships, htmlPlatformMemberships, htmlMemberships } from "../../features/memberships/html";
import { htmlHrOrg, htmlHrSelf } from "../../features/hr/html";
import { htmlPlatformStores, htmlOrgStores, htmlStores } from "../../features/stores/html";
import { htmlBuyer } from "../../features/buyer/html";
import { htmlJobBoardPersonal, htmlJobBoardOrganization, htmlJobBoardPlatform } from "../../features/job-board/html";
import { htmlAudit } from "../../features/audit/html";
import { htmlPlatformExtras } from "../../platform/extras-html";
import {
  htmlPlatformProvision,
  htmlOrgActorContext,
  htmlPersonalBindings,
  htmlShellLogoutClose,
  htmlShellFooter,
} from "../shell/footer";

export const personalConsoleHtml: string = [
  renderShellHeader("Kişisel çalışma alanı", false),
  htmlAuth,
  htmlProfileSecurity,
  htmlInvitations,
  htmlClosingEmailRecipient,
  htmlPersonalOrgDrafts,
  htmlOrganizationsList,
  htmlJobBoardPersonal,
  htmlHrSelf,
  htmlPersonalBindings,
  htmlShellLogoutClose,
].join("\n");

export const organizationConsoleHtml: string = [
  renderShellHeader("Şirket (Kuruluş) çalışma alanı", true),
  htmlAuth,
  `  <section id="workspace" hidden>\n    <p id="person" style="grid-column:1/-1;margin:0;font-size:.9375rem;font-weight:600;color:var(--da-ink)"></p>`,
  htmlOrganizationsList,
  htmlOrganizationLauncherAndDetail,
  htmlCompanyModules,
  htmlJobBoardOrganization,
  htmlOrgStores,
  htmlBuyer,
  htmlAudit,
  htmlOrgMemberships,
  htmlHrOrg,
  htmlOrgActorContext,
  htmlShellLogoutClose,
].join("\n");

export const platformConsoleHtml: string = [
  renderShellHeader("Platform yönetimi çalışma alanı", true),
  htmlAuth,
  `  <section id="workspace" hidden>\n    <p id="person" style="grid-column:1/-1;margin:0;font-size:.9375rem;font-weight:600;color:var(--da-ink)"></p>`,
  htmlPlatformSecurity,
  htmlPlatformPanels,
  htmlJobBoardPlatform,
  htmlPlatformClosingPanels,
  htmlPlatformStores,
  htmlPlatformMemberships,
  htmlPlatformExtras,
  htmlPlatformProvision,
  htmlShellLogoutClose,
].join("\n");

export const consoleHtml: string = personalConsoleHtml;

export {
  htmlShellHeader,
  htmlAuth,
  htmlProfileSecurity,
  htmlPlatformSecurity,
  htmlInvitations,
  htmlOrganizationsLaunchers,
  htmlMemberships,
  htmlStores,
  htmlBuyer,
  htmlAudit,
  htmlPlatformExtras,
  htmlJobBoardPersonal,
  htmlJobBoardOrganization,
  htmlJobBoardPlatform,
  htmlShellFooter,
};
