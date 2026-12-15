import { z } from 'zod';

// Canonical password policy (DA-FOUNDATION-COMPLETE-02 §2.1; supersedes
// DR-02): 8–128 code points, at least one uppercase, one lowercase, one
// digit and one special character (whitespace never counts) — the same
// contract the backend enforces in `evaluatePasswordPolicy`. The raw
// value is judged as-is: never trimmed or transformed. Classes use the
// shared flag-free case-mapping algorithm (storefront tsconfig targets
// ES2017, so no ES2018 regex flags): uppercase ⇔ lowercase form
// differs, lowercase ⇔ uppercase form differs, digit = ASCII 0-9,
// special ⇔ neither cased/caseless letter, digit nor whitespace.
function passwordClasses(value: string) {
  let hasLower = false;
  let hasUpper = false;
  let hasDigit = false;
  let hasSpecial = false;
  for (const ch of value) {
    if (ch >= '0' && ch <= '9') { hasDigit = true; continue; }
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

export const passwordSchema = z
  .string()
  .refine((value) => [...value].length >= 8, {
    message: 'Password must be at least 8 characters long',
  })
  .refine((value) => [...value].length <= 128, {
    message: 'Password must contain up to 128 characters'
  })
  .refine((value) => passwordClasses(value).hasUpper, {
    message: 'Password must contain at least one uppercase letter'
  })
  .refine((value) => passwordClasses(value).hasLower, {
    message: 'Password must contain at least one lowercase letter'
  })
  .refine((value) => passwordClasses(value).hasDigit, {
    message: 'Password must contain at least one number'
  })
  .refine((value) => passwordClasses(value).hasSpecial, {
    message:
      'Password must contain at least one special character (whitespace does not count)'
  });

export const registerFormSchema = z.object({
  firstName: z
    .string()
    .nonempty('Please enter first name')
    .max(50, 'First name must contain up to 50 characters'),
  lastName: z
    .string()
    .nonempty('Please enter last name')
    .max(50, 'Last name must contain up to 50 characters'),
  email: z
    .string()
    .nonempty('Please enter email')
    .email('Invalid email')
    .max(60, 'Email must contain up to 60 characters'),
  password: passwordSchema,
  phone: z
    .string()
    .min(6, 'Please enter phone number')
    .regex(/^\+?\d+$/, { message: 'Mobile phone must contain digits only' })
    .max(20, 'Phone number must contain up to 20 characters')
});

export type RegisterFormData = z.infer<typeof registerFormSchema>;
