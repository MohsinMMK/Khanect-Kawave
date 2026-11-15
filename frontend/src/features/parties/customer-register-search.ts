/**
 * URL search contract for the Customers register (`/customers`). The
 * register's views keep their own filters, sort and layout in this browser
 * (customer-database.tsx); the URL holds only the search, the customer in
 * the side sheet and two one-shot requests.
 */
import { optionalSearchText } from "@/lib/route-search"

/**
 * Server balance filter (`balance` on `/api/parties/customers`). Overdue owes
 * something past due; Owes owes only what is not yet due; Settled owes
 * nothing.
 */
export const CUSTOMER_BALANCES = ["overdue", "owing", "settled"] as const

/**
 * The register's type filter. An unclassified customer reads as a person
 * there, so Person includes them (the server's `person` filter does too).
 */
export const CUSTOMER_TYPES = ["person", "company"] as const

export type CustomersSearch = {
  /** Opens the Archived view (a record's Back); the page drops it once open. */
  view?: "archived"
  q?: string
  /** Shows this customer in the side sheet. */
  customer?: string
  /** Opens the add form; the page drops it once open. */
  create?: boolean
}

export function validateCustomersSearch(
  search: Record<string, unknown>
): CustomersSearch {
  return {
    view: search.view === "archived" ? "archived" : undefined,
    q: optionalSearchText(search.q),
    customer: optionalSearchText(search.customer),
    create:
      search.create === true || search.create === "true" ? true : undefined,
  }
}
