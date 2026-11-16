/**
 * URL search contract for the Suppliers register (`/suppliers`). The
 * register's views keep their own filters, sort and layout in this browser
 * (supplier-database.tsx); the URL holds only the search, the supplier in
 * the side sheet and two one-shot requests. Links from before the shared
 * register (`view`, `type`, `sort`, `page`) open the matching view with
 * that filter and sort once, then leave the URL (`SUPPLIER_LEGACY_LINKS`).
 */
import type { DatabaseLegacyLink } from "@/components/database/use-database-register-page"
import type { DatabaseView } from "@/components/database/database-model"
import {
  legacySortParam,
  optionalSearchChoice,
  optionalSearchPage,
  optionalSearchText,
} from "@/lib/route-search"

export const SUPPLIER_TYPES = ["person", "company"] as const
export type SupplierType = (typeof SUPPLIER_TYPES)[number]

/** The views an old link may name; `archived` is also a record's Back. */
const SUPPLIER_URL_VIEWS = ["archived", "list"] as const

/** The orders the old toolbar offered, by column. */
const SUPPLIER_SORTS = [
  "name_asc",
  "name_desc",
  "added_asc",
  "added_desc",
] as const

export type SuppliersSearch = {
  /**
   * Opens that view: Archived (a record's Back), or List from an older
   * link. The page drops it once open.
   */
  view?: (typeof SUPPLIER_URL_VIEWS)[number]
  q?: string
  /** Shows this supplier in the side sheet. */
  supplier?: string
  /** Opens the add form; the page drops it once open. */
  create?: boolean
  /** Older link: the type filter; set on the view, then dropped. */
  type?: SupplierType
  /** Older link: `<column>_<asc|desc>`; set on the view, then dropped. */
  sort?: (typeof SUPPLIER_SORTS)[number]
  /** Older link: a List page. The register loads from the top; dropped. */
  page?: number
}

export function validateSuppliersSearch(
  search: Record<string, unknown>
): SuppliersSearch {
  return {
    view: optionalSearchChoice(search.view, SUPPLIER_URL_VIEWS),
    q: optionalSearchText(search.q),
    supplier: optionalSearchText(search.supplier),
    create:
      search.create === true || search.create === "true" ? true : undefined,
    type: optionalSearchChoice(search.type, SUPPLIER_TYPES),
    sort: optionalSearchChoice(search.sort, SUPPLIER_SORTS),
    page: optionalSearchPage(search.page),
  }
}

/** The view an older `view=` asks for: Archived by its filter, List by id. */
function supplierLegacyView(view: DatabaseView, search: SuppliersSearch) {
  if (search.view === "archived") return view.filters.status?.[0] === "archived"
  return search.view !== undefined && view.id === search.view
}

/**
 * One link for every older key, so a `view=` and its filter land on the
 * same view: the view opens, then the type and sort are set on it.
 */
export const SUPPLIER_LEGACY_LINKS: readonly DatabaseLegacyLink<SuppliersSearch>[] =
  [
    {
      when: (search) =>
        Boolean(search.view || search.type || search.sort || search.page),
      view: supplierLegacyView,
      filters: (search): Record<string, string[]> =>
        search.type ? { type: [search.type] } : {},
      sort: (search) => legacySortParam(search.sort),
      drop: {
        view: undefined,
        type: undefined,
        sort: undefined,
        page: undefined,
      },
    },
  ]
