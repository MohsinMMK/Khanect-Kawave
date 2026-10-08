/**
 * URL search contracts for the Invoices register (`/invoices`) and the new
 * invoice editor (`/invoices/new`). Defaults (Invoices tab, all dates, every
 * payment state, no customer) stay out of the URL.
 */
import { optionalSearchChoice, optionalSearchText } from "@/lib/route-search"

/**
 * Register tabs that appear in the URL. The default Invoices tab is omitted;
 * a new tab adds its value here, an entry in `INVOICE_REGISTER_TABS` and a
 * case in `RegisterTabContent` (invoices-page.tsx).
 */
export const INVOICE_URL_TABS = ["drafts", "returns"] as const
export type InvoiceUrlTab = (typeof INVOICE_URL_TABS)[number]
export type InvoiceRegisterTab = "invoices" | InvoiceUrlTab

/**
 * Server payment filter (`payment_state` on `/api/documents/page`), set by the
 * register summary cards. `open` is unpaid or partly paid and not overdue;
 * overdue and paid are separate. Applied before paging, so pages are exact.
 */
export const INVOICE_PAYMENT_FILTERS = ["open", "overdue", "paid"] as const
export type InvoicePaymentFilter = (typeof INVOICE_PAYMENT_FILTERS)[number]

export type InvoicesSearch = {
  tab?: InvoiceUrlTab
  q?: string
  date?: "today"
  payment?: InvoicePaymentFilter
  /** Opens the guided return for this original invoice. */
  returnFor?: string
}

export function validateInvoicesSearch(
  search: Record<string, unknown>
): InvoicesSearch {
  return {
    tab: optionalSearchChoice(search.tab, INVOICE_URL_TABS),
    q: optionalSearchText(search.q),
    date: search.date === "today" ? "today" : undefined,
    payment: optionalSearchChoice(search.payment, INVOICE_PAYMENT_FILTERS),
    returnFor: optionalSearchText(search.returnFor),
  }
}

export function invoiceRegisterTab(search: InvoicesSearch): InvoiceRegisterTab {
  return search.tab ?? "invoices"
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
