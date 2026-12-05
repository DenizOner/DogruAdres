import { z } from "zod"
import { QUOTE_SOURCE } from "./constants"

const reference = z.string().regex(/^[A-Za-z][A-Za-z0-9_-]{0,127}$/)
const timestamp = z.string().refine((v) => {
  const d = new Date(v)
  return Number.isFinite(d.getTime()) && d.toISOString() === v
})

const schema = z
  .object({
    version: z.literal(1),
    source_module: z.literal(QUOTE_SOURCE),
    source_event_id: reference,
    organization_id: reference,
    actor: z
      .object({
        person_id: reference,
        type: z.enum(["user", "member", "customer"]),
        id: reference,
        role_context: z.enum(["owner", "admin", "member"]),
      })
      .strict(),
    action: z.enum([
      "quote.created",
      "quote.updated",
      "quote.version_created",
      "quote.cloned",
      "quote.approved",
      "quote.status_changed",
      "quote.sent_recorded",
      "quote.settings_updated",
      "quote.exported",
      "quote.deleted",
    ]),
    resource: z.enum(["quote", "quote_settings"]),
    target_id: reference,
    occurred_at: timestamp,
  })
  .strict()

export type QuoteEnvelope = z.infer<typeof schema>

export function validateQuoteEnvelope(value: unknown): QuoteEnvelope {
  const result = schema.safeParse(value)
  if (!result.success) throw new Error("INVALID_QUOTE_ENVELOPE")
  return result.data
}

export function projectQuoteAudit(event: Record<string, any>): QuoteEnvelope {
  if (event.module !== QUOTE_SOURCE || event.deleted_at != null) {
    throw new Error("INVALID_QUOTE_SOURCE")
  }
  return validateQuoteEnvelope({
    version: 1,
    source_module: QUOTE_SOURCE,
    source_event_id: event.id,
    organization_id: event.organization_id,
    actor: {
      person_id: event.actor_person_id,
      type: event.actor_type,
      id: event.actor_id,
      role_context: event.role_context,
    },
    action: event.action,
    resource: event.resource,
    target_id: event.target_id,
    occurred_at:
      event.occurred_at instanceof Date
        ? event.occurred_at.toISOString()
        : event.occurred_at,
  })
}
