import type { Context } from "@medusajs/framework/types"
import AccessService from "../service"
import { PermissionGroupOperations } from "../authorization/permission-groups"
import { OwnerRemovalOperations } from "../authorization/owner-removals"
import { AccountLifecycleOperations } from "../platform/account-lifecycle"
import { ExceptionalRecoveryOperations } from "../platform/exceptional-recovery"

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
