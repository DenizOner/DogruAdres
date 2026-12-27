import React from "react"
import { Heading, Text, Input, Button, Alert, Label } from "@medusajs/ui"
import { Trash } from "@medusajs/icons"
import type { TFunction } from "i18next"
import {
  type VehicleItem,
  type VehicleFormValues,
  computePlateKeyPreview,
  computeVinKeyPreview,
} from "./validation"

interface VehicleModalsProps {
  t: TFunction
  modalMode: "none" | "detail" | "create" | "edit" | "delete"
  selectedVehicle: VehicleItem | null
  canUpdate: boolean
  canDelete: boolean
  formValues: VehicleFormValues
  setFormValues: React.Dispatch<React.SetStateAction<VehicleFormValues>>
  formErrors: Record<string, string>
  setFormErrors: React.Dispatch<React.SetStateAction<Record<string, string>>>
  submitting: boolean
  errorMessage: string
  modalRef: React.RefObject<HTMLDivElement>
  firstInputRef: React.RefObject<HTMLInputElement>
  vinInputRef: React.RefObject<HTMLInputElement>
  makeInputRef: React.RefObject<HTMLInputElement>
  modelInputRef: React.RefObject<HTMLInputElement>
  yearInputRef: React.RefObject<HTMLInputElement>
  labelInputRef: React.RefObject<HTMLInputElement>
  cancelDeleteRef: React.RefObject<HTMLButtonElement>
  closeModal: () => void
  openEditModal: (vehicle: VehicleItem, e: React.MouseEvent<HTMLElement>) => void
  openDeleteModal: (vehicle: VehicleItem, e: React.MouseEvent<HTMLElement>) => void
  handleSubmitForm: (e: React.FormEvent) => void
  handleDeleteConfirm: () => void
}

export function VehicleModals({
  t,
  modalMode,
  selectedVehicle,
  canUpdate,
  canDelete,
  formValues,
  setFormValues,
  formErrors,
  setFormErrors,
  submitting,
  errorMessage,
  modalRef,
  firstInputRef,
  vinInputRef,
  makeInputRef,
  modelInputRef,
  yearInputRef,
  labelInputRef,
  cancelDeleteRef,
  closeModal,
  openEditModal,
  openDeleteModal,
  handleSubmitForm,
  handleDeleteConfirm,
}: VehicleModalsProps) {
  return (
    <>
      {modalMode === "detail" && selectedVehicle && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="modal-detail-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
        >
          <div
            ref={modalRef}
            tabIndex={-1}
            className="bg-white rounded-lg shadow-xl max-w-lg w-full max-h-[90vh] overflow-y-auto p-6 space-y-4"
          >
            <div className="border-b pb-3">
              <Heading level="h2" id="modal-detail-title" className="text-lg font-bold text-gray-900">
                {t("vehicles.modalDetailTitle")}
              </Heading>
              <Text className="text-xs font-mono text-gray-600 mt-1">
                {selectedVehicle.plate || selectedVehicle.vin || selectedVehicle.id}
              </Text>
            </div>

            <dl className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
              <div>
                <dt className="text-xs font-medium text-gray-500">{t("vehicles.tableHeaderPlate")}</dt>
                <dd className="font-mono font-semibold text-gray-900">{selectedVehicle.plate || t("vehicles.notSpecified")}</dd>
              </div>
              <div>
                <dt className="text-xs font-medium text-gray-500">{t("vehicles.detailPlateKey")}</dt>
                <dd className="font-mono text-gray-800">{selectedVehicle.plate_key || "-"}</dd>
              </div>
              <div>
                <dt className="text-xs font-medium text-gray-500">{t("vehicles.tableHeaderVin")}</dt>
                <dd className="font-mono text-gray-900 break-all">{selectedVehicle.vin || t("vehicles.notSpecified")}</dd>
              </div>
              <div>
                <dt className="text-xs font-medium text-gray-500">{t("vehicles.detailVinKey")}</dt>
                <dd className="font-mono text-gray-800 break-all">{selectedVehicle.vin_key || "-"}</dd>
              </div>
              <div>
                <dt className="text-xs font-medium text-gray-500">{t("vehicles.makeLabel")}</dt>
                <dd className="text-gray-900">{selectedVehicle.make || t("vehicles.notSpecified")}</dd>
              </div>
              <div>
                <dt className="text-xs font-medium text-gray-500">{t("vehicles.modelLabel")}</dt>
                <dd className="text-gray-900">{selectedVehicle.model || t("vehicles.notSpecified")}</dd>
              </div>
              <div>
                <dt className="text-xs font-medium text-gray-500">{t("vehicles.yearLabel")}</dt>
                <dd className="text-gray-900">{selectedVehicle.model_year ?? t("vehicles.notSpecified")}</dd>
              </div>
              <div>
                <dt className="text-xs font-medium text-gray-500">{t("vehicles.tableHeaderNote")}</dt>
                <dd className="text-gray-900">{selectedVehicle.label || "-"}</dd>
              </div>
              <div>
                <dt className="text-xs font-medium text-gray-500">{t("vehicles.detailCreatedAt")}</dt>
                <dd className="text-xs text-gray-700">
                  {selectedVehicle.created_at ? new Date(selectedVehicle.created_at).toLocaleString() : "-"}
                </dd>
              </div>
              <div>
                <dt className="text-xs font-medium text-gray-500">{t("vehicles.detailUpdatedAt")}</dt>
                <dd className="text-xs text-gray-700">
                  {selectedVehicle.updated_at ? new Date(selectedVehicle.updated_at).toLocaleString() : "-"}
                </dd>
              </div>
            </dl>

            <div className="bg-blue-50 border border-blue-200 rounded p-3 text-xs text-blue-900 space-y-1">
              <p className="font-semibold">{t("vehicles.detailIntegrationsTitle")}</p>
              <p>{t("vehicles.detailIntegrationsPending")}</p>
            </div>

            <div className="flex items-center justify-end gap-2 pt-3 border-t">
              {canUpdate && (
              <Button
                type="button"
                variant="secondary"
                onClick={(e) => openEditModal(selectedVehicle, e)}
                className="min-h-[44px]"
              >
                {t("vehicles.editBtn")}
              </Button>
              )}
              {canDelete && (
                <Button
                  type="button"
                  variant="danger"
                  onClick={(e) => openDeleteModal(selectedVehicle, e)}
                  className="min-h-[44px]"
                >
                  {t("vehicles.deleteBtn")}
                </Button>
              )}
              <Button
                type="button"
                variant="primary"
                onClick={closeModal}
                className="min-h-[44px]"
              >
                {t("vehicles.closeBtn")}
              </Button>
            </div>
          </div>
        </div>
      )}

      {(modalMode === "create" || modalMode === "edit") && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="modal-vehicle-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
        >
          <div
            ref={modalRef}
            tabIndex={-1}
            className="bg-white rounded-lg shadow-xl max-w-lg w-full max-h-[90vh] overflow-y-auto p-6 space-y-4"
          >
            <div className="border-b pb-3">
              <Heading level="h2" id="modal-vehicle-title" className="text-lg font-bold text-gray-900">
                {modalMode === "create" ? t("vehicles.modalCreateTitle") : t("vehicles.modalEditTitle")}
              </Heading>
              <Text className="text-xs text-gray-600 mt-1">
                {t("vehicles.modalDescription")}
              </Text>
            </div>

            {errorMessage && (
              <Alert variant="error" role="alert" aria-live="assertive">
                {errorMessage}
              </Alert>
            )}

            <form onSubmit={handleSubmitForm} className="space-y-4" noValidate>
              {/* Plaka Input */}
              <div className="space-y-1">
                <Label htmlFor="vehicle-plate" className="text-sm font-medium text-gray-700">
                  {t("vehicles.plateLabel")}
                </Label>
                <Input
                  ref={firstInputRef}
                  id="vehicle-plate"
                  type="text"
                  value={formValues.plate}
                  onChange={(e) => {
                    setFormValues({ ...formValues, plate: e.target.value })
                    if (formErrors.plate) setFormErrors({ ...formErrors, plate: "" })
                  }}
                  placeholder="34 ABC 123"
                  aria-invalid={!!formErrors.plate}
                  aria-describedby={formErrors.plate ? "vehicle-plate-error" : "vehicle-plate-hint"}
                  className="w-full font-mono"
                  maxLength={64}
                />
                <p id="vehicle-plate-hint" className="text-xs text-gray-500">
                  {t("vehicles.plateHint")}
                </p>
                {(() => {
                  const preview = computePlateKeyPreview(formValues.plate)
                  return preview ? (
                    <p id="vehicle-plate-preview" className="text-xs font-mono text-blue-700 bg-blue-50 px-2 py-1 rounded">
                      {t("vehicles.plateKeyPreview", { key: preview })}
                    </p>
                  ) : null
                })()}
                {formErrors.plate && (
                  <p id="vehicle-plate-error" role="alert" className="text-xs text-red-600 font-medium">
                    {formErrors.plate}
                  </p>
                )}
              </div>

              {/* VIN / Şasi No Input */}
              <div className="space-y-1">
                <Label htmlFor="vehicle-vin" className="text-sm font-medium text-gray-700">
                  {t("vehicles.vinLabel")}
                </Label>
                <Input
                  ref={vinInputRef}
                  id="vehicle-vin"
                  type="text"
                  value={formValues.vin}
                  onChange={(e) => {
                    setFormValues({ ...formValues, vin: e.target.value })
                    if (formErrors.vin) setFormErrors({ ...formErrors, vin: "" })
                  }}
                  placeholder={t("vehicles.vinPlaceholder")}
                  aria-invalid={!!formErrors.vin}
                  aria-describedby={formErrors.vin ? "vehicle-vin-error" : "vehicle-vin-hint"}
                  className="w-full font-mono"
                  maxLength={128}
                />
                <p id="vehicle-vin-hint" className="text-xs text-gray-500">
                  {t("vehicles.vinHint")}
                </p>
                {(() => {
                  const preview = computeVinKeyPreview(formValues.vin)
                  return preview ? (
                    <p id="vehicle-vin-preview" className="text-xs font-mono text-blue-700 bg-blue-50 px-2 py-1 rounded">
                      {t("vehicles.vinKeyPreview", { key: preview })}
                    </p>
                  ) : null
                })()}
                {formErrors.vin && (
                  <p id="vehicle-vin-error" role="alert" className="text-xs text-red-600 font-medium">
                    {formErrors.vin}
                  </p>
                )}
              </div>

              {/* Marka and Model row */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <Label htmlFor="vehicle-make" className="text-sm font-medium text-gray-700">
                    {t("vehicles.makeLabel")}
                  </Label>
                  <Input
                    ref={makeInputRef}
                    id="vehicle-make"
                    type="text"
                    value={formValues.make}
                    onChange={(e) => setFormValues({ ...formValues, make: e.target.value })}
                    placeholder={t("vehicles.makePlaceholder")}
                    aria-invalid={!!formErrors.make}
                    aria-describedby={formErrors.make ? "vehicle-make-error" : undefined}
                    maxLength={100}
                    className="w-full"
                  />
                  {formErrors.make && (
                    <p id="vehicle-make-error" role="alert" className="text-xs text-red-600">
                      {formErrors.make}
                    </p>
                  )}
                </div>

                <div className="space-y-1">
                  <Label htmlFor="vehicle-model" className="text-sm font-medium text-gray-700">
                    {t("vehicles.modelLabel")}
                  </Label>
                  <Input
                    ref={modelInputRef}
                    id="vehicle-model"
                    type="text"
                    value={formValues.model}
                    onChange={(e) => setFormValues({ ...formValues, model: e.target.value })}
                    placeholder={t("vehicles.modelPlaceholder")}
                    aria-invalid={!!formErrors.model}
                    aria-describedby={formErrors.model ? "vehicle-model-error" : undefined}
                    maxLength={100}
                    className="w-full"
                  />
                  {formErrors.model && (
                    <p id="vehicle-model-error" role="alert" className="text-xs text-red-600">
                      {formErrors.model}
                    </p>
                  )}
                </div>
              </div>

              {/* Model Yılı and Müşteri Etiketi row */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="space-y-1">
                  <Label htmlFor="vehicle-year" className="text-sm font-medium text-gray-700">
                    {t("vehicles.yearLabel")}
                  </Label>
                  <Input
                    ref={yearInputRef}
                    id="vehicle-year"
                    type="number"
                    min={1886}
                    max={2100}
                    value={formValues.model_year}
                    onChange={(e) => {
                      setFormValues({ ...formValues, model_year: e.target.value })
                      if (formErrors.model_year) setFormErrors({ ...formErrors, model_year: "" })
                    }}
                    placeholder={t("vehicles.yearPlaceholder")}
                    aria-invalid={!!formErrors.model_year}
                    aria-describedby={formErrors.model_year ? "vehicle-year-error" : undefined}
                    className="w-full"
                  />
                  {formErrors.model_year && (
                    <p id="vehicle-year-error" role="alert" className="text-xs text-red-600">
                      {formErrors.model_year}
                    </p>
                  )}
                </div>

                <div className="sm:col-span-2 space-y-1">
                  <Label htmlFor="vehicle-label" className="text-sm font-medium text-gray-700">
                    {t("vehicles.noteLabel")}
                  </Label>
                  <Input
                    ref={labelInputRef}
                    id="vehicle-label"
                    type="text"
                    value={formValues.label}
                    onChange={(e) => setFormValues({ ...formValues, label: e.target.value })}
                    placeholder={t("vehicles.notePlaceholder")}
                    aria-invalid={!!formErrors.label}
                    aria-describedby={formErrors.label ? "vehicle-label-error" : undefined}
                    maxLength={100}
                    className="w-full"
                  />
                  {formErrors.label && (
                    <p id="vehicle-label-error" role="alert" className="text-xs text-red-600">
                      {formErrors.label}
                    </p>
                  )}
                </div>
              </div>

              {/* Form Buttons */}
              <div className="flex items-center justify-end gap-2 pt-4 border-t">
                <Button
                  type="button"
                  variant="secondary"
                  onClick={closeModal}
                  disabled={submitting}
                  className="min-h-[44px]"
                >
                  {t("vehicles.cancelBtn")}
                </Button>
                <Button
                  type="submit"
                  variant="primary"
                  disabled={submitting}
                  className="min-h-[44px]"
                >
                  {submitting ? t("vehicles.savingBtn") : modalMode === "create" ? t("vehicles.saveBtn") : t("vehicles.updateBtn")}
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Accessible Delete Confirmation Modal */}
      {modalMode === "delete" && selectedVehicle && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="modal-delete-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
        >
          <div ref={modalRef} tabIndex={-1} className="bg-white rounded-lg shadow-xl max-w-md w-full p-6 space-y-4">
            <div className="flex items-center gap-3 text-red-600">
              <Trash className="w-6 h-6" aria-hidden="true" />
              <Heading level="h2" id="modal-delete-title" className="text-lg font-bold text-gray-900">
                {t("vehicles.modalDeleteTitle")}
              </Heading>
            </div>

            {errorMessage && (
              <Alert variant="error" role="alert" aria-live="assertive">
                {errorMessage}
              </Alert>
            )}

            <Text className="text-sm text-gray-700">
              {t("vehicles.deletePrompt", { identifier: selectedVehicle.plate || selectedVehicle.vin || selectedVehicle.id })}
            </Text>

            <div className="bg-amber-50 border border-amber-200 rounded p-3 text-xs text-amber-900">
              {t("vehicles.deleteWarning")}
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <Button
                ref={cancelDeleteRef}
                type="button"
                variant="secondary"
                onClick={closeModal}
                disabled={submitting}
                className="min-h-[44px]"
              >
                {t("vehicles.dismissBtn")}
              </Button>
              <Button
                type="button"
                variant="danger"
                onClick={handleDeleteConfirm}
                disabled={submitting}
                className="min-h-[44px]"
              >
                {submitting ? t("vehicles.deletingBtn") : t("vehicles.confirmDeleteBtn")}
              </Button>
            </div>
          </div>
        </div>
      )}
    </>
  )
}
