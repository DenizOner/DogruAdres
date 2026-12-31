/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, it, expect, mock } from '../../../../../../quality/testing/bun-test.mjs'
import {
  validateVehicleForm,
  canDeleteVehicle,
  initialFormValues,
  filterVehicles,
  computePlateKeyPreview,
  computeVinKeyPreview,
  type VehicleFormValues,
  type VehicleItem,
} from "../validation"

describe("VehiclesPage - validateVehicleForm", () => {
  it("accepts valid plate only", () => {
    const values: VehicleFormValues = {
      plate: "34 ABC 123",
      vin: "",
      label: "Ahmet Yılmaz - Bakım",
      make: "Ford",
      model: "Focus",
      model_year: "2020",
    }
    const errors = validateVehicleForm(values)
    expect(Object.keys(errors)).toHaveLength(0)
  })

  it("accepts valid VIN only", () => {
    const values: VehicleFormValues = {
      plate: "",
      vin: "WVWZZZ3CZWE123456",
      label: "Servis Müşterisi",
      make: "Volkswagen",
      model: "Passat",
      model_year: "2019",
    }
    const errors = validateVehicleForm(values)
    expect(Object.keys(errors)).toHaveLength(0)
  })

  it("accepts both plate and VIN together", () => {
    const values: VehicleFormValues = {
      plate: "06 DEF 456",
      vin: "NM0XXX12345678901",
      label: "Filo Aracı #12",
      make: "Renault",
      model: "Megane",
      model_year: "2021",
    }
    const errors = validateVehicleForm(values)
    expect(Object.keys(errors)).toHaveLength(0)
  })

  it("rejects when both plate and VIN are empty (V-01 requirement)", () => {
    const values: VehicleFormValues = {
      plate: "   ",
      vin: "",
      label: "Test Müşteri",
      make: "Fiat",
      model: "Egea",
      model_year: "2022",
    }
    const errors = validateVehicleForm(values)
    expect(errors.plate).toBeDefined()
    expect(errors.vin).toBeDefined()
    expect(errors.plate).toContain("En az bir kimlikleyici")
  })

  it("rejects plate with invalid characters", () => {
    const values: VehicleFormValues = {
      plate: "34@ABC!123",
      vin: "",
      label: "",
      make: "",
      model: "",
      model_year: "",
    }
    const errors = validateVehicleForm(values)
    expect(errors.plate).toBeDefined()
    expect(errors.plate).toContain("İngilizce harf (A-Z), rakam, boşluk ve tire")
  })

  it("rejects plate exceeding 64 characters", () => {
    const values: VehicleFormValues = {
      plate: "A".repeat(65),
      vin: "",
      label: "",
      make: "",
      model: "",
      model_year: "",
    }
    const errors = validateVehicleForm(values)
    expect(errors.plate).toBeDefined()
    expect(errors.plate).toContain("en fazla 64 karakter")
  })

  it("rejects VIN with invalid characters", () => {
    const values: VehicleFormValues = {
      plate: "34 ABC 123",
      vin: "WVW ZZZ!@#",
      label: "",
      make: "",
      model: "",
      model_year: "",
    }
    const errors = validateVehicleForm(values)
    expect(errors.vin).toBeDefined()
    expect(errors.vin).toContain("İngilizce harf (A-Z), rakam, nokta, eğik çizgi ve tire")
  })

  it("rejects VIN exceeding 128 characters", () => {
    const values: VehicleFormValues = {
      plate: "34 ABC 123",
      vin: "A".repeat(129),
      label: "",
      make: "",
      model: "",
      model_year: "",
    }
    const errors = validateVehicleForm(values)
    expect(errors.vin).toBeDefined()
    expect(errors.vin).toContain("en fazla 128 karakter")
  })

  it("rejects model_year before 1886", () => {
    const values: VehicleFormValues = {
      plate: "34 ABC 123",
      vin: "",
      label: "",
      make: "Ford",
      model: "Model T",
      model_year: "1885",
    }
    const errors = validateVehicleForm(values)
    expect(errors.model_year).toBeDefined()
    expect(errors.model_year).toContain("1886 ile 2100 arasında")
  })

  it("rejects model_year after 2100", () => {
    const values: VehicleFormValues = {
      plate: "34 ABC 123",
      vin: "",
      label: "",
      make: "Tesla",
      model: "Cybertruck",
      model_year: "2101",
    }
    const errors = validateVehicleForm(values)
    expect(errors.model_year).toBeDefined()
    expect(errors.model_year).toContain("1886 ile 2100 arasında")
  })

  it("rejects non-integer model_year", () => {
    const values: VehicleFormValues = {
      plate: "34 ABC 123",
      vin: "",
      label: "",
      make: "BMW",
      model: "320i",
      model_year: "2020.5",
    }
    const errors = validateVehicleForm(values)
    expect(errors.model_year).toBeDefined()
    expect(errors.model_year).toContain("geçerli bir tam sayı")
  })

  it("accepts empty optional fields", () => {
    const values: VehicleFormValues = {
      plate: "34 ABC 123",
      vin: "",
      label: "",
      make: "",
      model: "",
      model_year: "",
    }
    const errors = validateVehicleForm(values)
    expect(Object.keys(errors)).toHaveLength(0)
  })

  it("rejects auxiliary fields (make, model, label) exceeding 100 characters", () => {
    const values: VehicleFormValues = {
      plate: "34 ABC 123",
      vin: "",
      label: "M".repeat(101),
      make: "F".repeat(101),
      model: "M".repeat(101),
      model_year: "2020",
    }
    const errors = validateVehicleForm(values)
    expect(errors.label).toBeDefined()
    expect(errors.make).toBeDefined()
    expect(errors.model).toBeDefined()
  })

  it("verifies initial form values are blank strings", () => {
    expect(initialFormValues.plate).toBe("")
    expect(initialFormValues.vin).toBe("")
    expect(initialFormValues.label).toBe("")
    expect(initialFormValues.make).toBe("")
    expect(initialFormValues.model).toBe("")
    expect(initialFormValues.model_year).toBe("")
  })

  it("supports i18n translator function when provided", () => {
    const mockT = (key: string) => {
      const translations: Record<string, string> = {
        "vehicles.validation.plateOrVinRequired": "Translated: identifier required",
        "vehicles.validation.plateMaxLength": "Translated: plate max 64",
        "vehicles.validation.plateInvalidChars": "Translated: plate invalid chars",
        "vehicles.validation.vinMaxLength": "Translated: vin max 128",
        "vehicles.validation.vinInvalidChars": "Translated: vin invalid chars",
        "vehicles.validation.makeMaxLength": "Translated: make max 100",
        "vehicles.validation.modelMaxLength": "Translated: model max 100",
        "vehicles.validation.labelMaxLength": "Translated: label max 100",
        "vehicles.validation.modelYearInvalid": "Translated: year invalid",
      }
      return translations[key] || key
    }

    const emptyErrors = validateVehicleForm(initialFormValues, mockT)
    expect(emptyErrors.plate).toBe("Translated: identifier required")
    expect(emptyErrors.vin).toBe("Translated: identifier required")

    const invalidYearErrors = validateVehicleForm({ ...initialFormValues, plate: "34 ABC 12", model_year: "999" }, mockT)
    expect(invalidYearErrors.model_year).toBe("Translated: year invalid")
  })
})

describe("VehiclesPage - server-authorized delete capability", () => {
  it("permits delete when the current effective permission projection is true", () => {
    expect(canDeleteVehicle(true)).toBe(true)
  })

  it("fails closed for false, missing, or non-boolean projections", () => {
    expect(canDeleteVehicle(false)).toBe(false)
    expect(canDeleteVehicle(undefined)).toBe(false)
    expect(canDeleteVehicle("true")).toBe(false)
    expect(canDeleteVehicle("owner")).toBe(false)
  })
})

describe("i18n Resource Parity and Schema Integrity", () => {
  it("verifies vendor panel i18n key parity between TR and EN", async () => {
    const vendorTr = await import("../../../i18n/tr.json")
    const vendorEn = await import("../../../i18n/en.json")

    const extractKeys = (obj: Record<string, any>, prefix = ""): string[] => {
      let keys: string[] = []
      for (const [k, v] of Object.entries(obj)) {
        const fullKey = prefix ? `${prefix}.${k}` : k
        if (v && typeof v === "object" && !Array.isArray(v)) {
          keys = keys.concat(extractKeys(v, fullKey))
        } else {
          keys.push(fullKey)
        }
      }
      return keys.sort()
    }

    const trKeys = extractKeys(vendorTr.default || vendorTr)
    const enKeys = extractKeys(vendorEn.default || vendorEn)

    expect(trKeys).toEqual(enKeys)
    expect(trKeys.length).toBeGreaterThan(20)
  })

  it("verifies admin panel i18n key parity between TR and EN", async () => {
    const adminTr = await import("../../../../../admin/src/i18n/tr.json")
    const adminEn = await import("../../../../../admin/src/i18n/en.json")

    const extractKeys = (obj: Record<string, any>, prefix = ""): string[] => {
      let keys: string[] = []
      for (const [k, v] of Object.entries(obj)) {
        const fullKey = prefix ? `${prefix}.${k}` : k
        if (v && typeof v === "object" && !Array.isArray(v)) {
          keys = keys.concat(extractKeys(v, fullKey))
        } else {
          keys.push(fullKey)
        }
      }
      return keys.sort()
    }

    const trKeys = extractKeys(adminTr.default || adminTr)
    const enKeys = extractKeys(adminEn.default || adminEn)

    expect(trKeys).toEqual(enKeys)
    expect(trKeys.length).toBeGreaterThan(30)
  })
})

describe("VehiclesPage - VEH-01..06 regression coverage", () => {
  const sampleVehicles: VehicleItem[] = [
    {
      id: "daveh_1",
      organization_id: "daorg_1",
      plate: "34 abc 123",
      plate_key: "34ABC123",
      vin: "WVWZZZ1JZXW000001",
      vin_key: "WVWZZZ1JZXW000001",
      label: "Filo 1",
      make: "VW",
      model: "Caddy",
      model_year: 2022,
      created_at: "2026-01-01T00:00:00.000Z",
      updated_at: "2026-01-01T00:00:00.000Z",
    },
  ]

  it("VEH-01: matches equivalent P1 plate search formats", () => {
    for (const q of ["34 ABC 123", "34ABC123", "34-ABC-123", "34 abc 123", "34\u00a0abc-123"]) {
      const results = filterVehicles(sampleVehicles, q)
      expect(results).toHaveLength(1)
      expect(results[0].id).toBe("daveh_1")
    }
  })

  it("VEH-01: separator-only search does not match dashed plate display values", () => {
    const dashedPlate = { ...sampleVehicles[0], plate: "34-ABC-123" }
    expect(filterVehicles([dashedPlate], "---")).toHaveLength(0)
    expect(filterVehicles([dashedPlate], "-")).toHaveLength(0)
    expect(filterVehicles([dashedPlate], "34-ABC")).toHaveLength(1)
    expect(filterVehicles(sampleVehicles, "   ")).toHaveLength(1)
  })

  it("VEH-01: keeps valid VIN hyphen searches independent from plate normalization", () => {
    const vinOnly = { ...sampleVehicles[0], plate: null, plate_key: null, vin: "WVW-ZZZ-123", vin_key: "WVW-ZZZ-123" }
    expect(filterVehicles([vinOnly], "-")).toHaveLength(1)
  })

  it("VEH-02 & VEH-03: rejects non-ASCII Unicode lookalikes and control/tab whitespace before normalization", () => {
    for (const badPlate of ["34 ıbc 123", "34 ß 123", "34\tABC\t123", "34\nABC"]) {
      const errors = validateVehicleForm({ ...initialFormValues, plate: badPlate })
      expect(errors.plate).toBeDefined()
    }
    const tabAux = validateVehicleForm({ ...initialFormValues, plate: "34 ABC 123", label: "bad\u200blabel" })
    expect(tabAux.label).toBeDefined()
  })

  it("VEH-04: rejects separator-only plate when VIN is absent", () => {
    const errors = validateVehicleForm({ ...initialFormValues, plate: "---" })
    expect(errors.plate).toBeDefined()
    expect(errors.vin).toBeDefined()
  })

  it("VEH-03: rejects hex or scientific notation model_year", () => {
    expect(validateVehicleForm({ ...initialFormValues, plate: "34 ABC 123", model_year: "0x7e4" }).model_year).toBeDefined()
    expect(validateVehicleForm({ ...initialFormValues, plate: "34 ABC 123", model_year: "2.02e3" }).model_year).toBeDefined()
  })

  it("VEH-06: computes P1 and C1 normalization previews only for valid inputs", () => {
    expect(computePlateKeyPreview("34 abc-123")).toBe("34ABC123")
    expect(computePlateKeyPreview("---")).toBeNull()
    expect(computePlateKeyPreview("34 ş 123")).toBeNull()
    expect(computeVinKeyPreview("  ab-123/c  ")).toBe("AB-123/C")
    expect(computeVinKeyPreview("ab 123")).toBeNull()
  })
})




// Component-level regression harness for the production VehiclesPage component.
// A tiny deterministic React hook/JSX runtime lets these race-sensitive handlers
// be invoked without a browser, DOM globals, or third-party test-renderer.
type VehiclePageElement = {
  type: unknown
  props: Record<string, any>
}

const vehiclePageHooks = (() => {
  let stateCursor = 0
  let refCursor = 0
  let states: any[] = []
  let refs: Array<{ current: any }> = []
  let effects: Array<() => unknown> = []

  return {
    beginRender() {
      stateCursor = 0
      refCursor = 0
      effects = []
    },
    reset() {
      stateCursor = 0
      refCursor = 0
      states = []
      refs = []
      effects = []
    },
    useState(initial: any) {
      const index = stateCursor++
      if (!(index in states)) {
        states[index] = typeof initial === "function" ? initial() : initial
      }
      const setValue = (next: any) => {
        states[index] = typeof next === "function" ? next(states[index]) : next
      }
      return [states[index], setValue]
    },
    useRef(initial: any) {
      const index = refCursor++
      if (!(index in refs)) refs[index] = { current: initial }
      return refs[index]
    },
    useEffect(callback: () => unknown) {
      effects.push(callback)
    },
    useCallback<T extends (...args: any[]) => any>(callback: T): T {
      return callback
    },
    useMemo<T>(factory: () => T): T {
      return factory()
    },
    get states() {
      return states
    },
    get effects() {
      return effects
    },
  }
})()

const VehiclePageHeaderStub = function VehiclePageHeaderStub() { return null }
const VehiclePageTableStub = function VehiclePageTableStub() { return null }
const VehiclePageModalsStub = function VehiclePageModalsStub() { return null }

const makeVehiclePageElement = (type: unknown, props: Record<string, any>) => ({ type, props })

mock.module("react", () => ({
  default: {},
  useState: (initial: any) => vehiclePageHooks.useState(initial),
  useRef: (initial: any) => vehiclePageHooks.useRef(initial),
  useEffect: (callback: () => unknown) => vehiclePageHooks.useEffect(callback),
  useCallback: <T extends (...args: any[]) => any>(callback: T) => vehiclePageHooks.useCallback(callback),
  useMemo: <T>(factory: () => T) => vehiclePageHooks.useMemo(factory),
}))
mock.module("react/jsx-runtime", () => ({
  jsx: makeVehiclePageElement,
  jsxs: makeVehiclePageElement,
  Fragment: Symbol.for("react.fragment"),
}))
mock.module("react/jsx-dev-runtime", () => ({
  jsxDEV: makeVehiclePageElement,
  Fragment: Symbol.for("react.fragment"),
}))
mock.module("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}))
mock.module("@mercurjs/dashboard-sdk", () => ({
  defineRouteConfig: (config: unknown) => config,
}))
mock.module("@medusajs/icons", () => ({
  TruckFast: function TruckFastStub() { return null },
}))
mock.module("../VehiclesHeader", () => ({ VehiclesHeader: VehiclePageHeaderStub }))
mock.module("../VehiclesTable", () => ({ VehiclesTable: VehiclePageTableStub }))
mock.module("../VehicleModals", () => ({ VehicleModals: VehiclePageModalsStub }))

const { default: VehiclesPageComponent } = await import("../page")

function renderVehiclePage(): VehiclePageElement {
  vehiclePageHooks.beginRender()
  return VehiclesPageComponent() as unknown as VehiclePageElement
}

function findVehiclePageElement(node: any, type: unknown): VehiclePageElement | null {
  if (!node) return null
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = findVehiclePageElement(child, type)
      if (found) return found
    }
    return null
  }
  if (typeof node !== "object") return null
  if (node.type === type) return node as VehiclePageElement
  return findVehiclePageElement(node.props?.children, type)
}

function vehiclePageResponse(status: number, payload: unknown) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => payload,
  }
}

async function flushVehiclePagePromises() {
  // Drain the small chains of already-resolved fetch/json promises deterministically.
  for (let i = 0; i < 8; i++) await Promise.resolve()
}

describe("VehiclesPage component authorization and organization races", () => {
  it("projects server permission, fails closed on 401/network errors, and fences stale CSRF writes", async () => {
    const originalFetch = globalThis.fetch
    const organizationA: OrgInfo = { id: "daorg_component_a", name: "Company A", role: "member", status: "active" }
    const organizationB: OrgInfo = { id: "daorg_component_b", name: "Company B", role: "member", status: "active" }
    const organizationC: OrgInfo = { id: "daorg_component_c", name: "Company C", role: "admin", status: "active" }
    const organizationD: OrgInfo = { id: "daorg_component_d", name: "Company D", role: "member", status: "active" }
    const vehicle: VehicleItem = {
      id: "daveh_component_1",
      organization_id: organizationA.id,
      plate: "34 ABC 123",
      plate_key: "34ABC123",
      vin: null,
      vin_key: null,
      label: null,
      make: "Volkswagen",
      model: "Golf",
      model_year: 2020,
      created_at: "2026-12-01T00:00:00.000Z",
      updated_at: "2026-12-01T00:00:00.000Z",
    }

    try {
      vehiclePageHooks.reset()
      globalThis.fetch = (async (input: RequestInfo | URL) => {
        const url = String(input)
        if (url === "/personal/organizations") {
          return vehiclePageResponse(200, { organizations: [organizationA, organizationB, organizationC] }) as Response
        }
        if (url.startsWith("/organization/vehicles?")) {
          if (url.includes(organizationA.id)) {
            return vehiclePageResponse(200, { vehicles: [vehicle], permissions: { vehicle_create: true, vehicle_update: true, vehicle_delete: true } }) as Response
          }
          if (url.includes(organizationB.id)) {
            return vehiclePageResponse(401, {}) as Response
          }
          if (url.includes(organizationD.id)) {
            return vehiclePageResponse(403, {}) as Response
          }
          throw new Error("simulated vehicle API connection failure")
        }
        return vehiclePageResponse(200, { csrf_token: "unused" }) as Response
      }) as typeof fetch

      // Organization list -> first organization -> live permission projection.
      let tree = renderVehiclePage()
      const initialEffects = [...vehiclePageHooks.effects]
      initialEffects[0]?.() // Keep the latest translation function in the ref.
      initialEffects[1]?.() // Fetch the CSRF token.
      initialEffects[2]?.() // Load organizations and select the first active org.
      await flushVehiclePagePromises()

      tree = renderVehiclePage()
      const loadOrganizationA = vehiclePageHooks.effects[3]
      loadOrganizationA?.()
      await flushVehiclePagePromises()
      expect(vehiclePageHooks.states[7]).toBe(true)

      // Create and edit entry points must honor the current server capabilities.
      let headerForCapabilities = findVehiclePageElement(tree, VehiclePageHeaderStub)
      expect(headerForCapabilities).not.toBeNull()
      vehiclePageHooks.states[5] = false
      tree = renderVehiclePage()
      headerForCapabilities = findVehiclePageElement(tree, VehiclePageHeaderStub)
      headerForCapabilities!.props.openCreateModal({ currentTarget: {} })
      expect(vehiclePageHooks.states[9]).toBe("none")
      vehiclePageHooks.states[5] = true
      vehiclePageHooks.states[6] = false
      tree = renderVehiclePage()
      headerForCapabilities = findVehiclePageElement(tree, VehiclePageHeaderStub)
      headerForCapabilities!.props.openCreateModal({ currentTarget: {} })
      expect(vehiclePageHooks.states[9]).toBe("create")
      vehiclePageHooks.states[9] = "detail"
      const modalForCapabilities = findVehiclePageElement(tree, VehiclePageModalsStub)
      modalForCapabilities!.props.openEditModal(vehicle, { currentTarget: {} })
      expect(vehiclePageHooks.states[9]).toBe("detail")
      vehiclePageHooks.states[6] = true
      tree = renderVehiclePage()
      const modalForAllowedEdit = findVehiclePageElement(tree, VehiclePageModalsStub)
      modalForAllowedEdit!.props.openEditModal(vehicle, { currentTarget: {} })
      expect(vehiclePageHooks.states[9]).toBe("edit")
      vehiclePageHooks.states[9] = "none"

      // Switching organization synchronously clears prior data and permission.
      let header = findVehiclePageElement(tree, VehiclePageHeaderStub)
      expect(header).not.toBeNull()
      header!.props.setActiveOrg(organizationB)
      expect(vehiclePageHooks.states[4]).toEqual([])
      expect(vehiclePageHooks.states[7]).toBe(false)
      expect(vehiclePageHooks.states[9]).toBe("none")
      expect(vehiclePageHooks.states[10]).toBeNull()

      // A 401 from the next organization also fails closed.
      tree = renderVehiclePage()
      vehiclePageHooks.effects[3]?.()
      await flushVehiclePagePromises()
      expect(vehiclePageHooks.states[7]).toBe(false)

      // A network failure on another organization clears the capability as well.
      header = findVehiclePageElement(tree, VehiclePageHeaderStub)
      header!.props.setActiveOrg(organizationC)
      tree = renderVehiclePage()
      vehiclePageHooks.effects[3]?.()
      await flushVehiclePagePromises()
      expect(vehiclePageHooks.states[7]).toBe(false)
      expect(vehiclePageHooks.states[15]).toBe("vehicles.errorVehicleConnection")

      // A 403 also clears all permission projections and closes any open modal.
      header = findVehiclePageElement(tree, VehiclePageHeaderStub)
      header!.props.setActiveOrg(organizationD)
      tree = renderVehiclePage()
      vehiclePageHooks.effects[3]?.()
      await flushVehiclePagePromises()
      expect(vehiclePageHooks.states[5]).toBe(false)
      expect(vehiclePageHooks.states[6]).toBe(false)
      expect(vehiclePageHooks.states[7]).toBe(false)
      expect(vehiclePageHooks.states[15]).toBe("vehicles.errorForbidden")

      // Re-initialize with a healthy active organization, but defer CSRF so an
      // organization switch can happen between token acquisition and the write.
      vehiclePageHooks.reset()
      const sessionResolvers: Array<(response: Response) => void> = []
      const mutationCalls: string[] = []
      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input)
        const method = init?.method || "GET"
        if (url === "/personal/organizations") {
          return vehiclePageResponse(200, { organizations: [organizationA, organizationB] }) as Response
        }
        if (url === "/personal/session") {
          return await new Promise<Response>(resolve => sessionResolvers.push(resolve))
        }
        if (url.startsWith("/organization/vehicles?")) {
          if (method !== "GET") mutationCalls.push(method)
          return vehiclePageResponse(200, { vehicles: [vehicle], permissions: { vehicle_create: true, vehicle_update: true, vehicle_delete: true } }) as Response
        }
        return vehiclePageResponse(200, {}) as Response
      }) as typeof fetch

      tree = renderVehiclePage()
      const orgEffects = [...vehiclePageHooks.effects]
      orgEffects[1]?.()
      await flushVehiclePagePromises()

      tree = renderVehiclePage()
      vehiclePageHooks.effects[3]?.()
      await flushVehiclePagePromises()

      // Set valid form data and start a create while CSRF is pending.
      vehiclePageHooks.states[9] = "create"
      vehiclePageHooks.states[11] = {
        plate: "34 ABC 123",
        vin: "",
        label: "",
        make: "",
        model: "",
        model_year: "",
      }
      tree = renderVehiclePage()
      const modalForCreate = findVehiclePageElement(tree, VehiclePageModalsStub)
      const headerForCreate = findVehiclePageElement(tree, VehiclePageHeaderStub)
      expect(modalForCreate).not.toBeNull()
      const pendingCreate = modalForCreate!.props.handleSubmitForm({ preventDefault() {} }) as Promise<void>
      await flushVehiclePagePromises()
      expect(sessionResolvers).toHaveLength(1)

      headerForCreate!.props.setActiveOrg(organizationB)
      sessionResolvers.shift()!(vehiclePageResponse(200, { csrf_token: "late-create-token" }) as Response)
      await pendingCreate
      expect(mutationCalls).toEqual([])

      // Repeat the same race for deletion, where the selected detail record is
      // also discarded by the organization switch.
      headerForCreate!.props.setActiveOrg(organizationA)
      tree = renderVehiclePage()
      vehiclePageHooks.effects[3]?.()
      await flushVehiclePagePromises()
      vehiclePageHooks.states[9] = "delete"
      vehiclePageHooks.states[10] = vehicle
      vehiclePageHooks.states[17] = ""

      tree = renderVehiclePage()
      const modalForDelete = findVehiclePageElement(tree, VehiclePageModalsStub)
      const headerForDelete = findVehiclePageElement(tree, VehiclePageHeaderStub)
      const pendingDelete = modalForDelete!.props.handleDeleteConfirm() as Promise<void>
      await flushVehiclePagePromises()
      expect(sessionResolvers).toHaveLength(1)

      headerForDelete!.props.setActiveOrg(organizationB)
      sessionResolvers.shift()!(vehiclePageResponse(200, { csrf_token: "late-delete-token" }) as Response)
      await pendingDelete
      expect(mutationCalls).toEqual([])
    } finally {
      globalThis.fetch = originalFetch
    }
  })
})
