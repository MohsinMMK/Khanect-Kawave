import { optionalSearchChoice, optionalSearchText } from "@/lib/route-search"

/* ------------------------------------------------------------------------ */
/* URL search contract                                                       */
/* ------------------------------------------------------------------------ */

export const SUPPLIER_URL_VIEWS = ["archived"] as const
export type SupplierUrlView = (typeof SUPPLIER_URL_VIEWS)[number]
export type SupplierView = "list" | SupplierUrlView

export const SUPPLIER_TYPES = ["person", "company"] as const
export type SupplierType = (typeof SUPPLIER_TYPES)[number]

export type SupplierSortKey = "name" | "added"
export const SUPPLIER_SORTS = [
  "name_asc",
  "name_desc",
  "added_asc",
  "added_desc",
] as const
export type SupplierSort = (typeof SUPPLIER_SORTS)[number]
/** A to Z, kept out of the URL. */
export const DEFAULT_SUPPLIER_SORT: SupplierSort = "name_asc"

/**
 * `/suppliers` search params. Defaults (List view, every type, A to Z, no
 * open sheet) stay out of the URL; `supplier` opens that supplier's sheet.
 */
export type SuppliersSearch = {
  view?: SupplierUrlView
  q?: string
  type?: SupplierType
  sort?: SupplierSort
  /** Shows this supplier in the side sheet. */
  supplier?: string
}

export function validateSuppliersSearch(
  search: Record<string, unknown>
): SuppliersSearch {
  const sort = optionalSearchChoice(search.sort, SUPPLIER_SORTS)
  return {
    view: optionalSearchChoice(search.view, SUPPLIER_URL_VIEWS),
    q: optionalSearchText(search.q),
    type: optionalSearchChoice(search.type, SUPPLIER_TYPES),
    sort: sort === DEFAULT_SUPPLIER_SORT ? undefined : sort,
    supplier: optionalSearchText(search.supplier),
  }
}

export function tableSort(sort: SupplierSort) {
  const [key, direction] = sort.split("_") as [SupplierSortKey, "asc" | "desc"]
  return { key, direction }
}
