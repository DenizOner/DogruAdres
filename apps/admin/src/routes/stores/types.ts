export interface PendingStoreItem {
  application_id: string
  seller_id: string
  organization_id: string
  organization_name: string
  name: string
  on_hold: boolean
}

export interface SuspendedStoreItem {
  application_id: string
  seller_id: string
  organization_id: string
  organization_name: string
  name: string
  on_hold: boolean
  name_review_required: boolean
}

export interface StoresResponse {
  pending: PendingStoreItem[]
  suspended: SuspendedStoreItem[]
  reconciliation: PendingStoreItem[]
  release_pending: PendingStoreItem[]
  page: number
  has_more: boolean
}

export interface StoreRenameItem {
  request_id: string
  seller_id: string
  organization_id: string
  organization_name: string
  seller_status: "open" | "suspended"
  old_name: string
  old_handle: string
  proposed_name: string
  proposed_handle: string
  status: "pending_review" | "approving"
}

export interface StoreRenamesResponse {
  pending: StoreRenameItem[]
  page: number
  has_more: boolean
}

export interface ClosingAppealItem {
  seller_id: string
  organization_id: string
  organization_name: string
  store_name: string
  source_request_id: string
  stage: "first_appeal" | "second_review"
  request_reason: string
}

export interface ClosingCandidateItem {
  seller_id: string
  organization_id: string
  organization_name: string
  store_name: string
  store_status: string
}

export interface ClosingsResponse {
  candidates: ClosingCandidateItem[]
  page: number
  has_more: boolean
}

export type TabType = "applications" | "suspended" | "renames" | "closings"

export type ReasonModalState = {
  type: "reject_store" | "reject_rename" | "decide_appeal" | "start_closing"
  targetId: string
  sellerId: string
  orgId?: string
  sourceRequestId?: string
  appealDecision?: "accepted" | "rejected"
}
