import { renderCustomerPasswordResetEmail } from "../password-reset-email"

// Valid JWT-like token
const validToken = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c"

describe("renderCustomerPasswordResetEmail", () => {
  beforeEach(() => {
    process.env.STOREFRONT_URL = "https://www.dogruadres.net"
  })
  afterEach(() => {
    delete process.env.STOREFRONT_URL
  })

  it("returns Turkish subject", () => {
    const { subject } = renderCustomerPasswordResetEmail({ token: validToken })
    expect(subject).toContain("Parola Sıfırlama")
  })

  it("contains branded HTML with #0e66c2", () => {
    const { html } = renderCustomerPasswordResetEmail({ token: validToken })
    expect(html).toContain("#0e66c2")
    expect(html).toContain("lang=\"tr\"")
    expect(html).toContain("DoğruAdres")
  })

  it("contains 'Yeni Parolam Belirle' button", () => {
    const { html } = renderCustomerPasswordResetEmail({ token: validToken })
    expect(html).toContain("Yeni Parolam Belirle")
  })

  it("contains the reset URL with token in both text and html", () => {
    const { text, html } = renderCustomerPasswordResetEmail({ token: validToken })
    expect(text).toContain("reset-password")
    expect(text).toContain(validToken)
    expect(html).toContain("reset-password")
    expect(html).toContain(validToken)
  })

  it("includes 15 dakika security note", () => {
    const { html, text } = renderCustomerPasswordResetEmail({ token: validToken })
    expect(html).toContain("15 dakika")
    expect(text).toContain("15 dakika")
  })

  it("includes fallback link box in HTML", () => {
    const { html } = renderCustomerPasswordResetEmail({ token: validToken })
    expect(html).toContain("Buton çalışmıyorsa")
  })

  it("throws on token that is too short", () => {
    expect(() => renderCustomerPasswordResetEmail({ token: "short" })).toThrow("invalid")
  })

  it("throws on token with invalid chars", () => {
    expect(() => renderCustomerPasswordResetEmail({ token: "valid-token-but<script>xss</script>xxx" })).toThrow("invalid")
  })

  it("throws on non-string token", () => {
    expect(() => renderCustomerPasswordResetEmail({ token: 12345 })).toThrow("invalid")
  })
})
