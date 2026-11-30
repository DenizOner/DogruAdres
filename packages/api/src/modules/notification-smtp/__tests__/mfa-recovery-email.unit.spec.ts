import { renderMfaRecoveryCodesEmail } from "../mfa-recovery-email"

const validCodes = ["ABC12345", "DEF67890", "GHI-11223"]
const validEmail = "kullanici@firma.com"

describe("renderMfaRecoveryCodesEmail", () => {
  it("returns Turkish subject and content", () => {
    const { subject, text, html } = renderMfaRecoveryCodesEmail({
      recipientEmail: validEmail,
      recoveryCodes: validCodes,
    })
    expect(subject).toContain("Kurtarma Kodları")
    expect(text).toContain("KURTARMA KODLARINIZ")
    expect(html).toContain("lang=\"tr\"")
    expect(html).toContain("İki Adımlı Doğrulama")
  })

  it("renders each recovery code in html and text", () => {
    const { html, text } = renderMfaRecoveryCodesEmail({ recipientEmail: validEmail, recoveryCodes: validCodes })
    for (const code of validCodes) {
      expect(html).toContain(code)
      expect(text).toContain(code)
    }
  })

  it("includes the security warning block", () => {
    const { html } = renderMfaRecoveryCodesEmail({ recipientEmail: validEmail, recoveryCodes: validCodes })
    expect(html).toContain("yalnızca bir kez")
    expect(html).toContain("paylaşmayınız")
  })

  it("includes recipient email in html body", () => {
    const { html } = renderMfaRecoveryCodesEmail({ recipientEmail: validEmail, recoveryCodes: validCodes })
    expect(html).toContain("kullanici@firma.com")
  })

  it("throws on invalid recipientEmail (no @)", () => {
    expect(() =>
      renderMfaRecoveryCodesEmail({ recipientEmail: "notanemail", recoveryCodes: validCodes })
    ).toThrow("invalid")
  })

  it("throws on empty recoveryCodes array", () => {
    expect(() =>
      renderMfaRecoveryCodesEmail({ recipientEmail: validEmail, recoveryCodes: [] })
    ).toThrow("invalid")
  })

  it("throws on more than 10 codes", () => {
    const tooMany = Array.from({ length: 11 }, (_, i) => `CODE${i}999`)
    expect(() =>
      renderMfaRecoveryCodesEmail({ recipientEmail: validEmail, recoveryCodes: tooMany })
    ).toThrow("invalid")
  })

  it("throws on code with special chars (XSS attempt)", () => {
    expect(() =>
      renderMfaRecoveryCodesEmail({
        recipientEmail: validEmail,
        recoveryCodes: ['<script>alert(1)</script>'],
      })
    ).toThrow("invalid")
  })

  it("includes monospace code styling in HTML", () => {
    const { html } = renderMfaRecoveryCodesEmail({ recipientEmail: validEmail, recoveryCodes: validCodes })
    expect(html).toContain("monospace")
    expect(html).toContain("letter-spacing")
  })
})
