/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * Route handler unit tests for GET/POST/PATCH/DELETE /organization/vehicles.
 *
 * GET (#482 Aşama 1):
 *  - 400 when organization query param is missing or malformed
 *  - 403 when personalOrganizations returns empty (no active membership)
 *  - 503 when DOGRUADRES_IDENTITY_ENABLED is false (feature flag off)
 *  - 200 with vehicle list when all checks pass
 *
 * POST/PATCH/DELETE — Foundation Policy A entegrasyonu (#35, #221):
 *  - Policy A: personalOrganizations() L-point decision → VehicleAuthorizationAdapter
 *  - 503 when feature flag off
 *  - 400 when organization param missing/malformed
 *  - 403 when session invalid or no active membership
 *  - 201/200/204 on success
 *  - 400 on VehicleInputError
 *  - 404 on VEHICLE_NOT_FOUND
 *  - 400 on PATCH with missing vehicleId
 *  - 400 on DELETE with missing vehicleId
 */
jest.mock("../../../infrastructure/http/security", () => ({
  access: jest.fn(),
  sessionToken: jest.fn(),
  enabled: jest.fn(() => process.env.DOGRUADRES_IDENTITY_ENABLED === "true"),
  csrf: jest.fn(),
}))

import { GET, POST, PATCH, DELETE } from "../vehicles/route"
import { access, sessionToken, csrf } from "../../../infrastructure/http/security"

function makeRes() {
  const res: any = {
    _status: 200,
    _body: undefined,
    setHeader: jest.fn(),
    status: jest.fn().mockReturnThis(),
    json: jest.fn(),
    end: jest.fn(),
  }
  // Chain: res.status(x).json(y) or res.status(x).end() → capture status
  res.status.mockImplementation((code: number) => {
    res._status = code
    return res
  })
  res.json.mockImplementation((body: unknown) => {
    res._body = body
    return res
  })
  return res
}

function makeReq(overrides: Record<string, unknown> = {}) {
  return {
    query: {},
    headers: {},
    scope: {
      resolve: jest.fn(),
    },
    ...overrides,
  } as any
}

describe("GET /organization/vehicles — route handler access control", () => {
  let origEnabled: string | undefined

  beforeEach(() => {
    origEnabled = process.env.DOGRUADRES_IDENTITY_ENABLED
    process.env.DOGRUADRES_IDENTITY_ENABLED = "true"
  })
  afterEach(() => {
    if (origEnabled === undefined) delete process.env.DOGRUADRES_IDENTITY_ENABLED
    else process.env.DOGRUADRES_IDENTITY_ENABLED = origEnabled
    jest.restoreAllMocks()
  })

  it("returns 503 when feature flag DOGRUADRES_IDENTITY_ENABLED is off", async () => {
    process.env.DOGRUADRES_IDENTITY_ENABLED = "false"
    const req = makeReq({ query: { organization: "daorg_01JBMX1234567890ABCDEFGH0" } })
    const res = makeRes()
    await GET(req, res)
    expect(res._status).toBe(503)
  })

  it("returns 400 when organization query param is missing", async () => {
    const req = makeReq({ query: {} })
    const res = makeRes()
    await GET(req, res)
    expect(res._status).toBe(400)
    expect(res._body).toMatchObject({ message: expect.stringContaining("Invalid") })
  })

  it("returns 400 when organization query param is an empty string", async () => {
    const req = makeReq({ query: { organization: "" } })
    const res = makeRes()
    await GET(req, res)
    expect(res._status).toBe(400)
  })

  it("returns 400 when organization query param has invalid format (no daorg_ prefix)", async () => {
    const req = makeReq({ query: { organization: "org_invalid" } })
    const res = makeRes()
    await GET(req, res)
    expect(res._status).toBe(400)
  })

  it("returns 400 when organization query param is an array (query injection attempt)", async () => {
    const req = makeReq({ query: { organization: ["daorg_01JBMX1234567890ABCDEFGH0", "daorg_01JBMX1234567890ABCDEFGH1"] } })
    const res = makeRes()
    await GET(req, res)
    expect(res._status).toBe(400)
  })

  it("returns 403 when personalOrganizations returns empty organizations (SQL active-status filters at query level)", async () => {
    // personalOrganizations() SQL (identity-session.ts:244,247) enforces:
    //   o.status='active' AND m.status='active' as immutable WHERE conditions.
    // Inactive/suspended org members are excluded at the SQL level and never reach this handler.
    // An empty result represents both "no membership" AND "inactive membership" — both → 403.
    // SQL contract: packages/api/src/modules/dogruadres-access/sessions/identity-session.ts:232-249
    const mockAccess = {
      personalOrganizations: jest.fn().mockResolvedValue({ organizations: [] }),
    
      personalEffectivePermission: jest.fn().mockResolvedValue(true),}
    ;(sessionToken as jest.Mock).mockReturnValue("tok_mock")
    ;(access as jest.Mock).mockReturnValue(mockAccess)

    const req = makeReq({ query: { organization: "daorg_01JBMX1234567890ABCDEFGH0" } })
    const res = makeRes()
    await GET(req, res)
    expect(res._status).toBe(403)
    expect(res._body).toMatchObject({ message: expect.stringContaining("Access denied") })
  })

  it("returns 403 when personalOrganizations returns null (session expired or invalid token)", async () => {
    // personalOrganizations() returns null when the session token is invalid or expired.
    // This is distinct from the empty-organizations case — null means no session context at all.
    ;(sessionToken as jest.Mock).mockReturnValue("tok_expired")
    ;(access as jest.Mock).mockReturnValue({
      personalOrganizations: jest.fn().mockResolvedValue(null),
    
      personalEffectivePermission: jest.fn().mockResolvedValue(true),})

    const req = makeReq({ query: { organization: "daorg_01JBMX1234567890ABCDEFGH0" } })
    const res = makeRes()
    await GET(req, res)
    expect(res._status).toBe(403)
  })

  it("confirms SQL active-status contract: personalOrganizations() returns empty for a mock-suspended membership, proving inactive members receive 403", async () => {
    // Contract test: simulates what the SQL WHERE clause enforces.
    // An 'inactive' member's query returns [] (SQL filters them out).
    // The route handler sees [] → 403, proving the SQL gate is reflected correctly at the route layer.
    // Cross-reference: identity-session.ts:244 (o.status='active'), :247 (m.status='active')
    ;(sessionToken as jest.Mock).mockReturnValue("tok_mock")
    ;(access as jest.Mock).mockReturnValue({
      // Simulates SQL returning no rows for an inactive membership (as it would in production)
      personalOrganizations: jest.fn().mockResolvedValue({ organizations: [] }),
    
      personalEffectivePermission: jest.fn().mockResolvedValue(true),})

    const req = makeReq({ query: { organization: "daorg_01JBMX1234567890ABCDEFGH0" } })
    const res = makeRes()
    await GET(req, res)
    expect(res._status).toBe(403)
    expect(res._body).toMatchObject({ message: expect.stringContaining("Access denied") })
  })

  it("returns 200 with vehicle list when organization membership is confirmed", async () => {
    ;(sessionToken as jest.Mock).mockReturnValue("tok_mock")
    ;(access as jest.Mock).mockReturnValue({
      personalOrganizations: jest.fn().mockResolvedValue({
        person_id: "daprs_owner",
        organizations: [{ id: "daorg_01JBMX1234567890ABCDEFGH0", membership_id: "daomem_owner", role: "owner", protected_owner: true }],
      }),
      getActiveMembership: jest.fn(),
      personalEffectivePermission: jest.fn().mockResolvedValue(true),
    })

    const mockVehicles = [
      {
        id: "daveh_01JBMX1234567890ABCDEFGH1",
        organization_id: "daorg_01JBMX1234567890ABCDEFGH0",
        plate: "34 ABC 123",
        plate_key: "34abc123",
        vin: null,
        vin_key: null,
        label: "Test Araç",
        make: "Ford",
        model: "Focus",
        model_year: 2020,
        created_at: "2024-01-01T00:00:00.000Z",
        updated_at: "2024-01-01T00:00:00.000Z",
      },
    ]
    const mockVehicleService = { listLiveVehicles: jest.fn().mockResolvedValue(mockVehicles) }
    const req = makeReq({
      query: { organization: "daorg_01JBMX1234567890ABCDEFGH0" },
      scope: { resolve: jest.fn().mockReturnValue(mockVehicleService) },
    })
    const res = makeRes()
    await GET(req, res)
    expect(res._status).not.toBe(400)
    expect(res._status).not.toBe(403)
    expect(res._body).toHaveProperty("vehicles")
    expect(res._body.permissions).toEqual({
      vehicle_read: true,
      vehicle_create: true,
      vehicle_update: true,
      vehicle_delete: true,
    })
    expect(res._body.vehicles).toHaveLength(1)
    expect(res._body.vehicles[0].plate).toBe("34 ABC 123")
  })

  it("returns group-based delete capability for a Member from the live effective permission service", async () => {
    ;(sessionToken as jest.Mock).mockReturnValue("tok_member")
    const mockAccess = {
      personalOrganizations: jest.fn().mockResolvedValue({
        person_id: "daprs_member",
        organizations: [{ id: "daorg_01JBMX1234567890ABCDEFGH0", membership_id: "daomem_member", role: "member" }],
      }),
      getActiveMembership: jest.fn(),
      personalEffectivePermission: jest.fn().mockResolvedValue(true),
    }
    ;(access as jest.Mock).mockReturnValue(mockAccess)
    const mockVehicleService = { listLiveVehicles: jest.fn().mockResolvedValue([]) }
    const req = makeReq({
      query: { organization: "daorg_01JBMX1234567890ABCDEFGH0" },
      scope: { resolve: jest.fn().mockReturnValue(mockVehicleService) },
    })
    const res = makeRes()
    await GET(req, res)
    expect(res._status).toBe(200)
    for (const action of ["vehicle.read", "vehicle.create", "vehicle.update", "vehicle.delete"]) {
      expect(mockAccess.personalEffectivePermission).toHaveBeenCalledWith("daomem_member", action)
    }
    expect(mockAccess.getActiveMembership).not.toHaveBeenCalled()
    expect(res._body.permissions).toEqual({
      vehicle_read: true,
      vehicle_create: true,
      vehicle_update: true,
      vehicle_delete: true,
    })
  })

  it("fails closed for delete affordance when effective permission lookup fails", async () => {
    ;(access as jest.Mock).mockReturnValue({
      personalOrganizations: jest.fn().mockResolvedValue({
        person_id: "daprs_member",
        organizations: [{ id: "daorg_01JBMX1234567890ABCDEFGH0", membership_id: "daomem_member", role: "member" }],
      }),
      getActiveMembership: jest.fn(),
      personalEffectivePermission: jest.fn(async (_membershipId: string, action: string) => {
        if (action === "vehicle.read") return true
        throw new Error("permission store unavailable")
      }),
    })
    const mockVehicleService = { listLiveVehicles: jest.fn().mockResolvedValue([]) }
    const req = makeReq({
      query: { organization: "daorg_01JBMX1234567890ABCDEFGH0" },
      scope: { resolve: jest.fn().mockReturnValue(mockVehicleService) },
    })
    const res = makeRes()
    await GET(req, res)
    expect(res._status).toBe(200)
    expect(res._body.permissions).toEqual({
      vehicle_read: true,
      vehicle_create: false,
      vehicle_update: false,
      vehicle_delete: false,
    })
  })

  it("uses paginated listAllVehicles when archived records are requested", async () => {
    ;(access as jest.Mock).mockReturnValue({
      personalOrganizations: jest.fn().mockResolvedValue({
        person_id: "daprs_owner",
        organizations: [{ id: "daorg_01JBMX1234567890ABCDEFGH0", membership_id: "daomem_owner", role: "owner", protected_owner: true }],
      }),
      getActiveMembership: jest.fn(),
      personalEffectivePermission: jest.fn().mockResolvedValue(true),
    })
    const mockVehicleService = {
      listLiveVehicles: jest.fn(),
      listAllVehicles: jest.fn().mockResolvedValue([{ id: "daveh_archived", deleted_at: new Date() }]),
    }
    const req = makeReq({
      query: { organization: "daorg_01JBMX1234567890ABCDEFGH0", include_deleted: "1" },
      scope: { resolve: jest.fn().mockReturnValue(mockVehicleService) },
    })
    const res = makeRes()
    await GET(req, res)
    expect(mockVehicleService.listAllVehicles).toHaveBeenCalledWith("daorg_01JBMX1234567890ABCDEFGH0")
    expect(mockVehicleService.listLiveVehicles).not.toHaveBeenCalled()
    expect(res._body.vehicles).toHaveLength(1)
  })
})

describe("POST /organization/vehicles — Foundation Policy A entegrasyonu (#35, #221)", () => {
  let origEnabled: string | undefined

  beforeEach(() => {
    origEnabled = process.env.DOGRUADRES_IDENTITY_ENABLED
    process.env.DOGRUADRES_IDENTITY_ENABLED = "true"
    // Default: CSRF check passes for mutation tests
    ;(csrf as jest.Mock).mockResolvedValue(true)
  })
  afterEach(() => {
    if (origEnabled === undefined) delete process.env.DOGRUADRES_IDENTITY_ENABLED
    else process.env.DOGRUADRES_IDENTITY_ENABLED = origEnabled
    jest.restoreAllMocks()
  })

  it("returns 503 when feature flag is off", async () => {
    process.env.DOGRUADRES_IDENTITY_ENABLED = "false"
    const req = makeReq({ query: { organization: "daorg_01JBMX1234567890ABCDEFGH0" } })
    const res = makeRes()
    await POST(req, res)
    expect(res._status).toBe(503)
  })

  it("returns 400 when organization param is missing", async () => {
    const req = makeReq({ query: {} })
    const res = makeRes()
    await POST(req, res)
    expect(res._status).toBe(400)
  })

  it("returns 403 when CSRF check fails (missing or invalid token)", async () => {
    // CSRF check must reject mutating requests that lack a valid token (OWASP ASVS 4.2.2)
    ;(csrf as jest.Mock).mockResolvedValue(false)
    const req = makeReq({ query: { organization: "daorg_01JBMX1234567890ABCDEFGH0" }, body: { plate: "34 ABC 123" } })
    const res = makeRes()
    await POST(req, res)
    expect(res._status).toBe(403)
  })

  it("returns 403 when personalOrganizations returns null (session invalid)", async () => {
    ;(sessionToken as jest.Mock).mockReturnValue("tok_bad")
    ;(access as jest.Mock).mockReturnValue({
      personalOrganizations: jest.fn().mockResolvedValue(null),
    
      personalEffectivePermission: jest.fn().mockResolvedValue(true),})
    const req = makeReq({ query: { organization: "daorg_01JBMX1234567890ABCDEFGH0" }, body: { plate: "34 ABC 123" } })
    const res = makeRes()
    await POST(req, res)
    expect(res._status).toBe(403)
  })

  it("returns 403 when personalOrganizations returns empty organizations", async () => {
    ;(sessionToken as jest.Mock).mockReturnValue("tok_mock")
    ;(access as jest.Mock).mockReturnValue({
      personalOrganizations: jest.fn().mockResolvedValue({ person_id: "daprs_1", actor_type: "member", actor_id: "actr_1", organizations: [] }),
    
      personalEffectivePermission: jest.fn().mockResolvedValue(true),})
    const req = makeReq({ query: { organization: "daorg_01JBMX1234567890ABCDEFGH0" }, body: { plate: "34 ABC 123" } })
    const res = makeRes()
    await POST(req, res)
    expect(res._status).toBe(403)
  })

  it("returns 201 with vehicle on success (owner)", async () => {
    ;(sessionToken as jest.Mock).mockReturnValue("tok_mock")
    ;(access as jest.Mock).mockReturnValue({
      personalOrganizations: jest.fn().mockResolvedValue({
        person_id: "daprs_person1",
        actor_type: "member",
        actor_id: "actr_1",
        organizations: [{ id: "daorg_01JBMX1234567890ABCDEFGH0", membership_id: "damem_1", role: "owner", protected_owner: true }],
      }),
    
      personalEffectivePermission: jest.fn().mockResolvedValue(true),})
    const created = {
      id: "daveh_01JBMX1234567890ABCDEFGH1",
      organization_id: "daorg_01JBMX1234567890ABCDEFGH0",
      plate: "34 ABC 123",
      plate_key: "34ABC123",
      vin: null,
      vin_key: null,
      label: "Test",
      make: "Ford",
      model: "Focus",
      model_year: 2020,
      created_at: "2024-01-01T00:00:00.000Z",
      updated_at: "2024-01-01T00:00:00.000Z",
    }
    const mockVehicleService = {
      createVehicle: jest.fn().mockImplementation(async (organizationId: string, _input: unknown, adapter: any) => {
        await adapter("create", organizationId)
        return created
      }),
    }
    const req = makeReq({
      query: { organization: "daorg_01JBMX1234567890ABCDEFGH0" },
      body: { plate: "34 ABC 123" },
      scope: { resolve: jest.fn().mockReturnValue(mockVehicleService) },
    })
    const res = makeRes()
    await POST(req, res)
    expect(res._status).toBe(201)
    expect(res._body).toHaveProperty("vehicle")
    expect(mockVehicleService.createVehicle).toHaveBeenCalledWith(
      "daorg_01JBMX1234567890ABCDEFGH0",
      { plate: "34 ABC 123" },
      expect.any(Function)  // Policy A adapter (ADR-0007 L-point closure)
    )
  })

  it("returns 400 on VehicleInputError (INVALID_VEHICLE_INPUT)", async () => {
    ;(sessionToken as jest.Mock).mockReturnValue("tok_mock")
    ;(access as jest.Mock).mockReturnValue({
      personalOrganizations: jest.fn().mockResolvedValue({
        person_id: "daprs_person1",
        actor_type: "member",
        actor_id: "actr_1",
        organizations: [{ id: "daorg_01JBMX1234567890ABCDEFGH0", membership_id: "damem_1", role: "owner", protected_owner: true }],
      }),
    
      personalEffectivePermission: jest.fn().mockResolvedValue(true),})
    const { VehicleInputError } = jest.requireActual("../../../modules/dogruadres-vehicle/validation") as any
    const mockVehicleService = {
      createVehicle: jest.fn().mockRejectedValue(new VehicleInputError()),
    }
    const req = makeReq({
      query: { organization: "daorg_01JBMX1234567890ABCDEFGH0" },
      body: { plate: "INVALID!!!" },
      scope: { resolve: jest.fn().mockReturnValue(mockVehicleService) },
    })
    const res = makeRes()
    await POST(req, res)
    expect(res._status).toBe(400)
  })

  it("returns 409 on duplicate plate/VIN (PostgreSQL unique constraint code 23505)", async () => {
    ;(sessionToken as jest.Mock).mockReturnValue("tok_mock")
    ;(access as jest.Mock).mockReturnValue({
      personalOrganizations: jest.fn().mockResolvedValue({
        person_id: "daprs_person1",
        actor_type: "member",
        actor_id: "actr_1",
        organizations: [{ id: "daorg_01JBMX1234567890ABCDEFGH0", membership_id: "damem_1", role: "owner", protected_owner: true }],
      }),
    
      personalEffectivePermission: jest.fn().mockResolvedValue(true),})
    const uniqueErr = Object.assign(new Error("unique constraint violation"), { code: "23505" })
    const mockVehicleService = {
      createVehicle: jest.fn().mockRejectedValue(uniqueErr),
    }
    const req = makeReq({
      query: { organization: "daorg_01JBMX1234567890ABCDEFGH0" },
      body: { plate: "34 ABC 123" },
      scope: { resolve: jest.fn().mockReturnValue(mockVehicleService) },
    })
    const res = makeRes()
    await POST(req, res)
    expect(res._status).toBe(409)
    expect(res._body).toMatchObject({ code: "VEHICLE_CONFLICT" })
  })
})

describe("PATCH /organization/vehicles — Foundation Policy A entegrasyonu (#35, #221)", () => {
  let origEnabled: string | undefined

  beforeEach(() => {
    origEnabled = process.env.DOGRUADRES_IDENTITY_ENABLED
    process.env.DOGRUADRES_IDENTITY_ENABLED = "true"
    ;(csrf as jest.Mock).mockResolvedValue(true)
  })
  afterEach(() => {
    if (origEnabled === undefined) delete process.env.DOGRUADRES_IDENTITY_ENABLED
    else process.env.DOGRUADRES_IDENTITY_ENABLED = origEnabled
    jest.restoreAllMocks()
  })

  it("returns 400 when vehicleId query param is missing", async () => {
    ;(sessionToken as jest.Mock).mockReturnValue("tok_mock")
    ;(access as jest.Mock).mockReturnValue({
      personalOrganizations: jest.fn().mockResolvedValue({
        person_id: "daprs_person1",
        actor_type: "member",
        actor_id: "actr_1",
        organizations: [{ id: "daorg_01JBMX1234567890ABCDEFGH0", membership_id: "damem_1", role: "owner", protected_owner: true }],
      }),
    
      personalEffectivePermission: jest.fn().mockResolvedValue(true),})
    const req = makeReq({
      query: { organization: "daorg_01JBMX1234567890ABCDEFGH0" },
      body: { label: "Updated" },
      scope: { resolve: jest.fn() },
    })
    const res = makeRes()
    await PATCH(req, res)
    expect(res._status).toBe(400)
  })

  it("returns 403 when CSRF check fails (PATCH)", async () => {
    ;(csrf as jest.Mock).mockResolvedValue(false)
    const req = makeReq({
      query: { organization: "daorg_01JBMX1234567890ABCDEFGH0", vehicle_id: "daveh_01JBMX1234567890ABCDEFGH1" },
      body: { label: "Updated" },
    })
    const res = makeRes()
    await PATCH(req, res)
    expect(res._status).toBe(403)
  })

  it("returns 404 on VEHICLE_NOT_FOUND", async () => {
    ;(sessionToken as jest.Mock).mockReturnValue("tok_mock")
    ;(access as jest.Mock).mockReturnValue({
      personalOrganizations: jest.fn().mockResolvedValue({
        person_id: "daprs_person1",
        actor_type: "member",
        actor_id: "actr_1",
        organizations: [{ id: "daorg_01JBMX1234567890ABCDEFGH0", membership_id: "damem_1", role: "owner", protected_owner: true }],
      }),
    
      personalEffectivePermission: jest.fn().mockResolvedValue(true),})
    const mockVehicleService = {
      updateVehicle: jest.fn().mockRejectedValue(new Error("VEHICLE_NOT_FOUND")),
    }
    const req = makeReq({
      query: { organization: "daorg_01JBMX1234567890ABCDEFGH0", vehicle_id: "daveh_notfound" },
      body: { label: "Updated" },
      scope: { resolve: jest.fn().mockReturnValue(mockVehicleService) },
    })
    const res = makeRes()
    await PATCH(req, res)
    expect(res._status).toBe(404)
  })

  it("returns 200 with updated vehicle on success", async () => {
    ;(sessionToken as jest.Mock).mockReturnValue("tok_mock")
    ;(access as jest.Mock).mockReturnValue({
      personalOrganizations: jest.fn().mockResolvedValue({
        person_id: "daprs_person1",
        actor_type: "member",
        actor_id: "actr_1",
        organizations: [{ id: "daorg_01JBMX1234567890ABCDEFGH0", membership_id: "damem_1", role: "admin" }],
      }),
    
      personalEffectivePermission: jest.fn().mockResolvedValue(true),})
    const updated = {
      id: "daveh_01JBMX1234567890ABCDEFGH1",
      organization_id: "daorg_01JBMX1234567890ABCDEFGH0",
      plate: "34 ABC 123",
      plate_key: "34ABC123",
      vin: null,
      vin_key: null,
      label: "Updated",
      make: "Ford",
      model: "Focus",
      model_year: 2020,
      created_at: "2024-01-01T00:00:00.000Z",
      updated_at: "2024-01-02T00:00:00.000Z",
    }
    const mockVehicleService = {
      updateVehicle: jest.fn().mockResolvedValue(updated),
    }
    const req = makeReq({
      query: { organization: "daorg_01JBMX1234567890ABCDEFGH0", vehicle_id: "daveh_01JBMX1234567890ABCDEFGH1" },
      body: { label: "Updated" },
      scope: { resolve: jest.fn().mockReturnValue(mockVehicleService) },
    })
    const res = makeRes()
    await PATCH(req, res)
    expect(res._status).toBe(200)
    expect(res._body).toHaveProperty("vehicle")
    expect(mockVehicleService.updateVehicle).toHaveBeenCalledWith(
      "daorg_01JBMX1234567890ABCDEFGH0",
      "daveh_01JBMX1234567890ABCDEFGH1",
      { label: "Updated" },
      expect.any(Function)  // Policy A adapter (ADR-0007 L-point closure)
    )
  })

  it("returns 409 on duplicate plate/VIN during update (PostgreSQL unique constraint code 23505)", async () => {
    ;(sessionToken as jest.Mock).mockReturnValue("tok_mock")
    ;(access as jest.Mock).mockReturnValue({
      personalOrganizations: jest.fn().mockResolvedValue({
        person_id: "daprs_person1",
        actor_type: "member",
        actor_id: "actr_1",
        organizations: [{ id: "daorg_01JBMX1234567890ABCDEFGH0", membership_id: "damem_1", role: "owner", protected_owner: true }],
      }),
    
      personalEffectivePermission: jest.fn().mockResolvedValue(true),})
    const uniqueErr = Object.assign(new Error("unique constraint violation"), { code: "23505" })
    const mockVehicleService = {
      updateVehicle: jest.fn().mockRejectedValue(uniqueErr),
    }
    const req = makeReq({
      query: { organization: "daorg_01JBMX1234567890ABCDEFGH0", vehicle_id: "daveh_01JBMX1234567890ABCDEFGH1" },
      body: { plate: "34 ABC 123" },
      scope: { resolve: jest.fn().mockReturnValue(mockVehicleService) },
    })
    const res = makeRes()
    await PATCH(req, res)
    expect(res._status).toBe(409)
    expect(res._body).toMatchObject({ code: "VEHICLE_CONFLICT" })
  })
})

describe("DELETE /organization/vehicles — Foundation Policy A entegrasyonu (#35, #221)", () => {
  let origEnabled: string | undefined

  beforeEach(() => {
    origEnabled = process.env.DOGRUADRES_IDENTITY_ENABLED
    process.env.DOGRUADRES_IDENTITY_ENABLED = "true"
    ;(csrf as jest.Mock).mockResolvedValue(true)
  })
  afterEach(() => {
    if (origEnabled === undefined) delete process.env.DOGRUADRES_IDENTITY_ENABLED
    else process.env.DOGRUADRES_IDENTITY_ENABLED = origEnabled
    jest.restoreAllMocks()
  })

  it("returns 400 when vehicleId query param is missing", async () => {
    ;(sessionToken as jest.Mock).mockReturnValue("tok_mock")
    ;(access as jest.Mock).mockReturnValue({
      personalOrganizations: jest.fn().mockResolvedValue({
        person_id: "daprs_person1",
        actor_type: "member",
        actor_id: "actr_1",
        organizations: [{ id: "daorg_01JBMX1234567890ABCDEFGH0", membership_id: "damem_1", role: "owner", protected_owner: true }],
      }),
    
      personalEffectivePermission: jest.fn().mockResolvedValue(true),})
    const req = makeReq({
      query: { organization: "daorg_01JBMX1234567890ABCDEFGH0" },
      scope: { resolve: jest.fn() },
    })
    const res = makeRes()
    await DELETE(req, res)
    expect(res._status).toBe(400)
  })

  it("returns 403 when CSRF check fails (DELETE)", async () => {
    ;(csrf as jest.Mock).mockResolvedValue(false)
    const req = makeReq({
      query: { organization: "daorg_01JBMX1234567890ABCDEFGH0", vehicle_id: "daveh_01JBMX1234567890ABCDEFGH1" },
    })
    const res = makeRes()
    await DELETE(req, res)
    expect(res._status).toBe(403)
  })

  it("returns 404 on VEHICLE_NOT_FOUND", async () => {
    ;(sessionToken as jest.Mock).mockReturnValue("tok_mock")
    ;(access as jest.Mock).mockReturnValue({
      personalOrganizations: jest.fn().mockResolvedValue({
        person_id: "daprs_person1",
        actor_type: "member",
        actor_id: "actr_1",
        organizations: [{ id: "daorg_01JBMX1234567890ABCDEFGH0", membership_id: "damem_1", role: "owner", protected_owner: true }],
      }),
    
      personalEffectivePermission: jest.fn().mockResolvedValue(true),})
    const mockVehicleService = {
      deleteVehicle: jest.fn().mockRejectedValue(new Error("VEHICLE_NOT_FOUND")),
    }
    const req = makeReq({
      query: { organization: "daorg_01JBMX1234567890ABCDEFGH0", vehicle_id: "daveh_notfound" },
      scope: { resolve: jest.fn().mockReturnValue(mockVehicleService) },
    })
    const res = makeRes()
    await DELETE(req, res)
    expect(res._status).toBe(404)
  })

  it("returns 403 when a Member has no effective vehicle.delete permission", async () => {
    ;(sessionToken as jest.Mock).mockReturnValue("tok_mock")
    const effectivePermission = jest.fn().mockResolvedValue(false)
    ;(access as jest.Mock).mockReturnValue({
      personalOrganizations: jest.fn().mockResolvedValue({
        person_id: "daprs_person1",
        actor_type: "member",
        actor_id: "actr_1",
        organizations: [{
          id: "daorg_01JBMX1234567890ABCDEFGH0",
          membership_id: "damem_1",
          role: "member",
        }],
      }),
      personalEffectivePermission: effectivePermission,
    })
    const mockVehicleService = {
      deleteVehicle: jest.fn(async (_org: string, _vehicle: string, adapter: any) =>
        adapter("delete", "daorg_01JBMX1234567890ABCDEFGH0")
      ),
    }
    const req = makeReq({
      query: { organization: "daorg_01JBMX1234567890ABCDEFGH0", vehicle_id: "daveh_01JBMX1234567890ABCDEFGH1" },
      scope: { resolve: jest.fn().mockReturnValue(mockVehicleService) },
    })
    const res = makeRes()
    await DELETE(req, res)
    expect(effectivePermission).toHaveBeenCalledWith("damem_1", "vehicle.delete")
    expect(res._status).toBe(403)
  })

  it("returns 204 for a Member with an active vehicle.delete group permission", async () => {
    ;(sessionToken as jest.Mock).mockReturnValue("tok_member")
    const effectivePermission = jest.fn().mockResolvedValue(true)
    ;(access as jest.Mock).mockReturnValue({
      personalOrganizations: jest.fn().mockResolvedValue({
        person_id: "daprs_person1",
        actor_type: "member",
        actor_id: "actr_1",
        organizations: [{
          id: "daorg_01JBMX1234567890ABCDEFGH0",
          membership_id: "damem_1",
          role: "member",
        }],
      }),
      personalEffectivePermission: effectivePermission,
    })
    const mockVehicleService = {
      deleteVehicle: jest.fn(async (_org: string, _vehicle: string, adapter: any) =>
        adapter("delete", "daorg_01JBMX1234567890ABCDEFGH0")
      ),
    }
    const req = makeReq({
      query: {
        organization: "daorg_01JBMX1234567890ABCDEFGH0",
        vehicle_id: "daveh_01JBMX1234567890ABCDEFGH1",
      },
      scope: { resolve: jest.fn().mockReturnValue(mockVehicleService) },
    })
    const res = makeRes()
    await DELETE(req, res)
    expect(effectivePermission).toHaveBeenCalledWith("damem_1", "vehicle.delete")
    expect(res._status).toBe(204)
  })

  it("returns 204 on successful delete (owner)", async () => {
    ;(sessionToken as jest.Mock).mockReturnValue("tok_mock")
    ;(access as jest.Mock).mockReturnValue({
      personalOrganizations: jest.fn().mockResolvedValue({
        person_id: "daprs_person1",
        actor_type: "member",
        actor_id: "actr_1",
        organizations: [{ id: "daorg_01JBMX1234567890ABCDEFGH0", membership_id: "damem_1", role: "owner", protected_owner: true }],
      }),
    
      personalEffectivePermission: jest.fn().mockResolvedValue(true),})
    const mockVehicleService = {
      deleteVehicle: jest.fn().mockResolvedValue(undefined),
    }
    const req = makeReq({
      query: { organization: "daorg_01JBMX1234567890ABCDEFGH0", vehicle_id: "daveh_01JBMX1234567890ABCDEFGH1" },
      scope: { resolve: jest.fn().mockReturnValue(mockVehicleService) },
    })
    const res = makeRes()
    await DELETE(req, res)
    expect(res._status).toBe(204)
    expect(mockVehicleService.deleteVehicle).toHaveBeenCalledWith(
      "daorg_01JBMX1234567890ABCDEFGH0",
      "daveh_01JBMX1234567890ABCDEFGH1",
      expect.any(Function)  // Policy A adapter (ADR-0007 L-point closure)
    )
  })


describe("Vehicle Policy A adapter failure paths", () => {
  const organizationId = "daorg_01JBMX1234567890ABCDEFGH0"

  beforeEach(() => {
    process.env.DOGRUADRES_IDENTITY_ENABLED = "true"
    ;(sessionToken as jest.Mock).mockReturnValue("tok_policy")
    ;(csrf as jest.Mock).mockResolvedValue(true)
  })

  it("rejects an Owner role without protected Owner evidence at the L-point", async () => {
    const accessService = {
      personalOrganizations: jest.fn().mockResolvedValue({
        person_id: "daprs_owner",
        actor_type: "user",
        actor_id: "usr_owner",
        organizations: [{ id: organizationId, membership_id: "damem_owner", role: "owner", protected_owner: false }],
      }),
      personalEffectivePermission: jest.fn().mockResolvedValue(true),
    }
    ;(access as jest.Mock).mockReturnValue(accessService)
    const vehicleService = {
      createVehicle: jest.fn(async (_org: string, _input: unknown, adapter: any) => adapter("create", organizationId)),
    }
    const req = makeReq({
      query: { organization: organizationId },
      body: { plate: "34 ABC 123" },
      scope: { resolve: jest.fn().mockReturnValue(vehicleService) },
    })
    const res = makeRes()
    await POST(req, res)
    expect(res._status).toBe(403)
    expect(accessService.personalEffectivePermission).not.toHaveBeenCalled()
  })

  it("fails closed when the effective Vehicle permission store throws at the L-point", async () => {
    const accessService = {
      personalOrganizations: jest.fn().mockResolvedValue({
        person_id: "daprs_owner",
        actor_type: "user",
        actor_id: "usr_owner",
        organizations: [{ id: organizationId, membership_id: "damem_owner", role: "owner", protected_owner: true }],
      }),
      personalEffectivePermission: jest.fn().mockRejectedValue(new Error("permission store unavailable")),
    }
    ;(access as jest.Mock).mockReturnValue(accessService)
    const vehicleService = {
      createVehicle: jest.fn(async (_org: string, _input: unknown, adapter: any) => adapter("create", organizationId)),
    }
    const req = makeReq({
      query: { organization: organizationId },
      body: { plate: "34 ABC 123" },
      scope: { resolve: jest.fn().mockReturnValue(vehicleService) },
    })
    const res = makeRes()
    await POST(req, res)
    expect(res._status).toBe(403)
  })

  it("rejects an unsupported organization role at the Policy A L-point", async () => {
    const effectivePermission = jest.fn().mockResolvedValue(true)
    const accessService = {
      personalOrganizations: jest.fn().mockResolvedValue({
        person_id: "daprs_member",
        actor_type: "user",
        actor_id: "usr_member",
        organizations: [{
          id: organizationId,
          membership_id: "damem_unsupported_role",
          role: "auditor",
          protected_owner: false,
        }],
      }),
      personalEffectivePermission: effectivePermission,
    }
    ;(access as jest.Mock).mockReturnValue(accessService)
    const vehicleService = {
      createVehicle: jest.fn(async (_org: string, _input: unknown, adapter: any) => adapter("create", organizationId)),
    }
    const req = makeReq({
      query: { organization: organizationId },
      body: { plate: "34 ABC 123" },
      scope: { resolve: jest.fn().mockReturnValue(vehicleService) },
    })
    const res = makeRes()
    await POST(req, res)
    expect(res._status).toBe(403)
    expect(effectivePermission).not.toHaveBeenCalled()
  })
})


  it("returns 403 when Vehicle read permission is explicitly denied", async () => {
    ;(sessionToken as jest.Mock).mockReturnValue("tok_read_denied")
    const permission = jest.fn().mockResolvedValue(false)
    ;(access as jest.Mock).mockReturnValue({
      personalOrganizations: jest.fn().mockResolvedValue({
        person_id: "daprs_person1",
        actor_type: "member",
        actor_id: "mem_1",
        organizations: [{ id: "daorg_01JBMX1234567890ABCDEFGH0", membership_id: "damem_1", role: "member" }],
      }),
      personalEffectivePermission: permission,
    })
    const req = makeReq({
      query: { organization: "daorg_01JBMX1234567890ABCDEFGH0" },
      scope: { resolve: jest.fn() },
    })
    const res = makeRes()
    await GET(req, res)
    expect(permission).toHaveBeenCalledWith("damem_1", "vehicle.read")
    expect(res._status).toBe(403)
  })

  it("returns 403 when the Vehicle read permission evaluator is unavailable", async () => {
    ;(sessionToken as jest.Mock).mockReturnValue("tok_read_unavailable")
    ;(access as jest.Mock).mockReturnValue({
      personalOrganizations: jest.fn().mockResolvedValue({
        person_id: "daprs_person1",
        actor_type: "member",
        actor_id: "mem_1",
        organizations: [{ id: "daorg_01JBMX1234567890ABCDEFGH0", membership_id: "damem_1", role: "member" }],
      }),
      personalEffectivePermission: jest.fn().mockRejectedValue(new Error("permission store unavailable")),
    })
    const req = makeReq({
      query: { organization: "daorg_01JBMX1234567890ABCDEFGH0" },
      scope: { resolve: jest.fn() },
    })
    const res = makeRes()
    await GET(req, res)
    expect(res._status).toBe(403)
  })


  it("fails closed when membership identity is not returned with the organization", async () => {
    ;(sessionToken as jest.Mock).mockReturnValue("tok_missing_membership")
    const permission = jest.fn().mockResolvedValue(true)
    ;(access as jest.Mock).mockReturnValue({
      personalOrganizations: jest.fn().mockResolvedValue({
        person_id: "daprs_member",
        organizations: [{ id: "daorg_01JBMX1234567890ABCDEFGH0", role: "member" }],
      }),
      personalEffectivePermission: permission,
    })
    const req = makeReq({
      query: { organization: "daorg_01JBMX1234567890ABCDEFGH0" },
      scope: { resolve: jest.fn() },
    })
    const res = makeRes()
    await GET(req, res)
    expect(res._status).toBe(403)
    expect(permission).not.toHaveBeenCalled()
  })

})
