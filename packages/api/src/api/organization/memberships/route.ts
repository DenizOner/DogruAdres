import type {MedusaRequest,MedusaResponse} from '@medusajs/framework/http'
import {ContainerRegistrationKeys, MedusaError} from '@medusajs/framework/utils'
import {z} from '@medusajs/framework/zod'
import {access,csrf,enabled,sessionToken} from '../../../infrastructure/http/security'
import {IdentityAccessDenied} from '../../../modules/dogruadres-access/sessions/identity-session'

// #482 Aşama 2: Moved from /personal/memberships → /organization/memberships
// Auth chain: session cookie (da_session) → sessionToken() → personalMemberships()/
// personalManageProtectedOwner()/personalChangeMembershipRole()/personalRevokeMembership()
// All service calls are scoped to the caller's verified Organization membership.

const org = z.string().regex(/^daorg_[A-Za-z0-9_-]+$/)
const membershipId = z.string().min(1).max(255)

const revokeInput = z.object({
  action: z.literal('revoke').optional(),
  organization_id: org,
  membership_id: membershipId,
}).strict()

const roleChangeInput = z.object({
  action: z.literal('role').optional(),
  organization_id: org,
  membership_id: membershipId,
  // Approved #253: no new Organization Admin assignments; legacy only.
  role: z.literal('member'),
}).strict()

// B07 uses an explicit action; ordinary B06 can never assign Owner.
const protectedOwnerInput = z.object({
  action: z.literal('protected_owner'),
  organization_id: org,
  membership_id: membershipId,
  role: z.enum(['owner', 'admin']),
}).strict()

// #778 Slice 1: company-private alias (display only, never authority).
const aliasInput = z.object({
  action: z.literal('alias'),
  organization_id: org,
  membership_id: membershipId,
  company_alias: z.string().trim().min(1).max(80).nullable(),
}).strict()

const input = z.union([protectedOwnerInput, aliasInput, roleChangeInput, revokeInput])

// Maps module and service errors to appropriate HTTP status codes.
// IdentityAccessDenied, FORBIDDEN and UNAUTHORIZED map to 403 Access denied.
// NOT_FOUND maps to 404 Not found.
// INVALID_DATA maps to 400 Invalid input.
// All unexpected errors fail closed to 503 Unavailable.
function statusForError(error: unknown): { status: number; message: string } {
  if (error instanceof IdentityAccessDenied) {
    return { status: 403, message: 'Access denied' }
  }
  if (error instanceof MedusaError) {
    if (error.type === MedusaError.Types.FORBIDDEN || error.type === MedusaError.Types.UNAUTHORIZED) {
      return { status: 403, message: 'Access denied' }
    }
    if (error.type === MedusaError.Types.NOT_FOUND) {
      return { status: 404, message: 'Not found' }
    }
    if (error.type === MedusaError.Types.INVALID_DATA) {
      return { status: 400, message: 'Invalid input' }
    }
  }
  return { status: 503, message: 'Unavailable' }
}

export const AUTHENTICATE = false

export const GET = async (req: MedusaRequest, res: MedusaResponse) => {
  res.setHeader('Cache-Control', 'no-store')
  if (!enabled()) return res.status(503).json({ message: 'Unavailable' })
  // #778 Slice 1 employees mode (opt-in): keyset directory with company
  // alias + optional current registered email. The KM-06 paged directory
  // below remains the default contract and is unchanged.
  if (req.query.mode !== undefined) {
    if (req.query.mode !== 'employees') return res.status(400).json({ message: 'Invalid input' })
    const empParsed = z.object({
      organization: org,
      mode: z.literal('employees'),
      search: z.string().trim().min(1).max(120).optional(),
      cursor: z.string().regex(/^[A-Za-z0-9_-]{1,128}$/).optional(),
      limit: z.coerce.number().int().min(1).max(100).optional(),
      include_revoked: z.enum(['true', 'false']).optional(),
      emails: z.enum(['current', 'none']).optional(),
    }).strict().safeParse(req.query)
    if (!empParsed.success) return res.status(400).json({ message: 'Invalid input' })
    try {
      const result = await access(req).personalEmployeeList(sessionToken(req), empParsed.data.organization, {
        search: empParsed.data.search ?? null,
        cursor: empParsed.data.cursor ?? null,
        limit: empParsed.data.limit ?? 30,
        includeRevoked: empParsed.data.include_revoked === 'true',
      })
      let employees = result.employees as any[]
      if (empParsed.data.emails === 'current') {
        // Resolve each returned Person's current registered email from the
        // Foundation-owned actor mapping (user > member > customer), using
        // only service-returned actor fields. Unresolvable stays null and
        // is never labelled verified.
        const byType = new Map<string, string[]>()
        for (const e of employees) {
          if (e.actor_type && e.actor_id && ['user', 'member', 'customer'].includes(e.actor_type)) {
            const list = byType.get(e.actor_type) ?? []
            list.push(e.actor_id)
            byType.set(e.actor_type, list)
          }
        }
        const resolved = new Map<string, string | null>()
        if (byType.size > 0) {
          try {
            const query = req.scope.resolve(ContainerRegistrationKeys.QUERY) as any
            for (const [entity, ids] of byType) {
              const { data } = await query.graph({ entity, fields: ['id', 'email'], filters: { id: ids } })
              for (const row of data ?? []) {
                if (row && typeof row.id === 'string') {
                  resolved.set(`${entity}:${row.id}`, typeof row.email === 'string' && row.email.includes('@') ? row.email : null)
                }
              }
            }
          } catch { /* fail soft: emails stay null */ }
        }
        employees = employees.map((e) => ({
          ...e,
          current_email: e.actor_type && e.actor_id ? (resolved.get(`${e.actor_type}:${e.actor_id}`) ?? null) : null,
          current_email_source: e.actor_type && e.actor_id && resolved.get(`${e.actor_type}:${e.actor_id}`) ? 'registered_actor' : null,
        }))
      }
      return res.json({ employees, has_more: result.has_more, next_cursor: result.next_cursor })
    } catch (error) {
      const { status, message } = statusForError(error)
      return res.status(status).json({ message })
    }
  }
  const parsed = z.object({
    organization: org,
    limit: z.coerce.number().int().min(1).max(100).optional(),
    offset: z.coerce.number().int().min(0).max(100000).optional(),
    q: z.string().trim().min(1).max(120).optional(),
    status: z.enum(['active', 'revoked']).optional(),
    role: z.enum(['owner', 'admin', 'member']).optional(),
  }).strict().safeParse(req.query)
  if (!parsed.success) return res.status(400).json({ message: 'Invalid input' })
  try {
    const result = await access(req).personalMembershipsPage(sessionToken(req), parsed.data.organization, {
      limit: parsed.data.limit ?? 50,
      offset: parsed.data.offset ?? 0,
      q: parsed.data.q,
      // F5 (#780): default stays active-only (pre-KM-06 contract);
      // ?status=revoked is the only way to list revoked rows.
      status: parsed.data.status ?? "active",
      role: parsed.data.role,
    })
    if (!result) return res.status(403).json({ message: 'Access denied' })
    // Defense in depth: project ONLY the approved directory fields,
    // even if the service shape grows later (never ORM relations).
    return res.json({
      ...result,
      memberships: result.memberships.map((m: any) => ({
        id: m.id,
        person_id: m.person_id,
        role: m.role,
        status: m.status,
        protected_owner: m.protected_owner === true,
        display_name: typeof m.display_name === "string" ? m.display_name : null,
        mobile_phone: typeof m.mobile_phone === "string" ? m.mobile_phone : null,
        invitation_email: typeof m.invitation_email === "string" ? m.invitation_email : null,
        current_verified_email: null,
        contact_display_name: typeof m.contact_display_name === "string" ? m.contact_display_name : null,
        contact_business_email: typeof m.contact_business_email === "string" ? m.contact_business_email : null,
        contact_business_phone: typeof m.contact_business_phone === "string" ? m.contact_business_phone : null,
        contact_status: typeof m.contact_status === "string" ? m.contact_status : null,
      })),
    })
  } catch (error) {
    const { status, message } = statusForError(error)
    return res.status(status).json({ message })
  }
}

export const POST = async (req: MedusaRequest, res: MedusaResponse) => {
  res.setHeader('Cache-Control', 'no-store')
  if (!enabled() || !await csrf(req)) return res.status(403).json({ message: 'Access denied' })
  const parsed = input.safeParse(req.body)
  if (!parsed.success) return res.status(400).json({ message: 'Invalid input' })
  const service = access(req)
  const token = sessionToken(req)
  try {
    if (parsed.data.action === 'protected_owner') {
      const membership = await service.personalManageProtectedOwner(
        token,
        parsed.data.organization_id,
        parsed.data.membership_id,
        parsed.data.role
      )
      return res.json({ membership })
    }
    if (parsed.data.action === 'alias') {
      const membership = await service.personalSetMembershipAlias(
        token,
        parsed.data.organization_id,
        parsed.data.membership_id,
        parsed.data.company_alias
      )
      return res.json({ membership })
    }
    if ('role' in parsed.data && parsed.data.role) {
      const membership = await service.personalChangeMembershipRole(
        token,
        parsed.data.organization_id,
        parsed.data.membership_id,
        parsed.data.role
      )
      return res.json({ membership })
    }
    const membership = await service.personalRevokeMembership(
      token,
      parsed.data.organization_id,
      parsed.data.membership_id
    )
    return res.json({ membership })
  } catch (error) {
    const { status, message } = statusForError(error)
    return res.status(status).json({ message })
  }
}
