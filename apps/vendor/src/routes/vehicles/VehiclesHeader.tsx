import React from "react"
import { Container, Heading, Text, Badge, Label, Alert, Input, Button } from "@medusajs/ui"
import { TruckFast, BuildingStorefront, InformationCircle, MagnifyingGlass, Plus } from "@medusajs/icons"
import type { TFunction } from "i18next"
import type { OrgInfo } from "./validation"

interface VehiclesHeaderProps {
  t: TFunction
  organizations: OrgInfo[]
  activeOrg: OrgInfo | null
  setActiveOrg: (org: OrgInfo) => void
  roleText: string
  statusMessage: string
  errorMessage: string
  searchQuery: string
  setSearchQuery: (value: string) => void
  loadingVehicles: boolean
  canCreate: boolean
  openCreateModal: (e: React.MouseEvent<HTMLElement>) => void
}

export function VehiclesHeader({
  t,
  organizations,
  activeOrg,
  setActiveOrg,
  roleText,
  statusMessage,
  errorMessage,
  searchQuery,
  setSearchQuery,
  loadingVehicles,
  canCreate,
  openCreateModal,
}: VehiclesHeaderProps) {
  return (
    <>
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 border-b pb-4">
        <div>
          <Heading level="h1" className="text-2xl font-bold flex items-center gap-2">
            <TruckFast className="w-7 h-7 text-blue-600" aria-hidden="true" />
            {t("vehicles.pageTitle")}
          </Heading>
          <Text className="text-gray-600 mt-1">
            {t("vehicles.pageDescription")}
          </Text>
        </div>

        {/* Organization switcher */}
        {organizations.length > 1 && (
          <div className="flex items-center gap-2">
            <Label htmlFor="org-switcher" className="text-sm font-medium text-gray-700">
              {t("vehicles.orgLabel")}
            </Label>
            <select
              id="org-switcher"
              value={activeOrg?.id || ""}
              onChange={(e) => {
                const found = organizations.find((o) => o.id === e.target.value)
                if (found) setActiveOrg(found)
              }}
              className="px-3 py-1.5 border rounded-md text-sm bg-white focus:outline-none focus:ring-2 focus:ring-blue-500"
              aria-label={`${t("vehicles.orgLabel")} - ${t("vehicles.changeActiveOrg")}`}
            >
              {organizations.map((org) => (
                <option key={org.id} value={org.id}>
                  {org.name} ({org.role === "owner" ? t("vehicles.roleOwner") : org.role === "admin" ? t("vehicles.roleAdmin") : t("vehicles.roleMember")})
                </option>
              ))}
            </select>
          </div>
        )}
      </div>

      {/* Active context card */}
      {activeOrg && (
        <Container className="p-4 bg-gray-50 border rounded-lg flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <BuildingStorefront className="w-5 h-5 text-gray-500" aria-hidden="true" />
            <div>
              <span className="font-semibold text-gray-900">{activeOrg.name}</span>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <span className="text-sm text-gray-600">{t("vehicles.yourRole")}</span>
            <Badge color={activeOrg.role === "owner" ? "purple" : activeOrg.role === "admin" ? "blue" : "grey"}>
              {roleText}
            </Badge>
          </div>
        </Container>
      )}

      {statusMessage && (
        <Alert variant="success" role="status" aria-live="polite" className="flex items-center gap-2">
          {statusMessage}
        </Alert>
      )}

      {errorMessage && (
        <Alert variant="error" role="alert" aria-live="assertive" className="flex items-center gap-2">
          {errorMessage}
        </Alert>
      )}

      <Container className="p-3 bg-blue-50 border border-blue-200 rounded-lg flex items-center gap-2 text-xs text-blue-900">
        <InformationCircle className="w-4 h-4 text-blue-600 shrink-0" aria-hidden="true" />
        <span>{t("vehicles.infoBanner")}</span>
      </Container>

      <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
        <div className="relative flex-1 max-w-md">
          <MagnifyingGlass
            className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-gray-400"
            aria-hidden="true"
          />
          <Input
            type="search"
            placeholder={t("vehicles.searchPlaceholder")}
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="pl-9 w-full"
            aria-label={t("vehicles.searchAriaLabel")}
          />
        </div>

        <Button
          id="add-vehicle-btn"
          variant="primary"
          onClick={(e) => openCreateModal(e)}
          disabled={!activeOrg || loadingVehicles || !canCreate}
          className="flex items-center gap-2 min-h-[44px]"
        >
          <Plus className="w-4 h-4" aria-hidden="true" />
          {t("vehicles.addVehicleBtn")}
        </Button>
      </div>
    </>
  )
}
