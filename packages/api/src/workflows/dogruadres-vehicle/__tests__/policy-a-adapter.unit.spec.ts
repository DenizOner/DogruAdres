/* eslint-disable @typescript-eslint/no-explicit-any */
import { buildWorkflowPolicyAAdapter } from "../policy-a-adapter"
import { DOGRUADRES_ACCESS_MODULE } from "../../../modules/dogruadres-access/constants"

describe("buildWorkflowPolicyAAdapter (ADR-0007 L-point)", () => {
  function makeContainer(overrides: {
    person?: any
    org?: any
    membership?: any
    effectivePermission?: boolean
    permissionError?: boolean
  }) {
    const accessSvc = {
      resolvePersonForActor: jest.fn(async () =>
        "person" in overrides ? overrides.person : { id: "daper_1" }
      ),
      getOrganization: jest.fn(async () =>
        "org" in overrides ? overrides.org : { id: "daorg_1", status: "active" }
      ),
      getActiveMembership: jest.fn(async () =>
        "membership" in overrides
          ? overrides.membership
          : {
              id: "damem_1",
              organization_id: "daorg_1",
              person_id: "daper_1",
              role: "owner",
              status: "active",
              protected_owner: true,
            }
      ),
      personalEffectivePermission: jest.fn(async (_membershipId: string, action: string) => {
        if (overrides.permissionError) throw new Error("permission store unavailable")
        if (overrides.effectivePermission !== undefined) return overrides.effectivePermission
        const role = overrides.membership?.role ?? "owner"
        return role === "owner" || ["vehicle.read", "vehicle.create", "vehicle.update"].includes(action)
      }),
    }
    return {
      accessSvc,
      container: {
        resolve: jest.fn((token: string) => {
          if (token === DOGRUADRES_ACCESS_MODULE) return accessSvc
          throw new Error("UNKNOWN_MODULE")
        }),
      } as any,
    }
  }

  it("allows active protected owner at L-point for create/update/delete", async () => {
    const { container, accessSvc } = makeContainer({})
    const adapter = buildWorkflowPolicyAAdapter(container, {
      organization_id: "daorg_1",
      actor_type: "user",
      actor_id: "usr_1",
    })
    const res = await adapter("delete", "daorg_1")
    expect(res).toEqual({
      organizationId: "daorg_1",
      personId: "daper_1",
      actorType: "user",
      actorId: "usr_1",
      role: "owner",
    })
    expect(accessSvc.getActiveMembership).toHaveBeenCalledWith("daper_1", "daorg_1")
  })

  it("denies member on delete at L-point but allows create/update", async () => {
    const { container } = makeContainer({
      membership: {
        id: "damem_1",
        organization_id: "daorg_1",
        person_id: "daper_1",
        role: "member",
        status: "active",
        protected_owner: false,
      },
    })
    const adapter = buildWorkflowPolicyAAdapter(container, {
      organization_id: "daorg_1",
      actor_type: "user",
      actor_id: "usr_1",
    })
    await expect(adapter("create", "daorg_1")).resolves.toMatchObject({ role: "member" })
    await expect(adapter("delete", "daorg_1")).rejects.toThrow("VEHICLE_ACCESS_DENIED")
  })

  it("allows an active Member with a current vehicle.delete group permission at L-point", async () => {
    const { container, accessSvc } = makeContainer({
      effectivePermission: true,
      membership: {
        id: "damem_1",
        organization_id: "daorg_1",
        person_id: "daper_1",
        role: "member",
        status: "active",
        protected_owner: false,
      },
    })
    const adapter = buildWorkflowPolicyAAdapter(container, {
      organization_id: "daorg_1",
      actor_type: "user",
      actor_id: "usr_1",
    })
    await expect(adapter("delete", "daorg_1")).resolves.toMatchObject({
      organizationId: "daorg_1",
      role: "member",
    })
    expect(accessSvc.personalEffectivePermission).toHaveBeenCalledWith("damem_1", "vehicle.delete")
  })

  it("honors explicit personal deny for baseline create/update at the L-point", async () => {
    const { container } = makeContainer({
      effectivePermission: false,
      membership: {
        id: "damem_1",
        organization_id: "daorg_1",
        person_id: "daper_1",
        role: "member",
        status: "active",
        protected_owner: false,
      },
    })
    const adapter = buildWorkflowPolicyAAdapter(container, {
      organization_id: "daorg_1",
      actor_type: "user",
      actor_id: "usr_1",
    })
    await expect(adapter("create", "daorg_1")).rejects.toThrow("VEHICLE_ACCESS_DENIED")
    await expect(adapter("update", "daorg_1")).rejects.toThrow("VEHICLE_ACCESS_DENIED")
  })

  it("fails closed when membership is revoked before L-point", async () => {
    const { container } = makeContainer({ membership: null })
    const adapter = buildWorkflowPolicyAAdapter(container, {
      organization_id: "daorg_1",
      actor_type: "user",
      actor_id: "usr_1",
    })
    await expect(adapter("update", "daorg_1")).rejects.toThrow("VEHICLE_ACCESS_DENIED")
  })

  it("fails closed when owner is not protected_owner", async () => {
    const { container } = makeContainer({
      membership: {
        id: "damem_1",
        organization_id: "daorg_1",
        person_id: "daper_1",
        role: "owner",
        status: "active",
        protected_owner: false,
      },
    })
    const adapter = buildWorkflowPolicyAAdapter(container, {
      organization_id: "daorg_1",
      actor_type: "user",
      actor_id: "usr_1",
    })
    await expect(adapter("create", "daorg_1")).rejects.toThrow("VEHICLE_ACCESS_DENIED")
  })

  it("fails closed for an unsupported membership role", async () => {
    const { container, accessSvc } = makeContainer({
      membership: {
        id: "damem_1",
        organization_id: "daorg_1",
        person_id: "daper_1",
        role: "auditor",
        status: "active",
        protected_owner: false,
      },
    })
    const adapter = buildWorkflowPolicyAAdapter(container, {
      organization_id: "daorg_1",
      actor_type: "user",
      actor_id: "usr_1",
    })
    await expect(adapter("create", "daorg_1")).rejects.toThrow("VEHICLE_ACCESS_DENIED")
    expect(accessSvc.personalEffectivePermission).not.toHaveBeenCalled()
  })

  it("fails closed on organization mismatch", async () => {
    const { container } = makeContainer({})
    const adapter = buildWorkflowPolicyAAdapter(container, {
      organization_id: "daorg_1",
      actor_type: "user",
      actor_id: "usr_1",
    })
    await expect(adapter("create", "daorg_other")).rejects.toThrow("VEHICLE_ACCESS_DENIED")
  })


it("fails closed when the live permission evaluator throws", async () => {
  const { container } = makeContainer({
    permissionError: true,
    membership: {
      id: "damem_1",
      organization_id: "daorg_1",
      person_id: "daper_1",
      role: "member",
      status: "active",
      protected_owner: false,
    },
  })
  const adapter = buildWorkflowPolicyAAdapter(container, {
    organization_id: "daorg_1",
    actor_type: "user",
    actor_id: "usr_1",
  })
  await expect(adapter("update", "daorg_1")).rejects.toThrow("VEHICLE_ACCESS_DENIED")
})

})
