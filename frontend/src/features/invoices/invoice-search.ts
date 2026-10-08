/** URL search contract for `/invoices/new`; defaults stay out of the URL. */
import { optionalSearchText } from "@/lib/route-search"

export type NewInvoiceSearch = {
  /** Preselected customer id. */
  customer?: string
}

export function validateNewInvoiceSearch(
  search: Record<string, unknown>
): NewInvoiceSearch {
  return { customer: optionalSearchText(search.customer) }
}
