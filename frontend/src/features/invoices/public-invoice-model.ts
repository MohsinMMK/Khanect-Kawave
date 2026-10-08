/**
 * Pure helpers for the public invoice link page. The page shows the frozen
 * issued snapshot through the staff `CustomerInvoice` paper, so the public
 * payload is adapted to the `DocumentView` shape that paper reads.
 */
import { moneyPositive, subMoney } from "@/lib/money"
import type { DocumentView, PublicInvoice, SettlementView } from "@/lib/types"

/**
 * Settlement detail is deliberately not public, so the paper's payment
 * summary gets one row for what was settled at sale (invoice total minus the
 * recorded on-account amount), derived from frozen facts only. A fully
 * on-account invoice gets no row; the paper then lists only the on-account
 * amount.
 */
function settledAtSale(invoice: PublicInvoice): SettlementView[] {
  const snapshot = invoice.render_document
  let amount: string
  try {
    amount = subMoney(snapshot.amounts.total, snapshot.original_on_account)
  } catch {
    return []
  }
  if (!moneyPositive(amount)) return []
  return [
    {
      id: "settled-at-sale",
      // Rendered by the paper as "Amount received".
      method: "Amount",
      amount,
      terminal_reference: null,
      cash_session_id: null,
    },
  ]
}

/**
 * The frozen snapshot as a read-only posted `DocumentView` for the paper.
 * The frozen logo is dropped: it is served only to staff (there is no public
 * invoice logo route yet), so an anonymous page would show a broken image.
 * Payment details, return policy and footer stay.
 */
export function publicInvoiceDocument(invoice: PublicInvoice): DocumentView {
  const frozen = invoice.render_document
  const presentation = frozen.issuer_presentation
  const snapshot = presentation?.logo
    ? {
        ...frozen,
        issuer_presentation: { ...presentation, logo: undefined },
      }
    : frozen
  return {
    render_document: snapshot,
    render_document_sha256: invoice.render_document_sha256,
    id: invoice.invoice_id,
    doc_type: "sale",
    // Reversed invoices answer 404 on this link, so a shown invoice is posted.
    status: "posted",
    doc_number: invoice.document_number,
    period_id: null,
    party_id: snapshot.party_id,
    originating_document_id: snapshot.references.originating_document_id,
    linked_document_id: snapshot.references.linked_document_id,
    currency: invoice.currency,
    memo: "",
    offset_amount: null,
    posted_at: snapshot.issued_at,
    journal_id: null,
    tax_status: snapshot.tax_status,
    tax_applied: snapshot.tax_applied,
    lines: [],
    journal_lines: [],
    settlements: settledAtSale(invoice),
    original_on_account: snapshot.original_on_account,
  }
}

/** Browser print paper: a customer has no receipt printer, so 80 mm prints on A4. */
export function publicPrintPaper(invoice: PublicInvoice): "a4" | "a5" {
  return invoice.pdf.paper === "a5" ? "a5" : "a4"
}

/** Safe download name: the document number (`KW-SI-000123.pdf`). */
export function publicInvoiceFilename(invoice: PublicInvoice): string {
  return invoice.document_number || "invoice"
}
