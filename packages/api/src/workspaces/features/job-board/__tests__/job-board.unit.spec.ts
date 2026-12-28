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

describe("Job Board workspace composition", () => {
  it("registers a standalone Medusa module and its durable audit outbox model", () => {
    expect(DOGRUADRES_JOB_BOARD_MODULE).toBe("dogruadresJobBoard")
    expect(JobBoardModule).toBeDefined()
    expect(JobBoardAuditOutbox).toBeDefined()
  })

  it("provides separate candidate, company and platform surfaces", () => {
    expect(htmlJobBoardPersonal).toContain('id="personal-job-board-panel"')
    expect(htmlJobBoardPersonal).not.toContain('id="personal-job-profile-form"')
    expect(htmlJobBoardPersonal).toContain("merkezi kişisel veri saklama/silme politikası (#589)")
    expect(htmlJobBoardPersonal).toContain('id="personal-job-search-form"')
    expect(htmlJobBoardOrganization).toContain('id="company-job-board-panel"')
    expect(htmlJobBoardPlatform).toContain('id="platform-job-board-panel"')
  })

  it("includes the Job Board browser runtime in each shared workspace script bundle", () => {
    expect(personalConsoleScripts).toContain(scriptJobBoard)
    expect(organizationConsoleScripts).toContain(scriptJobBoard)
    expect(platformConsoleScripts).toContain(scriptJobBoard)
    expect(consoleScripts).toContain(scriptJobBoard)
    expect(composedJobBoardScript).toBe(scriptJobBoard)
  })

  it("composes and re-exports the three Job Board surfaces in their respective workspace documents", () => {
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
    expect(htmlJobBoardOrganization).toContain('id="company-job-applications-all"')
    expect(scriptJobBoard).toContain("loadCompanyJobApplications(null)")
    expect(scriptJobBoard).toContain("data.access_level==='applications'")
    expect(scriptJobBoard).toContain("companyJobApplicationListingId?'&listing_id='")
    expect(scriptJobBoard).toContain("Kuruluş başvuru kutusu")
  })

  it("keeps the Company Job Board permission UI independent from the HR panel", () => {
    expect(htmlJobBoardOrganization).toContain('id="company-job-permissions"')
    expect(htmlJobBoardOrganization).toContain('value="job.listings.manage"')
    expect(htmlJobBoardOrganization).toContain('value="job.applications.read"')
    expect(htmlJobBoardOrganization).toContain('value="job.applications.manage"')
    expect(scriptJobBoard).toContain("loadJobBoardPermissions(org,request)")
    expect(scriptJobBoard).toContain("filter(action=>!String(action).startsWith('job.'))")
  })

  it("does not bypass the real-person identity gate in the candidate UI", () => {
    expect(scriptJobBoard).toContain("Tam ilan ayrıntısı için gerçek kişi kimlik doğrulaması gerekir.")
    expect(scriptJobBoard).toContain("Başvuru için gerçek kişi kimlik doğrulaması gerekiyor.")
  })

  it("keeps application submission behind successful full-detail verification", () => {
    expect(scriptJobBoard).toContain("actions.append(detail);card.append(actions);host.append(card)")
    expect(scriptJobBoard).not.toContain("apply.onclick=()=>void applyPersonalJob(item.id)")
    expect(scriptJobBoard).toContain("personalJobBoardListingId=listingId;el('personal-job-apply').disabled=false")
  })

  it("keeps read-only application access available after a published listing is suspended or removed", () => {
    expect(scriptJobBoard).toContain("capabilities.can_read_applications===true&&['published','closed','suspended','removed'].includes(item.status)")
    expect(scriptJobBoard).toContain("data.can_manage_applications===true")
    expect(scriptJobBoard).toContain("Numara sahipliği doğrulanmamış.")
  })

  it("offers published listings for edit and returns their updates to moderation", () => {
    expect(scriptJobBoard).toContain("['draft','rejected','closed','published']")
    expect(scriptJobBoard).toContain("Yayımlanmış ilandaki değişiklik kaydedildi ve yeniden platform incelemesine alındı.")
  })

  it("keeps candidate profile reads and writes unavailable until the central retention policy is active", () => {
    expect(htmlJobBoardPersonal).toContain("Aday profili ve iş geçmişi")
    expect(htmlJobBoardPersonal).toContain("kişisel veri saklamıyoruz")
    expect(htmlJobBoardPersonal).not.toContain('id="personal-job-profile-form"')
    expect(scriptJobBoard).not.toContain("loadPersonalJobProfile")
    expect(scriptJobBoard).not.toContain("savePersonalJobProfile")
    expect(scriptJobBoard).not.toContain("'/personal/job-profile'")
  })

  it("renders user-supplied listing and candidate content through text nodes only", () => {
    expect(scriptJobBoard).not.toContain(".innerHTML")
    expect(scriptJobBoard).toContain("node.textContent=String(text)")
    expect(scriptJobBoard).toContain("jobBoardNode('h3'")
  })

  it("exposes a platform moderation action through the authorized launcher", () => {
    expect(scriptJobBoard).toContain("moderatePlatformJobListing")
    expect(scriptJobBoard).toContain("expected_version:item.version")
  })
})
