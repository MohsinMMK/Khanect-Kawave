/**
 * URL search contract for the Suppliers register (`/suppliers`). The
 * register's views keep their own filters, sort and layout in this browser
 * (supplier-database.tsx); the URL holds only the search, the supplier in
 * the side sheet and two one-shot requests.
 */
import { optionalSearchText } from "@/lib/route-search"

export const SUPPLIER_TYPES = ["person", "company"] as const
export type SupplierType = (typeof SUPPLIER_TYPES)[number]

export type SuppliersSearch = {
  /** Opens the Archived view (a record's Back); the page drops it once open. */
  view?: "archived"
  q?: string
  /** Shows this supplier in the side sheet. */
  supplier?: string
  /** Opens the add form; the page drops it once open. */
  create?: boolean
}

export function validateSuppliersSearch(
  search: Record<string, unknown>
): SuppliersSearch {
  return {
    view: search.view === "archived" ? "archived" : undefined,
    q: optionalSearchText(search.q),
    supplier: optionalSearchText(search.supplier),
    create:
      search.create === true || search.create === "true" ? true : undefined,
  }
}
