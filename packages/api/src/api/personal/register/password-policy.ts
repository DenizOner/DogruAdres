const COMMON_WEAK_PASSWORDS = new Set([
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

export function isStrongPassword(password: string): boolean {
  if (typeof password !== "string" || password.length < 8 || password.length > 128) {
    return false
  }
  const normalized = foldTurkish(password)
  if (COMMON_WEAK_PASSWORDS.has(normalized) || normalized.includes("sifre") || normalized.includes("password")) {
    return false
  }
  const hasLower = /[a-zçğıöşü]/.test(password)
  const hasUpper = /[A-ZÇĞİÖŞÜ]/.test(password)
  const hasDigit = /[0-9]/.test(password)
  const hasSpecial = /[^A-Za-z0-9çğıöşüÇĞİÖŞÜ\s]/.test(password)
  return hasLower && hasUpper && hasDigit && hasSpecial
}
