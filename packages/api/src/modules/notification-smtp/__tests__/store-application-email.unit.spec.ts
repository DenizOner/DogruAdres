import { renderStoreApplicationDecisionEmail } from "../store-application-email"

const baseApproved = {
  organizationName: "Test Firma A.Ş.",
  recipientEmail: "sahip@firma.com",
  approved: true,
  storeDashboardUrl: "https://admin.dogruadres.net/stores/abc123",
}

const baseRejected = {
  organizationName: "Test Firma A.Ş.",
  recipientEmail: "sahip@firma.com",
  approved: false,
  rejectionReason: "Vergi levhası eksik veya okunamıyor.",
}

describe("renderStoreApplicationDecisionEmail — approval", () => {
  it("contains approval subject and green badge", () => {
    const { subject, html } = renderStoreApplicationDecisionEmail(baseApproved)
    expect(subject).toContain("Onaylandı")
    expect(html).toContain("#dcfce7") // green badge
    expect(html).toContain("Onaylandı")
  })

  it("includes dashboard button when storeDashboardUrl provided", () => {
    const { html } = renderStoreApplicationDecisionEmail(baseApproved)
    expect(html).toContain("Mağaza Paneline Git")
    expect(html).toContain("admin.dogruadres.net")
  })

  it("text contains org name and confirmation", () => {
    const { text } = renderStoreApplicationDecisionEmail(baseApproved)
    expect(text).toContain("Test Firma A.Ş.")
    expect(text).toContain("ONAYLANDI")
  })

  it("throws on invalid storeDashboardUrl (non-https)", () => {
    expect(() =>
      renderStoreApplicationDecisionEmail({ ...baseApproved, storeDashboardUrl: "http://evil.com" })
    ).toThrow("invalid")
  })
})

describe("renderStoreApplicationDecisionEmail — rejection", () => {
  it("contains rejection subject and red badge", () => {
    const { subject, html } = renderStoreApplicationDecisionEmail(baseRejected)
    expect(subject).toContain("Değerlendirme Sonucu")
    expect(html).toContain("#fee2e2") // red badge
    expect(html).toContain("Reddedildi")
  })

  it("includes rejection reason in HTML when provided", () => {
    const { html } = renderStoreApplicationDecisionEmail(baseRejected)
    expect(html).toContain("Vergi levhası eksik veya okunamıyor.")
  })

  it("omits rejection reason block when not provided", () => {
    const { html } = renderStoreApplicationDecisionEmail({ ...baseRejected, rejectionReason: undefined })
    expect(html).not.toContain("Değerlendirme Notu:")
  })

  it("escapes XSS in organizationName", () => {
    const { html } = renderStoreApplicationDecisionEmail({
      ...baseRejected,
      organizationName: '<img src=x onerror="alert(1)">',
    })
    expect(html).not.toContain("<img")
    expect(html).toContain("&lt;img")
  })

  it("escapes XSS in rejectionReason", () => {
    const { html } = renderStoreApplicationDecisionEmail({
      ...baseRejected,
      rejectionReason: '<script>alert("xss")</script>',
    })
    expect(html).not.toContain("<script>")
    expect(html).toContain("&lt;script&gt;")
  })

  it("includes next-steps guidance", () => {
    const { html } = renderStoreApplicationDecisionEmail(baseRejected)
    expect(html).toContain("Ne yapabilirsiniz?")
  })

  it("throws on empty organizationName", () => {
    expect(() =>
      renderStoreApplicationDecisionEmail({ ...baseRejected, organizationName: "" })
    ).toThrow("invalid")
  })
})
