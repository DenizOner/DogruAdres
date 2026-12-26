import React, { useState, useEffect, useMemo, useRef, useCallback } from "react"
import { defineRouteConfig } from "@mercurjs/dashboard-sdk"
import { TruckFast } from "@medusajs/icons"
import { useTranslation } from "react-i18next"
import {
  type VehicleItem,
  type OrgInfo,
  type VehicleFormValues,
  initialFormValues,
  validateVehicleForm,
  canDeleteVehicle,
  filterVehicles,
} from "./validation"
import { VehiclesHeader } from "./VehiclesHeader"
import { VehiclesTable } from "./VehiclesTable"
import { VehicleModals } from "./VehicleModals"

// eslint-disable-next-line react-refresh/only-export-components
export const config = defineRouteConfig({
  label: "Müşteri Araçları",
  icon: TruckFast,
  rank: 15,
})

export type { VehicleItem, OrgInfo, VehicleFormValues }

export default function VehiclesPage() {
  const { t } = useTranslation()
  const tRef = useRef(t)
  useEffect(() => {
    tRef.current = t
  }, [t])
  const [loadingOrgs, setLoadingOrgs] = useState(true)
  const [loadingVehicles, setLoadingVehicles] = useState(false)
  const [organizations, setOrganizations] = useState<OrgInfo[]>([])
  const [activeOrg, setActiveOrg] = useState<OrgInfo | null>(null)
  const [vehicles, setVehicles] = useState<VehicleItem[]>([])
  // Permission projections are sourced from the server, never inferred from role labels.
  const [canCreate, setCanCreate] = useState(false)
  const [canUpdate, setCanUpdate] = useState(false)
  const [canDelete, setCanDelete] = useState(false)
  const [searchQuery, setSearchQuery] = useState("")

  const [modalMode, setModalMode] = useState<"none" | "detail" | "create" | "edit" | "delete">("none")
  const [selectedVehicle, setSelectedVehicle] = useState<VehicleItem | null>(null)
  const [formValues, setFormValues] = useState<VehicleFormValues>(initialFormValues)
  const [formErrors, setFormErrors] = useState<Record<string, string>>({})
  const [submitting, setSubmitting] = useState(false)

  const [statusMessage, setStatusMessage] = useState<string>("")
  const [errorMessage, setErrorMessage] = useState<string>("")
  const [modalErrorMessage, setModalErrorMessage] = useState<string>("")
  const [csrfToken, setCsrfToken] = useState<string>("")

  // Fetch CSRF token from personal session for mutation requests
  const fetchCsrfToken = useCallback(async (): Promise<string> => {
    try {
      const res = await fetch("/personal/session", {
        method: "GET",
        credentials: "include",
        cache: "no-store",
        headers: { Accept: "application/json" },
      })
      if (!res.ok) return ""
      const data = await res.json().catch(() => null)
      if (typeof data?.csrf_token === "string") {
        setCsrfToken(data.csrf_token)
        return data.csrf_token
      }
    } catch {
      // Ignore network errors here; mutation handlers report connection failure
    }
    return ""
  }, [])

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void fetchCsrfToken()
  }, [fetchCsrfToken])

  const modalRef = useRef<HTMLDivElement>(null)
  const firstInputRef = useRef<HTMLInputElement>(null)
  const vinInputRef = useRef<HTMLInputElement>(null)
  const makeInputRef = useRef<HTMLInputElement>(null)
  const modelInputRef = useRef<HTMLInputElement>(null)
  const yearInputRef = useRef<HTMLInputElement>(null)
  const labelInputRef = useRef<HTMLInputElement>(null)
  const cancelDeleteRef = useRef<HTMLButtonElement>(null)
  const triggerButtonRef = useRef<HTMLElement | null>(null)
  const pendingFocusRestoreRef = useRef<boolean>(false)
  const activeOrgFetchRef = useRef<string>("")
  const abortControllerRef = useRef<AbortController | null>(null)

  // 1. Fetch user organizations
  const fetchOrganizations = useCallback(async () => {
    setLoadingOrgs(true)
    setErrorMessage("")
    try {
      const res = await fetch("/personal/organizations", {
        method: "GET",
        credentials: "include",
        cache: "no-store",
        headers: { Accept: "application/json" },
      })
      if (!res.ok) {
        if (res.status === 401 || res.status === 403) {
          setErrorMessage(tRef.current("vehicles.errorSessionExpired"))
        } else {
          setErrorMessage(tRef.current("vehicles.errorOrgFetchFailed"))
        }
        return
      }
      const data = await res.json()
      const orgList: OrgInfo[] = Array.isArray(data.organizations)
        ? data.organizations
        : data.id
        ? [{ id: data.id, name: data.name || data.id, role: data.role || "member", status: data.status || "active" }]
        : []

      setOrganizations(orgList)
      if (orgList.length > 0) {
        // Default to first active org
        setActiveOrg(orgList[0])
      }
    } catch {
      setErrorMessage(tRef.current("vehicles.errorOrgConnection"))
    } finally {
      setLoadingOrgs(false)
    }
  }, [])

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void fetchOrganizations()
  }, [fetchOrganizations])

  // 2. Fetch customer vehicles for active organization
  //    Uses AbortController to cancel in-flight requests on org switch (race guard)
  const fetchVehicles = useCallback(async (orgId: string) => {
    // Cancel any previous in-flight fetch to prevent cross-org display
    if (abortControllerRef.current) {
      abortControllerRef.current.abort()
    }
    const controller = new AbortController()
    abortControllerRef.current = controller
    activeOrgFetchRef.current = orgId

    setLoadingVehicles(true)
    setErrorMessage("")
    setVehicles([]) // Clear immediately to prevent cross-org vehicle display
    setCanCreate(false)
    setCanUpdate(false)
    setCanDelete(false)

    try {
      const res = await fetch(
        `/organization/vehicles?organization=${encodeURIComponent(orgId)}`,
        {
          method: "GET",
          credentials: "include",
          cache: "no-store",
          headers: { Accept: "application/json" },
          signal: controller.signal,
        }
      )

      // Guard: ignore response if org has changed since this fetch was started
      if (activeOrgFetchRef.current !== orgId) return

      if (res.status === 401) {
        setErrorMessage(tRef.current("vehicles.errorSessionExpired"))
        setVehicles([])
        setCanCreate(false)
        setCanUpdate(false)
        setCanDelete(false)
        setModalMode("none")
        setSelectedVehicle(null)
        return
      }
      if (res.status === 403) {
        setErrorMessage(tRef.current("vehicles.errorForbidden"))
        setVehicles([])
        setCanCreate(false)
        setCanUpdate(false)
        setCanDelete(false)
        setModalMode("none")
        setSelectedVehicle(null)
        return
      }
      if (!res.ok) {
        setErrorMessage(tRef.current("vehicles.errorVehicleFetchFailed"))
        return
      }
      const data = await res.json()
      if (activeOrgFetchRef.current === orgId) {
        setVehicles(Array.isArray(data.vehicles) ? data.vehicles : [])
        setCanCreate(data?.permissions?.vehicle_create === true)
        setCanUpdate(data?.permissions?.vehicle_update === true)
        setCanDelete(canDeleteVehicle(data?.permissions?.vehicle_delete))
      }
    } catch (err: unknown) {
      const error = err as { name?: string }
      if (error?.name === "AbortError") return // Intentional cancellation — not an error
      if (activeOrgFetchRef.current === orgId) {
        setCanCreate(false)
        setCanUpdate(false)
        setCanDelete(false)
        setErrorMessage(tRef.current("vehicles.errorVehicleConnection"))
      }
    } finally {
      if (activeOrgFetchRef.current === orgId) {
        setLoadingVehicles(false)
      }
    }
  }, [])

  useEffect(() => {
    if (activeOrg) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      void fetchVehicles(activeOrg.id)
    }
  }, [activeOrg, fetchVehicles])

  // When vehicle list finishes reloading, restore focus to #add-vehicle-btn if pending (WCAG 2.1 SC 2.4.3)
  useEffect(() => {
    if (!loadingVehicles && pendingFocusRestoreRef.current && modalMode === "none") {
      pendingFocusRestoreRef.current = false
      const addBtn = document.getElementById("add-vehicle-btn")
      if (addBtn && !addBtn.hasAttribute("disabled")) {
        addBtn.focus()
      }
      triggerButtonRef.current = null
    }
  }, [loadingVehicles, modalMode])

  // Filtered vehicles based on search query (VEH-01 P1-normalized plate matching)
  const filteredVehicles = useMemo(
    () => filterVehicles(vehicles, searchQuery),
    [vehicles, searchQuery]
  )

  // Close modal and return focus to the element that triggered it
  const closeModal = useCallback(() => {
    setModalMode("none")
    setSelectedVehicle(null)
    setFormValues(initialFormValues)
    setFormErrors({})
    setModalErrorMessage("")
    // Return focus to the trigger button for keyboard users (WCAG 2.1 SC 2.4.3)
    setTimeout(() => {
      const trigger = triggerButtonRef.current
      if (trigger && trigger.isConnected && !trigger.hasAttribute("disabled")) {
        trigger.focus()
        triggerButtonRef.current = null
      } else {
        pendingFocusRestoreRef.current = true
        const addBtn = document.getElementById("add-vehicle-btn")
        if (addBtn && !addBtn.hasAttribute("disabled")) {
          addBtn.focus()
          pendingFocusRestoreRef.current = false
          triggerButtonRef.current = null
        }
      }
    }, 0)
  }, [])

  // Full focus trap and Esc key for modal accessibility (WCAG 2.1 SC 2.1.2)
  useEffect(() => {
    if (modalMode === "none") return

    const FOCUSABLE =
      'a[href],area[href],input:not([disabled]):not([type="hidden"]),select:not([disabled]),textarea:not([disabled]),button:not([disabled]),[tabindex]:not([tabindex="-1"])'

    // Set initial focus: Plate input for create/edit, Cancel button for delete
    const timer = setTimeout(() => {
      if (modalMode === "delete") {
        cancelDeleteRef.current?.focus()
      } else if (modalMode === "detail") {
        modalRef.current?.focus()
      } else {
        firstInputRef.current?.focus()
      }
    }, 50)

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        closeModal()
        return
      }

      if (e.key === "Tab") {
        const container = modalRef.current
        if (!container) return
        const focusableEls = Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
          (el) => !el.closest("[aria-hidden='true']")
        )
        if (focusableEls.length === 0) return

        const first = focusableEls[0]
        const last = focusableEls[focusableEls.length - 1]
        const active = document.activeElement

        if (!container.contains(active)) {
          e.preventDefault()
          ;(e.shiftKey ? last : first).focus()
          return
        }

        if (e.shiftKey) {
          // Shift+Tab: wrap backward from first to last, or if focus is on modal container itself
          if (active === first || active === container) {
            e.preventDefault()
            last.focus()
          }
        } else {
          // Tab: wrap forward from last to first
          if (active === last) {
            e.preventDefault()
            first.focus()
          }
        }
      }
    }

    window.addEventListener("keydown", handleKeyDown)
    return () => {
      clearTimeout(timer)
      window.removeEventListener("keydown", handleKeyDown)
    }
  }, [modalMode, closeModal])

  const openDetailModal = (vehicle: VehicleItem, e: React.MouseEvent<HTMLElement>) => {
    triggerButtonRef.current = e.currentTarget
    setSelectedVehicle(vehicle)
    setModalErrorMessage("")
    setModalMode("detail")
  }

  const openCreateModal = (e: React.MouseEvent<HTMLElement>) => {
    if (!canCreate || loadingVehicles) return
    triggerButtonRef.current = e.currentTarget
    setFormValues(initialFormValues)
    setFormErrors({})
    setModalErrorMessage("")
    setModalMode("create")
  }

  const openEditModal = (vehicle: VehicleItem, e: React.MouseEvent<HTMLElement>) => {
    if (!canUpdate || loadingVehicles) return
    if (!modalRef.current?.contains(e.currentTarget)) {
      triggerButtonRef.current = e.currentTarget
    }
    setSelectedVehicle(vehicle)
    setFormValues({
      plate: vehicle.plate || "",
      vin: vehicle.vin || "",
      label: vehicle.label || "",
      make: vehicle.make || "",
      model: vehicle.model || "",
      model_year: vehicle.model_year ? String(vehicle.model_year) : "",
    })
    setFormErrors({})
    setModalErrorMessage("")
    setModalMode("edit")
  }

  const openDeleteModal = (vehicle: VehicleItem, e: React.MouseEvent<HTMLElement>) => {
    if (!modalRef.current?.contains(e.currentTarget)) {
      triggerButtonRef.current = e.currentTarget
    }
    setSelectedVehicle(vehicle)
    setModalErrorMessage("")
    setModalMode("delete")
  }

  // Handle Create or Update submission
  //   Routes through /organization/vehicles (organization-scoped session auth) — #482
  const handleSubmitForm = async (e: React.FormEvent) => {
    e.preventDefault()
    if (submitting || !activeOrg || (modalMode === "edit" ? !canUpdate : !canCreate)) return
    const targetOrgId = activeOrg.id

    const errors = validateVehicleForm(formValues, t)
    if (Object.keys(errors).length > 0) {
      setFormErrors(errors)
      if (errors.plate) firstInputRef.current?.focus()
      else if (errors.vin) vinInputRef.current?.focus()
      else if (errors.make) makeInputRef.current?.focus()
      else if (errors.model) modelInputRef.current?.focus()
      else if (errors.model_year) yearInputRef.current?.focus()
      else if (errors.label) labelInputRef.current?.focus()
      return
    }

    setSubmitting(true)
    setModalErrorMessage("")
    setStatusMessage("")

    const payload: Record<string, unknown> = {}

    if (formValues.plate !== "") payload.plate = formValues.plate
    else if (modalMode === "edit") payload.plate = null

    if (formValues.vin !== "") payload.vin = formValues.vin
    else if (modalMode === "edit") payload.vin = null

    if (formValues.label !== "") payload.label = formValues.label
    else if (modalMode === "edit") payload.label = null

    if (formValues.make !== "") payload.make = formValues.make
    else if (modalMode === "edit") payload.make = null

    if (formValues.model !== "") payload.model = formValues.model
    else if (modalMode === "edit") payload.model = null

    if (formValues.model_year.trim()) payload.model_year = Number(formValues.model_year.trim())
    else if (modalMode === "edit") payload.model_year = null

    try {
      const token = csrfToken || (await fetchCsrfToken())
      // Organization selection may have changed while the CSRF token was read.
      // Never send a write captured under a stale organization context.
      if (activeOrgFetchRef.current !== targetOrgId) return
      const headers: Record<string, string> = {
        Accept: "application/json",
        "Content-Type": "application/json",
      }
      if (token) {
        headers["x-csrf-token"] = token
      }

      // POST /organization/vehicles?organization=... for create
      // PATCH /organization/vehicles?organization=...&vehicle_id=... for edit
      const isEdit = modalMode === "edit" && selectedVehicle?.id
      const url = isEdit
        ? `/organization/vehicles?organization=${encodeURIComponent(targetOrgId)}&vehicle_id=${encodeURIComponent(selectedVehicle!.id)}`
        : `/organization/vehicles?organization=${encodeURIComponent(targetOrgId)}`

      const res = await fetch(url, {
        method: isEdit ? "PATCH" : "POST",
        credentials: "include",
        cache: "no-store",
        headers,
        body: JSON.stringify(payload),
      })

      if (activeOrgFetchRef.current !== targetOrgId) return

      if (res.status === 401) {
        setModalErrorMessage(t("vehicles.errorSessionExpired"))
        return
      }

      if (res.status === 503) {
        setModalErrorMessage(t("vehicles.errorServiceUnavailable"))
        return
      }

      if (res.status === 409) {
        setModalErrorMessage(t("vehicles.errorDuplicate"))
        return
      }

      if (res.status === 403) {
        setModalErrorMessage(t("vehicles.errorActionForbidden"))
        return
      }

      if (!res.ok) {
        const errorData = await res.json().catch(() => ({}))
        const msg = (errorData as { message?: string }).message || t("vehicles.errorSaveFailed")
        setModalErrorMessage(msg)
        return
      }

      setStatusMessage(
        modalMode === "create"
          ? t("vehicles.successCreate")
          : t("vehicles.successUpdate")
      )
      closeModal()
      await fetchVehicles(targetOrgId)
    } catch {
      if (activeOrgFetchRef.current === targetOrgId) {
        setModalErrorMessage(t("vehicles.errorSaveConnection"))
      }
    } finally {
      setSubmitting(false)
    }
  }

  // Handle Delete confirmation
  //   Routes through /organization/vehicles (organization-scoped session auth) — #482
  const handleDeleteConfirm = async () => {
    if (submitting || !activeOrg || !selectedVehicle || !canDelete) return
    const targetOrgId = activeOrg.id
    setSubmitting(true)
    setModalErrorMessage("")
    setStatusMessage("")
    try {
      const token = csrfToken || (await fetchCsrfToken())
      // The detail modal may have been cleared by an Organization switch
      // while CSRF was loading; fence the stale delete before issuing fetch.
      if (activeOrgFetchRef.current !== targetOrgId) return
      const headers: Record<string, string> = {
        Accept: "application/json",
        "Content-Type": "application/json",
      }
      if (token) {
        headers["x-csrf-token"] = token
      }

      const res = await fetch(
        `/organization/vehicles?organization=${encodeURIComponent(targetOrgId)}&vehicle_id=${encodeURIComponent(selectedVehicle.id)}`,
        {
          method: "DELETE",
          credentials: "include",
          cache: "no-store",
          headers,
        }
      )

      if (activeOrgFetchRef.current !== targetOrgId) return

      if (res.status === 401) {
        setModalErrorMessage(t("vehicles.errorSessionExpired"))
        return
      }

      if (res.status === 503) {
        setModalErrorMessage(t("vehicles.errorDeleteUnavailable"))
        return
      }

      if (res.status === 403) {
        setModalErrorMessage(t("vehicles.errorDeleteForbidden"))
        return
      }

      if (!res.ok) {
        setModalErrorMessage(t("vehicles.errorDeleteFailed"))
        return
      }

      setStatusMessage(t("vehicles.successDelete"))
      closeModal()
      await fetchVehicles(targetOrgId)
    } catch {
      if (activeOrgFetchRef.current === targetOrgId) {
        setModalErrorMessage(t("vehicles.errorDeleteConnection"))
      }
    } finally {
      setSubmitting(false)
    }
  }

  const roleText =
    activeOrg?.role === "owner"
      ? t("vehicles.roleOwner")
      : activeOrg?.role === "admin"
      ? t("vehicles.roleAdmin")
      : t("vehicles.roleMember")

  const handleSelectOrg = useCallback((org: OrgInfo) => {
    // Invalidate the previous organization synchronously, before React's
    // effect starts the next request. This also fences pending mutations.
    if (activeOrgFetchRef.current !== org.id) {
      abortControllerRef.current?.abort()
      abortControllerRef.current = null
      activeOrgFetchRef.current = ""
      setVehicles([])
      setCanCreate(false)
      setCanUpdate(false)
      setCanDelete(false)
      setModalMode("none")
      setSelectedVehicle(null)
      setFormValues(initialFormValues)
      setFormErrors({})
      setModalErrorMessage("")
      pendingFocusRestoreRef.current = false
    }
    setStatusMessage("")
    setErrorMessage("")
    setActiveOrg(org)
  }, [])

  return (
    <div className="space-y-6 max-w-6xl mx-auto p-4 md:p-6 pb-20">
      <div className="space-y-6" aria-hidden={modalMode !== "none"}>
      <VehiclesHeader
        t={t}
        organizations={organizations}
        activeOrg={activeOrg}
        setActiveOrg={handleSelectOrg}
        roleText={roleText}
        statusMessage={statusMessage}
        errorMessage={errorMessage}
        searchQuery={searchQuery}
        setSearchQuery={setSearchQuery}
        loadingVehicles={loadingVehicles}
        canCreate={canCreate}
        openCreateModal={openCreateModal}
      />

      <VehiclesTable
        t={t}
        loadingOrgs={loadingOrgs}
        loadingVehicles={loadingVehicles}
        vehicles={vehicles}
        filteredVehicles={filteredVehicles}
        searchQuery={searchQuery}
        canUpdate={canUpdate}
        canDelete={canDelete}
        openDetailModal={openDetailModal}
        openEditModal={openEditModal}
        openDeleteModal={openDeleteModal}
      />
      </div>

      <VehicleModals
        t={t}
        modalMode={modalMode}
        selectedVehicle={selectedVehicle}
        canUpdate={canUpdate}
        canDelete={canDelete}
        formValues={formValues}
        setFormValues={setFormValues}
        formErrors={formErrors}
        setFormErrors={setFormErrors}
        submitting={submitting}
        errorMessage={modalErrorMessage}
        modalRef={modalRef}
        firstInputRef={firstInputRef}
        vinInputRef={vinInputRef}
        makeInputRef={makeInputRef}
        modelInputRef={modelInputRef}
        yearInputRef={yearInputRef}
        labelInputRef={labelInputRef}
        cancelDeleteRef={cancelDeleteRef}
        closeModal={closeModal}
        openEditModal={openEditModal}
        openDeleteModal={openDeleteModal}
        handleSubmitForm={handleSubmitForm}
        handleDeleteConfirm={handleDeleteConfirm}
      />
    </div>
  )
}
