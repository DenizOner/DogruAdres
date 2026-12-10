import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { z } from "@medusajs/framework/zod"
import { createInvitationWorkflow } from "../../../workflows/dogruadres-access/create-invitation"
import { acceptInvitationWorkflow } from "../../../workflows/dogruadres-access/accept-invitation"
import { revokeInvitationWorkflow } from "../../../workflows/dogruadres-access/revoke-invitation"
import { deriveInvitationToken } from "../../../modules/dogruadres-access/authorization/security"
import { organizationActionAllowed } from "../../../modules/dogruadres-access/authorization/role-action-policy"
import { sendSmtpEmail } from "../../../modules/dogruadres-access/notifications/smtp/smtp-client"
import { renderInvitationEmail } from "../../../modules/notification-smtp/invitation-email"
import { verifiedEmailForActorContext } from "../../../modules/dogruadres-access/authorization/actor-email"
import { access, csrf, enabled, sessionToken } from "../../../infrastructure/http/security"

// #482 Aşama 2: Moved from /personal/invitations → /organization/invitations
// Auth chain identical to the original; no security contract change.
// Invitation email builder moved to notification-smtp/invitation-email.ts

// personalManagerOrganization proves a current protected Owner; a plain Admin
// role is not an invitation permission without an approved explicit grant.
function invitationManagerAllowed(scoped:Readonly<{organizations:ReadonlyArray<{role:string}>}>|null|undefined):boolean{
  if(!scoped || scoped.organizations.length!==1)return false
  const role=scoped.organizations[0].role
  return organizationActionAllowed(role,"invitation.manage",role==="owner",false)
}

// No client-provided actor, Person, role elevation, auth provider, or native JWT.
const organization = z.string().regex(/^daorg_[A-Za-z0-9_-]{1,80}$/)
const create = z.object({
  action: z.literal("create"),
  organization_id: organization,
  email: z.string().trim().email().max(320),
  // A company has no Admin role; historical invitations remain visible
  // for Owner review/revocation but cannot create new company Admins.
  role: z.literal("member"),
}).strict()
const accept = z.object({
  action: z.literal("accept"),
  token: z.string().min(1).max(256),
}).strict()
const revoke = z.object({
  action: z.literal("revoke"),
  organization_id: organization,
  invitation_id: z.string().regex(/^dainv_[A-Za-z0-9_-]{1,80}$/),
}).strict()
const body = z.discriminatedUnion("action", [create, accept, revoke])

export const AUTHENTICATE = false

/** A separate read-only, session-scoped list: never expose token hashes or raw links. */
export const GET = async (req: MedusaRequest, res: MedusaResponse) => {
  res.setHeader("Cache-Control", "no-store")
  if (!enabled()) return res.status(503).json({ message: "Unavailable" })
  const parsed = organization.safeParse(req.query.organization)
  if (!parsed.success || Object.keys(req.query).length !== 1)
    return res.status(400).json({ message: "Invalid input" })
  const service = access(req)
  const scoped = await service.personalManagerOrganization(sessionToken(req), parsed.data)
  if (!invitationManagerAllowed(scoped))
    return res.status(403).json({ message: "Access denied" })
  const invitations = await service.listInvitations(
    { organization_id: parsed.data, status: "pending" },
    { select: ["id", "recipient_email", "role", "status", "expires_at"], take: 100 }
  )
  const now = Date.now()
  return res.json({ invitations: invitations.filter(item => item.expires_at.getTime() > now)
    .map(({ id, recipient_email, role, status, expires_at }) => ({ id, recipient_email, role, status, expires_at })) })
}

/** Only the existing opaque personal session crosses the browser boundary.
 * The native invitation paths remain closed by nativeIngress. No bearer
 * credential is accepted or returned by this organization endpoint.
 */
export const POST = async (req: MedusaRequest, res: MedusaResponse) => {
  res.setHeader("Cache-Control", "no-store")
  let validCsrf = false
  try { validCsrf = await csrf(req) } catch {}
  if (!enabled() || !validCsrf) return res.status(403).json({ message: "Access denied" })
  const parsed = body.safeParse(req.body)
  if (!parsed.success) return res.status(400).json({ message: "Invalid input" })

  const token = sessionToken(req)
  const service = access(req)
  // A recently completed real MFA challenge is required for either mutation.
  // This principal is derived from the locked server-side identity ledger.
  const principal = await service.personalLinkPrimary(token)
  if (!principal || !["user", "member", "customer"].includes(principal.actor_type))
    return res.status(403).json({ message: "Access denied" })

  if (parsed.data.action === "create") {
    const input = parsed.data
    const scoped = await service.personalManagerOrganization(token, input.organization_id)
    if (!invitationManagerAllowed(scoped))
      return res.status(403).json({ message: "Access denied" })
    // Never derive an invitation link from caller-controlled headers or localhost defaults.
    // Check configuration before creating a persistent invitation record.
    const configuredOrigin = process.env.DOGRUADRES_PUBLIC_ORIGIN
    if (!configuredOrigin) {
      return res.status(503).json({ message: "Davet bağlantısı şu anda oluşturulamıyor." })
    }
    // The Foundation workflow separately rechecks protected Owner permission
    // within its transaction; this preliminary read cannot grant a write.
    const { result } = await createInvitationWorkflow(req.scope).run({
      input: {
        organization_id: input.organization_id, email: input.email,
        role: input.role, actor_person_id: principal.person_id,
        actor_type: principal.actor_type, actor_id: principal.actor_id,
      },
    })

    const derivedToken = deriveInvitationToken(result.id)
    const publicOrigin = configuredOrigin.replace(/\/$/, "")
    const inviteUrl = `${publicOrigin}/personal?invitation_token=${encodeURIComponent(derivedToken)}`

    let deliveryStatus: "sent" | "failed" = "failed"

    try {
      let runtimeOverride: any = undefined
      if (service && typeof service.getActiveSmtpConfig === "function") {
        const active = await service.getActiveSmtpConfig()
        if (active) {
          runtimeOverride = {
            enabled: active.enabled,
            host: active.host,
            port: active.port,
            security: active.security,
            username: active.username || undefined,
            password: active.password || undefined,
            fromEmail: active.from_email,
            fromName: active.from_name || undefined,
          }
        }
      }

      const emailContent = renderInvitationEmail({ inviteUrl, recipientEmail: input.email })

      if (runtimeOverride) {
        await sendSmtpEmail({ to: input.email, ...emailContent }, runtimeOverride)
      } else {
        await sendSmtpEmail({ to: input.email, ...emailContent })
      }
      deliveryStatus = "sent"
    } catch {
      // SMTP provider errors may contain recipient, credentials or sensitive server details.
      deliveryStatus = "failed"
    }

    return res.status(201).json({
      invitation: { id: result.id, role: result.role, status: result.status, expires_at: result.expires_at },
      delivery: { status: deliveryStatus },
    })
  }

  if (parsed.data.action === "revoke") {
    const scoped = await service.personalManagerOrganization(token, parsed.data.organization_id)
    if (!invitationManagerAllowed(scoped))
      return res.status(403).json({ message: "Access denied" })
    try {
      // The existing Foundation workflow verifies active membership and changes
      // the invitation + audit/outbox atomically in its own database transaction.
      const { result } = await revokeInvitationWorkflow(req.scope).run({
        input: {
          organization_id: parsed.data.organization_id,
          invitation_id: parsed.data.invitation_id,
          actor_person_id: principal.person_id,
          actor_type: principal.actor_type,
          actor_id: principal.actor_id,
        },
      })
      return res.json({ invitation: { id: result.id, status: result.status, revoked_at: result.revoked_at } })
    } catch {
      // A workflow/transport failure can have an uncertain commit outcome.
      // Never present it as a definite refusal that invites an unsafe retry.
      return res.status(503).json({ message: "Davet sonucu belirsiz. Durumunu yenileyin; işlemi tekrar göndermeyin." })
    }
  }

  // Email ownership is proved by the *native* AuthVerification module, not TOTP,
  // a client-supplied email, or the fact that the personal session is active.
  const email = await verifiedEmailForActorContext(req, {
    actor_type: principal.actor_type,
    actor_id: principal.actor_id,
    auth_identity_id: principal.auth_identity_id,
    auth_provider: "emailpass",
    user_metadata: {},
  })
  if (!email) return res.status(403).json({ message: "Verified recipient email required" })
  try {
    const { result } = await acceptInvitationWorkflow(req.scope).run({
      input: {
        token: parsed.data.token, email, email_verified: true,
        actor: { actor_type: principal.actor_type, actor_id: principal.actor_id },
      },
    })
    return res.json({
      membership: {
        id: result.membership.id, organization_id: result.membership.organization_id,
        role: result.membership.role, status: result.membership.status,
      },
    })
  } catch {
    // Invitation failures may include sensitive actor or organization details.
    // Never reflect workflow or persistence errors into public HTTP responses.
    return res.status(403).json({ message: "Bu bağlantıyla mevcut oturumda devam edilemiyor. Uygun hesapla giriş yapın veya yeni davet isteyin." })
  }
}
