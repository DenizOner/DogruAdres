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
  // Canonical policy: length counts Unicode code points. Character
  // classes are computed without ES2018 regex flags (storefront tsconfig
  // targets ES2017) using the SAME algorithm as the backend mirror:
  // a code point is an uppercase letter when its lowercase form differs,
  // lowercase when its uppercase form differs, a digit when it is ASCII
  // 0-9, whitespace when /\s/ matches, and special when it is a
  // letter-case-bearing code point's complement — i.e. not a letter at
  // all. Caseless letters (no case mapping) are treated as letters via
  // the non-ASCII letter blocks below, never as special characters.
  const codePointLength = [...password].length
  const minLength = codePointLength >= 8 && codePointLength <= 128
  let hasLower = false
  let hasUpper = false
  let hasDigit = false
  let hasSpecial = false
  for (const ch of password) {
    if (ch >= "0" && ch <= "9") { hasDigit = true; continue }
    if (/\s/.test(ch)) continue
    const lower = ch.toLowerCase()
    const upper = ch.toUpperCase()
    if (ch !== lower) hasUpper = true
    else if (ch !== upper) hasLower = true
    // Letters: any case-mapping change, or a caseless letter in the
    // major non-Latin letter blocks. Everything else is special.
    const isCasedLetter = ch !== lower || ch !== upper
    const isCaselessLetter =
      /[\u3040-\u30FF\u3400-\u4DBF\u4E00-\u9FFF\uAC00-\uD7AF\u1100-\u11FF\u0400-\u04FF\u0590-\u05FF\u05F3-\u05FF\u0600-\u06FF\u0900-\u097F\u0E01-\u0E7F\u0370-\u03FF\u10A0-\u10FF\u1E00-\u1EFF]/.test(ch)
    if (!isCasedLetter && !isCaselessLetter) hasSpecial = true
  }
  const folded = foldTurkish(password)
  const hasRepetitionRun = /([\s\S])\1{3,}/.test(password)
  const notCommon =
    password.length === 0 ||
    (!COMMON_WEAK.has(folded) &&
      ![...COMMON_WEAK].some((weak) => weak.length >= 8 && folded.startsWith(weak)) &&
      !folded.includes("sifre") &&
      !folded.includes("password") &&
      !folded.includes("dogruadres") &&
      !hasRepetitionRun &&
      !/^([\s\S])\1+$/.test(password))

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
