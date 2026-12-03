import { z } from "zod"

export const CONTACT_TYPES = ["customer", "supplier", "employee", "other"] as const
export type ContactType = (typeof CONTACT_TYPES)[number]

export const CONTACT_STATUSES = ["active", "archived"] as const
export type ContactStatus = (typeof CONTACT_STATUSES)[number]

export class RehberInputError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "RehberInputError"
  }
}

const personIdRegex = /^daprs_[A-Za-z0-9_-]{1,80}$/
const membershipIdRegex = /^daomem_[A-Za-z0-9_-]{1,80}$/

const optionalTrimmed = (max: number) =>
  z
    .string()
    .transform((v) => {
      const trimmed = v.trim()
      return trimmed.length === 0 ? null : trimmed
    })
    .refine((v) => v === null || v.length <= max, {
      message: `En fazla ${max} karakter olabilir`,
    })
    .nullable()
    .optional()

const createContactSchema = z
  .object({
    display_name: z
      .string()
      .transform((v) => v.trim())
      .refine((v) => v.length >= 1 && v.length <= 160, {
        message: "Görünen ad 1 ile 160 karakter arasında olmalıdır",
      }),
    contact_type: z.enum(CONTACT_TYPES).default("other"),
    person_id: z
      .string()
      .regex(personIdRegex)
      .nullable()
      .optional()
      .transform((v) => v ?? null),
    linked_membership_id: z
      .string()
      .regex(membershipIdRegex)
      .nullable()
      .optional()
      .transform((v) => v ?? null),
    business_email: optionalTrimmed(254).refine(
      (v) => v === undefined || v === null || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v),
      { message: "Geçerli bir iş e-postası girin" }
    ),
    business_phone: optionalTrimmed(40),
    tax_office: optionalTrimmed(120),
    tax_number: optionalTrimmed(32),
    notes: optionalTrimmed(1000),
  })
  .strict()

const updateContactSchema = z
  .object({
    display_name: z
      .string()
      .transform((v) => v.trim())
      .refine((v) => v.length >= 1 && v.length <= 160, {
        message: "Görünen ad 1 ile 160 karakter arasında olmalıdır",
      })
      .optional(),
    contact_type: z.enum(CONTACT_TYPES).optional(),
    business_email: optionalTrimmed(254)
      .refine(
        (v) => v === undefined || v === null || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v),
        { message: "Geçerli bir iş e-postası girin" }
      )
      .optional(),
    business_phone: optionalTrimmed(40).optional(),
    tax_office: optionalTrimmed(120).optional(),
    tax_number: optionalTrimmed(32).optional(),
    notes: optionalTrimmed(1000).optional(),
    status: z.enum(CONTACT_STATUSES).optional(),
  })
  .strict()

export type ContactValues = {
  display_name: string
  contact_type: ContactType
  person_id: string | null
  linked_membership_id: string | null
  business_email: string | null
  business_phone: string | null
  tax_office: string | null
  tax_number: string | null
  notes: string | null
  status: ContactStatus
}

export function validateCreateContact(input: unknown): ContactValues {
  const parsed = createContactSchema.safeParse(input)
  if (!parsed.success) {
    throw new RehberInputError(parsed.error.issues[0]?.message ?? "Geçersiz kişi bilgisi")
  }
  return {
    display_name: parsed.data.display_name,
    contact_type: parsed.data.contact_type,
    person_id: parsed.data.person_id,
    linked_membership_id: parsed.data.linked_membership_id,
    business_email: parsed.data.business_email ?? null,
    business_phone: parsed.data.business_phone ?? null,
    tax_office: parsed.data.tax_office ?? null,
    tax_number: parsed.data.tax_number ?? null,
    notes: parsed.data.notes ?? null,
    status: "active",
  }
}

export function validateUpdateContact(input: unknown, existing: ContactValues): ContactValues {
  const parsed = updateContactSchema.safeParse(input)
  if (!parsed.success) {
    throw new RehberInputError(parsed.error.issues[0]?.message ?? "Geçersiz kişi güncellemesi")
  }
  const d = parsed.data
  return {
    display_name: d.display_name !== undefined ? d.display_name : existing.display_name,
    contact_type: d.contact_type !== undefined ? d.contact_type : existing.contact_type,
    // person_id and linked_membership_id are immutable on update to prevent silent rebinding
    person_id: existing.person_id,
    linked_membership_id: existing.linked_membership_id,
    business_email: d.business_email !== undefined ? d.business_email : existing.business_email,
    business_phone: d.business_phone !== undefined ? d.business_phone : existing.business_phone,
    tax_office: d.tax_office !== undefined ? d.tax_office : existing.tax_office,
    tax_number: d.tax_number !== undefined ? d.tax_number : existing.tax_number,
    notes: d.notes !== undefined ? d.notes : existing.notes,
    status: d.status !== undefined ? d.status : existing.status,
  }
}

export function changedContactFields(
  prev: ContactValues | undefined,
  next: ContactValues
): string[] {
  const keys: Array<keyof ContactValues> = [
    "display_name",
    "contact_type",
    "person_id",
    "linked_membership_id",
    "business_email",
    "business_phone",
    "tax_office",
    "tax_number",
    "notes",
    "status",
  ]
  if (!prev) {
    return keys.filter((k) => next[k] !== null && next[k] !== undefined)
  }
  return keys.filter((k) => prev[k] !== next[k])
}
