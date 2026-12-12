import React from "react"
import { Heading, Text, Button, Badge, Alert } from "@medusajs/ui"
import { CheckCircle, XCircle, Eye } from "@medusajs/icons"
import { useTranslation } from "react-i18next"

export interface OrganizationApplicationItem {
  id: string
  applicant_person_id: string
  business_kind: "legal_company" | "individual_business"
  legal_name: string
  landline_phone: string
  tax_identifier: string | null
  declared_activities: string[]
  primary_activity: string
  status: "submitted" | "in_review" | "approved" | "rejected" | "correction_requested" | "draft" | "withdrawn"
  version: number
  duplicate_review_required: boolean
  created_at: string
  updated_at: string
  has_document: boolean
  document?: {
    mime_type: string
    original_byte_length: number
    original_sha256: string
    version: number
  }
}

interface OrganizationReviewModalProps {
  selectedApp: OrganizationApplicationItem
  modalRef: React.RefObject<HTMLDivElement>
  confirmCancelRef: React.RefObject<HTMLButtonElement>
  renderStatusBadge: (status: string) => React.ReactNode
  isPreviewVerifiedForSelected: boolean
  previewLoading: boolean
  previewError: string | null
  previewUrl: string | null
  inFlight: boolean
  notes: string
  notesLength: number
  modalError: string | null
  confirmAction: { decision: "approve" | "start_review" } | null
  onKeyDown: (e: React.KeyboardEvent<HTMLDivElement>) => void
  onLoadSafePreview: (appId: string) => void
  onNotesChange: (value: string) => void
  onExecuteDecision: (decision: "approve" | "start_review") => void
  onCancelConfirm: () => void
  onClose: () => void
  onDecision: (decision: "start_review" | "request_correction" | "reject" | "approve") => void
}

export function OrganizationReviewModal({
  selectedApp,
  modalRef,
  confirmCancelRef,
  renderStatusBadge,
  isPreviewVerifiedForSelected,
  previewLoading,
  previewError,
  previewUrl,
  inFlight,
  notes,
  notesLength,
  modalError,
  confirmAction,
  onKeyDown,
  onLoadSafePreview,
  onNotesChange,
  onExecuteDecision,
  onCancelConfirm,
  onClose,
  onDecision,
}: OrganizationReviewModalProps) {
  const { t } = useTranslation()

  return (
    <div
      ref={modalRef}
      tabIndex={-1}
      className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4 overflow-y-auto outline-none"
      role="dialog"
      aria-modal="true"
      aria-labelledby="review-modal-title"
      onKeyDown={onKeyDown}
    >
      <div className="bg-ui-bg-base border border-ui-border-base rounded-lg max-w-3xl w-full p-6 shadow-xl space-y-6 max-h-[90vh] overflow-y-auto">
        <div className="flex items-center justify-between border-b border-ui-border-base pb-4">
          <div>
            <Heading level="h2" id="review-modal-title">
              {selectedApp.legal_name}
            </Heading>
            <Text className="text-ui-fg-subtle text-sm">
              {t(`organizations.businessKind.${selectedApp.business_kind}`)} — VKN/TCKN: {selectedApp.tax_identifier || "-"}
            </Text>
          </div>
          <div className="flex items-center gap-2">
            {renderStatusBadge(selectedApp.status)}
            {selectedApp.duplicate_review_required && (
              <Badge color="orange">{t("organizations.badges.duplicateReview")}</Badge>
            )}
          </div>
        </div>

        {/* Application info grid */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-sm bg-ui-bg-subtle p-4 rounded-md">
          <div>
            <span className="font-semibold text-ui-fg-subtle block">{t("organizations.table.phone")}:</span>
            <span className="text-ui-fg-base">{selectedApp.landline_phone}</span>
          </div>
          <div>
            <span className="font-semibold text-ui-fg-subtle block">{t("organizations.table.date")}:</span>
            <span className="text-ui-fg-base">{new Date(selectedApp.created_at).toLocaleString("tr-TR")}</span>
          </div>
          <div className="sm:col-span-2">
            <span className="font-semibold text-ui-fg-subtle block">{t("organizations.table.activities")}:</span>
            <div className="flex flex-wrap gap-1.5 mt-1">
              {selectedApp.declared_activities.map((act) => (
                <Badge key={act} color={act === selectedApp.primary_activity ? "purple" : "grey"} size="small">
                  {t(`organizations.activity.${act}`, { defaultValue: act })}
                  {act === selectedApp.primary_activity && " (Öncelikli)"}
                </Badge>
              ))}
            </div>
          </div>
        </div>

        {/* Safe Document Preview */}
        {selectedApp.has_document && (
          <div className="space-y-3 border border-ui-border-base p-4 rounded-md">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <h3 className="font-semibold text-ui-fg-base text-sm">
                  {t("organizations.modal.documentPreviewTitle")}
                </h3>
                <p className="text-xs text-ui-fg-subtle">
                  {isPreviewVerifiedForSelected
                    ? t("organizations.modal.documentVerifiedNotice")
                    : t("organizations.modal.documentPendingNotice")}
                </p>
              </div>
              {!isPreviewVerifiedForSelected && (
                <Button
                  type="button"
                  size="small"
                  variant="secondary"
                  disabled={previewLoading || inFlight}
                  onClick={() => onLoadSafePreview(selectedApp.id)}
                >
                  <Eye className="w-4 h-4 mr-1.5" />
                  {previewLoading ? "Taranıyor..." : t("organizations.modal.loadPreviewBtn")}
                </Button>
              )}
            </div>

            {previewError && <Alert variant="error">{previewError}</Alert>}

            {isPreviewVerifiedForSelected && previewUrl && (
              <div
                tabIndex={0}
                role="region"
                aria-label="Vergi levhasının rasterize edilmiş güvenli sayfaları"
                className="max-h-96 overflow-y-auto border border-ui-border-base rounded bg-neutral-900 flex justify-center p-2"
              >
                <img
                  src={previewUrl}
                  alt="Vergi levhası güvenli önizleme"
                  className="max-w-full h-auto object-contain"
                />
              </div>
            )}
          </div>
        )}

        {/* Notes textarea */}
        <div className="space-y-1">
          <label htmlFor="review-notes" className="font-semibold text-sm text-ui-fg-base block">
            {t("organizations.modal.notesLabel")}
          </label>
          <textarea
            id="review-notes"
            className="w-full rounded-md border border-ui-border-base bg-ui-bg-base px-3 py-2 text-sm text-ui-fg-base resize-y min-h-[80px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ui-border-interactive disabled:opacity-50 font-inherit"
            placeholder={t("organizations.modal.notesPlaceholder")}
            value={notes}
            onChange={(e) => onNotesChange(e.target.value)}
            disabled={inFlight || !!confirmAction}
            maxLength={1000}
            aria-describedby="review-notes-count"
          />
          <p id="review-notes-count" className="text-xs text-ui-fg-muted text-right" aria-live="polite" aria-atomic="true">
            {notesLength} / 1000
          </p>
        </div>

        {modalError && (
          <Alert variant="error" role="alert">
            {modalError}
          </Alert>
        )}

        {confirmAction && (
          <div
            role="alertdialog"
            aria-modal="false"
            aria-labelledby="inline-confirm-label"
            className="rounded-lg border border-ui-border-interactive bg-ui-bg-subtle p-4 space-y-3"
          >
            <p id="inline-confirm-label" className="text-sm font-semibold text-ui-fg-base">
              {confirmAction.decision === "approve"
                ? t("organizations.modal.confirmApprove")
                : t("organizations.modal.confirmStartReview")}
            </p>
            <div className="flex gap-2">
              <Button
                type="button"
                variant="primary"
                disabled={inFlight}
                onClick={() => onExecuteDecision(confirmAction.decision)}
              >
                {t("organizations.modal.confirmYesBtn")}
              </Button>
              <Button
                ref={confirmCancelRef}
                type="button"
                variant="secondary"
                disabled={inFlight}
                onClick={onCancelConfirm}
              >
                {t("organizations.modal.confirmNoBtn")}
              </Button>
            </div>
          </div>
        )}

        {/* Decision Actions */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-4 border-t border-ui-border-base">
          <Button type="button" variant="secondary" disabled={inFlight || !!confirmAction} onClick={onClose}>
            {t("organizations.modal.closeBtn")}
          </Button>

          <div className="flex flex-wrap items-center gap-2">
            {selectedApp.status === "submitted" && (
              <Button
                type="button"
                variant="secondary"
                disabled={inFlight || !!confirmAction}
                onClick={() => onDecision("start_review")}
              >
                {t("organizations.modal.startReviewBtn")}
              </Button>
            )}

            {(selectedApp.status === "submitted" || selectedApp.status === "in_review") && (
              <>
                <Button
                  type="button"
                  variant="secondary"
                  disabled={inFlight || !!confirmAction}
                  onClick={() => onDecision("request_correction")}
                >
                  {t("organizations.modal.requestCorrectionBtn")}
                </Button>

                <Button
                  type="button"
                  variant="danger"
                  disabled={inFlight || !!confirmAction}
                  onClick={() => onDecision("reject")}
                >
                  <XCircle className="w-4 h-4 mr-1.5" />
                  {t("organizations.modal.rejectBtn")}
                </Button>

                <Button
                  type="button"
                  variant="primary"
                  disabled={inFlight || !!confirmAction}
                  onClick={() => onDecision("approve")}
                >
                  <CheckCircle className="w-4 h-4 mr-1.5" />
                  {t("organizations.modal.approveBtn")}
                </Button>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
