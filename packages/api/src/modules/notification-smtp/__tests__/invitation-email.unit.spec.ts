import { renderInvitationEmail } from "../invitation-email"

const BASE_URL = "https://app.dogruadres.net"
const validUrl = `${BASE_URL}/invite?token=abc123`
const validEmail = "test@example.com"

describe("renderInvitationEmail", () => {
  it("returns subject, text and html with Turkish content", () => {
    const { subject, text, html } = renderInvitationEmail({ inviteUrl: validUrl, recipientEmail: validEmail })
    expect(subject).toContain("Davet")
    expect(text).toContain("DoğruAdres")
    expect(text).toContain(validUrl)
    expect(html).toContain("lang=\"tr\"")
    expect(html).toContain("Daveti Onayla ve Katıl")
  })

  it("includes recipient email in HTML body", () => {
    const { html } = renderInvitationEmail({ inviteUrl: validUrl, recipientEmail: "kullanici@firma.com" })
    expect(html).toContain("kullanici@firma.com")
  })

  it("includes organization name when provided", () => {
    const { html, text } = renderInvitationEmail({
      inviteUrl: validUrl,
      recipientEmail: validEmail,
      organizationName: "Örnek A.Ş.",
    })
    expect(html).toContain("Örnek A.Ş.")
    expect(text).toContain("Örnek A.Ş.")
  })

  it("escapes XSS in recipient email", () => {
    const { html } = renderInvitationEmail({
      inviteUrl: validUrl,
      recipientEmail: 'x@y.com"><script>alert(1)</script>',
    })
    expect(html).not.toContain("<script>")
    expect(html).toContain("&lt;script&gt;")
  })

  it("throws on non-https inviteUrl", () => {
    expect(() =>
      renderInvitationEmail({ inviteUrl: "http://evil.com", recipientEmail: validEmail })
    ).toThrow("invalid")
  })

  it("throws on missing @ in recipientEmail", () => {
    expect(() =>
      renderInvitationEmail({ inviteUrl: validUrl, recipientEmail: "noemail" })
    ).toThrow("invalid")
  })

  it("includes the security note about 7-day validity", () => {
    const { html, text } = renderInvitationEmail({ inviteUrl: validUrl, recipientEmail: validEmail })
    expect(html).toContain("7 gün")
    expect(text).toContain("7 gün")
  })

  it("includes fallback link box in HTML", () => {
    const { html } = renderInvitationEmail({ inviteUrl: validUrl, recipientEmail: validEmail })
    expect(html).toContain("Buton çalışmıyorsa")
  })
})
