import React from "react"
import { describe, expect, it } from "bun:test"
import { VehiclesHeader } from "../VehiclesHeader"
import { VehiclesTable } from "../VehiclesTable"
import { VehicleModals } from "../VehicleModals"

const t = ((key: string) => key) as any
const noop = () => {}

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
  id: "daveh_1", organization_id: "daorg_1", plate: "34 ABC 123", plate_key: "34ABC123",
  vin: null, vin_key: null, label: null, make: "Volkswagen", model: "Golf", model_year: 2020,
  created_at: "2026-12-01T00:00:00.000Z", updated_at: "2026-12-01T00:00:00.000Z",
}

describe("Vendor vehicle capability projections", () => {
  it("disables create until vehicle.create is projected by the server", () => {
    const props: any = {
      t, organizations: [org], activeOrg: org, setActiveOrg: noop, roleText: "Member",
      statusMessage: "", errorMessage: "", searchQuery: "", setSearchQuery: noop,
      loadingVehicles: false, canCreate: false, openCreateModal: noop,
    }
    let button = collectElements(VehiclesHeader(props)).find(element => element.props?.id === "add-vehicle-btn")
    expect(button?.props.disabled).toBe(true)
    props.canCreate = true
    button = collectElements(VehiclesHeader(props)).find(element => element.props?.id === "add-vehicle-btn")
    expect(button?.props.disabled).toBe(false)
  })

  it("renders edit/delete actions only according to projected capabilities", () => {
    const props: any = {
      t, loadingOrgs: false, loadingVehicles: false, vehicles: [vehicle], filteredVehicles: [vehicle],
      searchQuery: "", canUpdate: false, canDelete: false,
      openDetailModal: noop, openEditModal: noop, openDeleteModal: noop,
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

  it("hides detail-card mutation controls when update/delete capability is absent", () => {
    const props: any = {
      t, modalMode: "detail", selectedVehicle: vehicle, canUpdate: false, canDelete: false,
      formValues: { plate: "", vin: "", label: "", make: "", model: "", model_year: "" },
      setFormValues: noop, formErrors: {}, setFormErrors: noop, submitting: false,
      errorMessage: "", modalRef: { current: null }, firstInputRef: { current: null }, vinInputRef: { current: null },
      makeInputRef: { current: null }, modelInputRef: { current: null }, yearInputRef: { current: null },
      labelInputRef: { current: null }, cancelDeleteRef: { current: null }, closeModal: noop,
      openEditModal: noop, openDeleteModal: noop, handleSubmitForm: noop, handleDeleteConfirm: noop,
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
