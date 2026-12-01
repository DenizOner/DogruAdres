import React, { useState, useEffect, useMemo, useRef, useCallback } from "react"
import {
  Container,
  Alert,
} from "@medusajs/ui"
import {
  ArrowUturnLeft,
  InformationCircle,
} from "@medusajs/icons"
import { defineRouteConfig } from "@mercurjs/dashboard-sdk"
import { useTranslation } from "react-i18next"
import type {
  VendorReturnRequest,
  ReturnFilters,
  OrgInfo,
  StoreInfo,
} from "./types"
import { filterReturns } from "./validation"
import { ReturnDetailModal } from "./components/ReturnDetailModal"
import { ReturnsHeader, ReturnsStatsAndFilters } from "./ReturnsStatsAndFilters"
import { ReturnsTableSection } from "./ReturnsTableSection"
import { postReturnRequestAction, appendReturnNote } from "./returns-api"

export const config = defineRouteConfig({
  label: "İade Talepleri",
  icon: ArrowUturnLeft,
  rank: 16,
})

export default function VendorReturnsPage() {
  const { t } = useTranslation()
  const tRef = useRef(t)
  tRef.current = t

  const [loadingReturns, setLoadingReturns] = useState(false)
  const [loadingContext, setLoadingContext] = useState(false)
  const [unauthorized, setUnauthorized] = useState(false)
  const [csrfToken, setCsrfToken] = useState<string>("")

  // Multi-organization and multi-store states
  const [organizations, setOrganizations] = useState<OrgInfo[]>([])
  const [selectedOrgId, setSelectedOrgId] = useState<string>("")
  const [stores, setStores] = useState<StoreInfo[]>([])
  const [selectedStoreId, setSelectedStoreId] = useState<string>("")
  const [contextError, setContextError] = useState<string>("")

  // Pagination state (0..4 for backend MAX_ORDERS = 20)
  const [page, setPage] = useState<number>(0)
  const [hasMoreReturns, setHasMoreReturns] = useState<boolean>(false)

  const [returnsList, setReturnsList] = useState<VendorReturnRequest[]>([])
  const [filters, setFilters] = useState<ReturnFilters>({
    status: "all",
    searchOrder: "",
    startDate: "",
    endDate: "",
  })

  const [selectedReturn, setSelectedReturn] = useState<VendorReturnRequest | null>(null)
  const [isModalOpen, setIsModalOpen] = useState(false)
  const [submitting, setSubmitting] = useState(false)

  const [statusMessage, setStatusMessage] = useState<string>("")
  const [errorMessage, setErrorMessage] = useState<string>("")

  const triggerButtonRef = useRef<HTMLElement | null>(null)
  const abortControllerRef = useRef<AbortController | null>(null)
  const fetchReqIdRef = useRef(0)

  // 1. Authenticate personal session and fetch user organizations
  const verifySession = useCallback(async () => {
    setUnauthorized(false)
    setErrorMessage("")
    setContextError("")
    setLoadingContext(true)
    try {
      const res = await fetch("/personal/session", {
        method: "GET",
        credentials: "include",
        headers: { Accept: "application/json" },
      })
      if (!res.ok) {
        setUnauthorized(true)
        return
      }
      const data = await res.json()
      if (typeof data?.csrf_token === "string") {
        setCsrfToken(data.csrf_token)
      }

      // Fetch user organizations to resolve seller/org context
      const orgRes = await fetch("/personal/organizations", {
        method: "GET",
        credentials: "include",
        headers: { Accept: "application/json" },
      }).catch(() => null)

      if (!orgRes || !orgRes.ok) {
        setContextError(tRef.current("returns.context.errorFetchOrgs"))
        return
      }

      const orgData = await orgRes.json()
      const orgList: OrgInfo[] = Array.isArray(orgData?.organizations)
        ? orgData.organizations
        : orgData?.id
        ? [{ id: orgData.id, name: orgData.name || orgData.id, role: orgData.role, status: orgData.status }]
        : []

      if (orgList.length === 0) {
        setContextError(tRef.current("returns.context.errorNoOrgs"))
        setOrganizations([])
        setSelectedOrgId("")
        setStores([])
        setSelectedStoreId("")
        return
      }

      setOrganizations(orgList)
      setSelectedOrgId((prev) => (prev && orgList.some((o) => o.id === prev) ? prev : orgList[0].id))
    } catch {
      setContextError(tRef.current("returns.context.errorFetchOrgs"))
    } finally {
      setLoadingContext(false)
    }
  }, [])

  useEffect(() => {
    void verifySession()
  }, [verifySession])

  // 2. Fetch stores whenever selectedOrgId changes
  const fetchStoresForOrg = useCallback(async (orgId: string) => {
    if (!orgId) {
      setStores([])
      setSelectedStoreId("")
      return
    }
    setLoadingContext(true)
    setContextError("")
    try {
      const storeRes = await fetch(
        `/organization/stores?organization=${encodeURIComponent(orgId)}`,
        {
          method: "GET",
          credentials: "include",
          headers: { Accept: "application/json" },
        }
      ).catch(() => null)

      if (!storeRes || !storeRes.ok) {
        setContextError(tRef.current("returns.context.errorFetchStores"))
        setStores([])
        setSelectedStoreId("")
        return
      }

      const storeData = await storeRes.json()
      const storeList: StoreInfo[] = Array.isArray(storeData?.stores)
        ? storeData.stores
            .filter((s: any) => typeof s?.id === "string")
            .map((s: any) => ({
              id: s.id,
              name: s.name || s.id,
            }))
        : []

      if (storeList.length === 0) {
        setContextError(tRef.current("returns.context.errorNoStores"))
        setStores([])
        setSelectedStoreId("")
        return
      }

      setStores(storeList)
      setSelectedStoreId((prev) =>
        prev && storeList.some((s) => s.id === prev) ? prev : storeList[0].id
      )
    } catch {
      setContextError(tRef.current("returns.context.errorFetchStores"))
      setStores([])
      setSelectedStoreId("")
    } finally {
      setLoadingContext(false)
    }
  }, [])

  useEffect(() => {
    if (selectedOrgId) {
      void fetchStoresForOrg(selectedOrgId)
    }
  }, [selectedOrgId, fetchStoresForOrg])

  // 3. Fetch returns from backend endpoint if available
  const fetchBackendReturns = useCallback(
    async (
      orgId: string,
      sellerId: string,
      pageNum: number,
      reqId: number,
      signal?: AbortSignal
    ) => {
      if (!orgId || !sellerId) return
      setLoadingReturns(true)
      setErrorMessage("")
      try {
        const clampedPage = Math.max(0, Math.min(4, pageNum))
        const res = await fetch(
          `/organization/return-requests?organization_id=${encodeURIComponent(
            orgId
          )}&seller_id=${encodeURIComponent(sellerId)}&page=${clampedPage}`,
          {
            method: "GET",
            credentials: "include",
            cache: "no-store",
            signal,
            headers: { Accept: "application/json" },
          }
        )
        if (reqId !== fetchReqIdRef.current) return

        if (res.ok) {
          const data = await res.json()
          if (reqId !== fetchReqIdRef.current) return

          if (Array.isArray(data.return_requests)) {
            const mapped: VendorReturnRequest[] = data.return_requests.map(
              (bItem: any) => ({
                id: bItem.id,
                order_id: bItem.order_id || bItem.id,
                order_display_id: bItem.order_display_id || bItem.id.slice(0, 12),
                buyer_organization_id: bItem.buyer_organization_id || orgId,
                buyer_organization_name: bItem.buyer_organization_name || t("returns.table.notSpecified"),
                seller_id: sellerId,
                status: bItem.status,
                created_at: bItem.created_at,
                updated_at: bItem.updated_at || bItem.created_at,
                items: Array.isArray(bItem.items) ? bItem.items : [],
                review_notes: Array.isArray(bItem.review_notes) ? bItem.review_notes : [],
                tracking_number: typeof bItem.tracking_number === "string" ? bItem.tracking_number : undefined,
                total_refund_amount: typeof bItem.total_refund_amount === "number" ? bItem.total_refund_amount : 0,
                currency_code: bItem.currency_code || "TRY",
              })
            )
            setReturnsList(mapped)
            setHasMoreReturns(mapped.length >= 20 && clampedPage < 4)
          } else {
            setReturnsList([])
            setHasMoreReturns(false)
          }
        } else {
          setReturnsList([])
          setHasMoreReturns(false)
          setErrorMessage(t("returns.errorFetchFailed"))
        }
      } catch (err: unknown) {
        if (err instanceof DOMException && err.name === "AbortError") {
          return
        }
        if (reqId === fetchReqIdRef.current) {
          setReturnsList([])
          setHasMoreReturns(false)
          setErrorMessage(t("returns.errorFetchFailed"))
        }
      } finally {
        if (reqId === fetchReqIdRef.current) {
          setLoadingReturns(false)
        }
      }
    },
    [t]
  )

  useEffect(() => {
    if (abortControllerRef.current) {
      abortControllerRef.current.abort()
    }
    const controller = new AbortController()
    abortControllerRef.current = controller

    if (selectedOrgId && selectedStoreId) {
      const nextId = ++fetchReqIdRef.current
      void fetchBackendReturns(
        selectedOrgId,
        selectedStoreId,
        page,
        nextId,
        controller.signal
      )
    } else {
      setReturnsList([])
      setSelectedReturn(null)
    }

    return () => {
      controller.abort()
    }
  }, [selectedOrgId, selectedStoreId, page, fetchBackendReturns])

  const handleOrgChange = (orgId: string) => {
    setSelectedOrgId(orgId)
    setReturnsList([])
    setSelectedReturn(null)
    setPage(0)
  }

  const handleStoreChange = (storeId: string) => {
    setSelectedStoreId(storeId)
    setReturnsList([])
    setSelectedReturn(null)
    setPage(0)
  }

  const activeOrg = useMemo(() => {
    return organizations.find((o) => o.id === selectedOrgId) || null
  }, [organizations, selectedOrgId])

  const activeStore = useMemo(() => {
    return stores.find((s) => s.id === selectedStoreId) || null
  }, [stores, selectedStoreId])

  // Filtered returns list based on status, order number, and date range
  const filteredReturns = useMemo(() => {
    return filterReturns(returnsList, filters)
  }, [returnsList, filters])

  // Statistics calculation for overview summary cards
  const stats = useMemo(() => {
    return {
      total: returnsList.length,
      requested: returnsList.filter((r) => r.status === "requested").length,
      open: returnsList.filter((r) => r.status === "open").length,
      received: returnsList.filter((r) => r.status === "received").length,
      partially_received: returnsList.filter((r) => r.status === "partially_received").length,
      accepted: returnsList.filter((r) => r.status === "accepted").length,
      canceled: returnsList.filter((r) => r.status === "canceled").length,
    }
  }, [returnsList])

  // Modal handlers with WCAG 2.2 focus restore
  const handleOpenDetail = (returnItem: VendorReturnRequest, e: React.MouseEvent<HTMLElement>) => {
    triggerButtonRef.current = e.currentTarget
    setSelectedReturn(returnItem)
    setIsModalOpen(true)
  }

  const handleCloseModal = () => {
    setIsModalOpen(false)
    setSelectedReturn(null)
    setTimeout(() => {
      if (triggerButtonRef.current && triggerButtonRef.current.isConnected) {
        triggerButtonRef.current.focus()
      }
    }, 0)
  }

  // Seller Action: Approve Return
  const handleApproveReturn = async (returnId: string): Promise<boolean> => {
    setSubmitting(true)
    setErrorMessage("")
    setStatusMessage("")
    const result = await postReturnRequestAction({
      csrfToken,
      organizationId: selectedOrgId,
      sellerId: selectedStoreId,
      body: { action: "approve", return_id: returnId },
      t,
      fallbackErrorKey: "returns.feedback.approveError",
    })
    setSubmitting(false)
    if (!result.ok) {
      setErrorMessage(result.error)
      return false
    }
    setReturnsList((prev) =>
      appendReturnNote(
        prev,
        returnId,
        t("returns.actions.sellerAuthor"),
        t("returns.actions.approveSystemNote"),
        "accepted"
      )
    )
    setStatusMessage(t("returns.feedback.approvedSuccess"))
    handleCloseModal()
    return true
  }

  // Seller Action: Reject Return (requires mandatory reason)
  const handleRejectReturn = async (returnId: string, reason: string): Promise<boolean> => {
    setSubmitting(true)
    setErrorMessage("")
    setStatusMessage("")
    const result = await postReturnRequestAction({
      csrfToken,
      organizationId: selectedOrgId,
      sellerId: selectedStoreId,
      body: { action: "reject", return_id: returnId, reason },
      t,
      fallbackErrorKey: "returns.feedback.rejectError",
    })
    setSubmitting(false)
    if (!result.ok) {
      setErrorMessage(result.error)
      return false
    }
    setReturnsList((prev) =>
      appendReturnNote(
        prev,
        returnId,
        t("returns.actions.sellerAuthor"),
        `${t("returns.actions.rejectSystemNotePrefix")}: ${reason}`,
        "canceled",
        reason
      )
    )
    setStatusMessage(t("returns.feedback.rejectedSuccess"))
    handleCloseModal()
    return true
  }

  // Seller Action: Add Review Note
  const handleAddReviewNote = async (returnId: string, note: string): Promise<boolean> => {
    setSubmitting(true)
    setErrorMessage("")
    setStatusMessage("")
    const result = await postReturnRequestAction({
      csrfToken,
      organizationId: selectedOrgId,
      sellerId: selectedStoreId,
      body: { action: "add_note", return_id: returnId, note },
      t,
      fallbackErrorKey: "returns.feedback.noteError",
    })
    setSubmitting(false)
    if (!result.ok) {
      setErrorMessage(result.error)
      return false
    }
    const author = t("returns.actions.sellerAuthor")
    setReturnsList((prev) => appendReturnNote(prev, returnId, author, note))
    setSelectedReturn((prev) =>
      prev && prev.id === returnId
        ? appendReturnNote([prev], returnId, author, note)[0]
        : prev
    )
    setStatusMessage(t("returns.feedback.noteAddedSuccess"))
    return true
  }

  return (
    <Container className="p-6 space-y-6 max-w-7xl mx-auto">
      {/* Accessible Live Announcement Region for screen readers (WCAG 2.2) */}
      <div
        id="return-status-announcement"
        aria-live="polite"
        aria-atomic="true"
        className="sr-only"
      >
        {statusMessage || errorMessage}
      </div>

      <ReturnsHeader
        t={t}
        organizations={organizations}
        selectedOrgId={selectedOrgId}
        activeOrg={activeOrg}
        stores={stores}
        selectedStoreId={selectedStoreId}
        activeStore={activeStore}
        loadingContext={loadingContext}
        onOrgChange={handleOrgChange}
        onStoreChange={handleStoreChange}
      />

      {/* Information Banner on Policy A Read-only Phase */}
      <div className="p-3.5 rounded-xl bg-blue-50/70 dark:bg-blue-950/30 border border-blue-200 dark:border-blue-900 text-xs text-blue-900 dark:text-blue-200 flex items-center gap-2.5">
        <InformationCircle className="w-4 h-4 flex-shrink-0 text-blue-600 dark:text-blue-400" />
        <span>{t("returns.infoBanner")}</span>
      </div>

      {/* Unauthorized Notice Banner */}
      {unauthorized && (
        <Alert variant="warning" className="flex items-center justify-between">
          <span>{t("returns.unauthorizedWarning")}</span>
          <a
            href="/personal"
            className="text-violet-600 underline font-semibold focus-visible:ring-2 focus-visible:ring-violet-600"
          >
            {t("returns.actions.loginBtn")}
          </a>
        </Alert>
      )}

      {/* Context Error Banner (Finding 3) */}
      {contextError && (
        <Alert
          variant="error"
          role="alert"
          aria-live="assertive"
          className="flex items-center gap-2"
        >
          {contextError}
        </Alert>
      )}

      {/* Success / Error Alerts */}
      {statusMessage && (
        <Alert
          variant="success"
          role="status"
          aria-live="polite"
          className="flex items-center gap-2"
        >
          {statusMessage}
        </Alert>
      )}
      {errorMessage && (
        <Alert
          variant="error"
          role="alert"
          aria-live="assertive"
          className="flex items-center gap-2"
        >
          {errorMessage}
        </Alert>
      )}

      <ReturnsStatsAndFilters
        t={t}
        stats={stats}
        filters={filters}
        setFilters={setFilters}
      />

      <ReturnsTableSection
        t={t}
        filteredReturns={filteredReturns}
        loadingReturns={loadingReturns}
        contextError={contextError}
        page={page}
        setPage={setPage}
        hasMoreReturns={hasMoreReturns}
        returnsCount={returnsList.length}
        onOpenDetail={handleOpenDetail}
      />

      {/* Detail & Action Accessible Modal */}
      <ReturnDetailModal
        isOpen={isModalOpen}
        returnRequest={selectedReturn}
        onClose={handleCloseModal}
        onApprove={handleApproveReturn}
        onReject={handleRejectReturn}
        onAddNote={handleAddReviewNote}
        submitting={submitting}
      />
    </Container>
  )
}
