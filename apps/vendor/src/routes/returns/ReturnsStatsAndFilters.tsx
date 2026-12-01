import React from "react"
import { Heading, Text, Input, Button, Label } from "@medusajs/ui"
import { ArrowUturnLeft, MagnifyingGlass, Funnel } from "@medusajs/icons"
import type { TFunction } from "i18next"
import type { ReturnFilters, OrgInfo, StoreInfo } from "./types"

interface ReturnsHeaderProps {
  t: TFunction
  organizations: OrgInfo[]
  selectedOrgId: string
  activeOrg: OrgInfo | null
  stores: StoreInfo[]
  selectedStoreId: string
  activeStore: StoreInfo | null
  loadingContext: boolean
  onOrgChange: (orgId: string) => void
  onStoreChange: (storeId: string) => void
}

export function ReturnsHeader({
  t,
  organizations,
  selectedOrgId,
  activeOrg,
  stores,
  selectedStoreId,
  activeStore,
  loadingContext,
  onOrgChange,
  onStoreChange,
}: ReturnsHeaderProps) {
  return (
    <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-ui-border-base pb-6">
      <div>
        <div className="flex items-center gap-3">
          <div className="p-2.5 rounded-lg bg-violet-50 dark:bg-violet-950/40 text-violet-600 dark:text-violet-400 border border-violet-200 dark:border-violet-800">
            <ArrowUturnLeft className="w-6 h-6" />
          </div>
          <div>
            <Heading level="h1" className="text-2xl font-bold text-ui-fg-base">
              {t("returns.pageTitle")}
            </Heading>
            <Text className="text-sm text-ui-fg-subtle mt-0.5">
              {t("returns.pageDescription")}
            </Text>
          </div>
        </div>
      </div>

      {/* Multi-Org & Multi-Store Selector */}
      <div className="flex flex-wrap items-center gap-3">
        {organizations.length > 0 && (
          <div className="flex flex-col gap-1">
            <Label htmlFor="select-organization" className="text-xs font-semibold text-ui-fg-muted uppercase">
              {t("returns.context.orgSelectLabel")}
            </Label>
            {organizations.length > 1 ? (
              <select
                id="select-organization"
                value={selectedOrgId}
                onChange={(e) => onOrgChange(e.target.value)}
                disabled={loadingContext}
                className="min-h-[40px] px-3 py-1.5 text-xs rounded-lg border border-ui-border-base bg-ui-bg-base text-ui-fg-base focus-visible:ring-2 focus-visible:ring-violet-600 focus-visible:outline-none"
              >
                {organizations.map((org) => (
                  <option key={org.id} value={org.id}>
                    {org.name}
                  </option>
                ))}
              </select>
            ) : (
              <div className="flex items-center gap-2 p-2 rounded-lg bg-ui-bg-subtle border border-ui-border-base text-xs">
                <span className="font-medium text-ui-fg-base">{activeOrg?.name}</span>
              </div>
            )}
          </div>
        )}

        {stores.length > 0 && (
          <div className="flex flex-col gap-1">
            <Label htmlFor="select-store" className="text-xs font-semibold text-ui-fg-muted uppercase">
              {t("returns.context.storeSelectLabel")}
            </Label>
            {stores.length > 1 ? (
              <select
                id="select-store"
                value={selectedStoreId}
                onChange={(e) => onStoreChange(e.target.value)}
                disabled={loadingContext}
                className="min-h-[40px] px-3 py-1.5 text-xs rounded-lg border border-ui-border-base bg-ui-bg-base text-ui-fg-base focus-visible:ring-2 focus-visible:ring-violet-600 focus-visible:outline-none"
              >
                {stores.map((st) => (
                  <option key={st.id} value={st.id}>
                    {st.name}
                  </option>
                ))}
              </select>
            ) : (
              <div className="flex items-center gap-2 p-2 rounded-lg bg-ui-bg-subtle border border-ui-border-base text-xs">
                <span className="font-medium text-ui-fg-base">{activeStore?.name}</span>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  )
}

export interface ReturnsStats {
  total: number
  requested: number
  open: number
  received: number
  partially_received: number
  accepted: number
  canceled: number
}

interface ReturnsStatsAndFiltersProps {
  t: TFunction
  stats: ReturnsStats
  filters: ReturnFilters
  setFilters: React.Dispatch<React.SetStateAction<ReturnFilters>>
}

const STAT_CARDS: Array<{
  key: keyof ReturnsStats
  status: ReturnFilters["status"]
  labelKey: string
  activeClass: string
  textClass: string
}> = [
  {
    key: "total",
    status: "all",
    labelKey: "returns.stats.total",
    activeClass: "border-violet-600 bg-violet-50/50 dark:bg-violet-950/20 shadow-sm focus-visible:ring-violet-600",
    textClass: "text-ui-fg-muted",
  },
  {
    key: "requested",
    status: "requested",
    labelKey: "returns.status.requested",
    activeClass: "border-amber-600 bg-amber-50/50 dark:bg-amber-950/20 shadow-sm focus-visible:ring-amber-600",
    textClass: "text-amber-700 dark:text-amber-400",
  },
  {
    key: "open",
    status: "open",
    labelKey: "returns.status.open",
    activeClass: "border-blue-600 bg-blue-50/50 dark:bg-blue-950/20 shadow-sm focus-visible:ring-blue-600",
    textClass: "text-blue-700 dark:text-blue-400",
  },
  {
    key: "received",
    status: "received",
    labelKey: "returns.status.received",
    activeClass: "border-purple-600 bg-purple-50/50 dark:bg-purple-950/20 shadow-sm focus-visible:ring-purple-600",
    textClass: "text-purple-700 dark:text-purple-400",
  },
  {
    key: "partially_received",
    status: "partially_received",
    labelKey: "returns.status.partially_received",
    activeClass: "border-orange-600 bg-orange-50/50 dark:bg-orange-950/20 shadow-sm focus-visible:ring-orange-600",
    textClass: "text-orange-700 dark:text-orange-400",
  },
  {
    key: "accepted",
    status: "accepted",
    labelKey: "returns.status.accepted",
    activeClass: "border-green-600 bg-green-50/50 dark:bg-green-950/20 shadow-sm focus-visible:ring-green-600",
    textClass: "text-green-700 dark:text-green-400",
  },
  {
    key: "canceled",
    status: "canceled",
    labelKey: "returns.status.canceled",
    activeClass: "border-red-600 bg-red-50/50 dark:bg-red-950/20 shadow-sm focus-visible:ring-red-600",
    textClass: "text-red-700 dark:text-red-400",
  },
]

export function ReturnsStatsAndFilters({
  t,
  stats,
  filters,
  setFilters,
}: ReturnsStatsAndFiltersProps) {
  return (
    <>
      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-3">
        {STAT_CARDS.map((card) => (
          <button
            key={card.key}
            type="button"
            onClick={() => setFilters((prev) => ({ ...prev, status: card.status }))}
            className={`p-4 rounded-xl border text-left transition-all min-h-[44px] focus-visible:ring-2 focus-visible:outline-none ${
              filters.status === card.status
                ? card.activeClass
                : "border-ui-border-base bg-ui-bg-base hover:bg-ui-bg-subtle"
            }`}
          >
            <Text className={`text-xs font-semibold uppercase ${card.textClass}`}>
              {t(card.labelKey)}
            </Text>
            <Text className={`text-2xl font-bold mt-1 ${card.key === "total" ? "text-ui-fg-base" : card.textClass}`}>
              {stats[card.key]}
            </Text>
          </button>
        ))}
      </div>

      {/* Filter and Search Bar */}
      <div className="p-4 rounded-xl border border-ui-border-base bg-ui-bg-subtle space-y-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Funnel className="w-4 h-4 text-ui-fg-muted" />
            <Text className="text-sm font-semibold text-ui-fg-base">
              {t("returns.filters.title")}
            </Text>
          </div>
          {(filters.status !== "all" || filters.searchOrder || filters.startDate || filters.endDate) && (
            <Button
              type="button"
              variant="transparent"
              onClick={() =>
                setFilters({
                  status: "all",
                  searchOrder: "",
                  startDate: "",
                  endDate: "",
                })
              }
              className="text-xs text-violet-600 hover:text-violet-700 font-medium min-h-[44px] px-2"
            >
              {t("returns.filters.reset")}
            </Button>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="space-y-1">
            <Label htmlFor="search-order-input" className="text-xs font-medium text-ui-fg-subtle">
              {t("returns.filters.searchLabel")}
            </Label>
            <div className="relative">
              <MagnifyingGlass className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-ui-fg-muted" />
              <Input
                id="search-order-input"
                type="text"
                value={filters.searchOrder}
                onChange={(e) =>
                  setFilters((prev) => ({ ...prev, searchOrder: e.target.value }))
                }
                placeholder={t("returns.filters.searchPlaceholder")}
                className="pl-9 min-h-[44px] text-sm"
              />
            </div>
          </div>

          <div className="space-y-1">
            <Label htmlFor="status-filter-select" className="text-xs font-medium text-ui-fg-subtle">
              {t("returns.filters.statusLabel")}
            </Label>
            <select
              id="status-filter-select"
              value={filters.status}
              onChange={(e) =>
                setFilters((prev) => ({
                  ...prev,
                  status: e.target.value as ReturnFilters["status"],
                }))
              }
              className="w-full min-h-[44px] px-3 text-sm rounded-lg border border-ui-border-base bg-ui-bg-base text-ui-fg-base focus-visible:ring-2 focus-visible:ring-violet-600 focus-visible:outline-none"
            >
              <option value="all">{t("returns.status.all")}</option>
              <option value="requested">{t("returns.status.requested")}</option>
              <option value="open">{t("returns.status.open")}</option>
              <option value="received">{t("returns.status.received")}</option>
              <option value="partially_received">{t("returns.status.partially_received")}</option>
              <option value="accepted">{t("returns.status.accepted")}</option>
              <option value="canceled">{t("returns.status.canceled")}</option>
            </select>
          </div>

          <div className="space-y-1">
            <Label htmlFor="start-date-input" className="text-xs font-medium text-ui-fg-subtle">
              {t("returns.filters.startDateLabel")}
            </Label>
            <Input
              id="start-date-input"
              type="date"
              value={filters.startDate}
              onChange={(e) =>
                setFilters((prev) => ({ ...prev, startDate: e.target.value }))
              }
              className="min-h-[44px] text-sm"
            />
          </div>

          <div className="space-y-1">
            <Label htmlFor="end-date-input" className="text-xs font-medium text-ui-fg-subtle">
              {t("returns.filters.endDateLabel")}
            </Label>
            <Input
              id="end-date-input"
              type="date"
              value={filters.endDate}
              onChange={(e) =>
                setFilters((prev) => ({ ...prev, endDate: e.target.value }))
              }
              className="min-h-[44px] text-sm"
            />
          </div>
        </div>
      </div>
    </>
  )
}
