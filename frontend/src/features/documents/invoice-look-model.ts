import { frozenDocumentTitle } from "@/features/sales-documents/document-look"
import { customerContactFacts } from "@/features/sales-documents/customer-contact"
import type { PaperPresentation } from "@/features/sales-documents/document-branding"
import {
  invoiceHeadline,
  termsText,
  type LookPaperModel,
  type LookPaperParty,
  type LookPaperTotal,
} from "@/features/sales-documents/look-paper-model"
import { invoiceTotals } from "@/features/sales/invoice-totals"
import { isCancelledDocument } from "@/lib/document-status"
import { plainPercent } from "@/lib/money"
import type { DocumentIdentity } from "@/lib/render-document"
import { formatBusinessDate, formatShopDay } from "@/lib/shop-time"
import { staffLabel } from "@/lib/staff-labels"
import type { DocumentView } from "@/lib/types"
import {
  invoiceCustomerName,
  invoiceIssuerName,
  invoiceTaxNote,
  orderServiceText,
} from "./invoice-labels"
import { invoicePaperRows } from "./invoice-lines"

function partyOf(
  label: string,
  name: string,
  identity: DocumentIdentity | null | undefined
): LookPaperParty {
  return {
    label,
    name,
    lines: customerContactFacts(identity).map((fact) => ({
      key: fact.key,
      text:
        fact.key === "legal_name" || fact.key === "contact"
          ? `${fact.label}: ${fact.value}`
          : fact.value,
      ltr: fact.ltr,
    })),
  }
}

/** The invoice's date (frozen business date, else the posting day). */
function issuedLabel(document: DocumentView): string {
  const date =
    document.render_document?.transaction_date ?? document.transaction_date
  return date
    ? formatBusinessDate(date)
    : formatShopDay(document.render_document?.issued_at ?? document.posted_at)
}

/**
 * The v2 paper's facts for a posted sale: frozen issuer, customer, terms,
 * amounts and presentation only. Like the PDF's template v2, it never
 * prints Paid or a balance: payments show on the invoice page, not paper.
 */
export function invoiceLookModel({
  document,
  partyName,
  shopName,
  presentation,
}: {
  document: DocumentView
  partyName?: string
  shopName?: string
  presentation: PaperPresentation | null
}): LookPaperModel {
  const snapshot = document.render_document
  const number = snapshot?.document_number ?? document.doc_number
  const totals = invoiceTotals(document)
  const dueOn = snapshot?.terms.due_on ?? null
  const termsDays = snapshot?.terms.payment_terms_days ?? null
  const dueLabel = dueOn ? formatBusinessDate(dueOn) : null
  const issuer = invoiceIssuerName(document, shopName)
  const rows: LookPaperTotal[] = [
    { key: "subtotal", label: "Subtotal", value: totals.subtotal },
    {
      key: "discount",
      label: "Discount",
      value: totals.discount,
      discount: true,
    },
    ...(totals.service_charge
      ? [
          {
            key: "service",
            label: totals.service_charge_percent
              ? `Service charge ${plainPercent(totals.service_charge_percent)}%`
              : "Service charge",
            value: totals.service_charge,
          },
        ]
      : []),
    ...(totals.tip ? [{ key: "tip", label: "Tip", value: totals.tip }] : []),
    { key: "total", label: "Total", value: totals.total, strong: true },
  ]
  const meta: LookPaperModel["meta"] = [
    { key: "number", label: "Invoice no.", value: number },
    { key: "issued", label: "Issued", value: issuedLabel(document) },
    ...(dueLabel
      ? [
          {
            key: "due",
            label: "Due",
            value:
              termsDays !== null ? `${termsDays} days · ${dueLabel}` : dueLabel,
          },
        ]
      : []),
    ...(snapshot?.service
      ? [
          {
            key: "order",
            label: `Order ${snapshot.service.order_number}`,
            value: orderServiceText(snapshot.service),
          },
        ]
      : []),
  ]
  // Customer references and notes: always printed, as the PDF's References.
  const references = [
    snapshot?.accepted_offer?.customer_reference
      ? {
          key: "order-number",
          label: "Your order no.",
          text: snapshot.accepted_offer.customer_reference,
        }
      : null,
    snapshot?.presentation?.customer_reference
      ? {
          key: "reference",
          label: "Your reference",
          text: snapshot.presentation.customer_reference,
        }
      : null,
    snapshot?.presentation?.customer_notes
      ? {
          key: "notes",
          label: "Notes",
          text: snapshot.presentation.customer_notes,
        }
      : null,
  ].filter((item) => item !== null)
  const cancelled = isCancelledDocument(document)
  return {
    heading: "Invoice",
    subtitle: frozenDocumentTitle(document),
    label: "Customer invoice",
    shopName: issuer,
    logoSrc: presentation?.logoSrc,
    meta,
    from: partyOf("From", issuer, snapshot?.issuer),
    billTo: partyOf(
      "Bill to",
      invoiceCustomerName(document, partyName),
      snapshot?.customer
    ),
    // The total and, when set, its due date; never a live balance.
    headline: invoiceHeadline(totals.total, dueLabel),
    status: cancelled
      ? "Cancelled"
      : document.status !== "posted"
        ? staffLabel(document.status)
        : null,
    reference: `Invoice ${number}`,
    rows: invoicePaperRows(document),
    emptyText: "No item lines recorded.",
    totals: rows,
    references,
    // Payment days print in Terms only when the Due row does not hold them.
    terms: termsText(
      snapshot?.accepted_offer?.offered_terms,
      dueLabel ? null : termsDays
    ),
    paymentDetails: presentation?.paymentDetails,
    returnPolicy: presentation?.returnPolicy,
    notes: [invoiceTaxNote(document)],
    footerText: presentation?.footerText,
    signature: null,
  }
}
