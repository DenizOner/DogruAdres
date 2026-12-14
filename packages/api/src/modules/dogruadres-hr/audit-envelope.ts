import { z } from "zod"
import { HR_SOURCE } from "./constants"

export const HR_ACTIONS = [
  "employee.created",
  "employee.updated",
  "employee.person_linked",
  "employment_period.opened",
  "employment_period.closed",
  "department.created",
  "department.updated",
  "department.archived",
  "title.created",
  "title.updated",
  "title.archived",
  "compensation.created",
  "compensation.closed",
  "leave_type.created",
  "leave_type.updated",
  "leave.requested",
  "leave.approved",
  "leave.rejected",
  "leave.cancelled",
  "leave.balance_adjusted",
  "document.created",
  "document.version_added",
  "document.archived",
  "document.restored",
] as const
export type HrAction = (typeof HR_ACTIONS)[number]

const reference = z.string().regex(/^[A-Za-z][A-Za-z0-9_-]{0,127}$/)
const timestamp = z.string().refine((v) => {
  const d = new Date(v)
  return Number.isFinite(d.getTime()) && d.toISOString() === v
})

const schema = z.object({
  version: z.literal(1),
  source_module: z.literal(HR_SOURCE),
  source_event_id: reference,
  organization_id: reference,
  actor: z.object({
    person_id: reference,
    type: z.enum(["user", "member", "customer"]),
    id: reference,
    role_context: z.enum(["owner", "admin", "member"]),
  }).strict(),
  action: z.enum(HR_ACTIONS),
  resource: reference,
  target_id: reference,
  occurred_at: timestamp,
}).strict()

export type HrEnvelope = z.infer<typeof schema>

export function projectHrAudit(event: Record<string, any>): HrEnvelope {
  if (event.module !== HR_SOURCE || event.deleted_at != null) {
    throw new Error("INVALID_HR_SOURCE")
  }
  const parsed = schema.safeParse({
    version: 1,
    source_module: HR_SOURCE,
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
    occurred_at: event.occurred_at instanceof Date ? event.occurred_at.toISOString() : event.occurred_at,
  })
  if (!parsed.success) throw new Error("INVALID_HR_ENVELOPE")
  return parsed.data
}
