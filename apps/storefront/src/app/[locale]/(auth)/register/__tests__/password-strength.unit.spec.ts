import { describe, expect, it } from "bun:test"
import { evaluatePasswordStrength } from "../password-strength"

describe("register password strength & sifre/şifre blocklist", () => {
  it("rejects sifre, şifre and their derivatives even with mixed case/digits/symbols", () => {
    for (const bad of ["Sifre123!", "Şifre123!", "sifre2026!", "BenimŞifrem1!", "Password123!"]) {
      const res = evaluatePasswordStrength(bad)
      expect(res.notCommon).toBe(false)
      expect(res.valid).toBe(false)
    }
  })

  it("accepts strong 8+ char passwords without common weak words", () => {
    const res = evaluatePasswordStrength("Kamyon9!Oto")
    expect(res.valid).toBe(true)
    expect(res.score).toBe(4)
  })

  it("DR-02: single-class passphrase within 8-128 is valid, weak/repetitive is not", () => {
    expect(evaluatePasswordStrength("correcthorsebatterystaple").valid).toBe(true)
    expect(evaluatePasswordStrength("alllowercasepassphrase").valid).toBe(true)
    expect(evaluatePasswordStrength("12345678").valid).toBe(false)
    expect(evaluatePasswordStrength("aaaaaaaa").valid).toBe(false)
    expect(evaluatePasswordStrength("dogruadres2026").valid).toBe(false)
    expect(evaluatePasswordStrength("short").valid).toBe(false)
    expect(evaluatePasswordStrength("Abcdefghij1!".repeat(10) + "Abcdefgh").valid).toBe(true) // exactly 128
    expect(evaluatePasswordStrength("Abcdefghij1!".repeat(10) + "Abcdefghi").valid).toBe(false) // 129
  })
})
