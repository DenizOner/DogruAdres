import { renderOrganizationConsole, renderPersonalConsole } from "../../../shared/composition/console-view"
import { htmlHrOrg } from "../html"
import { scriptHr } from "../script"

type DiagnosticScenarioDetails = Record<string, unknown>;
const reportTestContext = (details: DiagnosticScenarioDetails): void => {
  const diagnostics = (globalThis as typeof globalThis & { __DA_TEST_DIAGNOSTICS__?: { reportTestContext: (testContext: unknown, details: DiagnosticScenarioDetails) => unknown } }).__DA_TEST_DIAGNOSTICS__;
  if (typeof diagnostics?.reportTestContext !== "function") throw new Error("Shared test diagnostics adapter is not installed.");
  diagnostics.reportTestContext(null, details);
};
describe("HR workspace UI composition", () => {
  it("organization console contains the HR panel, employee creation and permission-group management", () => {
    const html = renderOrganizationConsole("testnonce123456")
    for (const marker of [
      'id="hr-panel"', 'id="hr-create-form"', 'id="hr-employees"',
      'id="hr-detail"', 'id="hr-leave-form"', 'id="hr-permission-groups"',
      'id="hr-group-create-form"', 'id="hr-group-member-form"', 'id="hr-personal-form"',
      'id="hr-group-create-actions"', 'id="hr-group-create-preview"',
      'id="hr-group-edit-form"', 'id="hr-group-edit-select"', 'id="hr-group-edit-actions"',
      'id="hr-group-member-group"', 'id="hr-group-member-person"',
      'id="hr-personal-member"', 'id="hr-effective-member"', 'id="hr-effective-show"',
      'id="hr-effective-results"', 'id="hr-groups-fieldset"',
      "giriş hesabı oluşturulmaz",
      'id="hr-contact-filter"', 'id="hr-search-form"', 'id="hr-search"',
      'id="hr-prev"', 'id="hr-next"',
      'id="hr-link-form"', 'id="hr-close-form"', 'id="hr-comp-form"',
      'id="hr-balance-form"', 'id="hr-doc-form"', 'id="hr-doc-action-form"',
      'id="hr-doc-file"', 'id="hr-doc-period"', 'id="hr-doc-valid-from"', 'id="hr-doc-valid-to"',
      'id="hr-doc-version-file"',
      'id="hr-dept-form"', 'id="hr-title-form"', 'id="hr-leave-type-form"', 'id="hr-archive-list-form"',
    ]) {
      expect(html).toContain(marker)
    }
    expect(html).toContain('/organization/hr')
  })

  it("personal console contains the self-service panel", () => {
    const html = renderPersonalConsole("testnonce123456")
    expect(html).toContain('id="hr-self-panel"')
    expect(html).toContain('id="hr-self-leave-form"')
  })

  it("HR script uses only session API calls, never renders server HTML", () => {
    const observed = {
      hrEndpoint: scriptHr.includes("/organization/hr"),
      contactsEndpoint: scriptHr.includes("/organization/contacts?"),
      cursorPagination: scriptHr.includes("next_cursor"),
      permissionGroupsEndpoint: scriptHr.includes("/organization/permission-groups"),
      documentMode: scriptHr.includes("mode=document"),
      unsafeHtmlRendering: scriptHr.includes("innerHTML") || scriptHr.includes("document.write"),
    };
    const apiMarkersPresent = observed.hrEndpoint && observed.contactsEndpoint && observed.cursorPagination && observed.permissionGroupsEndpoint && observed.documentMode;
    reportTestContext({
      scenario: { name: "HR browser script uses session APIs without rendering server HTML", contract: "client-side API and DOM safety" },
      initialState: { scriptSource: "scriptHr", sessionBasedApiRequired: true, unsafeHtmlRenderingForbidden: true },
      inputData: { requiredMarkers: ["/organization/hr", "/organization/contacts?", "next_cursor", "/organization/permission-groups", "mode=document"], forbiddenMarkers: ["innerHTML", "document.write"] },
      intermediateGateResults: [
        { gate: "session-api-route-coverage", expected: true, actual: apiMarkersPresent, status: apiMarkersPresent ? "PASS" : "FAIL" },
        { gate: "unsafe-html-rendering-absence", expected: false, actual: observed.unsafeHtmlRendering, status: !observed.unsafeHtmlRendering ? "PASS" : "FAIL" },
      ],
      expected: { sessionApiRoutesPresent: true, unsafeHtmlRenderingPresent: false },
      actual: observed,
    });

    expect(scriptHr).toContain("/organization/hr")
    expect(scriptHr).toContain("/organization/contacts?")
    expect(scriptHr).toContain("next_cursor")
    expect(scriptHr).toContain("/organization/permission-groups")
    expect(scriptHr).toContain("membership_id=")
    expect(scriptHr).toContain("mode=document")
    expect(scriptHr).toContain("file_base64")
    expect(scriptHr).not.toContain("hr-doc-storage")
    expect(scriptHr).toContain("update_group")
    expect(scriptHr).toContain("delete_group")
    expect(scriptHr).not.toContain("'hr.employees.read','hr.leave.read','hr.leave.create'")
    expect(scriptHr).toContain("mode=detail")
    expect(scriptHr).toContain("mode=self")
    expect(scriptHr).not.toContain("innerHTML")
    expect(scriptHr).not.toContain("document.write")
  })

  it("HR html fragment carries accessible status regions", () => {
    const observed = {
      statusRole: htmlHrOrg.includes('role="status"'),
      politeLiveRegion: htmlHrOrg.includes('aria-live="polite"'),
      jobBoardPermissionUiAbsent: !htmlHrOrg.includes("Yetki grupları (yalnız Owner yönetir)"),
    };
    reportTestContext({
      scenario: { name: "HR organization HTML exposes accessible status regions", contract: "accessible status announcement and UI ownership" },
      initialState: { statusRegionRequired: true, JobBoardPermissionUiMustRemainSeparate: true },
      inputData: { requiredMarkers: ['role="status"', 'aria-live="polite"'], forbiddenCrossFeatureMarker: "Yetki grupları (yalnız Owner yönetir)" },
      intermediateGateResults: [
        { gate: "status-role", expected: true, actual: observed.statusRole, status: observed.statusRole ? "PASS" : "FAIL" },
        { gate: "polite-live-region", expected: true, actual: observed.politeLiveRegion, status: observed.politeLiveRegion ? "PASS" : "FAIL" },
        { gate: "feature-boundary", expected: true, actual: observed.jobBoardPermissionUiAbsent, status: observed.jobBoardPermissionUiAbsent ? "PASS" : "FAIL" },
      ],
      expected: { statusRole: true, politeLiveRegion: true, jobBoardPermissionUiPresent: false },
      actual: observed,
    });

    expect(htmlHrOrg).toContain('role="status"')
    expect(htmlHrOrg).toContain('aria-live="polite"')
    // Job Board owns the corresponding permission UI independently of HR.
    expect(htmlHrOrg).not.toContain("Yetki grupları (yalnız Owner yönetir)")
  })
})
