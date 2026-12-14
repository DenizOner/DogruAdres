export interface PasswordEvaluation {
  minLength: boolean
  hasLower: boolean
  hasUpper: boolean
  hasDigit: boolean
  hasSpecial: boolean
  notCommon: boolean
  score: 0 | 1 | 2 | 3 | 4
  label: string
  valid: boolean
}

const COMMON_WEAK = new Set([
  "12345678",
  "123456789",
  "1234567890",
  "12345678901",
  "123456789012",
  "password",
  "password1",
  "password12",
  "qwerty12",
  "qwerty123",
  "qwertyui",
  "abcdefgh",
  "abcdefg1",
  "11111111",
  "111111111",
  "00000000",
  "dogruadres",
  "dogruadres1",
  "sifre",
  "sifre123",
  "sifre1234",
  "sifre12345",
  "ilove123",
  "admin123",
  "letmein1",
  "welcome1",
  "monkey12",
])

function foldTurkish(value: string): string {
  return value
    .toLocaleLowerCase("tr-TR")
    .replace(/ş/g, "s")
    .replace(/ı/g, "i")
    .replace(/ğ/g, "g")
    .replace(/ü/g, "u")
    .replace(/ö/g, "o")
    .replace(/ç/g, "c")
}

export function evaluatePasswordStrength(password: string): PasswordEvaluation {
  // DR-02 (#780): 8–128 length (inclusive); no character-class mandate.
  // Composition flags stay as advisory strength signals only; `valid`
  // gates on length + not-common (weak list, proje adı, tekrar dizisi).
  const minLength = password.length >= 8 && password.length <= 128
  const hasLower = /[a-zçğıöşü]/.test(password)
  const hasUpper = /[A-ZÇĞİÖŞÜ]/.test(password)
  const hasDigit = /[0-9]/.test(password)
  const hasSpecial = /[^A-Za-z0-9çğıöşüÇĞİÖŞÜ\s]/.test(password)
  const folded = foldTurkish(password)
  const hasRepetitionRun = /(.)\1{3,}/.test(password)
  const notCommon =
    password.length === 0 ||
    (!COMMON_WEAK.has(folded) &&
      !folded.includes("sifre") &&
      !folded.includes("password") &&
      !folded.includes("dogruadres") &&
      !hasRepetitionRun)

  const checks = [minLength, hasLower, hasUpper, hasDigit, hasSpecial]
  const passed = checks.filter(Boolean).length
  const valid = minLength && notCommon

  let score: 0 | 1 | 2 | 3 | 4 = 0
  let label = "Parola girin"
  if (password.length > 0) {
    if (!notCommon || passed <= 2) {
      score = 1
      label = "Zayıf"
    } else if (passed === 3) {
      score = 2
      label = "Orta"
    } else if (passed === 4) {
      score = 3
      label = "İyi"
    } else {
      score = 4
      label = password.length >= 12 ? "Çok Güçlü" : "Güçlü"
    }
    // DR-02: a policy-valid passphrase (length + not-common) is never
    // below "Orta" even when it uses a single character class.
    if (valid && score < 2) {
      score = 2
      label = "Orta"
    }
  }

  return {
    minLength,
    hasLower,
    hasUpper,
    hasDigit,
    hasSpecial,
    notCommon,
    score,
    label,
    valid,
  }
}
