import type { DocumentView } from "@/lib/types"
import type { RenderService } from "@/lib/render-document"

export function invoiceCustomerLabel(document: DocumentView) {
  return document.render_document?.customer?.entity_type === "company"
    ? "Customer company"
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
        ? "Original customer name unavailable"
        : "Walk-in customer")
    )
  return (
    partyName ||
    (document.party_id ? "Customer name unavailable" : "Walk-in customer")
  )
}

export function invoiceTaxNote(document: DocumentView) {
  if (document.render_document?.tax_status === "legacy_unknown")
    return "Older invoice with no tax setting kept; not a tax invoice."
  return (document.render_document?.tax_applied ?? document.tax_applied)
    ? "Not a tax invoice."
    : "No tax applied; not a tax invoice."
}

export function invoiceIssuerName(document: DocumentView, shopName?: string) {
  return document.render_document
    ? document.render_document.issuer.name || "Original shop name unavailable"
    : shopName || "Shop name unavailable"
}

export function invoiceIdentityNote(document: DocumentView) {
  return document.render_document?.identity_provenance === "recorded_at_issue"
    ? "Shop and customer details as they were when saved."
    : "Details were not kept when this was saved. Names shown are as they are now."
}

export function invoiceRecordedAccount(document: DocumentView) {
  return (
    document.render_document?.original_on_account ??
    document.original_on_account
  )
}

const SERVED_LABELS: Record<RenderService["order_type"], string> = {
  dine_in: "Dine in",
  takeaway: "Takeaway",
  delivery: "Delivery",
}

/** "Dine in · Table 4 · 2 guests": how a frozen café order was served. */
export function orderServiceText(service: RenderService): string {
  return [
    SERVED_LABELS[service.order_type] ?? service.order_type,
    service.table_label ? `Table ${service.table_label}` : null,
    service.guests
      ? `${service.guests} ${service.guests === 1 ? "guest" : "guests"}`
      : null,
  ]
    .filter(Boolean)
    .join(" · ")
}
