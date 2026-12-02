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
  "password",
  "password1",
  "qwerty12",
  "qwerty123",
  "abcdefgh",
  "11111111",
  "00000000",
  "dogruadres",
  "sifre",
  "sifre123",
  "sifre1234",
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
  const minLength = password.length >= 8 && password.length <= 128
  const hasLower = /[a-zçğıöşü]/.test(password)
  const hasUpper = /[A-ZÇĞİÖŞÜ]/.test(password)
  const hasDigit = /[0-9]/.test(password)
  const hasSpecial = /[^A-Za-z0-9çğıöşüÇĞİÖŞÜ\s]/.test(password)
  const folded = foldTurkish(password)
  const notCommon =
    password.length === 0 ||
    (!COMMON_WEAK.has(folded) && !folded.includes("sifre") && !folded.includes("password"))

  const checks = [minLength, hasLower, hasUpper, hasDigit, hasSpecial]
  const passed = checks.filter(Boolean).length
  const valid = passed === 5 && notCommon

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
