import { evaluatePasswordPolicy, isStrongPassword } from "../../../../infrastructure/http/password-policy"

/** Canonical password policy (DA-FOUNDATION-COMPLETE-02 §2.1; supersedes
 *  DR-02 #819 "no composition" contract): 8–128 code points inclusive,
 *  at least one uppercase, one lowercase, one digit and one special
 *  character (whitespace never counts), plus the retained weak-list /
 *  Turkish-folding / repetition-run protections. */
describe("canonical password policy (DA-FOUNDATION-COMPLETE-02 §2.1)", () => {
  it("accepts passwords satisfying length + all four classes", () => {
    expect(isStrongPassword("Aa1!bcde")).toBe(true) // exactly 8
    expect(isStrongPassword("Kamyon9!Oto")).toBe(true)
    expect(isStrongPassword("Güçlü9!Parola")).toBe(true)
    expect(isStrongPassword("ŞifreDeğil9!x")).toBe(false) // folded contains "sifre"
  })

  it("enforces length bounds 8 and 128 inclusively", () => {
    expect(isStrongPassword("Aa1!bcd")).toBe(false) // 7 chars
    const max128 = "Kamyon9!OtoYolculuk".repeat(7).slice(0, 120) + "Kamyon9!"
    expect(max128.length).toBe(128)
    expect(isStrongPassword(max128)).toBe(true)
    expect(isStrongPassword(max128 + "a")).toBe(false) // 129
    // Astral characters count as ONE code point (frontend/backend parity):
    // 128 code points incl. emoji accepted even though UTF-16 length > 128.
    const astralHead = "Araba9!🚗" // 8 code points, 9 UTF-16 units
    const astral128 = astralHead + "Kamyon9!OtoYolculuk".repeat(8).slice(0, 128 - [...astralHead].length)
    expect([...astral128].length).toBe(128)
    expect(astral128.length).toBeGreaterThan(128)
    expect(isStrongPassword(astral128)).toBe(true)
    expect(isStrongPassword(astral128 + "a")).toBe(false) // 129 code points
  })

  it("requires each character class independently", () => {
    expect(isStrongPassword("aaaaaaa1!")).toBe(false) // no uppercase
    expect(isStrongPassword("AAAAAAA1!")).toBe(false) // no lowercase
    expect(isStrongPassword("Abcdefgh!")).toBe(false) // no digit
    expect(isStrongPassword("Abcdefg1")).toBe(false) // no special
    expect(isStrongPassword("alllowercasepassphrase")).toBe(false)
    expect(isStrongPassword("ALLUPPERCASEPHRASE")).toBe(false)
    expect(isStrongPassword("1234correcthorsebatterystaple")).toBe(false)
  })

  it("never counts whitespace as the special character", () => {
    expect(isStrongPassword("Abcdefg1 ")).toBe(false) // trailing space only
    expect(isStrongPassword("Abc def1")).toBe(false) // inner space only
    expect(evaluatePasswordPolicy("Abc def1").hasSpecial).toBe(false)
  })

  it("classifies Turkish and Unicode letters correctly", () => {
    const turkish = evaluatePasswordPolicy("ŞĞÜA9!şğüa")
    expect(turkish.hasUppercase).toBe(true) // ŞĞÜA
    expect(turkish.hasLowercase).toBe(true) // şğüa
    expect(turkish.valid).toBe(true)
    expect(isStrongPassword("Äbcdefg1!")).toBe(true) // Ä uppercase (Unicode Lu)
  })

  it("rejects the expanded weak list under Turkish folding", () => {
    for (const weak of ["Password1!", "Sifre123!", "ŞİFRE1234!", "Dogruadres1!", "Password12!", "Qwertyui1!"]) {
      expect(isStrongPassword(weak)).toBe(false)
    }
    expect(isStrongPassword("mypasspassword1A!")).toBe(false)
  })

  it("rejects trivial repetition runs", () => {
    expect(isStrongPassword("Aaaaaaaa1!")).toBe(false)
    expect(isStrongPassword("Abcd1111!xyz9")).toBe(false)
    expect(isStrongPassword("Abcdef1!Abcdef1!")).toBe(true)
  })

  it("never trims or transforms the input before judging", () => {
    // Spaces are significant password characters (no silent trimming):
    // a space-padded weak password is a different password, judged raw.
    expect(isStrongPassword(" 12345678 ")).toBe(false) // no upper/lower anyway
    expect(evaluatePasswordPolicy(" Password1! ").lengthOk).toBe(true)
    expect(isStrongPassword(" Password1! ")).toBe(false) // folded substring still caught
  })

  it("never counts caseless-script letters as special characters", () => {
    // Thai letter has no case mapping; it is a letter, not a symbol.
    expect(evaluatePasswordPolicy("Abcdefg1ก").hasSpecial).toBe(false)
    expect(isStrongPassword("Abcdefg1ก")).toBe(false)
    expect(isStrongPassword("Abcdefg9!x")).toBe(true)
  })

  it("reports each missing class separately for safe user messaging", () => {
    const noUpper = evaluatePasswordPolicy("abcdefg1!")
    expect(noUpper).toMatchObject({ hasUppercase: false, hasLowercase: true, hasDigit: true, hasSpecial: true, valid: false })
    const noSpecial = evaluatePasswordPolicy("Abcdefg1")
    expect(noSpecial).toMatchObject({ hasSpecial: false, valid: false })
  })
})
