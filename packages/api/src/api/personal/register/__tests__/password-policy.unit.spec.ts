import { isStrongPassword } from "../password-policy"

/** DR-02 (#780, Ürün Sahibi onayı 14 Aralık 2026): parola politikası
 * 8–128 karakter (her iki sınır dahil); büyük/küçük harf, rakam ve özel
 * karakter zorunluluğu YOK. Korunanlar: genişletilmiş zayıf liste
 * (Türkçe folding), `sifre`/`password`/`dogruadres` içerenlerin reddi ve
 * uzun tekrar dizisi engeli. Önceki KM-10 kompozisyon şartı bu kararla
 * dar kapsamda supersede edilir (8–128 sınırları korunur). */
describe("isStrongPassword (DR-02 #780)", () => {
  it("accepts single-class passwords within 8-128 that are not weak", () => {
    expect(isStrongPassword("alllowercasepassphrase")).toBe(true)
    expect(isStrongPassword("ALLUPPERCASEPHRASE")).toBe(true)
    expect(isStrongPassword("1234correcthorsebatterystaple")).toBe(true)
    expect(isStrongPassword("nouppernocolor12345")).toBe(true)
    expect(isStrongPassword("Güçlü9!Parola")).toBe(true)
    expect(isStrongPassword("Str0ng#Passw0rdX")).toBe(true)
  })

  it("enforces length bounds inclusively (8 and 128 allowed)", () => {
    expect(isStrongPassword("Aa1!bcd")).toBe(false) // 7 chars
    expect(isStrongPassword("Aa1!bcde")).toBe(true) // exactly 8
    expect(isStrongPassword("Aa1!" + "x".repeat(125))).toBe(false) // 129 chars
    expect(isStrongPassword("Aa1!" + "x".repeat(124))).toBe(false) // 128 chars but a 124-long repetition run
    expect(isStrongPassword("Abcdefghij1!".repeat(10) + "Abcdefgh")).toBe(true) // exactly 128, no runs
  })

  it("rejects the expanded weak list under Turkish folding", () => {
    for (const weak of ["password1", "PASSWORD12", "Sifre123", "ŞİFRE1234", "Dogruadres1", "1234567890", "qwertyui", "admin123", "letmein1", "welcome1"]) {
      expect(isStrongPassword(weak)).toBe(false)
    }
    expect(isStrongPassword("dogruadres")).toBe(false)
    expect(isStrongPassword("mypasspassword1")).toBe(false)
    expect(isStrongPassword("sifreDegil123!")).toBe(false)
  })

  it("rejects trivial repetition runs regardless of composition", () => {
    expect(isStrongPassword("aaaaaaaa")).toBe(false)
    expect(isStrongPassword("Aaaa1111!!!!aaaa")).toBe(false)
    expect(isStrongPassword("Abcdef1!Abcdef1!")).toBe(true)
    expect(isStrongPassword("correcthorsebatterystaple")).toBe(true)
  })

  it("never trims or transforms the input before judging", () => {
    // Spaces are significant password characters (no silent trimming):
    // a space-padded string is a different, longer password and is
    // judged on its raw folded form only.
    expect(isStrongPassword(" 12345678 ")).toBe(true)
    expect(isStrongPassword("12345678")).toBe(false)
  })
})
