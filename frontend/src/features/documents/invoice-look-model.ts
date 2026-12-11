import { frozenDocumentTitle } from "@/features/sales-documents/document-look"
import { customerContactFacts } from "@/features/sales-documents/customer-contact"
import type { PaperPresentation } from "@/features/sales-documents/document-branding"
import {
  invoiceHeadline,
  type LookPaperModel,
  type LookPaperParty,
  type LookPaperTotal,
} from "@/features/sales-documents/look-paper-model"
import { invoiceTotals } from "@/features/sales/invoice-totals"
import { isCancelledDocument } from "@/lib/document-status"
import { formatMoney, moneyEqual, plainPercent, sumMoney } from "@/lib/money"
import type { DocumentIdentity } from "@/lib/render-document"
import { formatBusinessDate, formatShopDay } from "@/lib/shop-time"
import { staffLabel } from "@/lib/staff-labels"
import type { DocumentView } from "@/lib/types"
import {
  invoiceCustomerName,
  invoiceIssuerName,
  invoiceRecordedAccount,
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
 * amounts and presentation only. Paid and Balance due are the amounts
 * recorded at sale, as on the original paper and the PDF; later payments
 * show on the invoice page, not on paper.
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
  const paid = sumMoney(
    document.settlements
      .filter((item) => item.method !== "on_account")
      .map((item) => item.amount)
  )
  const onAccount = invoiceRecordedAccount(document)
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
    { key: "paid", label: "Paid", value: paid },
    { key: "balance", label: "Balance due", value: onAccount },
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
    ...(snapshot?.accepted_offer?.customer_reference
      ? [
          {
            key: "order-number",
            label: "Your order no.",
            value: snapshot.accepted_offer.customer_reference,
          },
        ]
      : []),
    ...(snapshot?.presentation?.customer_reference
      ? [
          {
            key: "reference",
            label: "Your reference",
            value: snapshot.presentation.customer_reference,
          },
        ]
      : []),
  ]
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
    // Paid in full at the sale: the total, marked paid; otherwise what was
    // left on account and when it falls due.
    headline: moneyEqual(onAccount, "0.00")
      ? `${formatMoney(totals.total)}, paid`
      : invoiceHeadline(onAccount, dueLabel),
    status: cancelled
      ? "Cancelled"
      : document.status !== "posted"
        ? staffLabel(document.status)
        : null,
    reference: `Invoice ${number}`,
    rows: invoicePaperRows(document),
    emptyText: "No item lines recorded.",
    totals: rows,
    terms: snapshot?.accepted_offer?.offered_terms ?? null,
    extraSections: snapshot?.presentation?.customer_notes
      ? [
          {
            key: "notes",
            label: "Notes",
            text: snapshot.presentation.customer_notes,
          },
        ]
      : [],
    paymentDetails: presentation?.paymentDetails,
    returnPolicy: presentation?.returnPolicy,
    notes: [
      "Paid and balance are as recorded at sale.",
      invoiceTaxNote(document),
    ],
    footerText: presentation?.footerText,
    signature: null,
  }
}
