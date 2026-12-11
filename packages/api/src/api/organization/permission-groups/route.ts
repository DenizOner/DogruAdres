import type { MedusaRequest, MedusaResponse } from '@medusajs/framework/http'
import { MedusaError } from '@medusajs/framework/utils'
import { z } from '@medusajs/framework/zod'
import { access, csrf, enabled, sessionToken } from '../../../infrastructure/http/security'
import { IdentityAccessDenied } from '../../../modules/dogruadres-access/sessions/identity-session'

// #778 Slice 2: Foundation permission-group management (Owner-gated in the
// service). GET ?organization=…&mode=groups lists groups; GET
// ?organization=…&mode=effective&membership_id=… projects effective
// permissions for one member. POST actions are discriminated and strict.

const org = z.string().regex(/^daorg_[A-Za-z0-9_-]+$/)
const groupId = z.string().regex(/^dapgrp_[A-Za-z0-9_-]+$/)
const membershipId = z.string().min(1).max(255)
const groupName = z.string().trim().min(2).max(80)
const delegableAction = z.enum([
  'buyer.purchase', 'products.edit', 'store.application.draft.manage',
  'contacts.read', 'contacts.manage', 'inventory.read', 'inventory.manage',
  'organization.read', 'store.follow',
])

const createInput = z.object({ action: z.literal('create_group'), organization_id: org, name: groupName }).strict()
const renameInput = z.object({ action: z.literal('rename_group'), organization_id: org, group_id: groupId, name: groupName }).strict()
const deleteInput = z.object({ action: z.literal('delete_group'), organization_id: org, group_id: groupId }).strict()
const assignInput = z.object({ action: z.literal('assign_action'), organization_id: org, group_id: groupId, permission: delegableAction }).strict()
const unassignInput = z.object({ action: z.literal('unassign_action'), organization_id: org, group_id: groupId, permission: delegableAction }).strict()
const addMemberInput = z.object({ action: z.literal('add_member'), organization_id: org, group_id: groupId, membership_id: membershipId }).strict()
const removeMemberInput = z.object({ action: z.literal('remove_member'), organization_id: org, group_id: groupId, membership_id: membershipId }).strict()
const overrideInput = z.object({
  action: z.literal('set_override'), organization_id: org, membership_id: membershipId,
  permission: delegableAction, decision: z.enum(['allow', 'deny', 'inherit']),
}).strict()

const input = z.union([
  createInput, renameInput, deleteInput, assignInput, unassignInput,
  addMemberInput, removeMemberInput, overrideInput,
])

function statusForError(error: unknown): { status: number; message: string } {
  if (error instanceof IdentityAccessDenied) return { status: 403, message: 'Access denied' }
  if (error instanceof MedusaError) {
    if (error.type === MedusaError.Types.FORBIDDEN || error.type === MedusaError.Types.UNAUTHORIZED) {
      return { status: 403, message: 'Access denied' }
    }
    if (error.type === MedusaError.Types.NOT_FOUND) return { status: 404, message: 'Not found' }
    if (error.type === MedusaError.Types.INVALID_DATA) return { status: 400, message: 'Invalid input' }
  }
  return { status: 503, message: 'Unavailable' }
}

export const AUTHENTICATE = false

export const GET = async (req: MedusaRequest, res: MedusaResponse) => {
  res.setHeader('Cache-Control', 'no-store')
  if (!enabled()) return res.status(503).json({ message: 'Unavailable' })
  const id = org.safeParse(req.query.organization)
  const mode = req.query.mode
  if (!id.success || mode !== 'groups' && mode !== 'effective') {
    return res.status(400).json({ message: 'Invalid input' })
  }
  const allowed = mode === 'groups'
    ? new Set(['organization', 'mode'])
    : new Set(['organization', 'mode', 'membership_id'])
  if (Object.keys(req.query).some((k) => !allowed.has(k)) || Object.keys(req.query).length === 0) {
    return res.status(400).json({ message: 'Invalid input' })
  }
  try {
    const service = access(req)
    const token = sessionToken(req)
    if (mode === 'groups') {
      const result = await service.personalListPermissionGroups(token, id.data)
      return res.json(result)
    }
    const mid = membershipId.safeParse(req.query.membership_id)
    if (!mid.success) return res.status(400).json({ message: 'Invalid input' })
    const result = await service.personalEffectivePermissions(token, id.data, mid.data)
    return res.json(result)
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
  const data: any = parsed.data
  try {
    let result: unknown
    switch (data.action) {
      case 'create_group':
        result = await service.personalCreatePermissionGroup(token, data.organization_id, data.name)
        break
      case 'rename_group':
        result = await service.personalRenamePermissionGroup(token, data.organization_id, data.group_id, data.name)
        break
      case 'delete_group':
        result = await service.personalDeletePermissionGroup(token, data.organization_id, data.group_id)
        break
      case 'assign_action':
        result = await service.personalAssignGroupAction(token, data.organization_id, data.group_id, data.permission)
        break
      case 'unassign_action':
        result = await service.personalUnassignGroupAction(token, data.organization_id, data.group_id, data.permission)
        break
      case 'add_member':
        result = await service.personalAddGroupMember(token, data.organization_id, data.group_id, data.membership_id)
        break
      case 'remove_member':
        result = await service.personalRemoveGroupMember(token, data.organization_id, data.group_id, data.membership_id)
        break
      case 'set_override':
        result = await service.personalSetPersonalOverride(
          token, data.organization_id, data.membership_id, data.permission,
          data.decision === 'inherit' ? null : data.decision,
        )
        break
      default:
        return res.status(400).json({ message: 'Invalid input' })
    }
    return res.json({ result })
  } catch (error) {
    const { status, message } = statusForError(error)
    return res.status(status).json({ message })
  }
}
