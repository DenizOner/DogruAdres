import type { Claim, Sql } from "./db-scope"

/**
 * Current protected-owner actor candidates for a closing-email claim.
 * Owned by the closing-email domain: both the platform-closing job and the
 * owner worker import this helper from here (previously it lived in the job
 * file, creating a job <-> owner-worker import cycle; #734 D3).
 */
export async function readCurrentActorCandidates(em: Sql, claim: Pick<Claim, "organization_id" | "person_id">) {
  const rows = await em.execute(`select b.actor_type,b.actor_id,
      b.auth_identity_id
      from da_login_binding b
      join da_actor_mapping map on map.person_id=b.person_id
        and map.actor_type=b.actor_type and map.actor_id=b.actor_id
        and map.deleted_at is null
      join da_organization_membership m on m.person_id=b.person_id
        and m.organization_id=? and m.status='active'
        and m.role='owner' and m.protected_owner=true
        and m.revoked_at is null and m.deleted_at is null
      join da_person p on p.id=b.person_id and p.disabled_at is null
        and p.deleted_at is null
      where b.person_id=? and b.revoked_at is null
        and b.verified_at is not null
      limit 9`, [claim.organization_id, claim.person_id])
  // More than eight valid native bindings is not safe to disambiguate.
  if (rows.length > 8 || rows.some((r) =>
    !["user", "member", "customer"].includes(r.actor_type) ||
    typeof r.actor_id !== "string" || typeof r.auth_identity_id !== "string"))
    return []
  return rows as Array<{ actor_type: "user" | "member" | "customer"; actor_id: string; auth_identity_id: string }>
}
