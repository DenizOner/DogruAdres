import React from "react"
import { Heading, Input, Button, Alert } from "@medusajs/ui"
import { ExclamationCircle } from "@medusajs/icons"
import { useTranslation } from "react-i18next"
import type { ReasonModalState } from "./types"

interface StoreReasonModalProps {
  reasonModal: ReasonModalState
  reasonModalRef: React.RefObject<HTMLDivElement>
  modalError: string | null
  reasonText: string
  setReasonText: (val: string) => void
  closingConfirmed: boolean
  setClosingConfirmed: (val: boolean) => void
  inFlight: boolean
  onKeyDown: (e: React.KeyboardEvent<HTMLDivElement>) => void
  onClose: () => void
  onSubmit: () => void
}

export function StoreReasonModal({
  reasonModal,
  reasonModalRef,
  modalError,
  reasonText,
  setReasonText,
  closingConfirmed,
  setClosingConfirmed,
  inFlight,
  onKeyDown,
  onClose,
  onSubmit,
}: StoreReasonModalProps) {
  const { t } = useTranslation()

  return (
    <div
      ref={reasonModalRef}
      tabIndex={-1}
      className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4 outline-none"
      role="dialog"
      aria-modal="true"
      aria-labelledby="reason-modal-title"
      onKeyDown={onKeyDown}
    >
      <div className="bg-ui-bg-base border border-ui-border-base rounded-lg max-w-lg w-full p-6 shadow-xl space-y-4">
        <div className="flex items-center gap-2 border-b border-ui-border-base pb-3">
          <ExclamationCircle className="w-5 h-5 text-ui-tag-red-icon" />
          <Heading level="h2" id="reason-modal-title" className="text-base font-semibold">
            {reasonModal.type === "reject_store"
              ? t("stores.actions.rejectStore")
              : reasonModal.type === "reject_rename"
              ? t("stores.actions.rejectRename")
              : reasonModal.type === "decide_appeal"
              ? t("stores.actions.decideAppeal")
              : t("stores.actions.startClosing")}
          </Heading>
        </div>

        {modalError && (
          <Alert variant="error" role="alert">
            {modalError}
          </Alert>
        )}

        <div className="space-y-3">
          <label htmlFor="modal-reason-input" className="block text-sm font-semibold text-ui-fg-base">
            {t("stores.table.reason")} (10–500 karakter):
          </label>
          <Input
            id="modal-reason-input"
            placeholder={t("stores.alerts.reasonPlaceholder")}
            value={reasonText}
            onChange={(e) => setReasonText(e.target.value)}
            maxLength={500}
            disabled={inFlight}
          />
          <div className="text-xs text-ui-fg-subtle text-right">
            {reasonText.trim().length} / 500
          </div>

          {reasonModal.type === "start_closing" && (
            <label className="flex items-center gap-2 text-sm text-ui-fg-base cursor-pointer pt-2">
              <input
                type="checkbox"
                checked={closingConfirmed}
                onChange={(e) => setClosingConfirmed(e.target.checked)}
                disabled={inFlight}
              />
              <span>{t("stores.alerts.closingConfirmed")}</span>
            </label>
          )}
        </div>

        <div className="flex items-center justify-end gap-2 pt-4 border-t border-ui-border-base">
          <Button type="button" variant="secondary" disabled={inFlight} onClick={onClose}>
            İptal
          </Button>
          <Button
            type="button"
            variant={reasonModal.type.startsWith("reject") || reasonModal.type === "start_closing" ? "danger" : "primary"}
            disabled={
              inFlight ||
              reasonText.trim().length < 10 ||
              (reasonModal.type === "start_closing" && !closingConfirmed)
            }
            onClick={onSubmit}
          >
            Onayla ve Kaydet
          </Button>
        </div>
      </div>
    </div>
  )
}
