/**
 * Server-saved invoice drafts (`/api/invoice-drafts`). Drafts are
 * non-posting working state for the invoice editor and carry no authority:
 * posting sends a full sale that the server revalidates, then consumes the
 * draft in the same transaction.
 */
import { apiRequest, ApiRequestError } from "@/lib/http"

export type InvoiceDraftLineKind = "device" | "accessory" | "service"

/** One saved line; every field except `kind` may be missing while incomplete. */
export type InvoiceDraftLineContent = {
  client_line_id?: string | null
  kind: InvoiceDraftLineKind
  device_id?: string | null
  variant_id?: string | null
  service_id?: string | null
  quantity?: string | null
  unit_price?: string | null
  pack_version_id?: string | null
  /** Staff line discount (0081): money or percent, never both; may be "0.00" while editing. */
  discount_amount?: string | null
  discount_percent?: string | null
}

/**
 * Saved editor content. The server rejects unknown fields; period,
 * settlements, transaction dates, promotion tokens and credit override
 * reasons are never stored here.
 */
export type InvoiceDraftContent = {
  party_id?: string | null
  /** Internal note, never shown to the customer (≤500). */
  memo?: string | null
  discount_amount?: string | null
  manual_discount_reason?: string | null
  warranty_policy_id?: string | null
  /** Customer PO or reference (≤200, single line). */
  customer_reference?: string | null
  /** Customer-visible notes (≤2000). */
  customer_notes?: string | null
  lines?: InvoiceDraftLineContent[]
  /** Staff payment-terms override (0081), 0–3650; exclusive with `due_on`. */
  payment_terms_days?: number | null
  /** Staff due-date override `YYYY-MM-DD`; checked against the invoice date at posting. */
  due_on?: string | null
}

export type InvoiceDraftStatus = "open" | "consumed" | "discarded"

export type InvoiceDraftView = {
  id: string
  status: InvoiceDraftStatus
  version: number
  party_id: string | null
  /** Current party label, not a frozen snapshot. */
  party_name: string | null
  content: InvoiceDraftContent
  line_count: number
  /** Sum of complete lines before discount; null while any line is incomplete. */
  estimated_gross: string | null
  created_by_user_id: string
  created_by_name: string | null
  updated_by_user_id: string | null
  created_at: string
  updated_at: string
  consumed_document_id: string | null
  consumed_document_number: string | null
  consumed_at: string | null
  discarded_at: string | null
}

export type InvoiceDraftSummary = {
  id: string
  status: InvoiceDraftStatus
  version: number
  party_id: string | null
  party_name: string | null
  customer_reference: string | null
  line_count: number
  estimated_gross: string | null
  created_by_user_id: string
  created_by_name: string | null
  created_at: string
  updated_at: string
}

export type InvoiceDraftPage = {
  items: InvoiceDraftSummary[]
  next_cursor: string | null
}

export type InvoiceDraftPageParams = {
  search?: string
  /** Narrows an owner/accountant list to their own drafts. */
  mine?: boolean
  cursor?: string | null
  limit?: number
}

/** Open drafts, newest save first. */
export function fetchInvoiceDraftPage(params: InvoiceDraftPageParams = {}) {
  const search = new URLSearchParams()
  if (params.mine) search.set("mine", "true")
  if (params.search?.trim()) search.set("search", params.search.trim())
  if (params.cursor) search.set("cursor", params.cursor)
  if (params.limit) search.set("limit", String(params.limit))
  const query = search.toString()
  return apiRequest<InvoiceDraftPage>(
    "GET",
    `/api/invoice-drafts/page${query ? `?${query}` : ""}`
  )
}

/** Creates a draft; the same key and content replays the same draft. */
export function createInvoiceDraft(body: {
  idempotency_key: string
  content: InvoiceDraftContent
}) {
  return apiRequest<InvoiceDraftView>("POST", "/api/invoice-drafts", { body })
}

export function fetchInvoiceDraft(id: string) {
  return apiRequest<InvoiceDraftView>(
    "GET",
    `/api/invoice-drafts/${encodeURIComponent(id)}`
  )
}

/** Saves new content on the expected version; the response is version + 1. */
export function updateInvoiceDraft(
  id: string,
  body: { expected_version: number; content: InvoiceDraftContent }
) {
  return apiRequest<InvoiceDraftView>(
    "PUT",
    `/api/invoice-drafts/${encodeURIComponent(id)}`,
    { body }
  )
}

/** Soft-discards an open draft (204). Repeating a discard also succeeds. */
export function discardInvoiceDraft(id: string, expectedVersion: number) {
  return apiRequest<void>(
    "DELETE",
    `/api/invoice-drafts/${encodeURIComponent(id)}?expected_version=${expectedVersion}`
  )
}

/** Another save changed the draft first (stale expected version). */
export function isInvoiceDraftChanged(error: unknown): boolean {
  return (
    error instanceof ApiRequestError &&
    error.status === 409 &&
    error.code === "invoice_draft_changed"
  )
}

/** The draft was already posted (consumed) or discarded. */
export function isInvoiceDraftClosed(error: unknown): boolean {
  return (
    error instanceof ApiRequestError &&
    error.status === 409 &&
    error.code === "invoice_draft_closed"
  )
}

/**
 * Draft-specific `POST /api/sales` rejections that prove nothing committed:
 * the idempotency lock replays a committed key before any draft check.
 */
export const INVOICE_DRAFT_POSTING_REJECTIONS = {
  400: ["unbalanced_journal", "invoice_draft_link_invalid"],
  409: ["invoice_draft_changed", "invoice_draft_closed"],
} as const
