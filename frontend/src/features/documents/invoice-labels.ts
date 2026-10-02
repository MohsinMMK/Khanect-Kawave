import type { DocumentView } from "@/lib/types"

export function invoiceCustomerLabel(document: DocumentView) {
  return document.render_document?.customer?.entity_type === "company"
    ? "Billed company"
    : "Customer"
}

export function invoiceCustomerName(
  document: DocumentView,
  partyName?: string
) {
  if (document.render_document)
    return (
      document.render_document.customer?.name ||
      (document.render_document.party_id
        ? "Original customer identity unavailable"
        : "Walk-in customer")
    )
  return (
    partyName ||
    (document.party_id ? "Customer name unavailable" : "Walk-in customer")
  )
}

export function invoiceTaxNote(document: DocumentView) {
  if (document.render_document?.tax_status === "legacy_unknown")
    return "Historical tax setting unavailable; not a tax invoice."
  return (document.render_document?.tax_applied ?? document.tax_applied)
    ? "Not a tax invoice."
    : "No tax applied; not a tax invoice."
}

export function invoiceIssuerName(document: DocumentView, shopName?: string) {
  return document.render_document
    ? document.render_document.issuer.name ||
        "Original business identity unavailable"
    : shopName || "Shop name unavailable"
}

export function invoiceIdentityNote(document: DocumentView) {
  return document.render_document?.identity_provenance === "recorded_at_issue"
    ? "Identity recorded at issue."
    : "Original identity was not recorded. Any profile name shown is current."
}

export function invoiceRecordedAccount(document: DocumentView) {
  return (
    document.render_document?.original_on_account ??
    document.original_on_account
  )
}
