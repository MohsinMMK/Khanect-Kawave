import type { DocumentView } from "@/lib/types"

export function invoiceCustomerName(
  document: DocumentView,
  partyName?: string
) {
  return (
    partyName ||
    (document.party_id ? "Customer name unavailable" : "Walk-in customer")
  )
}

export function invoiceTaxNote(document: DocumentView) {
  return document.tax_applied
    ? "Not a tax invoice."
    : "No tax applied; not a tax invoice."
}
