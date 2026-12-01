import { useCallback, useEffect, useRef, useState } from "react"
import { Heading, Text, Button, Alert } from "@medusajs/ui"
import { BuildingStorefront, ArrowPath } from "@medusajs/icons"
import { useTranslation } from "react-i18next"
import { apiGet, apiPost, ApiError } from "../../lib/api"
import type {
  PendingStoreItem,
  SuspendedStoreItem,
  StoresResponse,
  StoreRenameItem,
  StoreRenamesResponse,
  ClosingAppealItem,
  ClosingCandidateItem,
  ClosingsResponse,
  TabType,
  ReasonModalState,
} from "./types"
import { StoreApplicationsAndSuspendedTabs } from "./StoreApplicationsAndSuspendedTabs"
import { StoreRenamesAndClosingsTabs } from "./StoreRenamesAndClosingsTabs"
import { StoreReasonModal } from "./StoreReasonModal"

export const config = {
  public: true,
  label: "Mağazalar & Talepler",
  icon: BuildingStorefront,
  rank: 3,
}

export default function StoresPage() {
  const { t } = useTranslation()
  const [activeTab, setActiveTab] = useState<TabType>("applications")

  // State for /platform/stores
  const [storesData, setStoresData] = useState<StoresResponse | null>(null)
  const [storesPage, setStoresPage] = useState<number>(0)
  const [storesLoading, setStoresLoading] = useState<boolean>(true)

  // State for /platform/store-renames
  const [renamesData, setRenamesData] = useState<StoreRenamesResponse | null>(null)
  const [renamesPage, setRenamesPage] = useState<number>(0)
  const [renamesLoading, setRenamesLoading] = useState<boolean>(false)

  // State for /platform/store-closing-reviews & /platform/store-closings
  const [appeals, setAppeals] = useState<ClosingAppealItem[]>([])
  const [appealsPage, setAppealsPage] = useState<number>(0)
  const [appealsHasMore, setAppealsHasMore] = useState<boolean>(false)

  const [closingCandidates, setClosingCandidates] = useState<ClosingCandidateItem[]>([])
  const [closingsPage, setClosingsPage] = useState<number>(0)
  const [closingsHasMore, setClosingsHasMore] = useState<boolean>(false)
  const [closingsLoading, setClosingsLoading] = useState<boolean>(false)
  const [selectedClosingSellerId, setSelectedClosingSellerId] = useState<string>("")

  // Global messages & in-flight
  const [errorMsg, setErrorMsg] = useState<string | null>(null)
  const [successMsg, setSuccessMsg] = useState<string | null>(null)
  const [modalError, setModalError] = useState<string | null>(null)
  const [inFlight, setInFlight] = useState<boolean>(false)

  // Action modals / reason prompts
  const [reasonModal, setReasonModal] = useState<ReasonModalState | null>(null)
  const [reasonText, setReasonText] = useState<string>("")
  const [closingConfirmed, setClosingConfirmed] = useState<boolean>(false)

  const closeReasonModal = () => {
    if (inFlight) return
    setReasonModal(null)
    setReasonText("")
    setClosingConfirmed(false)
    setModalError(null)
    setSelectedClosingSellerId("")
  }

  const reasonModalRef = useRef<HTMLDivElement | null>(null)
  const reasonTriggerRef = useRef<HTMLElement | null>(null)

  useEffect(() => {
    if (reasonModal) {
      reasonTriggerRef.current = document.activeElement as HTMLElement
      const timer = setTimeout(() => {
        reasonModalRef.current?.focus()
      }, 30)
      return () => clearTimeout(timer)
    } else {
      reasonTriggerRef.current?.focus()
    }
  }, [reasonModal])

  const handleReasonModalKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "Escape") {
      if (!inFlight) {
        e.preventDefault()
        closeReasonModal()
      }
      return
    }

    if (e.key === "Tab" && reasonModalRef.current) {
      const focusable = reasonModalRef.current.querySelectorAll<HTMLElement>(
        'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
      )
      if (focusable.length === 0) return

      const first = focusable[0]
      const last = focusable[focusable.length - 1]

      if (e.shiftKey) {
        if (document.activeElement === first || document.activeElement === reasonModalRef.current) {
          e.preventDefault()
          last.focus()
        }
      } else {
        if (document.activeElement === last) {
          e.preventDefault()
          first.focus()
        }
      }
    }
  }

  // Independent sequence refs per source to avoid cross-tab loading lockups
  const storesSeq = useRef(0)
  const renamesSeq = useRef(0)
  const closingsSeq = useRef(0)

  // Fetch /platform/stores
  const loadStores = useCallback(async (page: number) => {
    const seq = ++storesSeq.current
    setStoresLoading(true)
    setErrorMsg(null)
    try {
      const data = await apiGet<StoresResponse>(`/platform/stores?page=${page}`)
      if (seq !== storesSeq.current) return
      setStoresData(data)
    } catch (err) {
      if (seq !== storesSeq.current) return
      setErrorMsg(err instanceof Error ? err.message : t("stores.alerts.loadError"))
    } finally {
      if (seq === storesSeq.current) {
        setStoresLoading(false)
      }
    }
  }, [t])

  // Fetch /platform/store-renames
  const loadRenames = useCallback(async (page: number) => {
    const seq = ++renamesSeq.current
    setRenamesLoading(true)
    setErrorMsg(null)
    try {
      const data = await apiGet<StoreRenamesResponse>(`/platform/store-renames?page=${page}`)
      if (seq !== renamesSeq.current) return
      setRenamesData(data)
    } catch (err) {
      if (seq !== renamesSeq.current) return
      setErrorMsg(err instanceof Error ? err.message : t("stores.alerts.loadError"))
    } finally {
      if (seq === renamesSeq.current) {
        setRenamesLoading(false)
      }
    }
  }, [t])

  // Fetch /platform/store-closing-reviews & /platform/store-closings
  const loadClosingsAndAppeals = useCallback(async (cPage: number, aPage: number) => {
    const seq = ++closingsSeq.current
    setClosingsLoading(true)
    setErrorMsg(null)
    try {
      const [appealsRes, closingsRes] = await Promise.allSettled([
        apiGet<ClosingAppealItem[] | { candidates: ClosingAppealItem[]; page: number; has_more?: boolean }>(
          `/platform/store-closing-reviews?page=${aPage}`
        ),
        apiGet<ClosingsResponse>(`/platform/store-closings?page=${cPage}`),
      ])

      if (seq !== closingsSeq.current) return

      const failureMessages: string[] = []

      if (appealsRes.status === "fulfilled") {
        const val = appealsRes.value
        if (Array.isArray(val)) {
          setAppeals(val)
          setAppealsHasMore(val.length >= 30)
        } else {
          setAppeals(val.candidates || [])
          setAppealsHasMore(Boolean(val.has_more))
        }
      } else {
        failureMessages.push(
          "İtiraz listesi yüklenemedi: " +
            (appealsRes.reason instanceof Error ? appealsRes.reason.message : "Erişim hatası")
        )
      }

      if (closingsRes.status === "fulfilled") {
        setClosingCandidates(closingsRes.value.candidates || [])
        setClosingsHasMore(Boolean(closingsRes.value.has_more))
      } else {
        failureMessages.push(
          "Kapatma adayları listesi yüklenemedi: " +
            (closingsRes.reason instanceof Error ? closingsRes.reason.message : "Erişim hatası")
        )
      }

      if (failureMessages.length > 0) {
        setErrorMsg(failureMessages.join(" | "))
      }
    } catch (err) {
      if (seq !== closingsSeq.current) return
      setErrorMsg(err instanceof Error ? err.message : t("stores.alerts.loadError"))
    } finally {
      if (seq === closingsSeq.current) {
        setClosingsLoading(false)
      }
    }
  }, [t])

  useEffect(() => {
    if (activeTab === "applications" || activeTab === "suspended") {
      void loadStores(storesPage)
    } else if (activeTab === "renames") {
      void loadRenames(renamesPage)
    } else if (activeTab === "closings") {
      void loadClosingsAndAppeals(closingsPage, appealsPage)
    }
  }, [
    activeTab,
    storesPage,
    renamesPage,
    closingsPage,
    appealsPage,
    loadStores,
    loadRenames,
    loadClosingsAndAppeals,
  ])

  // Store Application Actions
  const handleApproveStore = async (item: PendingStoreItem) => {
    if (item.on_hold || inFlight) return
    setInFlight(true)
    setErrorMsg(null)
    setSuccessMsg(null)
    try {
      await apiPost("/platform/stores", {
        application_id: item.application_id,
        seller_id: item.seller_id,
      })
      setSuccessMsg(t("stores.alerts.actionSuccess"))
      await loadStores(storesPage)
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Hata"
      setErrorMsg(t("stores.alerts.actionError", { error: msg }))
    } finally {
      setInFlight(false)
    }
  }

  // Suspended Actions: unsuspend, release, reconcile
  const handleSuspendedAction = async (
    action: "unsuspend" | "release" | "reconcile",
    item: PendingStoreItem | SuspendedStoreItem
  ) => {
    if (inFlight) return
    const confirmPrompt =
      action === "unsuspend"
        ? t("stores.alerts.confirmUnsuspend")
        : action === "release"
        ? t("stores.alerts.confirmRelease")
        : t("stores.alerts.confirmReconcile")

    if (!window.confirm(confirmPrompt)) return

    setInFlight(true)
    setErrorMsg(null)
    setSuccessMsg(null)
    try {
      await apiPost("/platform/stores", {
        action,
        application_id: item.application_id,
        seller_id: item.seller_id,
      })
      setSuccessMsg(t("stores.alerts.actionSuccess"))
      await loadStores(storesPage)
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Hata"
      setErrorMsg(t("stores.alerts.actionError", { error: msg }))
    } finally {
      setInFlight(false)
    }
  }

  // Store Rename Approval
  const handleApproveRename = async (item: StoreRenameItem) => {
    if (inFlight) return
    if (!window.confirm(t("stores.alerts.confirmRename"))) return

    setInFlight(true)
    setErrorMsg(null)
    setSuccessMsg(null)
    try {
      await apiPost("/platform/store-renames", {
        action: "approve",
        request_id: item.request_id,
        seller_id: item.seller_id,
      })
      setSuccessMsg(t("stores.alerts.actionSuccess"))
      await loadRenames(renamesPage)
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Hata"
      setErrorMsg(t("stores.alerts.actionError", { error: msg }))
    } finally {
      setInFlight(false)
    }
  }

  // Submit Reasoned Modal (Rejection / Appeals / Closing)
  const submitReasonAction = async () => {
    if (!reasonModal || inFlight) return

    const trimmed = reasonText.trim()
    if (trimmed.length < 10 || trimmed.length > 500) {
      setModalError(t("stores.alerts.reasonLengthError"))
      return
    }

    setInFlight(true)
    setModalError(null)
    setErrorMsg(null)
    setSuccessMsg(null)

    try {
      if (reasonModal.type === "reject_store") {
        await apiPost("/platform/stores", {
          action: "reject",
          application_id: reasonModal.targetId,
          seller_id: reasonModal.sellerId,
          reason: trimmed,
        })
        await loadStores(storesPage)
      } else if (reasonModal.type === "reject_rename") {
        await apiPost("/platform/store-renames", {
          action: "reject",
          request_id: reasonModal.targetId,
          seller_id: reasonModal.sellerId,
          reason: trimmed,
        })
        await loadRenames(renamesPage)
      } else if (reasonModal.type === "decide_appeal") {
        const randomHex = crypto.randomUUID().replace(/-/g, "")
        await apiPost("/platform/store-closing-reviews", {
          organization_id: reasonModal.orgId,
          seller_id: reasonModal.sellerId,
          source_request_id: reasonModal.sourceRequestId,
          request_id: `dasdr_${randomHex}`,
          decision: reasonModal.appealDecision || "rejected",
          reason: trimmed,
        })
        await loadClosingsAndAppeals(closingsPage, appealsPage)
      } else if (reasonModal.type === "start_closing") {
        const randomHex = crypto.randomUUID().replace(/-/g, "")
        await apiPost("/platform/store-closings", {
          organization_id: reasonModal.orgId,
          seller_id: reasonModal.sellerId,
          request_id: `dascp_${randomHex}`,
          reason: trimmed,
        })
        await loadClosingsAndAppeals(closingsPage, appealsPage)
      }

      setSuccessMsg(t("stores.alerts.actionSuccess"))
      closeReasonModal()
    } catch (err) {
      if (err instanceof ApiError && err.isConflict) {
        setModalError("İşlem çakışması: Veri başka bir oturumda güncellendi.")
      } else {
        const msg = err instanceof Error ? err.message : "Hata"
        setModalError(t("stores.alerts.actionError", { error: msg }))
      }
    } finally {
      setInFlight(false)
    }
  }

  return (
    <div className="space-y-6 max-w-7xl pb-16">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <Heading level="h1">{t("stores.title")}</Heading>
          <Text className="text-ui-fg-subtle">{t("stores.description")}</Text>
        </div>
        <Button
          type="button"
          variant="secondary"
          disabled={storesLoading || renamesLoading || closingsLoading || inFlight}
          onClick={() => {
            if (activeTab === "applications" || activeTab === "suspended") void loadStores(storesPage)
            if (activeTab === "renames") void loadRenames(renamesPage)
            if (activeTab === "closings") {
              setClosingsPage(0)
              setAppealsPage(0)
              void loadClosingsAndAppeals(0, 0)
            }
          }}
        >
          <ArrowPath className="w-4 h-4 mr-2" />
          {t("stores.actions.refresh")}
        </Button>
      </div>

      {errorMsg && (
        <Alert variant="error" role="alert" className="mb-4">
          {errorMsg}
        </Alert>
      )}

      {successMsg && (
        <Alert variant="success" role="status" aria-live="polite" className="mb-4">
          {successMsg}
        </Alert>
      )}

      {/* Tabs with keyboard accessibility */}
      <div className="flex border-b border-ui-border-base gap-2" role="tablist" aria-label="Mağaza yönetim sekmeleri">
        {(["applications", "suspended", "renames", "closings"] as const).map((tab) => (
          <button
            key={tab}
            role="tab"
            type="button"
            aria-selected={activeTab === tab}
            tabIndex={0}
            onClick={() => setActiveTab(tab)}
            className={`py-2 px-4 font-medium text-sm border-b-2 transition-colors ${
              activeTab === tab
                ? "border-ui-border-interactive text-ui-fg-base"
                : "border-transparent text-ui-fg-muted hover:text-ui-fg-base"
            }`}
          >
            {t(`stores.tabs.${tab}`)}
            {tab === "applications" && storesData && (
              <span className="ml-2 py-0.5 px-1.5 text-xs rounded-full bg-ui-bg-subtle text-ui-fg-subtle">
                {storesData.pending.length}
              </span>
            )}
            {tab === "suspended" && storesData && (
              <span className="ml-2 py-0.5 px-1.5 text-xs rounded-full bg-ui-bg-subtle text-ui-fg-subtle">
                {storesData.suspended.length + storesData.release_pending.length + storesData.reconciliation.length}
              </span>
            )}
            {tab === "renames" && renamesData && (
              <span className="ml-2 py-0.5 px-1.5 text-xs rounded-full bg-ui-bg-subtle text-ui-fg-subtle">
                {renamesData.pending.length}
              </span>
            )}
            {tab === "closings" && (
              <span className="ml-2 py-0.5 px-1.5 text-xs rounded-full bg-ui-bg-subtle text-ui-fg-subtle">
                {appeals.length}
              </span>
            )}
          </button>
        ))}
      </div>

      <StoreApplicationsAndSuspendedTabs
        activeTab={activeTab}
        storesLoading={storesLoading}
        storesData={storesData}
        storesPage={storesPage}
        setStoresPage={setStoresPage}
        inFlight={inFlight}
        onApproveStore={(item) => void handleApproveStore(item)}
        onSuspendedAction={(action, item) => void handleSuspendedAction(action, item)}
        onOpenReasonModal={(modal) => {
          setReasonModal(modal)
          setReasonText("")
          setModalError(null)
        }}
      />

      <StoreRenamesAndClosingsTabs
        activeTab={activeTab}
        renamesLoading={renamesLoading}
        renamesData={renamesData}
        renamesPage={renamesPage}
        setRenamesPage={setRenamesPage}
        closingsLoading={closingsLoading}
        appeals={appeals}
        appealsPage={appealsPage}
        setAppealsPage={setAppealsPage}
        appealsHasMore={appealsHasMore}
        closingCandidates={closingCandidates}
        closingsPage={closingsPage}
        setClosingsPage={setClosingsPage}
        closingsHasMore={closingsHasMore}
        selectedClosingSellerId={selectedClosingSellerId}
        setSelectedClosingSellerId={setSelectedClosingSellerId}
        inFlight={inFlight}
        onApproveRename={(item) => void handleApproveRename(item)}
        onOpenReasonModal={(modal, resetClosingConfirmed) => {
          setReasonModal(modal)
          setReasonText("")
          if (resetClosingConfirmed) setClosingConfirmed(false)
          setModalError(null)
        }}
      />

      {reasonModal && (
        <StoreReasonModal
          reasonModal={reasonModal}
          reasonModalRef={reasonModalRef}
          modalError={modalError}
          reasonText={reasonText}
          setReasonText={setReasonText}
          closingConfirmed={closingConfirmed}
          setClosingConfirmed={setClosingConfirmed}
          inFlight={inFlight}
          onKeyDown={handleReasonModalKeyDown}
          onClose={closeReasonModal}
          onSubmit={() => void submitReasonAction()}
        />
      )}
    </div>
  )
}
