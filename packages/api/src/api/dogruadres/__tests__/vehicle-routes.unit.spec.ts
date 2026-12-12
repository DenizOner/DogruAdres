import { GET as listVehicles, POST as createVehicle } from "../organizations/[id]/vehicles/route"
import { GET as getVehicle, PATCH as updateVehicle, DELETE as deleteVehicle } from "../organizations/[id]/vehicles/[vehicle_id]/route"
import { MedusaError, createMedusaContainer } from "@medusajs/framework/utils"
import { DOGRUADRES_ACCESS_MODULE } from "../../../modules/dogruadres-access/constants"
import { DOGRUADRES_VEHICLE_MODULE } from "../../../modules/dogruadres-vehicle/constants"

function mockReq(opts: {
  orgId: string
  vehicleId?: string
  actorId?: string
  actorType?: "user" | "member" | "customer"
  personId?: string
  role?: "owner" | "admin" | "member"
  /** Set to override default (owner→true, others→false) */
  protectedOwner?: boolean
  body?: any
  membershipStatus?: "active" | "revoked"
  vehicleInDb?: any
}) {
  const orgId = opts.orgId
  const actorId = opts.actorId || "user_1"
  const actorType = opts.actorType || "user"
  const personId = opts.personId || "person_1"
  const role = opts.role || "owner"
  const membershipStatus = opts.membershipStatus || "active"
  const protectedOwner = opts.protectedOwner !== undefined ? opts.protectedOwner : role === "owner"

  const mockAccessService = {
    resolvePersonForActor: jest.fn(async () => ({ id: personId })),
    getActiveMembership: jest.fn(async (pId: string, oId: string) => {
      if (pId === personId && oId === orgId && membershipStatus === "active") {
        return {
          id: "damem_1",
          organization_id: orgId,
          person_id: personId,
          role,
          status: "active",
          protected_owner: protectedOwner,
        }
      }
      return null
    }),
    getOrganization: jest.fn(async (oId: string) => {
      if (oId === orgId) return { id: orgId, status: "active" }
      return null
    }),
    currentProtectedOwner: jest.fn(async () => true),
    personalEffectivePermission: jest.fn(async () => false),
  }

  const defaultVehicle = opts.vehicleInDb !== undefined ? opts.vehicleInDb : {
    id: opts.vehicleId || "daveh_1",
    organization_id: orgId,
    plate: "34 ABC 123",
    plate_key: "34ABC123",
    vin: "WVWZZZ1JZXW000001",
    vin_key: "WVWZZZ1JZXW000001",
    label: "Company Van",
    make: "VW",
    model: "Transporter",
    model_year: 2022,
    created_at: new Date(),
    updated_at: new Date(),
    deleted_at: null,
  }

  const mockVehicleService = {
    baseRepository_: {
      transaction: jest.fn(async (task: any) => {
        const mockManager = { execute: jest.fn() }
        return await task(mockManager)
      }),
    },
    listLiveVehicles: jest.fn(async (oId: string) => (oId === orgId ? [defaultVehicle] : [])),
    getLiveVehicle: jest.fn(async (oId: string, vId: string) => {
      if (oId === orgId && defaultVehicle && defaultVehicle.id === vId) return defaultVehicle
      return null
    }),
    createVehicle: jest.fn(async (oId: string, data: any) => ({
      id: "daveh_created",
      organization_id: oId,
      ...data,
      plate_key: data.plate?.replace(/\s+/g, "").toUpperCase() || null,
      vin_key: data.vin?.trim().toUpperCase() || null,
      created_at: new Date(),
      updated_at: new Date(),
    })),
    updateVehicle: jest.fn(async (oId: string, vId: string, data: any) => ({
      ...defaultVehicle,
      ...data,
      updated_at: new Date(),
    })),
    deleteVehicle: jest.fn(async (_oId: string, _vId: string) => undefined),
  }

  const scope = createMedusaContainer()
  scope.register({
    [DOGRUADRES_ACCESS_MODULE]: { resolve: () => mockAccessService },
    [DOGRUADRES_VEHICLE_MODULE]: { resolve: () => mockVehicleService },
  })

  const req: any = {
    params: { id: orgId, vehicle_id: opts.vehicleId },
    auth_context: { actor_id: actorId, actor_type: actorType },
    body: opts.body,
    validatedBody: opts.body,
    scope,
  }

  const res: any = {
    statusCode: 200,
    setHeader: jest.fn(),
    status(code: number) {
      this.statusCode = code
      return this
    },
    json: jest.fn((payload) => payload),
  }

  return { req, res, mockAccessService, mockVehicleService }
}

describe("Vehicle HTTP API Routes and Policy Enforcement", () => {
  describe("GET /dogruadres/organizations/:id/vehicles (List)", () => {
    it.each(["owner", "admin", "member"] as const)("allows active %s to list vehicles", async (role) => {
      const { req, res } = mockReq({ orgId: "daorg_abc", role })
      await listVehicles(req, res)
      expect(res.json).toHaveBeenCalledTimes(1)
      const data = res.json.mock.calls[0][0]
      expect(data.vehicles).toHaveLength(1)
      expect(data.vehicles[0].plate).toBe("34 ABC 123")
    })

    it("rejects an actor who is not a member of the organization", async () => {
      const { req, res } = mockReq({ orgId: "daorg_abc", membershipStatus: "revoked" })
      await expect(listVehicles(req, res)).rejects.toThrow(MedusaError)
    })
  })

  describe("POST /dogruadres/organizations/:id/vehicles (Create)", () => {
    it.each(["owner", "admin", "member"] as const)("allows active %s to create a vehicle", async (role) => {
      const { req, res } = mockReq({
        orgId: "daorg_abc",
        role,
        body: { plate: "34 DEF 456", make: "Toyota", model: "Corolla", model_year: 2021 },
      })
      await createVehicle(req, res)
      expect(res.statusCode).toBe(201)
      expect(res.json).toHaveBeenCalledTimes(1)
      const data = res.json.mock.calls[0][0]
      expect(data.vehicle.id).toBe("daveh_created")
      expect(data.vehicle.organization_id).toBe("daorg_abc")
    })

    it("rejects cross-organization vehicle creation", async () => {
      const { req, res } = mockReq({ orgId: "daorg_other", membershipStatus: "revoked", body: { plate: "34" } })
      await expect(createVehicle(req, res)).rejects.toThrow(MedusaError)
    })
  })

  describe("GET /dogruadres/organizations/:id/vehicles/:vehicle_id (Detail)", () => {
    it.each(["owner", "admin", "member"] as const)("allows active %s to view vehicle detail", async (role) => {
      const { req, res } = mockReq({ orgId: "daorg_abc", vehicleId: "daveh_1", role })
      await getVehicle(req, res)
      expect(res.json).toHaveBeenCalledTimes(1)
      const data = res.json.mock.calls[0][0]
      expect(data.vehicle.id).toBe("daveh_1")
    })

    it("returns 404 when vehicle is not found in the organization", async () => {
      const { req, res } = mockReq({ orgId: "daorg_abc", vehicleId: "daveh_999", vehicleInDb: null })
      await expect(getVehicle(req, res)).rejects.toThrow("Vehicle not found")
    })
  })

  describe("PATCH /dogruadres/organizations/:id/vehicles/:vehicle_id (Update)", () => {
    it.each(["owner", "admin", "member"] as const)("allows active %s to update vehicle", async (role) => {
      const { req, res } = mockReq({
        orgId: "daorg_abc",
        vehicleId: "daveh_1",
        role,
        body: { label: "Updated Fleet Name" },
      })
      await updateVehicle(req, res)
      expect(res.json).toHaveBeenCalledTimes(1)
      const data = res.json.mock.calls[0][0]
      expect(data.vehicle.label).toBe("Updated Fleet Name")
    })
  })

  describe("DELETE /dogruadres/organizations/:id/vehicles/:vehicle_id (Soft-delete)", () => {
    it("allows active Owner to delete vehicle", async () => {
      const { req, res } = mockReq({ orgId: "daorg_abc", vehicleId: "daveh_1", role: "owner" })
      await deleteVehicle(req, res)
      expect(res.json).toHaveBeenCalledWith({ deleted: true, id: "daveh_1" })
    })

    it("DENIES legacy Admin vehicle delete without an effective KM-03 grant (#780 KM-04/KM-07)", async () => {
      // Approved 06.11 (#253/6669852606 §B): company "Admin" is not a role;
      // the label alone never grants vehicle.delete. A KM-02/KM-03 group
      // or personal grant proven by personalEffectivePermission is the
      // only non-Owner path (covered by the grant-wiring tests).
      const { req, res } = mockReq({ orgId: "daorg_abc", vehicleId: "daveh_1", role: "admin" })
      await expect(deleteVehicle(req, res)).rejects.toThrow(MedusaError)
      expect(res.setHeader).toHaveBeenCalledWith("Cache-Control", "no-store")
    })

    it("STRICTLY DENIES active Member from deleting vehicle (V-03 / DA-AUTO-006)", async () => {
      const { req, res } = mockReq({ orgId: "daorg_abc", vehicleId: "daveh_1", role: "member" })
      await expect(deleteVehicle(req, res)).rejects.toThrow(MedusaError)
      expect(res.setHeader).toHaveBeenCalledWith("Cache-Control", "no-store")
    })
  })

  // ── Ownership boundary: unprotected Owner is denied (V-04) ─────────────────
  describe("Unprotected Owner authorization boundary (protected_owner=false)", () => {
    it.each(["vehicle.read", "vehicle.create", "vehicle.update", "vehicle.delete"] as const)(
      "DENIES Owner with protected_owner=false for %s action",
      async (action) => {
        // An owner whose protected_owner flag is false must be denied ALL vehicle
        // actions — the flag gates owner-level capabilities per authorization.ts policy.
        const { req, res } = mockReq({
          orgId: "daorg_abc",
          vehicleId: "daveh_1",
          role: "owner",
          protectedOwner: false,
          body: action === "vehicle.create"
            ? { plate: "34 XYZ 999", make: "Ford" }
            : action === "vehicle.update"
              ? { label: "new label" }
              : undefined,
        })
        const handler =
          action === "vehicle.read" ? listVehicles
          : action === "vehicle.create" ? createVehicle
          : action === "vehicle.update" ? updateVehicle
          : deleteVehicle
        await expect(handler(req, res)).rejects.toThrow(MedusaError)
      }
    )
  })

  // ── Cache-Control: no-store on all mutating & sensitive endpoints ───────────
  describe("Cache-Control: no-store header enforcement (DA-AUTO-SEC-001)", () => {
    it("sets no-store on successful POST /vehicles", async () => {
      const { req, res } = mockReq({
        orgId: "daorg_abc",
        role: "admin",
        body: { plate: "35 TT 001" },
      })
      await createVehicle(req, res)
      expect(res.setHeader).toHaveBeenCalledWith("Cache-Control", "no-store")
    })

    it("sets no-store on successful PATCH /vehicles/:id", async () => {
      const { req, res } = mockReq({
        orgId: "daorg_abc",
        vehicleId: "daveh_1",
        role: "admin",
        body: { label: "patched" },
      })
      await updateVehicle(req, res)
      expect(res.setHeader).toHaveBeenCalledWith("Cache-Control", "no-store")
    })

    it("sets no-store on successful DELETE /vehicles/:id", async () => {
      const { req, res } = mockReq({ orgId: "daorg_abc", vehicleId: "daveh_1", role: "owner" })
      await deleteVehicle(req, res)
      expect(res.setHeader).toHaveBeenCalledWith("Cache-Control", "no-store")
    })

    it("sets no-store on GET /vehicles (listing)", async () => {
      const { req, res } = mockReq({ orgId: "daorg_abc", role: "member" })
      await listVehicles(req, res)
      expect(res.setHeader).toHaveBeenCalledWith("Cache-Control", "no-store")
    })

    it("sets no-store on GET /vehicles/:id (detail)", async () => {
      const { req, res } = mockReq({ orgId: "daorg_abc", vehicleId: "daveh_1", role: "member" })
      await getVehicle(req, res)
      expect(res.setHeader).toHaveBeenCalledWith("Cache-Control", "no-store")
    })
  })

  // ── 404 path: vehicle from another org is opaque (V-05) ────────────────────
  describe("Cross-organization vehicle isolation (V-05)", () => {
    it("returns 404 not 403 when vehicle_id belongs to a different org (opaque denial)", async () => {
      // Vehicle daveh_other belongs to a different org; to daorg_abc it is simply absent.
      const { req, res } = mockReq({
        orgId: "daorg_abc",
        vehicleId: "daveh_other",
        vehicleInDb: null, // scoped query returns nothing
      })
      await expect(getVehicle(req, res)).rejects.toThrow("Vehicle not found")
    })

    it("PATCH on a vehicle not visible in this org throws NOT_FOUND", async () => {
      const { req, res } = mockReq({
        orgId: "daorg_abc",
        vehicleId: "daveh_other",
        role: "admin",
        body: { label: "hijack attempt" },
        vehicleInDb: null,
      })
      // updateVehicle workflow will propagate VEHICLE_NOT_FOUND through the service
      // since getLiveVehicle returns null for the wrong org scope.
      // The route translates this to a MedusaError NOT_FOUND.
      const mockVehicleService = (req.scope.resolve as jest.Mock)(
        require("../../../modules/dogruadres-vehicle/constants").DOGRUADRES_VEHICLE_MODULE
      )
      mockVehicleService.updateVehicle.mockRejectedValueOnce(new Error("VEHICLE_NOT_FOUND"))
      await expect(updateVehicle(req, res)).rejects.toThrow(MedusaError)
    })

    it("DELETE on a vehicle not visible in this org throws NOT_FOUND", async () => {
      const { req, res } = mockReq({
        orgId: "daorg_abc",
        vehicleId: "daveh_other",
        role: "admin",
        vehicleInDb: null,
      })
      const mockVehicleService = (req.scope.resolve as jest.Mock)(
        require("../../../modules/dogruadres-vehicle/constants").DOGRUADRES_VEHICLE_MODULE
      )
      mockVehicleService.deleteVehicle.mockRejectedValueOnce(new Error("VEHICLE_NOT_FOUND"))
      await expect(deleteVehicle(req, res)).rejects.toThrow(MedusaError)
    })
  })

  // ── Input validation errors bubble as INVALID_DATA (V-06) ──────────────────
  describe("Input validation error handling (V-06)", () => {
    it("POST with invalid plate format propagates INVALID_DATA from service", async () => {
      const { req, res } = mockReq({
        orgId: "daorg_abc",
        role: "admin",
        body: { plate: "invalid/plate!" },
      })
      const mockVehicleService = (req.scope.resolve as jest.Mock)(
        require("../../../modules/dogruadres-vehicle/constants").DOGRUADRES_VEHICLE_MODULE
      )
      mockVehicleService.createVehicle.mockRejectedValueOnce(new Error("INVALID_PLATE_P1"))
      await expect(createVehicle(req, res)).rejects.toThrow(MedusaError)
    })

    it("POST with invalid VIN format propagates INVALID_DATA from service", async () => {
      const { req, res } = mockReq({
        orgId: "daorg_abc",
        role: "admin",
        body: { vin: "bad vin with spaces" },
      })
      const mockVehicleService = (req.scope.resolve as jest.Mock)(
        require("../../../modules/dogruadres-vehicle/constants").DOGRUADRES_VEHICLE_MODULE
      )
      mockVehicleService.createVehicle.mockRejectedValueOnce(new Error("INVALID_VIN_C1"))
      await expect(createVehicle(req, res)).rejects.toThrow(MedusaError)
    })

    it("PATCH with no-op update propagates INVALID_DATA (VEHICLE_NO_CHANGE)", async () => {
      const { req, res } = mockReq({
        orgId: "daorg_abc",
        vehicleId: "daveh_1",
        role: "admin",
        body: { label: "Company Van" }, // same as existing
      })
      const mockVehicleService = (req.scope.resolve as jest.Mock)(
        require("../../../modules/dogruadres-vehicle/constants").DOGRUADRES_VEHICLE_MODULE
      )
      mockVehicleService.updateVehicle.mockRejectedValueOnce(new Error("VEHICLE_NO_CHANGE"))
      await expect(updateVehicle(req, res)).rejects.toThrow(MedusaError)
    })

    it("POST with duplicate plate returns CONFLICT", async () => {
      const { req, res } = mockReq({
        orgId: "daorg_abc",
        role: "admin",
        body: { plate: "34 ABC 123" }, // duplicate of existing
      })
      const mockVehicleService = (req.scope.resolve as jest.Mock)(
        require("../../../modules/dogruadres-vehicle/constants").DOGRUADRES_VEHICLE_MODULE
      )
      mockVehicleService.createVehicle.mockRejectedValueOnce(new Error("IDX_da_vehicle_org_plate_live"))
      await expect(createVehicle(req, res)).rejects.toThrow(MedusaError)
    })
  })

  // ── Unauthenticated / missing auth_context boundary (V-07) ─────────────────
  describe("Missing authentication context boundary (V-07)", () => {
    it("rejects request with no auth_context actor_id", async () => {
      const { req, res } = mockReq({ orgId: "daorg_abc" })
      req.auth_context = { actor_id: "", actor_type: "user" }
      await expect(listVehicles(req, res)).rejects.toThrow(MedusaError)
    })

    it("rejects request with null resolvePersonForActor (actor not in system)", async () => {
      const { req, res } = mockReq({ orgId: "daorg_abc" })
      const mockAccessService = req.scope.resolve(
        require("../../../modules/dogruadres-access/constants").DOGRUADRES_ACCESS_MODULE
      )
      mockAccessService.resolvePersonForActor.mockResolvedValueOnce(null)
      await expect(listVehicles(req, res)).rejects.toThrow(MedusaError)
    })
  })
})
