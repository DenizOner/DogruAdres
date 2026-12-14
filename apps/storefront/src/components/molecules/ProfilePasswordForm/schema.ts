import { z } from "zod"

// Canonical password policy (DA-FOUNDATION-COMPLETE-02 §2.1; supersedes
// DR-02): 8–128 code points, at least one uppercase, one lowercase, one
// digit and one special character (whitespace never counts) — the same
// contract the backend enforces in `evaluatePasswordPolicy` and the
// project-layer native-reset gate applies before any native update.
// The raw value is judged as-is: never trimmed or transformed.
export const newPasswordSchema = z
  .string()
  .refine((value) => [...value].length >= 8, {
    message: "Parola en az 8 karakter olmalıdır",
  })
  .refine((value) => [...value].length <= 128, {
    message: "Parola en fazla 128 karakter olabilir",
  })
  .refine((value) => /\p{Lu}/u.test(value), {
    message: "Parola en az bir büyük harf içermelidir",
  })
  .refine((value) => /\p{Ll}/u.test(value), {
    message: "Parola en az bir küçük harf içermelidir",
  })
  .refine((value) => /\p{Nd}/u.test(value), {
    message: "Parola en az bir rakam içermelidir",
  })
  .refine((value) => /[^\p{L}\p{N}\s]/u.test(value), {
    message:
      "Parola en az bir özel karakter içermelidir (boşluk özel karakter sayılmaz)",
  })

export const profilePasswordSchema = z.object({
  newPassword: newPasswordSchema,
  confirmPassword: z.string().nonempty("Please enter new password"),
})

export type ProfilePasswordFormData = z.infer<typeof profilePasswordSchema>
