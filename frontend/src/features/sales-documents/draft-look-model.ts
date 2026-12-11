import { displayQuantity, formatMoney } from "@/lib/money"
import { customerContactFacts, type CustomerContact } from "./customer-contact"
import type { PaperPresentation } from "./document-branding"
import {
  quoteHeadline,
  termsText,
  type LookPaperModel,
} from "./look-paper-model"
import type { PaperItemRow } from "./paper-parts"

export type DraftLookKind = "quotation" | "sales_order" | "held_cart"

const LOOK_HEADINGS: Record<DraftLookKind, string> = {
  quotation: "Quote",
  sales_order: "Sales order",
  held_cart: "Held sale",
}

export type DraftLookSource = {
  kind: DraftLookKind
  /** The number a saved draft already has; null before the first save. */
  number: string | null
  title: string | null
  shopName: string
  customer: { name: string; contact?: CustomerContact | null } | null
  lines: readonly PaperItemRow[]
  /** Null while any line amount is incomplete. */
  total: string | null
  /** Shown as "Valid until"; a quote's offer only. */
  validUntilLabel?: string | null
  terms?: string | null
  reference?: string | null
  /** The customer's payment terms the quote is expected to carry, in days. */
  paymentTermsDays?: number | null
  presentation?: PaperPresentation | null
}

/**
 * The v2 paper's facts for a quote draft, as the editor shows it before the
 * version is frozen: no issue date yet, the draft number or "Draft", and
 * the totals only once every line has a valid amount.
 */
export function draftLookModel(source: DraftLookSource): LookPaperModel {
  const heading = LOOK_HEADINGS[source.kind]
  const quote = source.kind === "quotation"
  const validUntil = quote ? (source.validUntilLabel ?? null) : null
  const reference = source.reference?.trim()
  const title = source.title?.trim()
  return {
    heading,
    subtitle: title || null,
    label: `Draft ${heading.toLowerCase()} preview`,
    shopName: source.shopName,
    logoSrc: source.presentation?.logoSrc,
    meta: [
      {
        key: "number",
        label: quote ? "Quote no." : "Number",
        value: source.number ?? "Draft",
      },
      ...(validUntil
        ? [{ key: "valid", label: "Valid until", value: validUntil }]
        : []),
    ],
    references: reference
      ? [{ key: "reference", label: "Your order no.", text: reference }]
      : [],
    from: { label: "From", name: source.shopName, lines: [] },
    billTo: {
      label: quote ? "Prepared for" : "Customer",
      name: source.customer?.name ?? "Walk-in customer",
      lines: customerContactFacts(source.customer?.contact).map((fact) => ({
        key: fact.key,
        text: fact.value,
        ltr: fact.ltr,
      })),
    },
    headline: source.total
      ? quote
        ? quoteHeadline(source.total, validUntil)
        : formatMoney(source.total)
      : "—",
    reference: `${heading} ${source.number ?? "draft"}`,
    rows: source.lines.map((line) => ({
      ...line,
      quantityLabel: line.quantityLabel.replace(
        /^\d+(?:\.\d+)?(?=\s|$)/,
        displayQuantity
      ),
    })),
    emptyText: "Items you add appear here.",
    totals: source.total
      ? [
          { key: "subtotal", label: "Subtotal", value: source.total },
          {
            key: "discount",
            label: "Discount",
            value: "0.00",
            discount: true,
          },
          { key: "total", label: "Total", value: source.total, strong: true },
        ]
      : [],
    terms: termsText(quote ? source.terms : null, source.paymentTermsDays),
    paymentDetails: source.presentation?.paymentDetails,
    returnPolicy: source.presentation?.returnPolicy,
    notes: [
      source.total
        ? `Draft. Prices, availability and totals are checked again when the ${heading.toLowerCase()} is sent.`
        : "Totals appear when every line has a valid amount.",
    ],
    footerText: source.presentation?.footerText,
    signature: quote ? { shopName: source.shopName } : null,
  }
}
