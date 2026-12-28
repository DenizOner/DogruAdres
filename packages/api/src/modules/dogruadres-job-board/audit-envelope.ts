import { z } from "zod"
import { JOB_BOARD_SOURCE } from "./constants"

export const JOB_BOARD_ACTIONS = [
  "listing.created", "listing.updated", "listing.submitted", "listing.closed",
  "listing.approved", "listing.rejected", "listing.suspended", "listing.removed",
  "application.submitted", "application.reviewing", "application.accepted", "application.rejected",
  "candidate_profile.updated",
] as const
export type JobBoardAction = (typeof JOB_BOARD_ACTIONS)[number]

const reference = z.string().regex(/^[A-Za-z][A-Za-z0-9_-]{0,127}$/)
const timestamp = z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/).refine(value => {
  const date = new Date(value)
  return Number.isFinite(date.getTime()) && date.toISOString() === value
})
const resources = {
  "listing.created": "job_listing", "listing.updated": "job_listing",
  "listing.submitted": "job_listing", "listing.closed": "job_listing",
  "listing.approved": "job_listing", "listing.rejected": "job_listing",
  "listing.suspended": "job_listing", "listing.removed": "job_listing",
  "application.submitted": "job_application", "application.reviewing": "job_application",
  "application.accepted": "job_application", "application.rejected": "job_application",
  "candidate_profile.updated": "job_candidate_profile",
} as const

const schema = z.object({
  version: z.literal(1),
  source_module: z.literal(JOB_BOARD_SOURCE),
  source_event_id: reference,
  // "platform" is a stable non-Organization scope for Person-owned profile events.
  organization_id: reference,
  actor: z.object({
    person_id: reference,
    type: z.enum(["user", "member", "customer"]),
    id: reference,
    role_context: z.enum(["owner", "admin", "member", "candidate", "platform_staff"]),
  }).strict(),
  action: z.enum(JOB_BOARD_ACTIONS),
  resource: z.enum(["job_listing", "job_application", "job_candidate_profile"]),
  target_id: reference,
  occurred_at: timestamp,
}).strict()
  .refine(value => resources[value.action] === value.resource)
  .refine(value => value.actor.role_context === "platform_staff"
    ? ["listing.approved", "listing.rejected", "listing.suspended", "listing.removed"].includes(value.action)
      && /^daorg_[A-Za-z0-9_-]{1,80}$/.test(value.organization_id)
    : value.actor.role_context === "candidate"
      ? (value.action === "candidate_profile.updated" && value.organization_id === "platform" && value.resource === "job_candidate_profile")
        || (value.action === "application.submitted" && /^daorg_[A-Za-z0-9_-]{1,80}$/.test(value.organization_id) && value.resource === "job_application")
      : ["owner", "admin", "member"].includes(value.actor.role_context)
        && /^daorg_[A-Za-z0-9_-]{1,80}$/.test(value.organization_id)
        && ["listing.created", "listing.updated", "listing.submitted", "listing.closed",
            "application.reviewing", "application.accepted", "application.rejected"].includes(value.action))

export type JobBoardEnvelope = z.infer<typeof schema>

export function projectJobBoardAudit(value: unknown): JobBoardEnvelope {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("INVALID_JOB_BOARD_AUDIT_SOURCE")
  const source = value as Record<string, unknown>
  if (source.module !== JOB_BOARD_SOURCE || source.deleted_at != null) throw new Error("INVALID_JOB_BOARD_AUDIT_SOURCE")
  const occurredAt = source.occurred_at
  if (occurredAt instanceof Date && !Number.isFinite(occurredAt.getTime())) throw new Error("INVALID_JOB_BOARD_AUDIT_SOURCE")
  const parsed = schema.safeParse({
    version: 1,
    source_module: JOB_BOARD_SOURCE,
    source_event_id: source.id,
    organization_id: source.organization_id,
    actor: {
      person_id: source.actor_person_id, type: source.actor_type,
      id: source.actor_id, role_context: source.role_context,
    },
    action: source.action, resource: source.resource, target_id: source.target_id,
    occurred_at: occurredAt instanceof Date ? occurredAt.toISOString() : occurredAt,
  })
  if (!parsed.success) throw new Error("INVALID_JOB_BOARD_AUDIT_ENVELOPE")
  return parsed.data
}
