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

// Canonical password policy (DA-FOUNDATION-COMPLETE-02 §2.1; supersedes
// DR-02): 8–128 code points, at least one uppercase, one lowercase, one
// digit and one special character (whitespace never counts), plus the
// not-common protections (expanded weak list under Turkish folding,
// proje-adı/şifre/password substrings, repetition runs) shared with the
// backend `evaluatePasswordPolicy`. The backend is authoritative; this
// mirror must produce the same verdict for every input. Raw value is
// judged as-is: never trimmed, transformed or truncated here.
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
  "qwertyui1",
  "11551155",
  "11223344",
  "12121212",
  "abababab",
  "abcabcab",
  "qazwsxed",
  "zxcvbnm1",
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
  // Canonical policy: length counts Unicode code points; classes use
  // Unicode properties so Turkish letters classify correctly on both
  // sides. `valid` requires every class plus the not-common protections.
  const minLength = [...password].length >= 8 && [...password].length <= 128
  const hasLower = /\p{Ll}/u.test(password)
  const hasUpper = /\p{Lu}/u.test(password)
  const hasDigit = /\p{Nd}/u.test(password)
  const hasSpecial = /[^\p{L}\p{N}\s]/u.test(password)
  const folded = foldTurkish(password)
  const hasRepetitionRun = /(.)\1{3,}/s.test(password)
  const notCommon =
    password.length === 0 ||
    (!COMMON_WEAK.has(folded) &&
      ![...COMMON_WEAK].some((weak) => weak.length >= 8 && folded.startsWith(weak)) &&
      !folded.includes("sifre") &&
      !folded.includes("password") &&
      !folded.includes("dogruadres") &&
      !hasRepetitionRun &&
      !/^(.)\1+$/s.test(password))

  const checks = [minLength, hasLower, hasUpper, hasDigit, hasSpecial]
  const passed = checks.filter(Boolean).length
  const valid = minLength && hasLower && hasUpper && hasDigit && hasSpecial && notCommon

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
    // The canonical policy requires every class; a valid password always
    // scores at least "İyi" (4 of 5 checks minimum is impossible here, so
    // `valid` implies passed === 5 and score 4 above).
    if (valid && score < 3) {
      score = 3
      label = "İyi"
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
