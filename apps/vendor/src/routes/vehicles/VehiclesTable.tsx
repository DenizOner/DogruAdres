import React from "react"
import { Container, Button } from "@medusajs/ui"
import { PencilSquare, Trash, InformationCircle } from "@medusajs/icons"
import type { TFunction } from "i18next"
import type { VehicleItem } from "./validation"

interface VehiclesTableProps {
  t: TFunction
  loadingOrgs: boolean
  loadingVehicles: boolean
  vehicles: VehicleItem[]
  filteredVehicles: VehicleItem[]
  searchQuery: string
  canUpdate: boolean
  canDelete: boolean
  openDetailModal: (vehicle: VehicleItem, e: React.MouseEvent<HTMLElement>) => void
  openEditModal: (vehicle: VehicleItem, e: React.MouseEvent<HTMLElement>) => void
  openDeleteModal: (vehicle: VehicleItem, e: React.MouseEvent<HTMLElement>) => void
}

export function VehiclesTable({
  t,
  loadingOrgs,
  loadingVehicles,
  vehicles,
  filteredVehicles,
  searchQuery,
  canUpdate,
  canDelete,
  openDetailModal,
  openEditModal,
  openDeleteModal,
}: VehiclesTableProps) {
  return (
    <>
      <Container className="overflow-hidden border rounded-lg">
        {loadingOrgs || loadingVehicles ? (
          <div className="p-8 text-center text-gray-500" role="status" aria-live="polite">
            <p className="animate-pulse">{t("vehicles.loading")}</p>
          </div>
        ) : filteredVehicles.length === 0 ? (
          <div className="p-8 text-center text-gray-500 space-y-2">
            <InformationCircle className="w-10 h-10 mx-auto text-gray-400" aria-hidden="true" />
            <p className="font-medium text-gray-700">
              {searchQuery ? t("vehicles.noVehiclesFound") : t("vehicles.noVehicles")}
            </p>
            <p className="text-sm">
              {searchQuery ? t("vehicles.searchTip") : t("vehicles.emptyTip")}
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="bg-gray-100 border-b text-gray-700">
                  <th scope="col" className="p-3 font-semibold">{t("vehicles.tableHeaderPlate")}</th>
                  <th scope="col" className="p-3 font-semibold">{t("vehicles.tableHeaderVin")}</th>
                  <th scope="col" className="p-3 font-semibold">{t("vehicles.tableHeaderDetails")}</th>
                  <th scope="col" className="p-3 font-semibold">{t("vehicles.tableHeaderNote")}</th>
                  <th scope="col" className="p-3 font-semibold">{t("vehicles.tableHeaderDate")}</th>
                  <th scope="col" className="p-3 font-semibold text-right">{t("vehicles.tableHeaderActions")}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-200">
                {filteredVehicles.map((vehicle) => (
                  <tr key={vehicle.id} className="hover:bg-gray-50 transition-colors">
                    <td className="p-3 font-mono font-medium text-gray-900">
                      {vehicle.plate ? (
                        <span className="inline-block bg-amber-50 text-amber-900 border border-amber-200 px-2 py-0.5 rounded text-xs font-bold">
                          {vehicle.plate}
                        </span>
                      ) : (
                        <span className="text-gray-600 italic">{t("vehicles.notSpecified")}</span>
                      )}
                    </td>
                    <td className="p-3 font-mono text-xs text-gray-700">
                      {vehicle.vin || <span className="text-gray-600 italic">{t("vehicles.notSpecified")}</span>}
                    </td>
                    <td className="p-3 text-gray-800">
                      {[vehicle.make, vehicle.model, vehicle.model_year].filter(Boolean).join(" ") || (
                        <span className="text-gray-600 italic">{t("vehicles.noDetails")}</span>
                      )}
                    </td>
                    <td className="p-3 text-gray-800">
                      {vehicle.label ? (
                        <span className="text-gray-700">{vehicle.label}</span>
                      ) : (
                        <span className="text-gray-600 italic">-</span>
                      )}
                    </td>
                    <td className="p-3 text-gray-500 text-xs">
                      {vehicle.created_at ? new Date(vehicle.created_at).toLocaleDateString() : "-"}
                    </td>
                    <td className="p-3 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1 justify-end">
                        <Button
                          variant="secondary"
                          size="small"
                          onClick={(e) => openDetailModal(vehicle, e)}
                          aria-label={t("vehicles.detailAriaLabel", { identifier: vehicle.plate || vehicle.vin || vehicle.id })}
                          className="min-h-[36px] min-w-[36px]"
                        >
                          <InformationCircle className="w-4 h-4" aria-hidden="true" />
                          <span className="sr-only">{t("vehicles.detailBtn")}</span>
                        </Button>

                        {canUpdate && (
                        <Button
                          variant="secondary"
                          size="small"
                          onClick={(e) => openEditModal(vehicle, e)}
                          aria-label={t("vehicles.editAriaLabel", { identifier: vehicle.plate || vehicle.vin || vehicle.id })}
                          className="min-h-[36px] min-w-[36px]"
                        >
                          <PencilSquare className="w-4 h-4" aria-hidden="true" />
                          <span className="sr-only">{t("vehicles.editBtn")}</span>
                        </Button>
                        )}

                        <Button
                          variant="danger"
                          size="small"
                          disabled={!canDelete}
                          onClick={(e) => openDeleteModal(vehicle, e)}
                          aria-label={
                            canDelete
                              ? t("vehicles.deleteAriaLabel", { identifier: vehicle.plate || vehicle.vin })
                              : t("vehicles.deleteDisabledTitle")
                          }
                          title={!canDelete ? t("vehicles.deleteDisabledTitle") : undefined}
                          className="min-h-[36px] min-w-[36px]"
                        >
                          <Trash className="w-4 h-4" aria-hidden="true" />
                          <span className="sr-only">{t("vehicles.deleteBtn")}</span>
                        </Button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Container>

      {!loadingVehicles && vehicles.length > 0 && (
        <div className="text-xs text-gray-600 text-right">
          {t("vehicles.totalCount", { count: vehicles.length })}{" "}
          {searchQuery && t("vehicles.filteredCount", { count: filteredVehicles.length })}
        </div>
      )}
    </>
  )
}
