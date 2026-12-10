// Shared Foundation contracts owned below the service orchestrator
// (ADR-0005): operation modules import these types and the audit module
// constant from here instead of from service.ts, keeping the dependency
// direction one-way (service -> operations) with no import cycle.
// service.ts re-exports them for existing external consumers.

export type ActorReference = Readonly<{ actor_type: string; actor_id: string }>

export type ProvisionOrganizationInput = Readonly<{
  name: string
  // Optional requested permanent URL short name; when omitted it is derived
  // from the name and de-duplicated automatically.
  slug?: string
  // Applicant-chosen preference from an approved organization application.
  // Unlike `slug` (exact-or-fail for direct provisioning), a preference is a
  // candidate base: when taken at approval time the next numeric suffix is
  // issued instead of failing the approval.
  slug_preference?: string
  provisioned_by: ActorReference
  initial_owners: ActorReference[]
  staff_grant_id?: string
  staff_task?: "organization.provision"|"organization.review"
}>

export type ChangeMembershipInput = Readonly<{
  organization_id: string
  membership_id: string
  actor_person_id: string
  role?: "owner" | "admin" | "member"
  status?: "active" | "revoked"
  actor_type: string
  actor_id: string
}>

export type FoundationAuditInput = {
  actor_person_id: string
  actor_type: string
  actor_id: string
  role_context?: string | null
  organization_id?: string | null
  action: string
  module: string
  resource: string
  target_id?: string | null
  previous_values?: Record<string, unknown> | null
  new_values?: Record<string, unknown> | null
  occurred_at: Date
}

export const DOGRUADRES_AUDIT_MODULE: "dogruadres-access" = "dogruadres-access"
