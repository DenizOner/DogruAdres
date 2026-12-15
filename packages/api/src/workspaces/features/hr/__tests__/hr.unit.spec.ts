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
      "giriş hesabı oluşturulmaz",
      'id="hr-contact-filter"', 'id="hr-search-form"', 'id="hr-search"',
      'id="hr-prev"', 'id="hr-next"',
      'id="hr-link-form"', 'id="hr-close-form"', 'id="hr-comp-form"',
      'id="hr-balance-form"', 'id="hr-doc-form"', 'id="hr-doc-action-form"',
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
    expect(scriptHr).toContain("mode=detail")
    expect(scriptHr).toContain("mode=self")
    expect(scriptHr).not.toContain("innerHTML")
    expect(scriptHr).not.toContain("document.write")
  })

  it("HR html fragment carries accessible status regions", () => {
    expect(htmlHrOrg).toContain('role="status"')
    expect(htmlHrOrg).toContain('aria-live="polite"')
    expect(htmlHrOrg).toContain("Yetki grupları (yalnız Owner yönetir)")
  })
})
