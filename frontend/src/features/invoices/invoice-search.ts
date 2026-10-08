/**
 * URL search contract for the Invoices register (`/invoices`). Defaults
 * (Invoices tab, all dates, every payment state) stay out of the URL.
 */
import { optionalSearchChoice, optionalSearchText } from "@/lib/route-search"

/**
 * Register tabs that appear in the URL. The default Invoices tab is omitted;
 * a new tab (for example Drafts) adds its value here and an entry in
 * `INVOICE_REGISTER_TABS` (invoices-page.tsx).
 */
export const INVOICE_URL_TABS = ["returns"] as const
export type InvoiceUrlTab = (typeof INVOICE_URL_TABS)[number]
export type InvoiceRegisterTab = "invoices" | InvoiceUrlTab

/**
 * Payment filter over loaded invoice rows. `open` is unpaid, partly paid or
 * overdue. The server has no payment-state filter before paging, so this
 * narrows only rows already loaded.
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
