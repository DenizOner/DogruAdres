import React from "react"
import { VehiclesHeader } from "../VehiclesHeader"
import { VehiclesTable } from "../VehiclesTable"
import { VehicleModals } from "../VehicleModals"

const t = ((key: string) => key) as any

function collectElements(node: unknown): React.ReactElement<any>[] {
  if (Array.isArray(node)) return node.flatMap(collectElements)
  if (!React.isValidElement(node)) return []
  const element = node as React.ReactElement<any>
  return [element, ...collectElements(element.props?.children)]
}

function childText(node: unknown): string {
  if (typeof node === "string" || typeof node === "number") return String(node)
  if (Array.isArray(node)) return node.map(childText).join("")
  if (React.isValidElement(node)) return childText((node as React.ReactElement<any>).props?.children)
  return ""
}

const org = { id: "daorg_1", name: "Company", role: "member" as const, status: "active" }
const vehicle = {
  id: "daveh_1", organization_id: "daorg_1", plate: "34 ABC 123", plate_key: "34abc123",
  vin: null, vin_key: null, label: null, make: "Volkswagen", model: "Golf", model_year: 2020,
  created_at: "2026-12-01T00:00:00.000Z", updated_at: "2026-12-01T00:00:00.000Z",
}

describe("Vendor vehicle capability projections", () => {
  it("disables the create affordance until the server grants vehicle.create", () => {
    const props: any = {
      t, organizations: [org], activeOrg: org, setActiveOrg: jest.fn(), roleText: "Member",
      statusMessage: "", errorMessage: "", searchQuery: "", setSearchQuery: jest.fn(),
      loadingVehicles: false, canCreate: false, openCreateModal: jest.fn(),
    }
    let button = collectElements(VehiclesHeader(props)).find(element => element.props?.id === "add-vehicle-btn")
    expect(button?.props.disabled).toBe(true)
    props.canCreate = true
    button = collectElements(VehiclesHeader(props)).find(element => element.props?.id === "add-vehicle-btn")
    expect(button?.props.disabled).toBe(false)
  })

  it("renders edit and delete actions only according to their server capabilities", () => {
    const props: any = {
      t, loadingOrgs: false, loadingVehicles: false, vehicles: [vehicle], filteredVehicles: [vehicle],
      searchQuery: "", canUpdate: false, canDelete: false,
      openDetailModal: jest.fn(), openEditModal: jest.fn(), openDeleteModal: jest.fn(),
    }
    let elements = collectElements(VehiclesTable(props))
    expect(elements.some(element => element.props?.["aria-label"] === "vehicles.editAriaLabel")).toBe(false)
    const deleteButton = elements.find(element => element.props?.["aria-label"] === "vehicles.deleteDisabledTitle")
    expect(deleteButton?.props.disabled).toBe(true)

    props.canUpdate = true
    props.canDelete = true
    elements = collectElements(VehiclesTable(props))
    expect(elements.some(element => element.props?.["aria-label"] === "vehicles.editAriaLabel")).toBe(true)
    expect(elements.some(element => element.props?.["aria-label"] === "vehicles.deleteAriaLabel")).toBe(true)
  })

  it("hides detail-card mutation actions when the caller lacks update/delete capability", () => {
    const props: any = {
      t, modalMode: "detail", selectedVehicle: vehicle, canUpdate: false, canDelete: false,
      formValues: { plate: "", vin: "", label: "", make: "", model: "", model_year: "" },
      setFormValues: jest.fn(), formErrors: {}, setFormErrors: jest.fn(), submitting: false,
      errorMessage: "", modalRef: { current: null }, firstInputRef: { current: null }, vinInputRef: { current: null },
      makeInputRef: { current: null }, modelInputRef: { current: null }, yearInputRef: { current: null },
      labelInputRef: { current: null }, cancelDeleteRef: { current: null }, closeModal: jest.fn(),
      openEditModal: jest.fn(), openDeleteModal: jest.fn(), handleSubmitForm: jest.fn(), handleDeleteConfirm: jest.fn(),
    }
    let elements = collectElements(VehicleModals(props))
    expect(elements.some(element => childText(element.props?.children).includes("vehicles.editBtn"))).toBe(false)
    expect(elements.some(element => childText(element.props?.children).includes("vehicles.deleteBtn"))).toBe(false)

    props.canUpdate = true
    props.canDelete = true
    elements = collectElements(VehicleModals(props))
    expect(elements.some(element => childText(element.props?.children).includes("vehicles.editBtn"))).toBe(true)
    expect(elements.some(element => childText(element.props?.children).includes("vehicles.deleteBtn"))).toBe(true)
  })
})
