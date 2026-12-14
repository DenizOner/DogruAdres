import { z } from 'zod';

// Canonical password policy (DA-FOUNDATION-COMPLETE-02 §2.1; supersedes
// DR-02): 8–128 code points, at least one uppercase, one lowercase, one
// digit and one special character (whitespace never counts) — the same
// contract the backend enforces in `evaluatePasswordPolicy`. The raw
// value is judged as-is: never trimmed or transformed. Length counts
// Unicode code points; classes use Unicode properties.
export const passwordSchema = z
  .string()
  .refine((value) => [...value].length >= 8, {
    message: 'Password must be at least 8 characters long',
  })
  .refine((value) => [...value].length <= 128, {
    message: 'Password must contain up to 128 characters'
  })
  .refine((value) => /\p{Lu}/u.test(value), {
    message: 'Password must contain at least one uppercase letter'
  })
  .refine((value) => /\p{Ll}/u.test(value), {
    message: 'Password must contain at least one lowercase letter'
  })
  .refine((value) => /\p{Nd}/u.test(value), {
    message: 'Password must contain at least one number'
  })
  .refine((value) => /[^\p{L}\p{N}\s]/u.test(value), {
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
