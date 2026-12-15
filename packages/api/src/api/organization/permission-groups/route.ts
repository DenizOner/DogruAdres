import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { MedusaError } from "@medusajs/framework/utils"
import { z } from "@medusajs/framework/zod"
import { access, csrf, enabled, sessionToken } from "../../../infrastructure/http/security"
import { IdentityAccessDenied } from "../../../modules/dogruadres-access/sessions/identity-session"
import { PERMISSION_CATALOG, type OrganizationAction } from "../../../modules/dogruadres-access/authorization/role-action-policy"

// KM-01/KM-02/KM-03 (#780): company permission groups + three-option
// personal permissions. Only a current protected Owner may call any of
// these (enforced again in the service). No export endpoint exists.

export const AUTHENTICATE = false

const org = z.string().regex(/^daorg_[A-Za-z0-9_-]+$/)
const id = z.string().min(1).max(255)
const name = z.string().trim().min(1).max(120)
const actionEnum = z.enum(Object.keys(PERMISSION_CATALOG) as [OrganizationAction, ...OrganizationAction[]])
const actions = z.array(actionEnum).max(64)
const version = z.number().int().min(1).max(2147483646)

const createGroup = z.object({
  action: z.literal("create_group"),
  organization_id: org,
  name,
  actions,
}).strict()

const updateGroup = z.object({
  action: z.literal("update_group"),
  organization_id: org,
  group_id: id,
  name: name.optional(),
  actions: actions.optional(),
  expected_version: version,
}).strict()

const deleteGroup = z.object({
  action: z.literal("delete_group"),
  organization_id: org,
  group_id: id,
  expected_version: version,
}).strict()

const changeMember = z.object({
  action: z.literal("change_group_member"),
  organization_id: org,
  group_id: id,
  membership_id: id,
  change: z.enum(["add", "remove"]),
}).strict()

const setPersonal = z.object({
  action: z.literal("set_personal_permission"),
  organization_id: org,
  membership_id: id,
  permission_action: actionEnum,
  mode: z.enum(["allow", "deny", "inherit"]),
}).strict()

const input = z.union([createGroup, updateGroup, deleteGroup, changeMember, setPersonal])

function statusForError(error: unknown): { status: number; message: string } {
  if (error instanceof IdentityAccessDenied) return { status: 403, message: "Access denied" }
  if (error instanceof MedusaError) {
    if (error.type === MedusaError.Types.FORBIDDEN || error.type === MedusaError.Types.UNAUTHORIZED) {
      return { status: 403, message: "Access denied" }
    }
    if (error.type === MedusaError.Types.NOT_FOUND) return { status: 404, message: "Not found" }
    if (error.type === MedusaError.Types.INVALID_DATA) return { status: 400, message: "Invalid input" }
  }
  return { status: 503, message: "Unavailable" }
}

export const GET = async (req: MedusaRequest, res: MedusaResponse) => {
  res.setHeader("Cache-Control", "no-store")
  if (!enabled()) return res.status(503).json({ message: "Unavailable" })
  const parsed = org.safeParse(req.query.organization)
  const membershipParsed = req.query.membership_id === undefined
    ? null
    : id.safeParse(req.query.membership_id)
  if (!parsed.success || (membershipParsed !== null && !membershipParsed.success) ||
    Object.keys(req.query).length !== (membershipParsed ? 2 : 1)) {
    return res.status(400).json({ message: "Invalid input" })
  }
  try {
    if (membershipParsed) {
      const detail = await access(req).personalListEffectivePermissions(sessionToken(req), parsed.data, membershipParsed.data)
      if (!detail) return res.status(403).json({ message: "Access denied" })
      return res.json({ effective: detail })
    }
    const groups = await access(req).personalListPermissionGroups(sessionToken(req), parsed.data)
    if (!groups) return res.status(403).json({ message: "Access denied" })
    return res.json({ groups })
  } catch (error) {
    const { status, message } = statusForError(error)
    return res.status(status).json({ message })
  }
}

export const POST = async (req: MedusaRequest, res: MedusaResponse) => {
  res.setHeader("Cache-Control", "no-store")
  if (!enabled() || !(await csrf(req))) return res.status(403).json({ message: "Access denied" })
  const parsed = input.safeParse(req.body)
  if (!parsed.success) return res.status(400).json({ message: "Invalid input" })
  const service = access(req)
  const token = sessionToken(req)
  try {
    const data = parsed.data
    if (data.action === "create_group") {
      const group = await service.personalCreatePermissionGroup(token, {
        organization_id: data.organization_id,
        name: data.name,
        actions: data.actions as OrganizationAction[],
      })
      if (!group) return res.status(403).json({ message: "Access denied" })
      return res.status(201).json({ group })
    }
    if (data.action === "update_group") {
      const group = await service.personalUpdatePermissionGroup(token, {
        organization_id: data.organization_id,
        group_id: data.group_id,
        name: data.name,
        actions: data.actions as OrganizationAction[] | undefined,
        expected_version: data.expected_version,
      })
      if (!group) return res.status(403).json({ message: "Access denied" })
      return res.json({ group })
    }
    if (data.action === "delete_group") {
      const result = await service.personalDeletePermissionGroup(token, {
        organization_id: data.organization_id,
        group_id: data.group_id,
        expected_version: data.expected_version,
      })
      if (!result) return res.status(403).json({ message: "Access denied" })
      return res.json({ deleted: true, group_id: data.group_id })
    }
    if (data.action === "change_group_member") {
      const result = await service.personalChangePermissionGroupMembership(token, {
        action: data.change,
        organization_id: data.organization_id,
        group_id: data.group_id,
        membership_id: data.membership_id,
      })
      if (!result) return res.status(403).json({ message: "Access denied" })
      return res.json({ result })
    }
    const result = await service.personalSetPersonalPermission(token, {
      organization_id: data.organization_id,
      membership_id: data.membership_id,
      action: data.permission_action as OrganizationAction,
      mode: data.mode,
    })
    if (!result) return res.status(403).json({ message: "Access denied" })
    return res.json({ result })
  } catch (error) {
    const { status, message } = statusForError(error)
    return res.status(status).json({ message })
  }
}
