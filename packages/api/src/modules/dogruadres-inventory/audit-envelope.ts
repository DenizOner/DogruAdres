import { z } from "zod"

export const INVENTORY_SOURCE = "dogruadres-inventory" as const

const reference = z.string().regex(/^[A-Za-z][A-Za-z0-9_-]{0,127}$/)
const timestamp = z.string().refine((v) => {
  const d = new Date(v)
  return Number.isFinite(d.getTime()) && d.toISOString() === v
})

const schema = z
  .object({
    version: z.literal(1),
    source_module: z.literal(INVENTORY_SOURCE),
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
      "inventory.created",
      "inventory.adjusted",
      "inventory.transferred_to_offer",
      "inventory.transfer_compensated",
      "inventory.transfer_completed",
    ]),
    resource: z.literal("internal_inventory_item"),
    target_id: reference,
    occurred_at: timestamp,
  })
  .strict()

export type InventoryEnvelope = z.infer<typeof schema>

export function validateInventoryEnvelope(value: unknown): InventoryEnvelope {
  const result = schema.safeParse(value)
  if (!result.success) throw new Error("INVALID_INVENTORY_ENVELOPE")
  return result.data
}

export function projectInventoryAudit(event: Record<string, any>): InventoryEnvelope {
  if (event.module !== INVENTORY_SOURCE || event.deleted_at != null) {
    throw new Error("INVALID_INVENTORY_SOURCE")
  }
  return validateInventoryEnvelope({
    version: 1,
    source_module: INVENTORY_SOURCE,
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
