import { z } from "zod"

export const CONTACT_TYPES = ["customer", "supplier", "employee", "other"] as const
export type ContactType = (typeof CONTACT_TYPES)[number]

export const CONTACT_STATUSES = ["active", "archived"] as const
export type ContactStatus = (typeof CONTACT_STATUSES)[number]

export const CARD_KINDS = ["person", "company", "unknown"] as const
export type CardKind = (typeof CARD_KINDS)[number]

export const RELATIONSHIP_TYPES = [
  "customer",
  "supplier",
  "employee",
  "representative",
  "other",
] as const
export type RelationshipType = (typeof RELATIONSHIP_TYPES)[number]

export const CHANNEL_KINDS = ["phone", "email", "address"] as const
export type ChannelKind = (typeof CHANNEL_KINDS)[number]

export const CHANNEL_PURPOSES = ["general", "billing", "shipping", "warehouse", "headquarters"] as const
export type ChannelPurpose = (typeof CHANNEL_PURPOSES)[number]

export class RehberInputError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "RehberInputError"
  }
}

const personIdRegex = /^daprs_[A-Za-z0-9_-]{1,80}$/
const membershipIdRegex = /^daomem_[A-Za-z0-9_-]{1,80}$/
const contactIdRegex = /^dacnt_[A-Za-z0-9_-]{1,80}$/
const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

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

const requiredTrimmed = (max: number) => optionalTrimmed(max)

const relationshipSchema = z
  .object({
    relationship_type: z.enum(RELATIONSHIP_TYPES).default("other"),
    related_contact_id: z
      .string()
      .regex(contactIdRegex)
      .nullable()
      .optional()
      .transform((v) => v ?? null),
    role_label: optionalTrimmed(80),
    starts_at: optionalTrimmed(40),
    ends_at: optionalTrimmed(40),
    notes: optionalTrimmed(500),
  })
  .strict()
  .superRefine((rel, ctx) => {
    if (rel.relationship_type === "representative" && !rel.related_contact_id) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Temsil ilişkisi için ilgili şirket kartı zorunludur",
        path: ["related_contact_id"],
      })
    }
    if (rel.starts_at && rel.ends_at) {
      const start = new Date(rel.starts_at).getTime()
      const end = new Date(rel.ends_at).getTime()
      if (Number.isNaN(start) || Number.isNaN(end)) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Geçersiz tarih değeri" })
      } else if (end < start) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "İlişki bitiş tarihi başlangıç tarihinden önce olamaz",
          path: ["ends_at"],
        })
      }
    }
  })

const channelSchema = z
  .object({
    channel_kind: z.enum(CHANNEL_KINDS).default("phone"),
    label: optionalTrimmed(40),
    purpose: z.enum(CHANNEL_PURPOSES).default("general"),
    value: z.string().transform((v) => v.trim()),
    is_default: z.boolean().optional(),
  })
  .strict()
  .superRefine((ch, ctx) => {
    if (ch.value.length === 0) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "İletişim değeri boş olamaz", path: ["value"] })
    } else if (ch.value.length > 500) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "İletişim değeri en fazla 500 karakter olabilir", path: ["value"] })
    }
    if (ch.channel_kind === "email" && ch.value.length > 0 && !emailRegex.test(ch.value)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Geçerli bir e-posta girin", path: ["value"] })
    }
    if (ch.channel_kind === "phone" && ch.value.length > 40) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Telefon en fazla 40 karakter olabilir", path: ["value"] })
    }
  })

export type ContactRelationshipValues = {
  relationship_type: RelationshipType
  related_contact_id: string | null
  role_label: string | null
  starts_at: string | null
  ends_at: string | null
  notes: string | null
}

export type ContactChannelValues = {
  channel_kind: ChannelKind
  label: string | null
  purpose: ChannelPurpose
  value: string
  is_default: boolean
}

export function validateRelationships(input: unknown): ContactRelationshipValues[] {
  if (input === undefined || input === null) return []
  if (!Array.isArray(input)) {
    throw new RehberInputError("İlişkiler liste olarak verilmelidir")
  }
  if (input.length > 50) {
    throw new RehberInputError("Bir kart en fazla 50 ilişki taşıyabilir")
  }
  const parsed = z.array(relationshipSchema).safeParse(input)
  if (!parsed.success) {
    throw new RehberInputError(parsed.error.issues[0]?.message ?? "Geçersiz ilişki bilgisi")
  }
  return parsed.data.map((r) => ({
    relationship_type: r.relationship_type,
    related_contact_id: r.related_contact_id,
    role_label: r.role_label ?? null,
    starts_at: r.starts_at ?? null,
    ends_at: r.ends_at ?? null,
    notes: r.notes ?? null,
  }))
}

export function validateChannels(input: unknown): ContactChannelValues[] {
  if (input === undefined || input === null) return []
  if (!Array.isArray(input)) {
    throw new RehberInputError("İletişim bilgileri liste olarak verilmelidir")
  }
  if (input.length > 100) {
    throw new RehberInputError("Bir kart en fazla 100 iletişim bilgisi taşıyabilir")
  }
  const parsed = z.array(channelSchema).safeParse(input)
  if (!parsed.success) {
    throw new RehberInputError(parsed.error.issues[0]?.message ?? "Geçersiz iletişim bilgisi")
  }
  const seenDefaults = new Set<string>()
  for (const ch of parsed.data) {
    if (ch.is_default) {
      const key = `${ch.channel_kind}:${ch.purpose}`
      if (seenDefaults.has(key)) {
        throw new RehberInputError("Her iletişim türü ve kullanım amacı için tek varsayılan değer olabilir")
      }
      seenDefaults.add(key)
    }
  }
  return parsed.data.map((c) => ({
    channel_kind: c.channel_kind,
    label: c.label ?? null,
    purpose: c.purpose,
    value: c.value,
    is_default: c.is_default ?? false,
  }))
}

const createContactSchema = z
  .object({
    display_name: z
      .string()
      .transform((v) => v.trim())
      .refine((v) => v.length <= 160, { message: "Görünen ad en fazla 160 karakter olabilir" })
      .optional(),
    card_kind: z.enum(CARD_KINDS).optional(),
    first_name: requiredTrimmed(80),
    last_name: requiredTrimmed(80),
    legal_name: requiredTrimmed(160),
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
      (v) => v === undefined || v === null || emailRegex.test(v),
      { message: "Geçerli bir iş e-postası girin" }
    ),
    business_phone: optionalTrimmed(40),
    company_alias: optionalTrimmed(80),
    tax_office: optionalTrimmed(120),
    tax_number: optionalTrimmed(32),
    notes: optionalTrimmed(1000),
    relationships: z.array(relationshipSchema).max(50).optional(),
    channels: z.array(channelSchema).max(100).optional(),
    client_mutation_id: z.string().max(128).optional(),
  })
  .strict()
  .superRefine((c, ctx) => {
    const kind = c.card_kind ?? "unknown"
    if (kind === "person") {
      if (!c.first_name) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Gerçek kişi kartında ad zorunludur", path: ["first_name"] })
      }
      if (!c.last_name) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Gerçek kişi kartında soyad zorunludur", path: ["last_name"] })
      }
    }
    if (kind === "company" && !c.legal_name) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Şirket kartında ticari unvan zorunludur", path: ["legal_name"] })
    }
    if (kind === "unknown" && (!c.display_name || c.display_name.length === 0)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Sınıflandırılmamış kart için görünen ad zorunludur", path: ["display_name"] })
    }
  })

const updateContactSchema = z
  .object({
    display_name: z
      .string()
      .transform((v) => v.trim())
      .refine((v) => v.length >= 1 && v.length <= 160, {
        message: "Görünen ad 1 ile 160 karakter arasında olmalıdır",
      })
      .optional(),
    card_kind: z.enum(CARD_KINDS).optional(),
    first_name: requiredTrimmed(80),
    last_name: requiredTrimmed(80),
    legal_name: requiredTrimmed(160),
    contact_type: z.enum(CONTACT_TYPES).optional(),
    business_email: optionalTrimmed(254)
      .refine((v) => v === undefined || v === null || emailRegex.test(v), { message: "Geçerli bir iş e-postası girin" })
      .optional(),
    business_phone: optionalTrimmed(40).optional(),
    company_alias: optionalTrimmed(80).optional(),
    tax_office: optionalTrimmed(120).optional(),
    tax_number: optionalTrimmed(32).optional(),
    notes: optionalTrimmed(1000).optional(),
    status: z.enum(CONTACT_STATUSES).optional(),
  })
  .strict()

export type ContactValues = {
  display_name: string
  card_kind: CardKind
  first_name: string | null
  last_name: string | null
  legal_name: string | null
  needs_reconciliation: boolean
  contact_type: ContactType
  person_id: string | null
  linked_membership_id: string | null
  business_email: string | null
  business_phone: string | null
  company_alias: string | null
  tax_office: string | null
  tax_number: string | null
  notes: string | null
  status: ContactStatus
}

function deriveDisplayName(
  kind: CardKind,
  first_name: string | null | undefined,
  last_name: string | null | undefined,
  legal_name: string | null | undefined,
  displayName: string | null | undefined
): string {
  if (displayName && displayName.trim().length > 0) return displayName.trim()
  if (kind === "person") return `${first_name ?? ""} ${last_name ?? ""}`.trim()
  if (kind === "company") return (legal_name ?? "").trim()
  return (displayName ?? "").trim()
}

export function validateCreateContact(input: unknown): ContactValues {
  const parsed = createContactSchema.safeParse(input)
  if (!parsed.success) {
    throw new RehberInputError(parsed.error.issues[0]?.message ?? "Geçersiz kişi bilgisi")
  }
  const d = parsed.data
  const kind: CardKind = d.card_kind ?? "unknown"
  const first_name = d.first_name ?? null
  const last_name = d.last_name ?? null
  const legal_name = d.legal_name ?? null
  const display_name = deriveDisplayName(kind, first_name, last_name, legal_name, d.display_name)
  if (display_name.length === 0) {
    throw new RehberInputError("Görünen ad zorunludur")
  }
  return {
    display_name,
    card_kind: kind,
    first_name,
    last_name,
    legal_name,
    needs_reconciliation: kind === "unknown",
    contact_type: d.contact_type,
    person_id: d.person_id,
    linked_membership_id: d.linked_membership_id,
    business_email: d.business_email ?? null,
    business_phone: d.business_phone ?? null,
    company_alias: d.company_alias ?? null,
    tax_office: d.tax_office ?? null,
    tax_number: d.tax_number ?? null,
    notes: d.notes ?? null,
    status: "active",
  }
}

export function validateUpdateContact(input: unknown, existing: ContactValues): ContactValues {
  const parsed = updateContactSchema.safeParse(input)
  if (!parsed.success) {
    throw new RehberInputError(parsed.error.issues[0]?.message ?? "Geçersiz kişi güncellemesi")
  }
  const d = parsed.data
  const kind: CardKind = d.card_kind !== undefined ? d.card_kind : existing.card_kind
  const first_name = d.first_name !== undefined ? d.first_name : existing.first_name
  const last_name = d.last_name !== undefined ? d.last_name : existing.last_name
  const legal_name = d.legal_name !== undefined ? d.legal_name : existing.legal_name
  if (kind === "person" && (!first_name || !last_name)) {
    throw new RehberInputError("Gerçek kişi kartında ad ve soyad zorunludur")
  }
  if (kind === "company" && !legal_name) {
    throw new RehberInputError("Şirket kartında ticari unvan zorunludur")
  }
  const display_name =
    d.display_name !== undefined
      ? d.display_name
      : deriveDisplayName(kind, first_name, last_name, legal_name, existing.display_name)
  return {
    display_name,
    card_kind: kind,
    first_name,
    last_name,
    legal_name,
    needs_reconciliation: kind === "unknown",
    contact_type: d.contact_type !== undefined ? d.contact_type : existing.contact_type,
    // person_id and linked_membership_id are immutable on update to prevent silent rebinding
    person_id: existing.person_id,
    linked_membership_id: existing.linked_membership_id,
    business_email: d.business_email !== undefined ? d.business_email : existing.business_email,
    business_phone: d.business_phone !== undefined ? d.business_phone : existing.business_phone,
    company_alias: d.company_alias !== undefined ? d.company_alias : existing.company_alias,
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
    "card_kind",
    "first_name",
    "last_name",
    "legal_name",
    "needs_reconciliation",
    "contact_type",
    "person_id",
    "linked_membership_id",
    "business_email",
    "business_phone",
    "company_alias",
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
