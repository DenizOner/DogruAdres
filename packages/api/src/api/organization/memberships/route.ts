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
  const id = org.safeParse(req.query.organization)
  if (!id.success) return res.status(400).json({ message: 'Invalid input' })
  // New Slice 1 enrichment is opt-in via list-mode params; the legacy
  // single-param contract (exact keys, exact response shape) is unchanged
  // for existing consumers.
  const richKeys = Object.keys(req.query).filter((k) => k !== 'organization')
  const RICH = new Set(['mode', 'search', 'cursor', 'limit', 'include_revoked', 'emails'])
  if (richKeys.length > 0 && (richKeys.some((k) => !RICH.has(k)) || req.query.mode !== 'employees')) {
    return res.status(400).json({ message: 'Invalid input' })
  }
  if (richKeys.length === 0) {
    if (Object.keys(req.query).length !== 1) return res.status(400).json({ message: 'Invalid input' })
    try {
      const memberships = await access(req).personalMemberships(sessionToken(req), id.data)
      // ORM serialization may include implicit relations despite a select list.
      return res.json({ memberships: memberships.map(({ id, person_id, role, status, protected_owner }) =>
        ({ id, person_id, role, status, protected_owner })) })
    } catch (error) {
      const { status, message } = statusForError(error)
      return res.status(status).json({ message })
    }
  }
  const search = typeof req.query.search === 'string' && req.query.search.length > 0 && req.query.search.length <= 120 ? req.query.search : null
  if (req.query.search !== undefined && search === null) return res.status(400).json({ message: 'Invalid input' })
  const cursor = req.query.cursor === undefined ? null : (typeof req.query.cursor === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(req.query.cursor) ? req.query.cursor : undefined)
  if (cursor === undefined) return res.status(400).json({ message: 'Invalid input' })
  const limit = req.query.limit === undefined ? 30 : parseInt(String(req.query.limit), 10)
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) return res.status(400).json({ message: 'Invalid input' })
  const includeRevoked = req.query.include_revoked === 'true'
  if (req.query.include_revoked !== undefined && req.query.include_revoked !== 'true' && req.query.include_revoked !== 'false') {
    return res.status(400).json({ message: 'Invalid input' })
  }
  const wantEmails = req.query.emails === 'current'
  if (req.query.emails !== undefined && req.query.emails !== 'current' && req.query.emails !== 'none') {
    return res.status(400).json({ message: 'Invalid input' })
  }
  try {
    const result = await access(req).personalEmployeeList(sessionToken(req), id.data, {
      search, cursor, limit, includeRevoked,
    })
    let employees = result.employees
    if (wantEmails) {
      // Resolve each returned Person's current registered email from the
      // Foundation-owned actor mapping (user > member > customer). The
      // service-returned actor fields are the only selection source; an
      // unresolvable or unverified email is reported as null, never faked.
      const resolved = new Map<string, string | null>()
      const byType = new Map<string, string[]>()
      for (const e of employees as any[]) {
        if (e.actor_type && e.actor_id && ['user', 'member', 'customer'].includes(e.actor_type)) {
          const list = byType.get(e.actor_type) ?? []
          list.push(e.actor_id)
          byType.set(e.actor_type, list)
        }
      }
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
      employees = (employees as any[]).map((e) => ({
        ...e,
        current_email: e.actor_type && e.actor_id ? (resolved.get(`${e.actor_type}:${e.actor_id}`) ?? null) : null,
        current_email_source: e.actor_type && e.actor_id && resolved.has(`${e.actor_type}:${e.actor_id}`) && resolved.get(`${e.actor_type}:${e.actor_id}`)
          ? 'registered_actor' : null,
      }))
    }
    return res.json({ employees, has_more: result.has_more, next_cursor: result.next_cursor })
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
