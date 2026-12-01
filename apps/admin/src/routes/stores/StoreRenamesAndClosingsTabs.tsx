import React from "react"
import { Container, Heading, Text, Button, Badge } from "@medusajs/ui"
import { CheckCircle, XCircle } from "@medusajs/icons"
import { useTranslation } from "react-i18next"
import type {
  StoreRenameItem,
  StoreRenamesResponse,
  ClosingAppealItem,
  ClosingCandidateItem,
  TabType,
  ReasonModalState,
} from "./types"

interface StoreRenamesAndClosingsTabsProps {
  activeTab: TabType
  renamesLoading: boolean
  renamesData: StoreRenamesResponse | null
  renamesPage: number
  setRenamesPage: React.Dispatch<React.SetStateAction<number>>
  closingsLoading: boolean
  appeals: ClosingAppealItem[]
  appealsPage: number
  setAppealsPage: React.Dispatch<React.SetStateAction<number>>
  appealsHasMore: boolean
  closingCandidates: ClosingCandidateItem[]
  closingsPage: number
  setClosingsPage: React.Dispatch<React.SetStateAction<number>>
  closingsHasMore: boolean
  selectedClosingSellerId: string
  setSelectedClosingSellerId: (val: string) => void
  inFlight: boolean
  onApproveRename: (item: StoreRenameItem) => void
  onOpenReasonModal: (modal: ReasonModalState, resetClosingConfirmed?: boolean) => void
}

export function StoreRenamesAndClosingsTabs({
  activeTab,
  renamesLoading,
  renamesData,
  renamesPage,
  setRenamesPage,
  closingsLoading,
  appeals,
  appealsPage,
  setAppealsPage,
  appealsHasMore,
  closingCandidates,
  closingsPage,
  setClosingsPage,
  closingsHasMore,
  selectedClosingSellerId,
  setSelectedClosingSellerId,
  inFlight,
  onApproveRename,
  onOpenReasonModal,
}: StoreRenamesAndClosingsTabsProps) {
  const { t } = useTranslation()

  if (activeTab === "renames") {
    return (
      <Container className="p-0 overflow-hidden">
        {renamesLoading ? (
          <div className="p-8 text-center text-ui-fg-muted">Yükleniyor...</div>
        ) : (
          <>
            <div className="overflow-x-auto">
              {!renamesData || renamesData.pending.length === 0 ? (
                <div className="p-8 text-center text-ui-fg-muted">{t("stores.alerts.emptyRenames")}</div>
              ) : (
                <table className="w-full text-left text-sm" aria-label={t("stores.tabs.renames")}>
                  <thead className="bg-ui-bg-subtle text-ui-fg-subtle border-b border-ui-border-base">
                    <tr>
                      <th scope="col" className="py-3 px-4 font-semibold">{t("stores.table.organization")}</th>
                      <th scope="col" className="py-3 px-4 font-semibold">{t("stores.table.oldName")}</th>
                      <th scope="col" className="py-3 px-4 font-semibold">{t("stores.table.proposedName")}</th>
                      <th scope="col" className="py-3 px-4 font-semibold text-right">{t("stores.table.actions")}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-ui-border-base">
                    {renamesData.pending.map((item) => (
                      <tr key={item.request_id} className="hover:bg-ui-bg-subtle-hover transition-colors">
                        <td className="py-3 px-4">
                          <div className="font-medium text-ui-fg-base">{item.organization_name}</div>
                          {item.seller_status === "suspended" && (
                            <Badge color="red" size="small">Askıda</Badge>
                          )}
                        </td>
                        <td className="py-3 px-4 text-ui-fg-subtle">
                          {item.old_name} <span className="text-xs font-mono">({item.old_handle})</span>
                        </td>
                        <td className="py-3 px-4 text-ui-fg-base font-medium">
                          {item.proposed_name} <span className="text-xs font-mono">({item.proposed_handle})</span>
                        </td>
                        <td className="py-3 px-4 text-right space-x-2">
                          {item.status === "approving" ? (
                            <span className="text-xs text-ui-fg-subtle">Onaylanıyor...</span>
                          ) : (
                            <>
                              <Button
                                type="button"
                                size="small"
                                variant="primary"
                                disabled={inFlight}
                                onClick={() => onApproveRename(item)}
                              >
                                <CheckCircle className="w-4 h-4 mr-1" />
                                {t("stores.actions.approveRename")}
                              </Button>
                              <Button
                                type="button"
                                size="small"
                                variant="danger"
                                disabled={inFlight}
                                onClick={() =>
                                  onOpenReasonModal({
                                    type: "reject_rename",
                                    targetId: item.request_id,
                                    sellerId: item.seller_id,
                                  })
                                }
                              >
                                <XCircle className="w-4 h-4 mr-1" />
                                {t("stores.actions.rejectRename")}
                              </Button>
                            </>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>

            {renamesData && (renamesData.has_more || renamesPage > 0) && (
              <div className="flex items-center justify-between p-4 border-t border-ui-border-base">
                <Button
                  type="button"
                  size="small"
                  variant="secondary"
                  disabled={renamesPage === 0 || inFlight}
                  onClick={() => setRenamesPage((p) => Math.max(0, p - 1))}
                >
                  {t("stores.actions.newer")}
                </Button>
                <span className="text-xs text-ui-fg-subtle">Sayfa {renamesPage + 1}</span>
                <Button
                  type="button"
                  size="small"
                  variant="secondary"
                  disabled={!renamesData.has_more || inFlight}
                  onClick={() => setRenamesPage((p) => p + 1)}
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

  if (activeTab === "closings") {
    return (
      <div className="space-y-6">
        <Container className="p-0 overflow-hidden">
          <div className="px-4 py-3 bg-ui-bg-subtle border-b border-ui-border-base font-semibold text-sm">
            Bağımsız Mağaza Kapatma İtiraz İncelemeleri
          </div>
          {closingsLoading ? (
            <div className="p-8 text-center text-ui-fg-muted">Yükleniyor...</div>
          ) : (
            <>
              {appeals.length === 0 ? (
                <div className="p-8 text-center text-ui-fg-muted">{t("stores.alerts.emptyClosings")}</div>
              ) : (
                <div className="p-4 space-y-4">
                  {appeals.map((appeal) => (
                    <div key={appeal.source_request_id} className="p-4 border border-ui-border-base rounded-md space-y-3">
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                        <div>
                          <h3 className="font-semibold text-ui-fg-base text-base">
                            {appeal.organization_name} / {appeal.store_name}
                          </h3>
                          <div className="text-xs text-ui-fg-subtle">
                            {appeal.stage === "first_appeal" ? t("stores.status.firstAppeal") : t("stores.status.secondReview")}
                          </div>
                        </div>
                        <div className="flex items-center gap-2">
                          <Button
                            type="button"
                            size="small"
                            variant="primary"
                            disabled={inFlight}
                            onClick={() =>
                              onOpenReasonModal({
                                type: "decide_appeal",
                                targetId: appeal.source_request_id,
                                sellerId: appeal.seller_id,
                                orgId: appeal.organization_id,
                                sourceRequestId: appeal.source_request_id,
                                appealDecision: "accepted",
                              })
                            }
                          >
                            {t("stores.alerts.decisionAccepted")}
                          </Button>
                          <Button
                            type="button"
                            size="small"
                            variant="danger"
                            disabled={inFlight}
                            onClick={() =>
                              onOpenReasonModal({
                                type: "decide_appeal",
                                targetId: appeal.source_request_id,
                                sellerId: appeal.seller_id,
                                orgId: appeal.organization_id,
                                sourceRequestId: appeal.source_request_id,
                                appealDecision: "rejected",
                              })
                            }
                          >
                            {t("stores.alerts.decisionRejected")}
                          </Button>
                        </div>
                      </div>
                      <div className="text-sm bg-ui-bg-subtle p-3 rounded text-ui-fg-subtle">
                        <strong>İtiraz Gerekçesi:</strong> {appeal.request_reason}
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {(appealsHasMore || appealsPage > 0) && (
                <div className="flex items-center justify-between p-4 border-t border-ui-border-base">
                  <Button
                    type="button"
                    size="small"
                    variant="secondary"
                    disabled={appealsPage === 0 || inFlight}
                    onClick={() => setAppealsPage((p) => Math.max(0, p - 1))}
                  >
                    Önceki İtirazlar
                  </Button>
                  <span className="text-xs text-ui-fg-subtle">İtiraz Sayfası {appealsPage + 1}</span>
                  <Button
                    type="button"
                    size="small"
                    variant="secondary"
                    disabled={!appealsHasMore || inFlight}
                    onClick={() => setAppealsPage((p) => p + 1)}
                  >
                    Sonraki İtirazlar
                  </Button>
                </div>
              )}
            </>
          )}
        </Container>

        <Container className="p-6 space-y-4">
          <Heading level="h2" className="text-base font-semibold">
            Platform Mağaza Kapatma Süreci Başlat
          </Heading>
          <Text className="text-sm text-ui-fg-subtle">
            Yetkili gerekçe ile bir mağazanın satışlarını derhal durdurun. Süreç kapsamında Owner bildirim süresi ve itiraz mekanizması işletilir.
          </Text>

          {closingCandidates.length === 0 ? (
            <p className="text-sm text-ui-fg-muted">İşleme uygun aday mağaza bulunmuyor.</p>
          ) : (
            <div className="space-y-4 max-w-xl">
              <div>
                <label htmlFor="closing-candidate-select" className="block text-sm font-semibold mb-1">
                  Mağaza Seçimi:
                </label>
                <select
                  id="closing-candidate-select"
                  className="w-full border border-ui-border-base rounded p-2 text-sm bg-ui-bg-base text-ui-fg-base"
                  value={selectedClosingSellerId}
                  onChange={(e) => {
                    const selId = e.target.value
                    setSelectedClosingSellerId(selId)
                    const sel = closingCandidates.find((c) => c.seller_id === selId)
                    if (sel) {
                      onOpenReasonModal(
                        {
                          type: "start_closing",
                          targetId: sel.seller_id,
                          sellerId: sel.seller_id,
                          orgId: sel.organization_id,
                        },
                        true
                      )
                    }
                  }}
                >
                  <option value="" disabled>{t("stores.alerts.selectStore")}</option>
                  {closingCandidates.map((c) => (
                    <option key={c.seller_id} value={c.seller_id}>
                      {c.organization_name} / {c.store_name} ({c.store_status})
                    </option>
                  ))}
                </select>
              </div>
            </div>
          )}

          {(closingsHasMore || closingsPage > 0) && (
            <div className="flex items-center justify-between pt-2 max-w-xl">
              <Button
                type="button"
                size="small"
                variant="secondary"
                disabled={closingsPage === 0 || inFlight}
                onClick={() => setClosingsPage((p) => Math.max(0, p - 1))}
              >
                Önceki Adaylar
              </Button>
              <span className="text-xs text-ui-fg-subtle">Aday Sayfası {closingsPage + 1}</span>
              <Button
                type="button"
                size="small"
                variant="secondary"
                disabled={!closingsHasMore || inFlight}
                onClick={() => setClosingsPage((p) => p + 1)}
              >
                Sonraki Adaylar
              </Button>
            </div>
          )}
        </Container>
      </div>
    )
  }

  return null
}
