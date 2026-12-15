import { z } from "zod"

// Canonical password policy (DA-FOUNDATION-COMPLETE-02 §2.1; supersedes
// DR-02): 8–128 code points, at least one uppercase, one lowercase, one
// digit and one special character (whitespace never counts) — the same
// contract the backend enforces in `evaluatePasswordPolicy` and the
// project-layer native-reset gate applies before any native update.
// The raw value is judged as-is: never trimmed or transformed.
// Classes use the shared flag-free case-mapping algorithm (storefront
// tsconfig targets ES2017, so no ES2018 regex flags).
function passwordClasses(value: string) {
  let hasLower = false;
  let hasUpper = false;
  let hasDigit = false;
  let hasSpecial = false;
  for (const ch of value) {
    if (ch >= "0" && ch <= "9") { hasDigit = true; continue; }
    if (/\s/.test(ch)) continue;
    const lower = ch.toLowerCase();
    const upper = ch.toUpperCase();
    if (ch !== lower) hasUpper = true;
    else if (ch !== upper) hasLower = true;
    const isCasedLetter = ch !== lower || ch !== upper;
    const isCaselessLetter =
      /[\u3040-\u30FF\u3400-\u4DBF\u4E00-\u9FFF\uAC00-\uD7AF\u1100-\u11FF\u0400-\u04FF\u0590-\u05FF\u05F3-\u05FF\u0600-\u06FF\u0900-\u097F\u0E01-\u0E7F\u0370-\u03FF\u10A0-\u10FF\u1E00-\u1EFF]/.test(ch);
    if (!isCasedLetter && !isCaselessLetter) hasSpecial = true;
  }
  return { hasLower, hasUpper, hasDigit, hasSpecial };
}

export const newPasswordSchema = z
  .string()
  .refine((value) => [...value].length >= 8, {
    message: "Parola en az 8 karakter olmalıdır",
  })
  .refine((value) => [...value].length <= 128, {
    message: "Parola en fazla 128 karakter olabilir",
  })
  .refine((value) => passwordClasses(value).hasUpper, {
    message: "Parola en az bir büyük harf içermelidir",
  })
  .refine((value) => passwordClasses(value).hasLower, {
    message: "Parola en az bir küçük harf içermelidir",
  })
  .refine((value) => passwordClasses(value).hasDigit, {
    message: "Parola en az bir rakam içermelidir",
  })
  .refine((value) => passwordClasses(value).hasSpecial, {
    message:
      "Parola en az bir özel karakter içermelidir (boşluk özel karakter sayılmaz)",
  })

export const profilePasswordSchema = z.object({
  newPassword: newPasswordSchema,
  confirmPassword: z.string().nonempty("Please enter new password"),
})

export type ProfilePasswordFormData = z.infer<typeof profilePasswordSchema>
