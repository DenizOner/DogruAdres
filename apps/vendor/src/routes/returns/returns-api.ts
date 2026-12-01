import type { TFunction } from "i18next"
import type { VendorReturnRequest } from "./types"

export async function postReturnRequestAction(params: {
  csrfToken: string
  organizationId: string
  sellerId: string
  body: Record<string, unknown>
  t: TFunction
  fallbackErrorKey: string
}): Promise<{ ok: true } | { ok: false; error: string }> {
  const { csrfToken, organizationId, sellerId, body, t, fallbackErrorKey } = params
  try {
    if (!csrfToken || !organizationId || !sellerId) {
      return { ok: false, error: t("returns.feedback.actionPendingBackend") }
    }

    const res = await fetch("/organization/return-requests", {
      method: "POST",
      credentials: "include",
      headers: {
        "Content-Type": "application/json",
        "x-csrf-token": csrfToken,
      },
      body: JSON.stringify({
        ...body,
        organization_id: organizationId,
        seller_id: sellerId,
      }),
    }).catch(() => null)

    if (!res || !res.ok) {
      return { ok: false, error: t("returns.feedback.actionPendingBackend") }
    }

    return { ok: true }
  } catch {
    return { ok: false, error: t(fallbackErrorKey) }
  }
}

export function appendReturnNote(
  list: VendorReturnRequest[],
  returnId: string,
  author: string,
  note: string,
  nextStatus?: VendorReturnRequest["status"],
  decisionReason?: string
): VendorReturnRequest[] {
  const now = new Date().toISOString()
  const newNote = {
    id: `note_${Date.now()}`,
    author,
    created_at: now,
    note,
  }
  return list.map((r) =>
    r.id === returnId
      ? {
          ...r,
          ...(nextStatus ? { status: nextStatus } : {}),
          ...(decisionReason !== undefined ? { seller_decision_reason: decisionReason } : {}),
          updated_at: now,
          review_notes: [...r.review_notes, newNote],
        }
      : r
  )
}
