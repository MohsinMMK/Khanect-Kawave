import { apiRequest } from "./http"
export type DocumentBalance = {
  entry_id: string
  entry_kind: string
  original_amount: string
  open_amount: string
  allocated_amount: string
  allocations: {
    allocation_id: string
    amount: string
    direction: "source" | "target"
    document_id: string | null
    counterpart_document_id: string
    counterpart_entry_kind: string
  }[]
}
export type DocumentBalances = {
  business_id: string
  document_id: string
  balances: DocumentBalance[]
  allocation_detail_availability: "available" | "partial_for_role"
}
export const fetchDocumentBalances = (id: string, signal?: AbortSignal) =>
  apiRequest<DocumentBalances>(
    "GET",
    `/api/documents/${encodeURIComponent(id)}/balances`,
    { signal }
  )
