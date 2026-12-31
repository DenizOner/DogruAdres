import { describe, expect, it } from '../../../../../../../../quality/testing/bun-test.mjs'
import { evaluatePasswordStrength } from "../password-strength"

// Canonical policy (DA-FOUNDATION-COMPLETE-02 §2.1; supersedes DR-02):
// 8–128 code points + uppercase + lowercase + digit + special
// (whitespace never counts) + not-common protections — identical
// verdicts to the backend `evaluatePasswordPolicy`.
describe("register password strength (canonical policy)", () => {
  it("requires length 8-128 inclusive", () => {
    expect(evaluatePasswordStrength("Aa1!bcd").valid).toBe(false) // 7
    expect(evaluatePasswordStrength("Aa1!bcde").valid).toBe(true) // 8
    const max128 = "Kamyon9!OtoYolculuk".repeat(7).slice(0, 120) + "Kamyon9!"
    expect(max128.length).toBe(128)
    expect(evaluatePasswordStrength(max128).valid).toBe(true) // 128
    expect(evaluatePasswordStrength(max128 + "a").valid).toBe(false) // 129
  })

  it("requires each character class independently", () => {
    expect(evaluatePasswordStrength("abcdefg1!").valid).toBe(false) // no uppercase
    expect(evaluatePasswordStrength("ABCDEFG1!").valid).toBe(false) // no lowercase
    expect(evaluatePasswordStrength("Abcdefgh!").valid).toBe(false) // no digit
    expect(evaluatePasswordStrength("Abcdefg1").valid).toBe(false) // no special
    expect(evaluatePasswordStrength("correcthorsebatterystaple").valid).toBe(false)
    expect(evaluatePasswordStrength("Kamyon9!Oto").valid).toBe(true)
  })

  it("never counts whitespace as special", () => {
    expect(evaluatePasswordStrength("Abcdefg1 ").hasSpecial).toBe(false)
    expect(evaluatePasswordStrength("Abcdefg1 ").valid).toBe(false)
  })

  it("rejects weak/blocklisted passwords even with mixed classes", () => {
    for (const bad of ["Sifre123!", "Şifre123!", "Password123!", "Dogruadres1!", "Aaaaaaaa1!"]) {
      const res = evaluatePasswordStrength(bad)
      expect(res.valid).toBe(false)
    }
    expect(evaluatePasswordStrength("12345678").valid).toBe(false)
  })

  it("classifies Turkish letters as upper/lower case", () => {
    const res = evaluatePasswordStrength("ŞĞÜA9!şğüa")
    expect(res.hasUpper).toBe(true)
    expect(res.hasLower).toBe(true)
    expect(res.valid).toBe(true)
  })
})
