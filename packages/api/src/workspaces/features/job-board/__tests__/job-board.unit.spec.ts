import { htmlJobBoardPersonal, htmlJobBoardOrganization, htmlJobBoardPlatform } from "../html"
import {
  personalConsoleScripts,
  organizationConsoleScripts,
  platformConsoleScripts,
  consoleScripts,
  scriptJobBoard as composedJobBoardScript,
} from "../../../shared/composition/scripts"
import { scriptJobBoard } from "../script"
import {
  personalConsoleHtml,
  organizationConsoleHtml,
  platformConsoleHtml,
  consoleHtml,
  htmlShellHeader as composedShellHeader,
  htmlAuth as composedAuth,
  htmlProfileSecurity as composedProfileSecurity,
  htmlPlatformSecurity as composedPlatformSecurity,
  htmlInvitations as composedInvitations,
  htmlOrganizationsLaunchers as composedOrganizationsLaunchers,
  htmlMemberships as composedMemberships,
  htmlStores as composedStores,
  htmlBuyer as composedBuyer,
  htmlAudit as composedAudit,
  htmlPlatformExtras as composedPlatformExtras,
  htmlShellFooter as composedShellFooter,
  htmlJobBoardPersonal as composedJobBoardPersonal,
  htmlJobBoardOrganization as composedJobBoardOrganization,
  htmlJobBoardPlatform as composedJobBoardPlatform,
} from "../../../shared/composition/html"
import JobBoardModule, { DOGRUADRES_JOB_BOARD_MODULE } from "../../../../modules/dogruadres-job-board"
import { JobBoardAuditOutbox } from "../../../../modules/dogruadres-job-board/models/job-board-audit-outbox"

type DiagnosticScenarioDetails = Record<string, unknown>;
const reportTestContext = (details: DiagnosticScenarioDetails): void => {
  const diagnostics = (globalThis as typeof globalThis & { __DA_TEST_DIAGNOSTICS__?: { reportTestContext: (testContext: unknown, details: DiagnosticScenarioDetails) => unknown } }).__DA_TEST_DIAGNOSTICS__;
  if (typeof diagnostics?.reportTestContext !== "function") throw new Error("Shared test diagnostics adapter is not installed.");
  diagnostics.reportTestContext(null, details);
};
describe("Job Board workspace composition", () => {
  it("registers a standalone Medusa module and its durable audit outbox model", () => {
    const observed = { moduleId: DOGRUADRES_JOB_BOARD_MODULE, moduleExported: JobBoardModule !== undefined, auditOutboxModelExported: JobBoardAuditOutbox !== undefined };
    reportTestContext({ scenario: { name: "Job Board module and durable audit outbox registration", contract: "module composition exports" }, initialState: { moduleRegistrationExpected: true, durableAuditOutboxRequired: true }, inputData: { expectedModuleId: "dogruadresJobBoard", expectedExports: ["default module", "JobBoardAuditOutbox model"] }, intermediateGateResults: Object.entries(observed).map(([gate, actual]) => ({ gate, expected: gate === "moduleId" ? "dogruadresJobBoard" : true, actual, status: (gate === "moduleId" ? actual === "dogruadresJobBoard" : actual) ? "PASS" : "FAIL" })), expected: { moduleId: "dogruadresJobBoard", moduleExported: true, auditOutboxModelExported: true }, actual: observed });

    expect(DOGRUADRES_JOB_BOARD_MODULE).toBe("dogruadresJobBoard")
    expect(JobBoardModule).toBeDefined()
    expect(JobBoardAuditOutbox).toBeDefined()
  })

  it("provides separate candidate, company and platform surfaces", () => {
    const observed = { personalPanel: htmlJobBoardPersonal.includes('id="personal-job-board-panel"'), candidateProfileFormAbsent: !htmlJobBoardPersonal.includes('id="personal-job-profile-form"'), organizationPanel: htmlJobBoardOrganization.includes('id="company-job-board-panel"'), platformPanel: htmlJobBoardPlatform.includes('id="platform-job-board-panel"') };
    reportTestContext({ scenario: { name: "Job Board exposes separate personal, organization and platform surfaces", contract: "workspace surface isolation" }, initialState: { threeSurfacesRequired: true, candidateProfileFormMustRemainDisabled: true }, inputData: { expectedMarkers: ['id="personal-job-board-panel"', 'id="company-job-board-panel"', 'id="platform-job-board-panel"'], forbiddenMarkers: ['id="personal-job-profile-form"'] }, intermediateGateResults: Object.entries(observed).map(([gate, actual]) => ({ gate, expected: true, actual, status: actual ? "PASS" : "FAIL" })), expected: { personalPanel: true, candidateProfileFormAbsent: true, organizationPanel: true, platformPanel: true }, actual: observed });

    expect(htmlJobBoardPersonal).toContain('id="personal-job-board-panel"')
    expect(htmlJobBoardPersonal).not.toContain('id="personal-job-profile-form"')
    expect(htmlJobBoardPersonal).toContain("merkezi kişisel veri saklama/silme politikası (#589)")
    expect(htmlJobBoardPersonal).toContain('id="personal-job-search-form"')
    expect(htmlJobBoardOrganization).toContain('id="company-job-board-panel"')
    expect(htmlJobBoardPlatform).toContain('id="platform-job-board-panel"')
  })

  it("includes the Job Board browser runtime in each shared workspace script bundle", () => {
    const observed = { personalBundle: personalConsoleScripts.includes(scriptJobBoard), organizationBundle: organizationConsoleScripts.includes(scriptJobBoard), platformBundle: platformConsoleScripts.includes(scriptJobBoard), sharedBundle: consoleScripts.includes(scriptJobBoard), composedExport: composedJobBoardScript === scriptJobBoard };
    reportTestContext({ scenario: { name: "Job Board browser runtime is included by all workspace bundles", contract: "shared script composition" }, initialState: { workspaceBundles: ["personal", "organization", "platform", "shared"], runtimeMustBeConsistent: true }, inputData: { importedRuntime: "scriptJobBoard", bundleSource: "shared composition exports" }, intermediateGateResults: Object.entries(observed).map(([gate, actual]) => ({ gate, expected: true, actual, status: actual ? "PASS" : "FAIL" })), expected: { personalBundle: true, organizationBundle: true, platformBundle: true, sharedBundle: true, composedExport: true }, actual: observed });

    expect(personalConsoleScripts).toContain(scriptJobBoard)
    expect(organizationConsoleScripts).toContain(scriptJobBoard)
    expect(platformConsoleScripts).toContain(scriptJobBoard)
    expect(consoleScripts).toContain(scriptJobBoard)
    expect(composedJobBoardScript).toBe(scriptJobBoard)
  })

  it("composes and re-exports the three Job Board surfaces in their respective workspace documents", () => {
    const observed = { personal: personalConsoleHtml.includes(htmlJobBoardPersonal), organization: organizationConsoleHtml.includes(htmlJobBoardOrganization), platform: platformConsoleHtml.includes(htmlJobBoardPlatform), defaultConsole: consoleHtml === personalConsoleHtml, personalExport: composedJobBoardPersonal === htmlJobBoardPersonal, organizationExport: composedJobBoardOrganization === htmlJobBoardOrganization, platformExport: composedJobBoardPlatform === htmlJobBoardPlatform, sharedShellExportsDefined: [composedShellHeader, composedAuth, composedProfileSecurity, composedPlatformSecurity, composedInvitations, composedOrganizationsLaunchers, composedMemberships, composedStores, composedBuyer, composedAudit, composedPlatformExtras, composedShellFooter].every(Boolean) };
    reportTestContext({ scenario: { name: "Job Board HTML surfaces compose into the correct workspace documents", contract: "HTML composition and re-export identity" }, initialState: { personalOrganizationPlatformDocumentsMustRemainDistinct: true }, inputData: { expectedDocuments: ["personalConsoleHtml", "organizationConsoleHtml", "platformConsoleHtml"], requiredSharedExports: 12 }, intermediateGateResults: Object.entries(observed).map(([gate, actual]) => ({ gate, expected: true, actual, status: actual ? "PASS" : "FAIL" })), expected: { personal: true, organization: true, platform: true, defaultConsole: true, personalExport: true, organizationExport: true, platformExport: true, sharedShellExportsDefined: true }, actual: observed });

    expect(personalConsoleHtml).toContain(htmlJobBoardPersonal)
    expect(organizationConsoleHtml).toContain(htmlJobBoardOrganization)
    expect(platformConsoleHtml).toContain(htmlJobBoardPlatform)
    expect(consoleHtml).toBe(personalConsoleHtml)
    expect(composedJobBoardPersonal).toBe(htmlJobBoardPersonal)
    expect(composedJobBoardOrganization).toBe(htmlJobBoardOrganization)
    expect(composedJobBoardPlatform).toBe(htmlJobBoardPlatform)
    for (const value of [
      composedShellHeader, composedAuth, composedProfileSecurity,
      composedPlatformSecurity, composedInvitations, composedOrganizationsLaunchers,
      composedMemberships, composedStores, composedBuyer, composedAudit,
      composedPlatformExtras, composedShellFooter,
    ]) expect(value).toBeDefined()
  })

  it("preserves the Organization-wide application inbox for read-authorized members", () => {
    const observed = { inboxMarker: htmlJobBoardOrganization.includes('id="company-job-applications-all"'), loadCall: scriptJobBoard.includes("loadCompanyJobApplications(null)"), readCapability: scriptJobBoard.includes("data.access_level==='applications'"), listingFilter: scriptJobBoard.includes("companyJobApplicationListingId?'&listing_id='"), inboxLabel: scriptJobBoard.includes("Kuruluş başvuru kutusu") };
    reportTestContext({ scenario: { name: "Organization-wide application inbox remains readable by authorized members", contract: "application inbox read access" }, initialState: { readAuthorizedMembersMustSeeOrganizationInbox: true }, inputData: { requiredHtmlMarker: 'id="company-job-applications-all"', requiredScriptMarkers: ["loadCompanyJobApplications(null)", "data.access_level==='applications'", "Kuruluş başvuru kutusu"] }, intermediateGateResults: Object.entries(observed).map(([gate, actual]) => ({ gate, expected: true, actual, status: actual ? "PASS" : "FAIL" })), expected: { inboxMarker: true, loadCall: true, readCapability: true, listingFilter: true, inboxLabel: true }, actual: observed });

    expect(htmlJobBoardOrganization).toContain('id="company-job-applications-all"')
    expect(scriptJobBoard).toContain("loadCompanyJobApplications(null)")
    expect(scriptJobBoard).toContain("data.access_level==='applications'")
    expect(scriptJobBoard).toContain("companyJobApplicationListingId?'&listing_id='")
    expect(scriptJobBoard).toContain("Kuruluş başvuru kutusu")
  })

  it("keeps the Company Job Board permission UI independent from the HR panel", () => {
    const observed = { permissionsPanel: htmlJobBoardOrganization.includes('id="company-job-permissions"'), listingManage: htmlJobBoardOrganization.includes('value="job.listings.manage"'), applicationRead: htmlJobBoardOrganization.includes('value="job.applications.read"'), applicationManage: htmlJobBoardOrganization.includes('value="job.applications.manage"'), permissionsLoader: scriptJobBoard.includes("loadJobBoardPermissions(org,request)"), hrPermissionFilter: scriptJobBoard.includes("filter(action=>!String(action).startsWith('job.'))") };
    reportTestContext({ scenario: { name: "Company Job Board permissions remain independent from HR permissions", contract: "cross-feature permission boundary" }, initialState: { jobBoardPermissionsAreFeatureOwned: true, hrMustNotOwnJobBoardActions: true }, inputData: { permissionValues: ["job.listings.manage", "job.applications.read", "job.applications.manage"], requiredPanel: "company-job-permissions" }, intermediateGateResults: Object.entries(observed).map(([gate, actual]) => ({ gate, expected: true, actual, status: actual ? "PASS" : "FAIL" })), expected: { permissionsPanel: true, listingManage: true, applicationRead: true, applicationManage: true, permissionsLoader: true, hrPermissionFilter: true }, actual: observed });

    expect(htmlJobBoardOrganization).toContain('id="company-job-permissions"')
    expect(htmlJobBoardOrganization).toContain('value="job.listings.manage"')
    expect(htmlJobBoardOrganization).toContain('value="job.applications.read"')
    expect(htmlJobBoardOrganization).toContain('value="job.applications.manage"')
    expect(scriptJobBoard).toContain("loadJobBoardPermissions(org,request)")
    expect(scriptJobBoard).toContain("filter(action=>!String(action).startsWith('job.'))")
  })

  it("does not bypass the real-person identity gate in the candidate UI", () => {
    const observed = { fullDetailVerification: scriptJobBoard.includes("Tam ilan ayrıntısı için gerçek kişi kimlik doğrulaması gerekir."), applicationVerification: scriptJobBoard.includes("Başvuru için gerçek kişi kimlik doğrulaması gerekiyor.") };
    reportTestContext({ scenario: { name: "Candidate Job Board UI enforces real-person identity verification", contract: "identity gate cannot be bypassed" }, initialState: { realPersonVerificationRequired: true }, inputData: { requiredMessages: ["Tam ilan ayrıntısı için gerçek kişi kimlik doğrulaması gerekir.", "Başvuru için gerçek kişi kimlik doğrulaması gerekiyor."] }, intermediateGateResults: Object.entries(observed).map(([gate, actual]) => ({ gate, expected: true, actual, status: actual ? "PASS" : "FAIL" })), expected: { fullDetailVerification: true, applicationVerification: true }, actual: observed });

    expect(scriptJobBoard).toContain("Tam ilan ayrıntısı için gerçek kişi kimlik doğrulaması gerekir.")
    expect(scriptJobBoard).toContain("Başvuru için gerçek kişi kimlik doğrulaması gerekiyor.")
  })

  it("keeps application submission behind successful full-detail verification", () => {
    const observed = { detailBeforeActions: scriptJobBoard.includes("actions.append(detail);card.append(actions);host.append(card)"), unsafeDirectApplyHandlerAbsent: !scriptJobBoard.includes("apply.onclick=()=>void applyPersonalJob(item.id)"), listingIdAndApplyEnable: scriptJobBoard.includes("personalJobBoardListingId=listingId;el('personal-job-apply').disabled=false") };
    reportTestContext({ scenario: { name: "Job application submission waits for full-detail verification", contract: "verified listing selection before apply" }, initialState: { fullDetailVerificationRequired: true, directApplyShortcutForbidden: true }, inputData: { requiredOrderingMarker: "actions.append(detail);card.append(actions);host.append(card)", forbiddenShortcut: "apply.onclick=()=>void applyPersonalJob(item.id)" }, intermediateGateResults: Object.entries(observed).map(([gate, actual]) => ({ gate, expected: true, actual, status: actual ? "PASS" : "FAIL" })), expected: { detailBeforeActions: true, unsafeDirectApplyHandlerAbsent: true, listingIdAndApplyEnable: true }, actual: observed });

    expect(scriptJobBoard).toContain("actions.append(detail);card.append(actions);host.append(card)")
    expect(scriptJobBoard).not.toContain("apply.onclick=()=>void applyPersonalJob(item.id)")
    expect(scriptJobBoard).toContain("personalJobBoardListingId=listingId;el('personal-job-apply').disabled=false")
  })

  it("keeps read-only application access available after a published listing is suspended or removed", () => {
    const observed = { readCapabilityAcrossTerminalStates: scriptJobBoard.includes("capabilities.can_read_applications===true&&['published','closed','suspended','removed'].includes(item.status)"), manageCapabilityCheck: scriptJobBoard.includes("data.can_manage_applications===true"), unverifiedPhoneMessage: scriptJobBoard.includes("Numara sahipliği doğrulanmamış.") };
    reportTestContext({ scenario: { name: "Read-only application access survives listing suspension or removal", contract: "historical application visibility" }, initialState: { readOnlyAccessPersistsForExistingApplications: true }, inputData: { listingStates: ["published", "closed", "suspended", "removed"], requiredCapability: "can_read_applications" }, intermediateGateResults: Object.entries(observed).map(([gate, actual]) => ({ gate, expected: true, actual, status: actual ? "PASS" : "FAIL" })), expected: { readCapabilityAcrossTerminalStates: true, manageCapabilityCheck: true, unverifiedPhoneMessage: true }, actual: observed });

    expect(scriptJobBoard).toContain("capabilities.can_read_applications===true&&['published','closed','suspended','removed'].includes(item.status)")
    expect(scriptJobBoard).toContain("data.can_manage_applications===true")
    expect(scriptJobBoard).toContain("Numara sahipliği doğrulanmamış.")
  })

  it("offers published listings for edit and returns their updates to moderation", () => {
    const observed = { editableStatuses: scriptJobBoard.includes("['draft','rejected','closed','published']"), moderationNotice: scriptJobBoard.includes("Yayımlanmış ilandaki değişiklik kaydedildi ve yeniden platform incelemesine alındı.") };
    reportTestContext({ scenario: { name: "Published listing edits return to platform moderation", contract: "edit lifecycle" }, initialState: { publishedListingEditsMustReturnToModeration: true }, inputData: { editableStatuses: ["draft", "rejected", "closed", "published"], moderationNoticeRequired: true }, intermediateGateResults: Object.entries(observed).map(([gate, actual]) => ({ gate, expected: true, actual, status: actual ? "PASS" : "FAIL" })), expected: { editableStatuses: true, moderationNotice: true }, actual: observed });

    expect(scriptJobBoard).toContain("['draft','rejected','closed','published']")
    expect(scriptJobBoard).toContain("Yayımlanmış ilandaki değişiklik kaydedildi ve yeniden platform incelemesine alındı.")
  })

  it("keeps candidate profile reads and writes unavailable until the central retention policy is active", () => {
    const observed = { profileSectionExplained: htmlJobBoardPersonal.includes("Aday profili ve iş geçmişi"), noRetentionNotice: htmlJobBoardPersonal.includes("kişisel veri saklamıyoruz"), profileFormAbsent: !htmlJobBoardPersonal.includes('id="personal-job-profile-form"'), profileLoadAbsent: !scriptJobBoard.includes("loadPersonalJobProfile"), profileSaveAbsent: !scriptJobBoard.includes("savePersonalJobProfile"), profileRouteAbsent: !scriptJobBoard.includes("'/personal/job-profile'") };
    reportTestContext({ scenario: { name: "Candidate profile reads and writes remain disabled before retention policy activation", contract: "privacy retention gate" }, initialState: { centralRetentionPolicyActive: false, profileStorageForbidden: true }, inputData: { forbiddenOperations: ["loadPersonalJobProfile", "savePersonalJobProfile", "'/personal/job-profile'"], requiredNotice: "kişisel veri saklamıyoruz" }, intermediateGateResults: Object.entries(observed).map(([gate, actual]) => ({ gate, expected: true, actual, status: actual ? "PASS" : "FAIL" })), expected: { profileSectionExplained: true, noRetentionNotice: true, profileFormAbsent: true, profileLoadAbsent: true, profileSaveAbsent: true, profileRouteAbsent: true }, actual: observed });

    expect(htmlJobBoardPersonal).toContain("Aday profili ve iş geçmişi")
    expect(htmlJobBoardPersonal).toContain("kişisel veri saklamıyoruz")
    expect(htmlJobBoardPersonal).not.toContain('id="personal-job-profile-form"')
    expect(scriptJobBoard).not.toContain("loadPersonalJobProfile")
    expect(scriptJobBoard).not.toContain("savePersonalJobProfile")
    expect(scriptJobBoard).not.toContain("'/personal/job-profile'")
  })

  it("renders user-supplied listing and candidate content through text nodes only", () => {
    const observed = { innerHtmlAbsent: !scriptJobBoard.includes(".innerHTML"), textContentUsed: scriptJobBoard.includes("node.textContent=String(text)"), safeNodeFactoryUsed: scriptJobBoard.includes("jobBoardNode('h3'") };
    reportTestContext({ scenario: { name: "Job Board renders user-controlled content as text nodes", contract: "DOM injection prevention" }, initialState: { userSuppliedContentIsUntrusted: true, htmlInjectionForbidden: true }, inputData: { forbiddenSink: ".innerHTML", requiredSafeSink: "node.textContent=String(text)", safeNodeFactory: "jobBoardNode('h3'" }, intermediateGateResults: Object.entries(observed).map(([gate, actual]) => ({ gate, expected: true, actual, status: actual ? "PASS" : "FAIL" })), expected: { innerHtmlAbsent: true, textContentUsed: true, safeNodeFactoryUsed: true }, actual: observed });

    expect(scriptJobBoard).not.toContain(".innerHTML")
    expect(scriptJobBoard).toContain("node.textContent=String(text)")
    expect(scriptJobBoard).toContain("jobBoardNode('h3'")
  })

  it("exposes a platform moderation action through the authorized launcher", () => {
    const observed = { moderationActionExported: scriptJobBoard.includes("moderatePlatformJobListing"), optimisticVersionIncluded: scriptJobBoard.includes("expected_version:item.version") };
    reportTestContext({ scenario: { name: "Platform moderation action is exposed through the authorized launcher", contract: "moderation launcher and optimistic concurrency" }, initialState: { platformModerationActionAuthorized: true, expectedVersionRequired: true }, inputData: { requiredAction: "moderatePlatformJobListing", requiredConcurrencyField: "expected_version:item.version" }, intermediateGateResults: Object.entries(observed).map(([gate, actual]) => ({ gate, expected: true, actual, status: actual ? "PASS" : "FAIL" })), expected: { moderationActionExported: true, optimisticVersionIncluded: true }, actual: observed });

    expect(scriptJobBoard).toContain("moderatePlatformJobListing")
    expect(scriptJobBoard).toContain("expected_version:item.version")
  })
})
