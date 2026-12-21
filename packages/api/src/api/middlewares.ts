import { authenticate, defineMiddlewares } from "@medusajs/medusa"
import { errorHandler, validateAndTransformBody } from "@medusajs/framework/http"
import { applyApiResponseSecurityHeaders, nativeIngress } from "../infrastructure/http/security"
import {
  acceptInvitationBody,
  changeMembershipBody,
  createInvitationBody,
  provisionOrganizationBody,
  createVehicleBody,
  updateVehicleBody,
} from "../infrastructure/http/validators"

export default defineMiddlewares({
  errorHandler: (error,req,res,next) => {
    applyApiResponseSecurityHeaders(req,res)
    const p = req.path.toLowerCase()
    if(p==="/personal"||p.startsWith("/personal/")||p==="/organization"||p.startsWith("/organization/")||p==="/platform"||p.startsWith("/platform/")) {
      res.setHeader("Cache-Control","no-store")
      if(error?.status===413 || error?.type==="entity.too.large") {
        res.status(413).json({message:"Payload too large"})
        return
      }
      const denial=error?.name==="IdentityAccessDenied" || error?.message==="Access denied" || ["unauthorized","forbidden","not_allowed"].includes(error?.type)
      const status=error?.type==="invalid_data"?400:["forbidden","not_allowed"].includes(error?.type)?403:error?.type==="not_found"?404:denial?401:503
      res.status(status).json({message:status===400?"Invalid input":status===404?"Not found":denial?"Access denied":"Service unavailable"})
      return
    }
    return errorHandler()(error,req,res,next)
  },
  routes: [
    { matcher: "/*", middlewares: [nativeIngress] },
    {
      matcher: "/personal/organization-applications",
      methods: ["POST"],
      bodyParser: { sizeLimit: "15mb" },
    },
    {
      matcher: "/admin/dogruadres/organizations",
      methods: ["POST"],
      middlewares: [
        authenticate("user", ["session", "bearer"]),
        validateAndTransformBody(provisionOrganizationBody),
      ],
    },
    {
      matcher: "/dogruadres/organizations/:id/memberships/:membership_id",
      methods: ["POST"],
      middlewares: [
        authenticate(["user", "member", "customer"], ["session", "bearer"]),
        validateAndTransformBody(changeMembershipBody),
      ],
    },
    {
      matcher: "/dogruadres/organizations/:id/invitations",
      methods: ["POST"],
      middlewares: [
        authenticate(["user", "member", "customer"], ["session", "bearer"]),
        validateAndTransformBody(createInvitationBody),
      ],
    },
    {
      matcher: "/dogruadres/organizations/:id/invitations/:invitation_id",
      methods: ["DELETE"],
      middlewares: [authenticate(["user", "member", "customer"], ["session", "bearer"])],
    },
    {
      matcher: "/dogruadres/organizations/:id/vehicles",
      methods: ["POST"],
      middlewares: [
        authenticate(["user", "member", "customer"], ["session", "bearer"]),
        validateAndTransformBody(createVehicleBody),
      ],
    },
    {
      matcher: "/dogruadres/organizations/:id/vehicles/:vehicle_id",
      methods: ["PATCH"],
      middlewares: [
        authenticate(["user", "member", "customer"], ["session", "bearer"]),
        validateAndTransformBody(updateVehicleBody),
      ],
    },
    {
      matcher: "/dogruadres/organizations/:id/vehicles/:vehicle_id",
      methods: ["DELETE"],
      middlewares: [authenticate(["user", "member", "customer"], ["session", "bearer"])],
    },
    {
      matcher: "/dogruadres/organizations/*",
      methods: ["GET"],
      middlewares: [authenticate(["user", "member", "customer"], ["session", "bearer"])],
    },
    {
      matcher: "/dogruadres/invitations/accept",
      methods: ["POST"],
      middlewares: [
        authenticate(["user", "member", "customer"], ["session", "bearer"]),
        validateAndTransformBody(acceptInvitationBody),
      ],
    },
  ],
})
