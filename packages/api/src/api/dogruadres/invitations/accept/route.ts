import type { AuthenticatedMedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import type { AcceptInvitationBody } from "../../../../infrastructure/http/validators"
import { acceptInvitationWorkflow } from "../../../../workflows/dogruadres-access/accept-invitation"
import { verifiedEmailFor } from "../../../../modules/dogruadres-access/authorization/actor-email"

export const POST = async (req: AuthenticatedMedusaRequest<AcceptInvitationBody>, res: MedusaResponse) => {
  const email = await verifiedEmailFor(req)
  const { result } = await acceptInvitationWorkflow(req.scope).run({
    input: {
      token: req.validatedBody.token,
      email: email ?? "",
      email_verified: email !== null,
      actor: { actor_type: req.auth_context.actor_type, actor_id: req.auth_context.actor_id },
    },
  })
  res.json({ membership: { id: result.membership.id, organization_id: result.membership.organization_id, role: result.membership.role, status: result.membership.status } })
}
