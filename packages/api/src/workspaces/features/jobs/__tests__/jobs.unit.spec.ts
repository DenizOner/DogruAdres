import {
  htmlPersonalJobs,htmlOrganizationJobs,htmlPlatformJobs,
} from "../html"
import {
  scriptCandidateJobs,scriptOrganizationJobs,scriptPlatformJobs,
} from "../script"
import {
  personalConsoleHtml,organizationConsoleHtml,platformConsoleHtml,
} from "../../../shared/composition/html"
import {
  personalConsoleScripts,organizationConsoleScripts,platformConsoleScripts,
} from "../../../shared/composition/scripts"

describe("DA-JOB workspace composition and privacy boundary", () => {
  it("mounts the candidate, Organization and moderator panels only in their intended workspaces", () => {
    expect(personalConsoleHtml).toContain('id="job-candidate-panel"')
    expect(personalConsoleHtml).not.toContain('id="job-organization-panel"')
    expect(personalConsoleHtml).not.toContain('id="job-moderation-panel"')
    expect(organizationConsoleHtml).toContain('id="job-organization-panel"')
    expect(organizationConsoleHtml).toContain('id="job-permission-panel"')
    expect(organizationConsoleHtml).not.toContain('id="job-moderation-panel"')
    expect(platformConsoleHtml).toContain('id="job-moderation-panel"')
    expect(platformConsoleHtml).not.toContain('id="job-candidate-panel"')
  })

  it("loads matching scripts into the matching console bundles", () => {
    expect(personalConsoleScripts).toContain(scriptCandidateJobs)
    expect(personalConsoleScripts).not.toContain(scriptOrganizationJobs)
    expect(organizationConsoleScripts).toContain(scriptOrganizationJobs)
    expect(organizationConsoleScripts).not.toContain(scriptCandidateJobs)
    expect(platformConsoleScripts).toContain(scriptPlatformJobs)
    expect(platformConsoleScripts).not.toContain(scriptCandidateJobs)
  })

  it("candidate access is limited to verified preview until identity and retention gates are approved", () => {
    expect(scriptCandidateJobs).toContain("/personal/jobs")
    expect(scriptCandidateJobs).toContain("jobCandidateCurrent")
    expect(scriptCandidateJobs).not.toContain("/personal/job-profile")
    expect(scriptCandidateJobs).not.toContain("/personal/jobs/'+")
    expect(scriptCandidateJobs).not.toContain("Başvur")
    expect(htmlPersonalJobs).toContain("e-postası doğrulanmış kullanıcılar")
    expect(htmlPersonalJobs).toContain("saklama ve silme politikası")
    expect(htmlPersonalJobs).not.toContain("Aday profilim")
    expect(htmlPersonalJobs).not.toContain("Tam ilan içeriği")
  })

  it("Organization listing, candidate-read and candidate-manage permissions remain distinct", () => {
    expect(scriptOrganizationJobs).toContain("job.listings.manage")
    expect(scriptOrganizationJobs).toContain("job.applications.read")
    expect(scriptOrganizationJobs).toContain("job.applications.manage")
    expect(scriptOrganizationJobs).toContain("jobPermissionRequest")
    expect(scriptOrganizationJobs).toContain("jobApplicationsRequest")
    expect(htmlOrganizationJobs).toContain("İş İlanları Yetki Grupları")
  })

  it("moderation requires the live platform task and fences late responses", () => {
    expect(scriptPlatformJobs).toContain("/platform/jobs")
    expect(scriptPlatformJobs).toContain("jobModerationRequest")
    expect(scriptPlatformJobs).toContain("job.moderate")
    expect(htmlPlatformJobs).toContain("İş İlanları Platform Moderasyonu")
  })

  it("does not use HTML string injection for user-supplied job content", () => {
    const source=scriptCandidateJobs+scriptOrganizationJobs+scriptPlatformJobs
    expect(source).not.toContain(".innerHTML")
    expect(source).toContain("textContent")
  })
})
