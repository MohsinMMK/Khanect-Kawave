import { apiRequest } from "./http"
export type CreditNote = {
  id: string
  original_sale_id: string
  party_id: string
  period_id: string
  disposition: "reduce_receivable" | "customer_credit"
  reason: string
  amount: string
  status: "draft" | "issued" | "cancelled"
  version: number
  issued_document_id: string | null
  lines: {
    original_line_no: number
    amount: string
    original_net_amount: string
    original_snapshot: unknown
  }[]
  stock_effect: string
  refund_status: string
}
export type CreditDraft = {
  idempotency_key: string
  period_id: string
  original_sale_id: string
  disposition: CreditNote["disposition"]
  reason: string
  lines: { original_line_no: number; amount: string }[]
}
export const listCreditNotes = (sale: string, signal?: AbortSignal) =>
  apiRequest<{ rows: CreditNote[]; next_before_id: string | null }>(
    "GET",
    `/api/sales/${encodeURIComponent(sale)}/credit-notes?limit=100`,
    { signal }
  )
export const createCreditDraft = (body: CreditDraft) =>
  apiRequest<CreditNote>("POST", "/api/credit-notes", { body })
export const transitionCreditNote = (
  id: string,
  action: "issue" | "cancel",
  body: { idempotency_key: string; expected_version: number }
) =>
  apiRequest<CreditNote>(
    "POST",
    `/api/credit-notes/${encodeURIComponent(id)}/${action}`,
    { body }
  )
