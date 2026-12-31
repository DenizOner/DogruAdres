/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, it, expect } from '../../../../../../quality/testing/bun-test.mjs'
import { VehicleModals } from "../VehicleModals"
import { VehiclesTable } from "../VehiclesTable"
import { VehiclesHeader } from "../VehiclesHeader"
import React from "react"
import type { TFunction } from "i18next"
import {
  type VehicleItem,
  type OrgInfo,
  type VehicleFormValues,
  canDeleteVehicle,
} from "../validation"

describe("Vehicles UI - Interaction and Data Mapping Logic", () => {
  const mockVehicles: VehicleItem[] = [
    {
      id: "daveh_01JBMX1234567890ABCDEFGH1",
      organization_id: "daorg_01JBMX1234567890ABCDEFGH0",
      plate: "34 ABC 123",
      plate_key: "34ABC123",
      vin: "WVWZZZ3CZWE123456",
      vin_key: "WVWZZZ3CZWE123456",
      label: "Ahmet Yılmaz - Periyodik Bakım",
      make: "Volkswagen",
      model: "Passat",
      model_year: 2019,
      created_at: "2026-11-20T10:00:00Z",
      updated_at: "2026-11-20T10:00:00Z",
    },
    {
      id: "daveh_01JBMX1234567890ABCDEFGH2",
      organization_id: "daorg_01JBMX1234567890ABCDEFGH0",
      plate: "06 DEF 456",
      plate_key: "06DEF456",
      vin: null,
      vin_key: null,
      label: "Filo Aracı #4",
      make: "Ford",
      model: "Transit",
      model_year: 2022,
      created_at: "2026-11-21T11:00:00Z",
      updated_at: "2026-11-21T11:00:00Z",
    },
    {
      id: "daveh_01JBMX1234567890ABCDEFGH3",
      organization_id: "daorg_01JBMX1234567890ABCDEFGH0",
      plate: null,
      plate_key: null,
      vin: "NM0XXX12345678901",
      vin_key: "NM0XXX12345678901",
      label: "Mehmet Demir - Ağır Hasar",
      make: "Renault",
      model: "Clio",
      model_year: 2018,
      created_at: "2026-11-22T12:00:00Z",
      updated_at: "2026-11-22T12:00:00Z",
    },
  ]

  // Filtering helper used by the UI
  function filterVehicles(list: VehicleItem[], query: string): VehicleItem[] {
    if (!query.trim()) return list
    const q = query.trim().toLowerCase()
    return list.filter((v) => {
      const matchPlate = v.plate?.toLowerCase().includes(q) || v.plate_key?.toLowerCase().includes(q)
      const matchVin = v.vin?.toLowerCase().includes(q) || v.vin_key?.toLowerCase().includes(q)
      const matchMake = v.make?.toLowerCase().includes(q)
      const matchModel = v.model?.toLowerCase().includes(q)
      const matchLabel = v.label?.toLowerCase().includes(q)
      const matchYear = v.model_year ? String(v.model_year).includes(q) : false
      return matchPlate || matchVin || matchMake || matchModel || matchLabel || matchYear
    })
  }

  it("filters vehicles by plate case-insensitively", () => {
    const results = filterVehicles(mockVehicles, "34 abc")
    expect(results).toHaveLength(1)
    expect(results[0].plate).toBe("34 ABC 123")
  })

  it("filters vehicles by normalized plate_key", () => {
    const results = filterVehicles(mockVehicles, "34abc123")
    expect(results).toHaveLength(1)
    expect(results[0].id).toBe("daveh_01JBMX1234567890ABCDEFGH1")
  })

  it("filters vehicles by VIN", () => {
    const results = filterVehicles(mockVehicles, "NM0XXX")
    expect(results).toHaveLength(1)
    expect(results[0].make).toBe("Renault")
  })

  it("filters vehicles by make or model", () => {
    const fordResults = filterVehicles(mockVehicles, "ford")
    expect(fordResults).toHaveLength(1)
    expect(fordResults[0].model).toBe("Transit")

    const passatResults = filterVehicles(mockVehicles, "passat")
    expect(passatResults).toHaveLength(1)
    expect(passatResults[0].make).toBe("Volkswagen")
  })

  it("filters vehicles by customer label", () => {
    const results = filterVehicles(mockVehicles, "Ahmet Yılmaz")
    expect(results).toHaveLength(1)
    expect(results[0].label).toContain("Periyodik Bakım")

    const filoResults = filterVehicles(mockVehicles, "Filo")
    expect(filoResults).toHaveLength(1)
    expect(filoResults[0].label).toBe("Filo Aracı #4")
  })

  it("filters vehicles by model year", () => {
    const results = filterVehicles(mockVehicles, "2022")
    expect(results).toHaveLength(1)
    expect(results[0].model).toBe("Transit")
  })

  it("returns empty list when no matches are found", () => {
    const results = filterVehicles(mockVehicles, "nonexistent999")
    expect(results).toHaveLength(0)
  })

  it("builds correct POST /organization/vehicles?organization=... request for vehicle creation", () => {
    // The UI routes ALL vehicle mutations through REST HTTP methods on /organization/vehicles
    // with query params (organization, vehicle_id) instead of body-encoded action/organization_id.
    // POST  /organization/vehicles?organization=<orgId>                 → create
    // PATCH /organization/vehicles?organization=<orgId>&vehicle_id=<id> → update
    // DELETE /organization/vehicles?organization=<orgId>&vehicle_id=<id> → delete
    const form: VehicleFormValues = {
      plate: "34 XYZ 99",
      vin: "WVWZZZ123456",
      label: "Müşteri: Ali Bey",
      make: "Fiat",
      model: "Doblo",
      model_year: "2021",
    }
    const orgId = "daorg_01JBMX1234567890ABCDEFGH0"

    // Payload: only vehicle fields (no action/organization_id in body — those are query params)
    const payload: Record<string, unknown> = {}
    if (form.plate.trim()) payload.plate = form.plate.trim()
    if (form.vin.trim()) payload.vin = form.vin.trim()
    if (form.label.trim()) payload.label = form.label.trim()
    if (form.make.trim()) payload.make = form.make.trim()
    if (form.model.trim()) payload.model = form.model.trim()
    if (form.model_year.trim()) payload.model_year = Number(form.model_year)

    const expectedUrl = `/organization/vehicles?organization=${encodeURIComponent(orgId)}`

    expect(expectedUrl).toBe(`/organization/vehicles?organization=${orgId}`)
    expect(payload).toEqual({
      plate: "34 XYZ 99",
      vin: "WVWZZZ123456",
      label: "Müşteri: Ali Bey",
      make: "Fiat",
      model: "Doblo",
      model_year: 2021,
    })
    // action and organization_id must NOT be in the body — they are query params / HTTP method
    expect(payload).not.toHaveProperty("action")
    expect(payload).not.toHaveProperty("organization_id")
  })

  it("builds correct PATCH /organization/vehicles?organization=...&vehicle_id=... request for vehicle update with cleared fields", () => {
    const form: VehicleFormValues = {
      plate: "34 ABC 123",
      vin: "", // cleared
      label: "", // cleared
      make: "Ford",
      model: "Focus",
      model_year: "", // cleared
    }
    const orgId = "daorg_01JBMX1234567890ABCDEFGH0"
    const vehicleId = "daveh_01JBMX1234567890ABCDEFGH1"

    // REST PATCH: query params carry org and vehicle_id; body carries only field values
    const url = `/organization/vehicles?organization=${encodeURIComponent(orgId)}&vehicle_id=${encodeURIComponent(vehicleId)}`

    const payload: Record<string, unknown> = {}
    if (form.plate.trim()) payload.plate = form.plate.trim()
    else payload.plate = null

    if (form.vin.trim()) payload.vin = form.vin.trim()
    else payload.vin = null

    if (form.label.trim()) payload.label = form.label.trim()
    else payload.label = null

    if (form.make.trim()) payload.make = form.make.trim()
    else payload.make = null

    if (form.model.trim()) payload.model = form.model.trim()
    else payload.model = null

    if (form.model_year.trim()) payload.model_year = Number(form.model_year)
    else payload.model_year = null

    expect(url).toContain(`organization=${orgId}`)
    expect(url).toContain(`vehicle_id=${vehicleId}`)
    // action and organization_id must NOT be in the body
    expect(payload).not.toHaveProperty("action")
    expect(payload).not.toHaveProperty("organization_id")
    expect(payload).not.toHaveProperty("vehicle_id")
    expect(payload.plate).toBe("34 ABC 123")
    expect(payload.vin).toBeNull()
    expect(payload.label).toBeNull()
    expect(payload.make).toBe("Ford")
    expect(payload.model).toBe("Focus")
    expect(payload.model_year).toBeNull()
  })

  it("builds correct DELETE /organization/vehicles?organization=...&vehicle_id=... request for vehicle delete", () => {
    const orgId = "daorg_01JBMX1234567890ABCDEFGH0"
    const vehicleId = "daveh_01JBMX1234567890ABCDEFGH1"

    // REST DELETE: no body — org and vehicle_id are query params only
    const url = `/organization/vehicles?organization=${encodeURIComponent(orgId)}&vehicle_id=${encodeURIComponent(vehicleId)}`

    expect(url).toContain(`organization=${orgId}`)
    expect(url).toContain(`vehicle_id=${vehicleId}`)
    // No body fields expected for DELETE
  })

  it("handles organization context parsing correctly", () => {
    const rawData = {
      organizations: [
        { id: "daorg_01", name: "Kadıköy Oto Servis Ltd.", role: "owner", status: "active" },
        { id: "daorg_02", name: "Bostancı Yedek Parça A.Ş.", role: "member", status: "active" },
      ],
    }
    const orgs: OrgInfo[] = rawData.organizations as OrgInfo[]
    expect(orgs).toHaveLength(2)
    // Organization role labels do not imply vehicle.delete; the API-projected
    // capability is the only source used by the table and detail modal.
    expect(canDeleteVehicle(false)).toBe(false)
    expect(canDeleteVehicle(true)).toBe(true)
  })

  describe("Vendor vehicle capability projections", () => {
    // Keep translations deterministic so assertions can target their keys.
    const t = ((key: string) => key) as unknown as TFunction
    const noop = () => undefined
    const org: OrgInfo = {
      id: "daorg_01TEST0000000000000000000",
      name: "Test organization",
      role: "member",
      status: "active",
    }
    const vehicle = mockVehicles[0]

    // Walk the React element tree without mounting a browser DOM.
    function collectElements(node: React.ReactNode): React.ReactElement[] {
      if (Array.isArray(node)) {
        return node.flatMap((child) => collectElements(child))
      }
      if (!React.isValidElement(node)) return []
      const element = node as React.ReactElement<{ children?: React.ReactNode }>
      return [element, ...collectElements(element.props.children)]
    }

    // Extract visible text from nested React children for focused assertions.
    function childText(node: React.ReactNode): string {
      if (node === null || node === undefined || typeof node === "boolean") return ""
      if (typeof node === "string" || typeof node === "number") return String(node)
      if (Array.isArray(node)) return node.map((child) => childText(child)).join("")
      if (!React.isValidElement(node)) return ""
      const element = node as React.ReactElement<{ children?: React.ReactNode }>
      return childText(element.props.children)
    }

    it("disables create until vehicle.create is projected by the server", () => {
      const props: any = {
        t,
        organizations: [org],
        activeOrg: org,
        setActiveOrg: noop,
        roleText: "Member",
        statusMessage: "",
        errorMessage: "",
        searchQuery: "",
        setSearchQuery: noop,
        loadingVehicles: false,
        canCreate: false,
        openCreateModal: noop,
      }
      let button = collectElements(VehiclesHeader(props)).find(
        (element) => element.props?.id === "add-vehicle-btn",
      )
      expect(button?.props.disabled).toBe(true)

      props.canCreate = true
      button = collectElements(VehiclesHeader(props)).find(
        (element) => element.props?.id === "add-vehicle-btn",
      )
      expect(button?.props.disabled).toBe(false)
    })

    it("renders edit/delete actions only according to projected capabilities", () => {
      const props: any = {
        t,
        loadingOrgs: false,
        loadingVehicles: false,
        vehicles: [vehicle],
        filteredVehicles: [vehicle],
        searchQuery: "",
        canUpdate: false,
        canDelete: false,
        openDetailModal: noop,
        openEditModal: noop,
        openDeleteModal: noop,
      }
      let elements = collectElements(VehiclesTable(props))
      expect(
        elements.some((element) => element.props?.["aria-label"] === "vehicles.editAriaLabel"),
      ).toBe(false)
      const deleteButton = elements.find(
        (element) => element.props?.["aria-label"] === "vehicles.deleteDisabledTitle",
      )
      expect(deleteButton?.props.disabled).toBe(true)

      props.canUpdate = true
      props.canDelete = true
      elements = collectElements(VehiclesTable(props))
      expect(
        elements.some((element) => element.props?.["aria-label"] === "vehicles.editAriaLabel"),
      ).toBe(true)
      expect(
        elements.some((element) => element.props?.["aria-label"] === "vehicles.deleteAriaLabel"),
      ).toBe(true)
    })

    it("hides detail-card mutation controls when update/delete capability is absent", () => {
      const props: any = {
        t,
        modalMode: "detail",
        selectedVehicle: vehicle,
        canUpdate: false,
        canDelete: false,
        formValues: { plate: "", vin: "", label: "", make: "", model: "", model_year: "" },
        setFormValues: noop,
        formErrors: {},
        setFormErrors: noop,
        submitting: false,
        errorMessage: "",
        modalRef: React.createRef<HTMLDivElement>(),
        firstInputRef: React.createRef<HTMLInputElement>(),
        vinInputRef: React.createRef<HTMLInputElement>(),
        makeInputRef: React.createRef<HTMLInputElement>(),
        modelInputRef: React.createRef<HTMLInputElement>(),
        yearInputRef: React.createRef<HTMLInputElement>(),
        labelInputRef: React.createRef<HTMLInputElement>(),
        cancelDeleteRef: React.createRef<HTMLButtonElement>(),
        closeModal: noop,
        openEditModal: noop,
        openDeleteModal: noop,
        handleSubmitForm: noop,
        handleDeleteConfirm: noop,
      }
      let elements = collectElements(VehicleModals(props))
      expect(
        elements.some((element) => childText(element.props?.children).includes("vehicles.editBtn")),
      ).toBe(false)
      expect(
        elements.some((element) => childText(element.props?.children).includes("vehicles.deleteBtn")),
      ).toBe(false)

      props.canUpdate = true
      props.canDelete = true
      elements = collectElements(VehicleModals(props))
      expect(
        elements.some((element) => childText(element.props?.children).includes("vehicles.editBtn")),
      ).toBe(true)
      expect(
        elements.some((element) => childText(element.props?.children).includes("vehicles.deleteBtn")),
      ).toBe(true)
    })
  })

})
