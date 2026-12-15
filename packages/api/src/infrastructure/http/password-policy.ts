/**
 * Canonical DoğruAdres password policy — single source of truth for every
 * password-setting path (registration, password change, password reset).
 *
 * Binding Product Owner decision (DA-FOUNDATION-COMPLETE-02 §2.1, recorded
 * in canonical Discussion #562 as a superseding comment on top of DR-02):
 *  - length 8–128 characters (inclusive)
 *  - at least one uppercase letter
 *  - at least one lowercase letter
 *  - at least one digit
 *  - at least one special character (whitespace never counts)
 *
 * This supersedes the earlier DR-02 "no composition requirement" contract
 * (#819). The historical DR-02 record is retained; this decision replaces
 * its validity rule only. The weak-list / Turkish-folding / repetition-run
 * protections from DR-02 are kept as additional rejects.
 *
 * The policy applies ONLY when a new password is being set/changed. Login
 * paths must never call this function: existing users keep signing in with
 * passwords set under earlier rules.
 *
 * The raw value is judged as-is: no trimming, no case folding of the
 * candidate itself, no truncation. Length counts Unicode code points so
 * frontend and backend agree on astral characters; character classes use
 * Unicode properties (a Turkish "Ş" is uppercase, "ş" is lowercase).
 */

export const PASSWORD_MIN_LENGTH = 8
export const PASSWORD_MAX_LENGTH = 128

const COMMON_WEAK_PASSWORDS = new Set([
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

export interface PasswordPolicyEvaluation {
  /** 8–128 code points, inclusive. */
  lengthOk: boolean
  hasUppercase: boolean
  hasLowercase: boolean
  hasDigit: boolean
  /** A non-letter, non-digit, non-whitespace code point. */
  hasSpecial: boolean
  /** Not in the weak list, no weak substring, no repetition run. */
  notCommon: boolean
  valid: boolean
}

export function evaluatePasswordPolicy(password: string): PasswordPolicyEvaluation {
  // Identical algorithm to the storefront mirror (no ES2018 regex flags,
  // ASCII digit class) so frontend and backend verdicts always agree:
  // uppercase ⇔ lowercase form differs; lowercase ⇔ uppercase form
  // differs; special ⇔ neither a cased letter nor a caseless letter
  // block member, digit or whitespace.
  const codePoints = typeof password === "string" ? [...password] : []
  const lengthOk = codePoints.length >= PASSWORD_MIN_LENGTH && codePoints.length <= PASSWORD_MAX_LENGTH
  let hasUppercase = false
  let hasLowercase = false
  let hasDigit = false
  let hasSpecial = false
  if (typeof password === "string") {
    for (const ch of password) {
      if (ch >= "0" && ch <= "9") { hasDigit = true; continue }
      if (/\s/.test(ch)) continue
      const lower = ch.toLowerCase()
      const upper = ch.toUpperCase()
      if (ch !== lower) hasUppercase = true
      else if (ch !== upper) hasLowercase = true
      const isCasedLetter = ch !== lower || ch !== upper
      const isCaselessLetter =
        /[\u3040-\u30FF\u3400-\u4DBF\u4E00-\u9FFF\uAC00-\uD7AF\u1100-\u11FF\u0400-\u04FF\u0590-\u05FF\u05F3-\u05FF\u0600-\u06FF\u0900-\u097F\u0E01-\u0E7F\u0370-\u03FF\u10A0-\u10FF\u1E00-\u1EFF\u2018-\u2019]/.test(ch)
      if (!isCasedLetter && !isCaselessLetter) hasSpecial = true
    }
  }
  const folded = typeof password === "string" ? foldTurkish(password) : ""
  const notCommon =
    typeof password === "string" &&
    password.length > 0 &&
    !COMMON_WEAK_PASSWORDS.has(folded) &&
    ![...COMMON_WEAK_PASSWORDS].some((weak) => weak.length >= 8 && folded.startsWith(weak)) &&
    !folded.includes("sifre") &&
    !folded.includes("password") &&
    !folded.includes("dogruadres") &&
    !/^([\s\S])\1+$/.test(password) &&
    !/([\s\S])\1{3,}/.test(password)
  return {
    lengthOk,
    hasUppercase,
    hasLowercase,
    hasDigit,
    hasSpecial,
    notCommon,
    valid: lengthOk && hasUppercase && hasLowercase && hasDigit && hasSpecial && notCommon,
  }
}

export function isStrongPassword(password: string): boolean {
  return evaluatePasswordPolicy(password).valid
}
