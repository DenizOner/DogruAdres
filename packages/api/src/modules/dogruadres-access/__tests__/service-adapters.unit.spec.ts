import type { Context } from "@medusajs/framework/types"
import AccessService from "../service"
import { PermissionGroupOperations } from "../authorization/permission-groups"
import { OwnerRemovalOperations } from "../authorization/owner-removals"
import { AccountLifecycleOperations } from "../platform/account-lifecycle"
import { ExceptionalRecoveryOperations } from "../platform/exceptional-recovery"
import { EmailChangeOperations } from "../platform/email-change"
import { OrganizationMembershipOperations } from "../memberships/organization-membership-operations"
import { PlatformStaffOperations } from "../platform/staff-grants"

function serviceFixture() {
  const service = Object.create(AccessService.prototype) as AccessService
  // Medusa's InjectTransactionManager wrapper opens a transaction from the
  // service's baseRepository_ when a caller relies on its default context.
  // This small adapter models that public framework contract for unit tests.
  const transactionManager = {
    execute: jest.fn(),
    flush: jest.fn(async () => undefined),
  }
  const transaction = jest.fn(async <T,>(
    callback: (manager: typeof transactionManager) => Promise<T>,
  ) => callback(transactionManager))
  Object.defineProperty(service, "baseRepository_", {
    configurable: true,
    value: { transaction },
  })
  return service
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


    expect(create).toHaveBeenNthCalledWith(1, createInput, context)
    expect(revoke).toHaveBeenNthCalledWith(1, revokeInput, context)
    expect(accept).toHaveBeenNthCalledWith(1, acceptInput, context)

    // Without an explicit context the Medusa decorator must open a real
    // transaction through baseRepository_ and pass its manager to the adapter.
    await expect(service.createOrganizationInvitation(createInput)).resolves.toBe(createResult)
    await expect(service.revokeOrganizationInvitation(revokeInput)).resolves.toBe(revokeResult)
    await expect(service.acceptOrganizationInvitation(acceptInput)).resolves.toBe(acceptResult)
    expect(create).toHaveBeenNthCalledWith(2, createInput, expect.objectContaining({ transactionManager: expect.any(Object) }))
    expect(revoke).toHaveBeenNthCalledWith(2, revokeInput, expect.objectContaining({ transactionManager: expect.any(Object) }))
    expect(accept).toHaveBeenNthCalledWith(2, acceptInput, expect.objectContaining({ transactionManager: expect.any(Object) }))
    const repository = Reflect.get(service, "baseRepository_") as { transaction: jest.Mock }
    expect(repository.transaction).toHaveBeenCalledTimes(3)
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

    // The decorator owns the no-context path and opens a transaction on
    // baseRepository_; exercise it without weakening the service contract.
    await expect(service.personalRequestEmailChange(
      "synthetic-token", { new_email: "new@example.test" }, undefined, container,
    )).resolves.toBe(requestResult)
    await expect(service.personalApplyEmailChange(
      "synthetic-token", { change_id: "change_1", verify_token: "verify_1" }, undefined, container,
    )).resolves.toBe(applyResult)
    expect(request).toHaveBeenNthCalledWith(
      2, "synthetic-token", { new_email: "new@example.test" },
      expect.objectContaining({ transactionManager: expect.any(Object) }), container,
    )
    expect(apply).toHaveBeenNthCalledWith(
      2, "synthetic-token", { change_id: "change_1", verify_token: "verify_1" },
      expect.objectContaining({ transactionManager: expect.any(Object) }), container,
    )
    const repository = Reflect.get(service, "baseRepository_") as { transaction: jest.Mock }
    expect(repository.transaction).toHaveBeenCalledTimes(2)
  })

  it("acquires Job Board authorization locks through the Access transaction adapter", async () => {
    const service = serviceFixture()
    const execute = jest.fn().mockResolvedValue([])
    const context = { transactionManager: { execute } } as unknown as Context

    await expect(service.personalLockJobAuthorizationScope(
      "daprs_target", "daorg_company", context,
    )).resolves.toBe(true)
    expect(execute).toHaveBeenNthCalledWith(
      1, "select pg_advisory_xact_lock(hashtext('da-permission-group'),hashtext(?))", ["daorg_company"],
    )
    expect(execute).toHaveBeenNthCalledWith(
      2, "select pg_advisory_xact_lock(hashtext('dogruadres-membership'),hashtext(?))",
      [JSON.stringify(["daprs_target","daorg_company"])],
    )

    await expect(service.personalLockJobAuthorizationScope(
      "invalid", "daorg_company", context,
    )).resolves.toBe(false)
    expect(execute).toHaveBeenCalledTimes(2)
  })

  it("creates the platform staff-grant adapter through the public service delegate", async () => {
    const service = serviceFixture()
    const context = { transactionManager: { execute: jest.fn() } } as unknown as Context
    const result = { id: "dastaff_service_adapter" }
    const input = { person_id: "daprs_target", task: "job.moderate" as const, reason: "Moderate Job Board listings" }
    const assign = jest.spyOn(PlatformStaffOperations.prototype, "personalAssignStaffGrant")
      .mockResolvedValue(result as never)

    await expect(service.personalAssignStaffGrant("synthetic-token", input, context)).resolves.toBe(result)
    expect(assign).toHaveBeenCalledWith("synthetic-token", input, context)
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

    // The decorated method must still open the repository transaction when
    // its caller omits Context but supplies the optional operation container.
    await expect(service.personalConsumeExceptionalRecovery(
      "synthetic-token", { request_id: "recovery_1" }, undefined, container,
    )).resolves.toBe(result)
    expect(consume).toHaveBeenNthCalledWith(
      2, "synthetic-token", { request_id: "recovery_1" },
      expect.objectContaining({ transactionManager: expect.any(Object) }), container,
    )
    const repository = Reflect.get(service, "baseRepository_") as { transaction: jest.Mock }
    expect(repository.transaction).toHaveBeenCalledTimes(1)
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

describe("PlatformStaffOperations audit writer constructor boundary", () => {
  it("requires the canonical audit writer immediately when the adapter is constructed", () => {
    const writer = jest.fn(async () => [{ id: "daaud_platform_writer" }])
    const operations = new PlatformStaffOperations(writer)

    expect(operations).toBeInstanceOf(PlatformStaffOperations)
    expect(() => new PlatformStaffOperations(undefined as never)).toThrow(
      "PlatformStaffOperations requires the canonical audit writer",
    )
    expect(() => new PlatformStaffOperations(null as never)).toThrow(
      "PlatformStaffOperations requires the canonical audit writer",
    )
  })
})

})
