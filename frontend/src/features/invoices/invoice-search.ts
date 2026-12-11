/**
 * URL search contracts for the Invoices register (`/invoices`) and the new
 * invoice editor (`/invoices/new`). Defaults (List view, all dates, every
 * payment state, newest first, no open panel, no customer) stay out of the
 * URL.
 */
import {
  optionalSearchChoice,
  optionalSearchList,
  optionalSearchPage,
  optionalSearchText,
  searchList,
  searchListValue,
} from "@/lib/route-search"
import type { RegisterSort, RegisterSortKey } from "@/lib/types"

/**
 * Register views an older link can name. Views now live in the saved
 * database views (invoice-database.tsx): `drafts` still opens the drafts
 * register, and the others open the matching saved view once and leave the
 * URL (invoices-page.tsx).
 */
const INVOICE_URL_VIEWS = [
  "list",
  "grouped",
  "board",
  "cards",
  "overview",
  "drafts",
  "returns",
] as const
type InvoiceUrlView = (typeof INVOICE_URL_VIEWS)[number]
export type InvoiceView = "table" | InvoiceUrlView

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

/**
 * The register's status tabs past All (owner decision, 12 Dec 2026): Sent
 * is open and not overdue, Upcoming is open and due within 7 days. Drafts
 * is `view=drafts`.
 */
export const INVOICE_STATUS_TABS = [
  "sent",
  "overdue",
  "paid",
  "upcoming",
] as const
export type InvoiceStatusTab = (typeof INVOICE_STATUS_TABS)[number]

export type InvoicesSearch = {
  view?: InvoiceUrlView
  /** The open status tab; All stays out of the URL. */
  status?: InvoiceStatusTab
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
  /** With `returnFor`: the return starts an exchange. */
  exchange?: true
}

/** Only an exact `<key>_<asc|desc>`; extra segments are dropped. */
const INVOICE_SORTS: readonly RegisterSort[] = INVOICE_SORT_KEYS.flatMap(
  (key) => [`${key}_asc`, `${key}_desc`] as const
)

function parseSort(value: unknown): RegisterSort | undefined {
  const sort = optionalSearchChoice(value, INVOICE_SORTS)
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
    status: optionalSearchChoice(search.status, INVOICE_STATUS_TABS),
    q: optionalSearchText(search.q),
    date: search.date === "today" ? "today" : undefined,
    payment: optionalSearchList(search.payment, INVOICE_PAYMENT_FILTERS),
    sort: parseSort(search.sort),
    page: optionalSearchPage(search.page),
    invoice: optionalSearchText(search.invoice),
    returnFor: optionalSearchText(search.returnFor),
    exchange:
      search.exchange === true || search.exchange === "true" ? true : undefined,
  }
}

export function invoiceView(search: InvoicesSearch): InvoiceView {
  return search.view ?? "table"
}

/** The chosen payment states, in display order; empty means all. */
export function invoicePaymentFilters(
  search: Pick<InvoicesSearch, "payment">
): InvoicePaymentFilter[] {
  return searchList(search.payment, INVOICE_PAYMENT_FILTERS)
}

/** Canonical URL value for chosen payment states; undefined for all. */
export function paymentSearchValue(
  states: readonly InvoicePaymentFilter[]
): string | undefined {
  return searchListValue(states, INVOICE_PAYMENT_FILTERS)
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
  const cut = current.lastIndexOf("_")
  const currentKey = current.slice(0, cut)
  const direction = current.slice(cut + 1)
  if (currentKey === key)
    return `${key}_${direction === "asc" ? "desc" : "asc"}`
  return `${key}_${key === "date" ? "desc" : "asc"}`
}

export type NewInvoiceSearch = {
  /** Preselected customer id. */
  customer?: string
  /**
   * What the invoice is for, from New invoice's first step: the draft's
   * internal note (`memo`, never printed).
   */
  memo?: string
  /** Item code added as the first line. */
  item?: string
}

export function validateNewInvoiceSearch(
  search: Record<string, unknown>
): NewInvoiceSearch {
  return {
    customer: optionalSearchText(search.customer),
    memo: optionalSearchText(search.memo),
    item: optionalSearchText(search.item),
  }
}
