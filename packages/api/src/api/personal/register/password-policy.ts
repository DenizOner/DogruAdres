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

export function isStrongPassword(password: string): boolean {
  if (typeof password !== "string" || password.length < 8 || password.length > 128) {
    return false
  }
  const normalized = foldTurkish(password)
  if (COMMON_WEAK_PASSWORDS.has(normalized) || normalized.includes("sifre") || normalized.includes("password") || normalized.includes("dogruadres")) {
    return false
  }
  // KM-10 (#780): reject trivially patterned passwords whose folded form
  // is a single repeated character class run (e.g. "aaaaAAAA1111!!!!"
  // still fails the composition-vs-entropy spirit via repetition runs).
  if (/^(.)\1+$/.test(password)) return false
  if (/(.)\1{3,}/.test(password)) return false
  const hasLower = /[a-zçğıöşü]/.test(password)
  const hasUpper = /[A-ZÇĞİÖŞÜ]/.test(password)
  const hasDigit = /[0-9]/.test(password)
  const hasSpecial = /[^A-Za-z0-9çğıöşüÇĞİÖŞÜ\s]/.test(password)
  return hasLower && hasUpper && hasDigit && hasSpecial
}
