import { z } from "zod"

export const REHBER_SOURCE = "dogruadres-rehber" as const

const reference = z.string().regex(/^[A-Za-z][A-Za-z0-9_-]{0,127}$/)
const timestamp = z.string().refine((v) => {
  const d = new Date(v)
  return Number.isFinite(d.getTime()) && d.toISOString() === v
})

const schema = z
  .object({
    version: z.literal(1),
    source_module: z.literal(REHBER_SOURCE),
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
      "contact.created",
      "contact.updated",
      "contact.departed",
      "contact.deleted",
      "contact.relationship_updated",
      "contact.channel_updated",
      "contact.archived",
      "contact.restored",
      "contact.merged",
      "contact.unmerged",
      "contact.person_linked",
      "contact.person_unlinked",
    ]),
    resource: z.literal("org_contact"),
    target_id: reference,
    occurred_at: timestamp,
  })
  .strict()

export type RehberEnvelope = z.infer<typeof schema>

export function validateRehberEnvelope(value: unknown): RehberEnvelope {
  const result = schema.safeParse(value)
  if (!result.success) throw new Error("INVALID_REHBER_ENVELOPE")
  return result.data
}

export function projectRehberAudit(event: Record<string, any>): RehberEnvelope {
  if (event.module !== REHBER_SOURCE || event.deleted_at != null) {
    throw new Error("INVALID_REHBER_SOURCE")
  }
  return validateRehberEnvelope({
    version: 1,
    source_module: REHBER_SOURCE,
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
      event.occurred_at instanceof Date ? event.occurred_at.toISOString() : event.occurred_at,
  })
}
