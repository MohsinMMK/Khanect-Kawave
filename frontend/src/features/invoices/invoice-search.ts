/**
 * URL search contracts for the Invoices register (`/invoices`) and the new
 * invoice editor (`/invoices/new`). Defaults (List view, all dates, every
 * payment state, newest first, no open panel, no customer) stay out of the
 * URL.
 */
import {
  optionalSearchChoice,
  optionalSearchPage,
  optionalSearchText,
} from "@/lib/route-search"
import type { RegisterSort, RegisterSortKey } from "@/lib/types"

/**
 * Register views that appear in the URL. The default List view is omitted;
 * a new view adds its value here, an entry in `INVOICE_VIEWS`
 * (invoice-views.ts) and a case in `RegisterViewContent` (invoices-page.tsx).
 */
const INVOICE_URL_VIEWS = [
  "grouped",
  "board",
  "cards",
  "overview",
  "drafts",
  "returns",
] as const
export type InvoiceUrlView = (typeof INVOICE_URL_VIEWS)[number]
export type InvoiceView = "list" | InvoiceUrlView

/** Views that list returns or drafts; every other view lists invoices. */
export function viewListsInvoices(view: InvoiceView): boolean {
  return view !== "drafts" && view !== "returns"
}

/**
 * Server payment filter (`payment_state` on `/api/documents/page`), chosen in
 * the Filter menu. `open` is unpaid or partly paid and not overdue; overdue
 * and paid are separate. Applied before paging, so pages are exact.
 */
export const INVOICE_PAYMENT_FILTERS = ["open", "overdue", "paid"] as const
export type InvoicePaymentFilter = (typeof INVOICE_PAYMENT_FILTERS)[number]

export const INVOICE_SORT_KEYS: readonly RegisterSortKey[] = [
  "date",
  "due",
  "total",
  "customer",
  "number",
]
/** Newest first: the server default, kept out of the URL. */
export const DEFAULT_INVOICE_SORT: RegisterSort = "date_desc"

export type InvoicesSearch = {
  view?: InvoiceUrlView
  q?: string
  date?: "today"
  /** Comma list of payment states in `INVOICE_PAYMENT_FILTERS` order. */
  payment?: string
  sort?: RegisterSort
  /** The List page from 2; page 1 stays out of the URL. */
  page?: number
  /** Shows this invoice or return in the side panel. */
  invoice?: string
  /** Opens the guided return for this original invoice. */
  returnFor?: string
}

function parsePayment(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined
  const chosen = new Set(value.split(",").map((part) => part.trim()))
  return paymentSearchValue(
    INVOICE_PAYMENT_FILTERS.filter((state) => chosen.has(state))
  )
}

function parseSort(value: unknown): RegisterSort | undefined {
  if (typeof value !== "string") return undefined
  const [key, direction] = value.split("_")
  if (
    !INVOICE_SORT_KEYS.includes(key as RegisterSortKey) ||
    (direction !== "asc" && direction !== "desc")
  )
    return undefined
  const sort = value as RegisterSort
  return sort === DEFAULT_INVOICE_SORT ? undefined : sort
}

export function validateInvoicesSearch(
  search: Record<string, unknown>
): InvoicesSearch {
  return {
    // `tab=drafts|returns` is the earlier name of the same views.
    view:
      optionalSearchChoice(search.view, INVOICE_URL_VIEWS) ??
      optionalSearchChoice(search.tab, ["drafts", "returns"] as const),
    q: optionalSearchText(search.q),
    date: search.date === "today" ? "today" : undefined,
    payment: parsePayment(search.payment),
    sort: parseSort(search.sort),
    page: optionalSearchPage(search.page),
    invoice: optionalSearchText(search.invoice),
    returnFor: optionalSearchText(search.returnFor),
  }
}

export function invoiceView(search: InvoicesSearch): InvoiceView {
  return search.view ?? "list"
}

/** The chosen payment states, in display order; empty means all. */
export function invoicePaymentFilters(
  search: Pick<InvoicesSearch, "payment">
): InvoicePaymentFilter[] {
  const chosen = new Set(search.payment?.split(",") ?? [])
  return INVOICE_PAYMENT_FILTERS.filter((state) => chosen.has(state))
}

/** Canonical URL value for chosen payment states; undefined for all. */
export function paymentSearchValue(
  states: readonly InvoicePaymentFilter[]
): string | undefined {
  const ordered = INVOICE_PAYMENT_FILTERS.filter((state) =>
    states.includes(state)
  )
  return ordered.length ? ordered.join(",") : undefined
}

export function invoiceSort(search: Pick<InvoicesSearch, "sort">) {
  return search.sort ?? DEFAULT_INVOICE_SORT
}

/**
 * A clicked column heading: the sorted column flips its direction, another
 * column starts the way the Display menu does (newest date first, else A–Z
 * and smallest first).
 */
export function nextInvoiceSort(
  current: RegisterSort,
  key: RegisterSortKey
): RegisterSort {
  const [currentKey, direction] = current.split("_")
  if (currentKey === key)
    return `${key}_${direction === "asc" ? "desc" : "asc"}`
  return `${key}_${key === "date" ? "desc" : "asc"}`
}

/** The register order as `RecordsTable` reads it. */
export function invoiceTableSort(sort: RegisterSort) {
  const [key, direction] = sort.split("_") as [string, "asc" | "desc"]
  return { key, direction }
}

export type NewInvoiceSearch = {
  /** Preselected customer id. */
  customer?: string
}

export function validateNewInvoiceSearch(
  search: Record<string, unknown>
): NewInvoiceSearch {
  return { customer: optionalSearchText(search.customer) }
}
