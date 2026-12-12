import { isStrongPassword } from "../password-policy"

/** KM-10 (#780): ONE DoğruAdres password policy, shared by registration
 * today and referenced by the password-change/reset contract. Composition
 * (upper+lower+digit+special, Turkish-aware), 8-128 length, expanded weak
 * list with Turkish folding, and repetition-run rejection. The policy is
 * never weakened: every previously-rejected weak password stays rejected. */
describe("isStrongPassword (KM-10 #780)", () => {
  it("accepts a compliant password", () => {
    expect(isStrongPassword("Güçlü9!Parola")).toBe(true)
    expect(isStrongPassword("Str0ng#Passw0rdX")).toBe(true)
  })

  it("rejects each missing character class", () => {
    expect(isStrongPassword("alllower1!")).toBe(false)
    expect(isStrongPassword("ALLUPPER1!")).toBe(false)
    expect(isStrongPassword("NoDigits!Abc")).toBe(false)
    expect(isStrongPassword("NoSpecial1Abc")).toBe(false)
  })

  it("rejects length violations", () => {
    expect(isStrongPassword("Aa1!bcd")).toBe(false) // 7 chars
    expect(isStrongPassword("Aa1!" + "x".repeat(125))).toBe(false) // 129 chars
    expect(isStrongPassword("Aa1!" + "x".repeat(124))).toBe(false) // 128 chars but a 124-long repetition run
  })

  it("rejects the expanded weak list under Turkish folding", () => {
    for (const weak of ["password1", "PASSWORD12", "Sifre123", "ŞİFRE1234", "Dogruadres1", "1234567890", "qwertyui", "admin123", "letmein1", "welcome1"]) {
      expect(isStrongPassword(weak)).toBe(false)
    }
    expect(isStrongPassword("dogruadres")).toBe(false)
    expect(isStrongPassword("mypasspassword1")).toBe(false)
    expect(isStrongPassword("sifreDegil123!")).toBe(false)
  })

  it("rejects trivial repetition runs that satisfy composition only vacuously", () => {
    expect(isStrongPassword("aaaaaaaa")).toBe(false)
    expect(isStrongPassword("Aaaa1111!!!!aaaa")).toBe(false)
    expect(isStrongPassword("Abcdef1!Abcdef1!")).toBe(true)
  })

  it("keeps Turkish letters in both cases valid composition members", () => {
    expect(isStrongPassword("ÖçŞğ9!Aa")).toBe(true)
    expect(isStrongPassword("IıİiĞ5%Zz")).toBe(true)
  })
})
