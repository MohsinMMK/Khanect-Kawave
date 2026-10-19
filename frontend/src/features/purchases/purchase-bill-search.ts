import type { StatusTone } from "@/components/register-cells"
import { sumMoney } from "@/lib/money"
import { optionalSearchChoice, optionalSearchText } from "@/lib/route-search"
import { staffLabel } from "@/lib/staff-labels"
import type { DocumentListRow, Party } from "@/lib/types"

/* ------------------------------------------------------------------------ */
/* URL search contract                                                       */
/* ------------------------------------------------------------------------ */

export type PurchaseView = "purchases" | "returns"
const PURCHASE_VIEW_VALUES = ["purchases", "returns"] as const

export const PURCHASE_TYPES = [
  "supplier_purchase",
  "customer_purchase",
] as const
export type PurchaseTypeFilter = (typeof PURCHASE_TYPES)[number]

export const PURCHASE_DATE_RANGES = ["today", "last-7", "last-30"] as const
export type PurchaseDateRange = (typeof PURCHASE_DATE_RANGES)[number]

/**
 * `/purchases` search params. Defaults (Purchases, every type and date,
 * newest first, no open sheet) stay out of the URL; `bill` opens that
 * purchase or return in the record sheet, `create` opens a new purchase and
 * `returnFor` starts a supplier return from that purchase (its full page's
 * Return).
 */
export type PurchasesSearch = {
  create?: boolean
  view?: "returns"
  q?: string
  /** Purchases view only: who the stock was bought from. */
  type?: PurchaseTypeFilter
  date?: PurchaseDateRange
  sort?: "oldest"
  /** Shows this purchase or return in the record sheet. */
  bill?: string
  /** Opens the supplier return task for this purchase. */
  returnFor?: string
}

export function validatePurchasesSearch(
  search: Record<string, unknown>
): PurchasesSearch {
  const view = optionalSearchChoice(search.view, PURCHASE_VIEW_VALUES)
  return {
    create:
      search.create === true || search.create === "true" ? true : undefined,
    view: view === "returns" ? view : undefined,
    q: optionalSearchText(search.q),
    type:
      view === "returns"
        ? undefined
        : optionalSearchChoice(search.type, PURCHASE_TYPES),
    date: optionalSearchChoice(search.date, PURCHASE_DATE_RANGES),
    sort: search.sort === "oldest" ? "oldest" : undefined,
    bill: optionalSearchText(search.bill),
    returnFor: optionalSearchText(search.returnFor),
  }
}

export function purchaseView(search: PurchasesSearch): PurchaseView {
  return search.view === "returns" ? "returns" : "purchases"
}

/* ------------------------------------------------------------------------ */
/* Shared bill words                                                         */
/* ------------------------------------------------------------------------ */

export function qatarDay(value: string) {
  if (!Number.isFinite(Date.parse(value))) return ""
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Qatar",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(value))
}

export function formatQatarShortDay(value: string | null) {
  if (!value || !Number.isFinite(Date.parse(value))) return "—"
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Qatar",
    day: "numeric",
    month: "short",
    year: "numeric",
  }).format(new Date(value))
}

export function partyName(
  document: Pick<DocumentListRow, "party_id"> & { party_name?: string | null },
  parties: Party[]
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

export function billStatusTone(status: string): StatusTone {
  if (status === "posted") return "success"
  if (status === "reversed" || status === "voided" || status === "void")
    return "destructive"
  return "muted"
}

export function documentTotal(
  document: Pick<DocumentListRow, "total" | "lines">
) {
  if (document.total) return document.total
  if (document.lines)
    return sumMoney(document.lines.map((line) => line.line_amount))
  return "0.00"
}
