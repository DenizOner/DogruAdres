import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { access, enabled, sessionToken } from "../../../infrastructure/http/security"
import { IdentityAccessDenied } from "../../../modules/dogruadres-access/sessions/identity-session"

// #482 Aşama 3: Moved from /personal/organization-stores → /organization/stores

export const AUTHENTICATE = false

/**
 * B22 initial read-only platform-approved Organization -> marketplace Seller view.
 * No native JWT leaves the server. Never use a native SellerMember join as
 * proof of the approved Organization→Store association. No purchase, Store mutation or grant is exposed.
 */
export const GET = async (req: MedusaRequest, res: MedusaResponse) => {
  res.setHeader("Cache-Control", "no-store")
  if (!enabled()) return res.status(503).json({ message: "Unavailable" })
  const organization = req.query.organization
  // An explicit rename-only scope is never a commercial Store selector.
  const renameOnly=req.query.purpose==="rename"
  if (Object.keys(req.query).some(k => !["organization","purpose"].includes(k)) ||
      (req.query.purpose!==undefined&&!renameOnly) ||
      typeof organization !== "string" ||
      !/^daorg_[A-Za-z0-9_-]{1,80}$/.test(organization) ||
      req.headers["x-seller-id"] !== undefined)
    return res.status(400).json({ message: "Invalid context" })
  const svc = access(req), token = sessionToken(req)
  try {
    const decision = renameOnly?
      await svc.personalStoreRenameCandidateIds(token,organization):
      await svc.personalLegalSellerIds(token, organization)
    if (!decision) return res.status(403).json({ message: "Access denied" })
    const binding = await svc.personalActorBinding(token, "member")
    if (!binding || binding.revoked_at || binding.person_id !== decision.person_id)
      return res.status(403).json({ message: "Access denied" })

    // No early disclosure: all native reads use project-owned candidate IDs
    // and fresh module service, rather than cached vendor Query authorization.
    const native = req.scope.resolve<{
      listMembers(filters: object): Promise<any[]>
      listSellerMembers(filters: object): Promise<any[]>
      listSellers(filters: object): Promise<any[]>
    }>("seller")
    const members = await native.listMembers({ id: binding.actor_id, is_active: true })
    if (members.length !== 1) return res.status(403).json({ message: "Access denied" })
    const sellers: { id: string; name: string; status?: "open"|"suspended" }[] = []
    for (const id of decision.seller_ids) {
      const [relations, accounts] = await Promise.all([
        native.listSellerMembers({ member_id: binding.actor_id, seller_id: id }),
        native.listSellers({ id })
      ])
      // The generic picker MUST remain open-only. Suspended Sellers are
      // exposed only through the protected Owner's rename-only scope.
      // Neither result creates a Store/commerce authorization.
      const nativeStatus=accounts[0]?.status
      if (relations.length !== 1 || accounts.length !== 1 ||
          accounts[0].id !== id ||
          !(renameOnly?["open","suspended"].includes(nativeStatus):
            nativeStatus==="open") ||
          !accounts[0].approved_at) continue
      // Only the private Owner rename scope may show an Owner-paused Store.
      if(!renameOnly&&!await svc.storeOwnerPauseAcceptingOrders([id]))continue
      sellers.push(renameOnly?
        {id,name:String(accounts[0].name??""),status:nativeStatus}:
        {id,name:String(accounts[0].name??"")})
    }
    // Revocation, Organization switch, association reassignment and session
    // expiry between module reads must not reveal a stale scope.
    const final = renameOnly?
      await svc.personalStoreRenameCandidateIds(token,organization):
      await svc.personalLegalSellerIds(token, organization)
    if (!final || final.person_id !== decision.person_id ||
        final.seller_ids.length !== decision.seller_ids.length ||
        final.seller_ids.some((id,i) => id !== decision.seller_ids[i]))
      return res.status(403).json({ message: "Access denied" })

    // Native Member/Seller status can change independently of Foundation.
    // Recheck the actor and every about-to-be-returned Store at the response
    // boundary; never treat a past native read as a durable access grant.
    // This is a read-only, two-module revalidation, NOT an atomic cross-module
    // revocation guarantee (that requires separate full-runtime acceptance).
    const lastBinding = await svc.personalActorBinding(token, "member")
    if (!lastBinding || lastBinding.revoked_at ||
        lastBinding.person_id !== decision.person_id ||
        lastBinding.actor_id !== binding.actor_id)
      return res.status(403).json({ message: "Access denied" })
    const lastMember = await native.listMembers({ id: binding.actor_id, is_active: true })
    if (lastMember.length !== 1 || lastMember[0].id !== binding.actor_id)
      return res.status(403).json({ message: "Access denied" })
    for (const item of sellers) {
      const [lastRelation,lastSeller] = await Promise.all([
        native.listSellerMembers({ member_id: binding.actor_id, seller_id: item.id }),
        native.listSellers({ id: item.id })
      ])
      if (lastRelation.length !== 1 || lastSeller.length !== 1 ||
          lastRelation[0].member_id !== binding.actor_id ||
          lastRelation[0].seller_id !== item.id ||
          lastSeller[0].id !== item.id ||
          (renameOnly?lastSeller[0].status!==item.status:
            lastSeller[0].status!=="open") ||
          !lastSeller[0].approved_at ||
        (!renameOnly&&!await svc.storeOwnerPauseAcceptingOrders([item.id])))
        return res.status(403).json({ message: "Access denied" })
    }
    return res.status(200).json({ organization_id: organization, stores: sellers })
  } catch (e) {
    if (e instanceof IdentityAccessDenied) return res.status(403).json({ message: "Access denied" })
    return res.status(503).json({ message: "Unavailable" })
  }
}
