import React from "react"
import { Heading, Text, Button, Badge } from "@medusajs/ui"
import { Eye, InformationCircle } from "@medusajs/icons"
import type { TFunction } from "i18next"
import type { VendorReturnRequest, ReturnStatus } from "./types"
import { formatSafeDate } from "./validation"

interface ReturnsTableSectionProps {
  t: TFunction
  filteredReturns: VendorReturnRequest[]
  loadingReturns: boolean
  contextError: string
  page: number
  setPage: React.Dispatch<React.SetStateAction<number>>
  hasMoreReturns: boolean
  returnsCount: number
  onOpenDetail: (item: VendorReturnRequest, e: React.MouseEvent<HTMLElement>) => void
}

function getStatusBadge(t: TFunction, status: ReturnStatus) {
  switch (status) {
    case "requested":
      return <Badge color="orange">{t("returns.status.requested")}</Badge>
    case "open":
      return <Badge color="blue">{t("returns.status.open")}</Badge>
    case "received":
      return <Badge color="purple">{t("returns.status.received")}</Badge>
    case "partially_received":
      return <Badge color="orange">{t("returns.status.partially_received")}</Badge>
    case "accepted":
      return <Badge color="green">{t("returns.status.accepted")}</Badge>
    case "canceled":
      return <Badge color="red">{t("returns.status.canceled")}</Badge>
    default:
      return <Badge color="grey">{status}</Badge>
  }
}

export function ReturnsTableSection({
  t,
  filteredReturns,
  loadingReturns,
  contextError,
  page,
  setPage,
  hasMoreReturns,
  returnsCount,
  onOpenDetail,
}: ReturnsTableSectionProps) {
  return (
    <div className="border border-ui-border-base rounded-xl overflow-hidden bg-ui-bg-base">
      <div className="px-6 py-4 border-b border-ui-border-base flex items-center justify-between">
        <Heading level="h2" className="text-base font-semibold text-ui-fg-base">
          {t("returns.table.title")} ({filteredReturns.length})
        </Heading>
        {loadingReturns && (
          <Text className="text-xs text-ui-fg-muted">{t("returns.table.loading")}</Text>
        )}
      </div>

      {filteredReturns.length === 0 ? (
        <div className="p-12 text-center space-y-3">
          <InformationCircle className="w-10 h-10 mx-auto text-ui-fg-muted opacity-60" />
          <Heading level="h3" className="text-base font-medium text-ui-fg-base">
            {t("returns.table.emptyHeading")}
          </Heading>
          <Text className="text-sm text-ui-fg-subtle max-w-md mx-auto">
            {contextError || t("returns.table.emptyDescription")}
          </Text>
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse" role="table">
            <thead>
              <tr className="border-b border-ui-border-base bg-ui-bg-subtle text-xs font-semibold text-ui-fg-muted uppercase tracking-wider">
                <th scope="col" className="px-6 py-3.5">{t("returns.table.orderId")}</th>
                <th scope="col" className="px-6 py-3.5">{t("returns.table.buyerOrg")}</th>
                <th scope="col" className="px-6 py-3.5">{t("returns.table.items")}</th>
                <th scope="col" className="px-6 py-3.5">{t("returns.table.date")}</th>
                <th scope="col" className="px-6 py-3.5">{t("returns.table.status")}</th>
                <th scope="col" className="px-6 py-3.5 text-right">{t("returns.table.actions")}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-ui-border-base text-sm">
              {filteredReturns.map((item) => (
                <tr
                  key={item.id}
                  className="hover:bg-ui-bg-subtle/60 transition-colors focus-within:bg-ui-bg-subtle"
                >
                  <td className="px-6 py-4 whitespace-nowrap">
                    <span className="font-semibold text-ui-fg-base">
                      #{item.order_display_id}
                    </span>
                    <div className="text-xs text-ui-fg-muted font-mono">{item.id}</div>
                  </td>
                  <td className="px-6 py-4">
                    <div className="font-medium text-ui-fg-base">
                      {item.buyer_organization_name}
                    </div>
                    <div className="text-xs text-ui-fg-muted">{item.buyer_organization_id}</div>
                  </td>
                  <td className="px-6 py-4">
                    {item.items.length > 0 ? (
                      <>
                        <div className="font-medium text-ui-fg-base">
                          {item.items[0]?.title}
                          {item.items.length > 1 && (
                            <span className="text-xs text-violet-600 font-semibold ml-1.5">
                              +{item.items.length - 1} {t("returns.table.moreItems")}
                            </span>
                          )}
                        </div>
                        <div className="text-xs text-ui-fg-subtle">
                          SKU: {item.items[0]?.sku}
                        </div>
                      </>
                    ) : (
                      <div className="text-xs text-ui-fg-muted italic">
                        {t("returns.table.itemsPendingBackend")}
                      </div>
                    )}
                  </td>
                  <td className="px-6 py-4 whitespace-nowrap text-ui-fg-subtle text-xs">
                    {formatSafeDate(item.created_at)}
                  </td>
                  <td className="px-6 py-4 whitespace-nowrap">
                    {getStatusBadge(t, item.status)}
                  </td>
                  <td className="px-6 py-4 whitespace-nowrap text-right">
                    <Button
                      type="button"
                      variant="secondary"
                      onClick={(e) => onOpenDetail(item, e)}
                      aria-label={t("returns.actions.viewDetailAria", {
                        id: item.order_display_id,
                      })}
                      className="min-h-[44px] min-w-[44px] px-3 text-xs font-semibold inline-flex items-center gap-1.5 focus-visible:ring-2 focus-visible:ring-violet-600"
                    >
                      <Eye className="w-4 h-4" />
                      <span>{t("returns.actions.viewDetail")}</span>
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Pagination Window Controls */}
      <div className="px-6 py-3 border-t border-ui-border-base bg-ui-bg-subtle flex flex-wrap items-center justify-between gap-3 text-xs">
        <Text className="text-ui-fg-muted font-medium">
          {t("returns.pagination.pageInfo", { current: page + 1, total: 5 })}
        </Text>
        <div className="flex items-center gap-2">
          <Button
            type="button"
            variant="secondary"
            size="small"
            onClick={() => setPage((p) => Math.max(0, p - 1))}
            disabled={page === 0 || loadingReturns}
            className="min-h-[36px] px-3 text-xs"
          >
            {t("returns.pagination.prev")}
          </Button>
          <Button
            type="button"
            variant="secondary"
            size="small"
            onClick={() => setPage((p) => Math.min(4, p + 1))}
            disabled={page >= 4 || loadingReturns || (!hasMoreReturns && returnsCount < 20)}
            className="min-h-[36px] px-3 text-xs"
          >
            {t("returns.pagination.next")}
          </Button>
        </div>
      </div>
    </div>
  )
}
