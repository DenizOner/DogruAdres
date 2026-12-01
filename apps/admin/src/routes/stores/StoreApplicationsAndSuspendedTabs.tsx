import React from "react"
import { Container, Button, Badge } from "@medusajs/ui"
import { CheckCircle, XCircle } from "@medusajs/icons"
import { useTranslation } from "react-i18next"
import type {
  PendingStoreItem,
  SuspendedStoreItem,
  StoresResponse,
  TabType,
  ReasonModalState,
} from "./types"

interface StoreApplicationsAndSuspendedTabsProps {
  activeTab: TabType
  storesLoading: boolean
  storesData: StoresResponse | null
  storesPage: number
  setStoresPage: React.Dispatch<React.SetStateAction<number>>
  inFlight: boolean
  onApproveStore: (item: PendingStoreItem) => void
  onSuspendedAction: (action: "unsuspend" | "release" | "reconcile", item: PendingStoreItem | SuspendedStoreItem) => void
  onOpenReasonModal: (modal: ReasonModalState) => void
}

export function StoreApplicationsAndSuspendedTabs({
  activeTab,
  storesLoading,
  storesData,
  storesPage,
  setStoresPage,
  inFlight,
  onApproveStore,
  onSuspendedAction,
  onOpenReasonModal,
}: StoreApplicationsAndSuspendedTabsProps) {
  const { t } = useTranslation()

  if (activeTab === "applications") {
    return (
      <Container className="p-0 overflow-hidden">
        {storesLoading ? (
          <div className="p-8 text-center text-ui-fg-muted" role="status" aria-live="polite">
            Yükleniyor...
          </div>
        ) : (
          <>
            <div className="overflow-x-auto">
              {!storesData || storesData.pending.length === 0 ? (
                <div className="p-8 text-center text-ui-fg-muted" role="status" aria-live="polite">
                  {t("stores.alerts.emptyPending")}
                </div>
              ) : (
                <table className="w-full text-left text-sm" aria-label={t("stores.tabs.applications")}>
                  <thead className="bg-ui-bg-subtle text-ui-fg-subtle border-b border-ui-border-base">
                    <tr>
                      <th scope="col" className="py-3 px-4 font-semibold">{t("stores.table.storeName")}</th>
                      <th scope="col" className="py-3 px-4 font-semibold">{t("stores.table.organization")}</th>
                      <th scope="col" className="py-3 px-4 font-semibold">{t("stores.table.status")}</th>
                      <th scope="col" className="py-3 px-4 font-semibold text-right">{t("stores.table.actions")}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-ui-border-base">
                    {storesData.pending.map((item) => (
                      <tr key={item.application_id} className="hover:bg-ui-bg-subtle-hover transition-colors">
                        <td className="py-3 px-4 font-medium text-ui-fg-base">{item.name}</td>
                        <td className="py-3 px-4 text-ui-fg-subtle">{item.organization_name}</td>
                        <td className="py-3 px-4">
                          <Badge color="orange">{t("stores.status.pending_approval")}</Badge>
                          {item.on_hold && (
                            <div className="mt-1">
                              <Badge color="red" size="small">{t("stores.status.onHold")}</Badge>
                            </div>
                          )}
                        </td>
                        <td className="py-3 px-4 text-right space-x-2">
                          <Button
                            type="button"
                            size="small"
                            variant="primary"
                            disabled={item.on_hold || inFlight}
                            onClick={() => onApproveStore(item)}
                          >
                            <CheckCircle className="w-4 h-4 mr-1" />
                            {t("stores.actions.approveStore")}
                          </Button>
                          <Button
                            type="button"
                            size="small"
                            variant="danger"
                            disabled={inFlight}
                            onClick={() =>
                              onOpenReasonModal({
                                type: "reject_store",
                                targetId: item.application_id,
                                sellerId: item.seller_id,
                              })
                            }
                          >
                            <XCircle className="w-4 h-4 mr-1" />
                            {t("stores.actions.rejectStore")}
                          </Button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>

            {storesData && (storesData.has_more || storesPage > 0) && (
              <div className="flex items-center justify-between p-4 border-t border-ui-border-base">
                <Button
                  type="button"
                  size="small"
                  variant="secondary"
                  disabled={storesPage === 0 || inFlight}
                  onClick={() => setStoresPage((p) => Math.max(0, p - 1))}
                >
                  {t("stores.actions.newer")}
                </Button>
                <span className="text-xs text-ui-fg-subtle">Sayfa {storesPage + 1}</span>
                <Button
                  type="button"
                  size="small"
                  variant="secondary"
                  disabled={!storesData.has_more || inFlight}
                  onClick={() => setStoresPage((p) => p + 1)}
                >
                  {t("stores.actions.older")}
                </Button>
              </div>
            )}
          </>
        )}
      </Container>
    )
  }

  if (activeTab === "suspended") {
    return (
      <div className="space-y-6">
        <Container className="p-0 overflow-hidden">
          <div className="px-4 py-3 bg-ui-bg-subtle border-b border-ui-border-base font-semibold text-sm">
            Askıdaki Mağazalar
          </div>
          {storesLoading ? (
            <div className="p-8 text-center text-ui-fg-muted">Yükleniyor...</div>
          ) : (
            <>
              <div className="overflow-x-auto">
                {!storesData || storesData.suspended.length === 0 ? (
                  <div className="p-8 text-center text-ui-fg-muted">{t("stores.alerts.emptySuspended")}</div>
                ) : (
                  <table className="w-full text-left text-sm" aria-label="Askıdaki mağazalar listesi">
                    <thead className="bg-ui-bg-subtle text-ui-fg-subtle border-b border-ui-border-base">
                      <tr>
                        <th scope="col" className="py-3 px-4 font-semibold">{t("stores.table.storeName")}</th>
                        <th scope="col" className="py-3 px-4 font-semibold">{t("stores.table.organization")}</th>
                        <th scope="col" className="py-3 px-4 font-semibold">{t("stores.table.status")}</th>
                        <th scope="col" className="py-3 px-4 font-semibold text-right">{t("stores.table.actions")}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-ui-border-base">
                      {storesData.suspended.map((item) => (
                        <tr key={item.application_id} className="hover:bg-ui-bg-subtle-hover transition-colors">
                          <td className="py-3 px-4 font-medium text-ui-fg-base">{item.name}</td>
                          <td className="py-3 px-4 text-ui-fg-subtle">{item.organization_name}</td>
                          <td className="py-3 px-4">
                            <Badge color="red">{t("stores.status.suspended")}</Badge>
                            {item.name_review_required && (
                              <div className="mt-1">
                                <Badge color="orange" size="small">{t("stores.status.nameReviewRequired")}</Badge>
                              </div>
                            )}
                          </td>
                          <td className="py-3 px-4 text-right">
                            <Button
                              type="button"
                              size="small"
                              variant="secondary"
                              disabled={item.name_review_required || inFlight}
                              onClick={() => onSuspendedAction("unsuspend", item)}
                            >
                              {t("stores.actions.unsuspendStore")}
                            </Button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>

              {storesData && (storesData.has_more || storesPage > 0) && (
                <div className="flex items-center justify-between p-4 border-t border-ui-border-base">
                  <Button
                    type="button"
                    size="small"
                    variant="secondary"
                    disabled={storesPage === 0 || inFlight}
                    onClick={() => setStoresPage((p) => Math.max(0, p - 1))}
                  >
                    {t("stores.actions.newer")}
                  </Button>
                  <span className="text-xs text-ui-fg-subtle">Sayfa {storesPage + 1}</span>
                  <Button
                    type="button"
                    size="small"
                    variant="secondary"
                    disabled={!storesData.has_more || inFlight}
                    onClick={() => setStoresPage((p) => p + 1)}
                  >
                    {t("stores.actions.older")}
                  </Button>
                </div>
              )}
            </>
          )}
        </Container>

        {storesData && (storesData.release_pending.length > 0 || storesData.reconciliation.length > 0) && (
          <Container className="p-0 overflow-hidden">
            <div className="px-4 py-3 bg-ui-bg-subtle border-b border-ui-border-base font-semibold text-sm">
              Özel Uzlaştırma & Kapatma Durumları
            </div>
            <div className="p-4 space-y-4">
              {storesData.release_pending.map((item) => (
                <div key={item.application_id} className="flex items-center justify-between p-3 border border-ui-border-base rounded-md">
                  <div>
                    <div className="font-medium text-ui-fg-base">{item.organization_name} — {item.name}</div>
                    <div className="text-xs text-ui-fg-subtle">{t("stores.status.releasePending")}</div>
                  </div>
                  <Button
                    type="button"
                    size="small"
                    variant="danger"
                    disabled={inFlight}
                    onClick={() => onSuspendedAction("release", item)}
                  >
                    {t("stores.actions.releaseStore")}
                  </Button>
                </div>
              ))}

              {storesData.reconciliation.map((item) => (
                <div key={item.application_id} className="flex items-center justify-between p-3 border border-ui-border-base rounded-md">
                  <div>
                    <div className="font-medium text-ui-fg-base">{item.organization_name} — {item.name}</div>
                    <div className="text-xs text-ui-fg-subtle">{t("stores.status.reconciliationRequired")}</div>
                  </div>
                  <Button
                    type="button"
                    size="small"
                    variant="secondary"
                    disabled={inFlight}
                    onClick={() => onSuspendedAction("reconcile", item)}
                  >
                    {t("stores.actions.reconcileStore")}
                  </Button>
                </div>
              ))}
            </div>
          </Container>
        )}
      </div>
    )
  }

  return null
}
