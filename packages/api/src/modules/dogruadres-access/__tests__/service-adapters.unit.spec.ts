import type { Context } from "@medusajs/framework/types"
import AccessService from "../service"
import { PermissionGroupOperations } from "../authorization/permission-groups"
import { OwnerRemovalOperations } from "../authorization/owner-removals"
import { AccountLifecycleOperations } from "../platform/account-lifecycle"
import { ExceptionalRecoveryOperations } from "../platform/exceptional-recovery"
import { EmailChangeOperations } from "../platform/email-change"
import { OrganizationMembershipOperations } from "../memberships/organization-membership-operations"

function serviceFixture() {
  return Object.create(AccessService.prototype) as AccessService
}

describe("DogruadresAccessModuleService operation adapters", () => {
  afterEach(() => jest.restoreAllMocks())

  it("constructs the permission-group, owner-removal and account-lifecycle adapters with the service audit writer", () => {
    const service = serviceFixture()

    const permissionGroups = Reflect.get(service, "permissionGroups_").call(service)
    const ownerRemovals = Reflect.get(service, "ownerRemovals_").call(service)
    const accountLifecycle = Reflect.get(service, "accountLifecycle_").call(service)

    expect(permissionGroups).toBeInstanceOf(PermissionGroupOperations)
    expect(ownerRemovals).toBeInstanceOf(OwnerRemovalOperations)
    expect(accountLifecycle).toBeInstanceOf(AccountLifecycleOperations)
  })

  it("delegates invitation create, revoke and accept through the typed Organization membership adapter", async () => {
    const service = serviceFixture()
    const context = { transactionManager: { execute: jest.fn() } } as unknown as Context
    const createInput = {
      organization_id: "daorg_company",
      actor_person_id: "daprs_owner",
      actor_type: "user",
      actor_id: "usr_owner",
      email: "member@example.test",
      role: "member" as const,
    }
    const revokeInput = {
      organization_id: "daorg_company",
      invitation_id: "dainvitation_1",
      actor_person_id: "daprs_owner",
      actor_type: "user",
      actor_id: "usr_owner",
    }
    const acceptInput = {
      token: "invitation-token",
      email: "member@example.test",
      email_verified: true,
      actor: { actor_type: "user", actor_id: "usr_member" },
    }
    const createResult = { id: "dainvitation_1" }
    const revokeResult = { revoked: true }
    const acceptResult = { membership_id: "damem_member" }

    const create = jest.spyOn(OrganizationMembershipOperations.prototype, "createOrganizationInvitation")
      .mockResolvedValue(createResult as never)
    const revoke = jest.spyOn(OrganizationMembershipOperations.prototype, "revokeOrganizationInvitation")
      .mockResolvedValue(revokeResult as never)
    const accept = jest.spyOn(OrganizationMembershipOperations.prototype, "acceptOrganizationInvitation")
      .mockResolvedValue(acceptResult as never)

    await expect(service.createOrganizationInvitation(createInput, context)).resolves.toBe(createResult)
    await expect(service.revokeOrganizationInvitation(revokeInput, context)).resolves.toBe(revokeResult)
    await expect(service.acceptOrganizationInvitation(acceptInput, context)).resolves.toBe(acceptResult)

    // Exercise the service defaults too: the @MedusaContext parameter must
    // preserve a valid empty transaction context when no context is supplied.
    await expect(service.createOrganizationInvitation(createInput)).resolves.toBe(createResult)
    await expect(service.revokeOrganizationInvitation(revokeInput)).resolves.toBe(revokeResult)
    await expect(service.acceptOrganizationInvitation(acceptInput)).resolves.toBe(acceptResult)

    expect(create).toHaveBeenNthCalledWith(1, createInput, context)
    expect(revoke).toHaveBeenNthCalledWith(1, revokeInput, context)
    expect(accept).toHaveBeenNthCalledWith(1, acceptInput, context)
    expect(create).toHaveBeenNthCalledWith(2, createInput, {})
    expect(revoke).toHaveBeenNthCalledWith(2, revokeInput, {})
    expect(accept).toHaveBeenNthCalledWith(2, acceptInput, {})
  })

  it("routes email-change request, apply and cancel through the transaction-bound adapter", async () => {
    const service = serviceFixture()
    const context = { transactionManager: { execute: jest.fn() } } as unknown as Context
    const container = { resolve: jest.fn() }
    const requestResult = { id: "email_change_request" }
    const applyResult = { changed: true }
    const cancelResult = { cancelled: true }
    const request = jest.spyOn(EmailChangeOperations.prototype, "personalRequestEmailChange")
      .mockResolvedValue(requestResult as never)
    const apply = jest.spyOn(EmailChangeOperations.prototype, "personalApplyEmailChange")
      .mockResolvedValue(applyResult as never)
    const cancel = jest.spyOn(EmailChangeOperations.prototype, "personalCancelEmailChange")
      .mockResolvedValue(cancelResult as never)

    const adapter = Reflect.get(service, "emailChange_").call(service, container)
    expect(adapter).toBeInstanceOf(EmailChangeOperations)

    await expect(service.personalRequestEmailChange(
      "synthetic-token", { new_email: "new@example.test" }, context, container,
    )).resolves.toBe(requestResult)
    await expect(service.personalApplyEmailChange(
      "synthetic-token", { change_id: "change_1", verify_token: "verify_1" }, context, container,
    )).resolves.toBe(applyResult)
    await expect(service.personalCancelEmailChange(
      "synthetic-token", { change_id: "change_1" }, context,
    )).resolves.toBe(cancelResult)

    expect(request).toHaveBeenCalledWith(
      "synthetic-token", { new_email: "new@example.test" }, context, container,
    )
    expect(apply).toHaveBeenCalledWith(
      "synthetic-token", { change_id: "change_1", verify_token: "verify_1" }, context, container,
    )
    expect(cancel).toHaveBeenCalledWith(
      "synthetic-token", { change_id: "change_1" }, context,
    )
  })

  it("delegates exceptional-recovery consume with its exact transaction and container context", async () => {
    const service = serviceFixture()
    const context = { transactionManager: { execute: jest.fn() } } as unknown as Context
    const container = { resolve: jest.fn() }
    const result = { consumed: true }
    const consume = jest.spyOn(
      ExceptionalRecoveryOperations.prototype,
      "personalConsumeExceptionalRecovery",
    ).mockResolvedValue(result as never)

    await expect(service.personalConsumeExceptionalRecovery(
      "synthetic-token", { request_id: "recovery_1" }, context, container,
    )).resolves.toBe(result)
    expect(consume).toHaveBeenCalledWith(
      "synthetic-token", { request_id: "recovery_1" }, context, container,
    )
  })

  it("delegates exceptional-recovery requests with the exact transaction context", async () => {
    const service = serviceFixture()
    const context = { transactionManager: { execute: jest.fn() } } as unknown as Context
    const result = { id: "recovery_request_unit" }
    const request = jest.spyOn(
      ExceptionalRecoveryOperations.prototype,
      "personalRequestExceptionalRecovery",
    ).mockResolvedValue(result as never)

    await expect(service.personalRequestExceptionalRecovery("synthetic-token", context)).resolves.toBe(result)
    expect(request).toHaveBeenCalledWith("synthetic-token", context)
  })
})
