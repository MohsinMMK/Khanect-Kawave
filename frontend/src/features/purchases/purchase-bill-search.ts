import { registerBusinessDay } from "@/features/invoices/invoice-register"
import { isCancelledDocument } from "@/lib/document-status"
import { sumMoney } from "@/lib/money"
import { formatBusinessDate } from "@/lib/shop-time"
import {
  optionalSearchChoice,
  optionalSearchPage,
  optionalSearchText,
} from "@/lib/route-search"
import { staffLabel } from "@/lib/staff-labels"
import type { DocumentListRow, Party } from "@/lib/types"

/* ------------------------------------------------------------------------ */
/* URL search contract                                                       */
/* ------------------------------------------------------------------------ */

const PURCHASE_VIEW_VALUES = ["purchases", "returns"] as const

export const PURCHASE_TYPES = [
  "supplier_purchase",
  "customer_purchase",
] as const
type PurchaseTypeFilter = (typeof PURCHASE_TYPES)[number]

export const PURCHASE_DATE_RANGES = ["today", "last-7", "last-30"] as const
export type PurchaseDateRange = (typeof PURCHASE_DATE_RANGES)[number]

/**
 * `/purchases` search params. Defaults (Purchases, every type and date,
 * newest first, no open sheet) stay out of the URL; `bill` opens that
 * purchase or return in the record sheet, `create` opens a new purchase and
 * `returnFor` starts a supplier return from that purchase (its full page's
 * Return). With `create`, `supplier` and `variant` start the new purchase
 * from that supplier and with that item chosen; the page drops all three
 * once the sheet opens.
 */
export type PurchasesSearch = {
  create?: boolean
  /** With `create`: the supplier the new purchase starts with. */
  supplier?: string
  /** With `create`: the item the new purchase's first line starts with. */
  variant?: string
  view?: "returns"
  q?: string
  /** Purchases view only: who the stock was bought from. */
  type?: PurchaseTypeFilter
  date?: PurchaseDateRange
  sort?: "oldest"
  /** The page from 2; page 1 stays out of the URL. */
  page?: number
  /** Shows this purchase or return in the record sheet. */
  bill?: string
  /** Opens the supplier return task for this purchase. */
  returnFor?: string
}

export function validatePurchasesSearch(
  search: Record<string, unknown>
): PurchasesSearch {
  const view = optionalSearchChoice(search.view, PURCHASE_VIEW_VALUES)
  const create =
    search.create === true || search.create === "true" ? true : undefined
  return {
    create,
    // Presets only mean something for a new purchase.
    supplier: create ? optionalSearchText(search.supplier) : undefined,
    variant: create ? optionalSearchText(search.variant) : undefined,
    view: view === "returns" ? view : undefined,
    q: optionalSearchText(search.q),
    type:
      view === "returns"
        ? undefined
        : optionalSearchChoice(search.type, PURCHASE_TYPES),
    date: optionalSearchChoice(search.date, PURCHASE_DATE_RANGES),
    sort: search.sort === "oldest" ? "oldest" : undefined,
    page: optionalSearchPage(search.page),
    bill: optionalSearchText(search.bill),
    returnFor: optionalSearchText(search.returnFor),
  }
}

/* ------------------------------------------------------------------------ */
/* Shared bill words                                                         */
/* ------------------------------------------------------------------------ */

/**
 * Who a purchase or return was with. Register rows carry the name; a bill
 * read on its own looks its party up in `parties`.
 */
export function partyName(
  document: Pick<DocumentListRow, "party_id"> & { party_name?: string | null },
  parties: readonly Party[] = []
) {
  if (document.party_name) return document.party_name
  return document.party_id
    ? (parties.find((party) => party.id === document.party_id)?.display_name ??
        "Customer or supplier unavailable")
    : "No customer or supplier"
}

export function billTypeLabel(docType: string) {
  if (docType === "supplier_purchase") return "Purchase"
  if (docType === "customer_purchase") return "Bought from customer"
  if (docType === "purchase_return") return "Return to supplier"
  return staffLabel(docType)
}

export function isPurchaseBill(docType: string) {
  return docType === "supplier_purchase" || docType === "customer_purchase"
}

export function documentTotal(
  document: Pick<DocumentListRow, "total" | "lines">
) {
  if (document.total) return document.total
  if (document.lines)
    return sumMoney(document.lines.map((line) => line.line_amount))
  return "0.00"
}

/**
 * The purchase's own business date, such as "28 Oct 2026": a backdated
 * purchase shows the day it is booked on, not the day it was typed in.
 */
export function purchaseDate(
  document: Pick<DocumentListRow, "transaction_date" | "posted_at">
) {
  return formatBusinessDate(registerBusinessDay(document))
}

/**
 * The status a purchase or return shows. A cancel keeps the original
 * `posted` beside a posted reversal, so the server's `reversed` flag wins.
 */
export function billStatus(
  document: Pick<DocumentListRow, "status" | "reversed">
) {
  return isCancelledDocument(document) ? "reversed" : document.status
}
