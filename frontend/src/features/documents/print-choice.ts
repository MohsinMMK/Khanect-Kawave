import { readBrowserDocumentPrintPreference } from "@/lib/document-print-preferences"
import type { DocumentTemplate } from "@/lib/render-document"
import type { CustomerInvoiceProps, InvoicePaper } from "./customer-invoice"

/**
 * Initial template and paper: the staff member's saved browser preference for
 * this business, then the shop defaults, then detailed for customer invoices
 * and simple for walk-in receipts.
 */
export function initialPrintChoice(props: CustomerInvoiceProps): {
  template: DocumentTemplate
  paper: InvoicePaper
} {
  const preference = readBrowserDocumentPrintPreference(
    props.preferenceScope ?? ""
  )
  return {
    template:
      props.template ??
      preference?.template ??
      props.defaults?.template ??
      (props.document.party_id ? "detailed" : "simple"),
    paper: preference?.paper ?? props.defaults?.paper ?? "a4",
  }
}
