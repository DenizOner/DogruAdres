import { renderOrganizationConsole, renderPersonalConsole } from "../../../shared/composition/console-view"
import { htmlHrOrg } from "../html"
import { scriptHr } from "../script"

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
    expect(htmlHrOrg).toContain('role="status"')
    expect(htmlHrOrg).toContain('aria-live="polite"')
    // Job Board owns the corresponding permission UI independently of HR.
    expect(htmlHrOrg).not.toContain("Yetki grupları (yalnız Owner yönetir)")
  })
})
