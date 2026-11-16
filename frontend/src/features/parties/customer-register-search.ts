/**
 * URL search contract for the Customers register (`/customers`). The
 * register's views keep their own filters, sort and layout in this browser
 * (customer-database.tsx); the URL holds only the search, the customer in
 * the side sheet and two one-shot requests. Links from before the shared
 * register (`view`, `balance`, `type`, `group`, `sort`, `page`) open the
 * matching view with those filters and that sort once, then leave the URL
 * (`CUSTOMER_LEGACY_LINKS`).
 */
import type { DatabaseLegacyLink } from "@/components/database/use-database-register-page"
import type { DatabaseView } from "@/components/database/database-model"
import {
  optionalSearchChoice,
  optionalSearchList,
  optionalSearchPage,
  optionalSearchText,
  legacySortParam,
  searchList,
} from "@/lib/route-search"
import type { CustomerSort, CustomerSortKey } from "@/lib/types"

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

/** The views an old link may name; `archived` is also a record's Back. */
const CUSTOMER_URL_VIEWS = ["archived", "list", "board"] as const

const CUSTOMER_SORT_KEYS: readonly CustomerSortKey[] = [
  "name",
  "owed",
  "activity",
  "added",
]
const CUSTOMER_SORTS: readonly CustomerSort[] = CUSTOMER_SORT_KEYS.flatMap(
  (key) => [`${key}_asc` as const, `${key}_desc` as const]
)

export type CustomersSearch = {
  /**
   * Opens that view: Archived (a record's Back), or List or Board from an
   * older link. The page drops it once open.
   */
  view?: (typeof CUSTOMER_URL_VIEWS)[number]
  q?: string
  /** Shows this customer in the side sheet. */
  customer?: string
  /** Opens the add form; the page drops it once open. */
  create?: boolean
  /** Older link: balances as a comma list; set on the view, then dropped. */
  balance?: string
  /** Older link: the type filter; set on the view, then dropped. */
  type?: (typeof CUSTOMER_TYPES)[number]
  /** Older link: a customer group id; set on the view, then dropped. */
  group?: string
  /** Older link: `<column>_<asc|desc>`; set on the view, then dropped. */
  sort?: CustomerSort
  /** Older link: a List page. The register loads from the top; dropped. */
  page?: number
}

export function validateCustomersSearch(
  search: Record<string, unknown>
): CustomersSearch {
  return {
    view: optionalSearchChoice(search.view, CUSTOMER_URL_VIEWS),
    q: optionalSearchText(search.q),
    customer: optionalSearchText(search.customer),
    create:
      search.create === true || search.create === "true" ? true : undefined,
    balance: optionalSearchList(search.balance, CUSTOMER_BALANCES),
    type: optionalSearchChoice(search.type, CUSTOMER_TYPES),
    group: optionalSearchText(search.group),
    sort: optionalSearchChoice(search.sort, CUSTOMER_SORTS),
    page: optionalSearchPage(search.page),
  }
}

/** The view filters an older link's `balance`, `type` and `group` ask for. */
export function customerLegacyFilters(
  search: CustomersSearch
): Record<string, string[]> {
  const filters: Record<string, string[]> = {}
  const balances = searchList(search.balance, CUSTOMER_BALANCES)
  if (balances.length) filters.balance = balances
  if (search.type) filters.type = [search.type]
  if (search.group) filters.group = [search.group]
  return filters
}

/** The view an older `view=` asks for: Archived by its filter, others by id. */
function customerLegacyView(view: DatabaseView, search: CustomersSearch) {
  if (search.view === "archived") return view.filters.status?.[0] === "archived"
  return search.view !== undefined && view.id === search.view
}

/**
 * One link for every older key, so a `view=` and its filters land on the
 * same view: the view opens, then the filters and sort are set on it.
 */
export const CUSTOMER_LEGACY_LINKS: readonly DatabaseLegacyLink<CustomersSearch>[] =
  [
    {
      when: (search) =>
        Boolean(
          search.view ||
          search.balance ||
          search.type ||
          search.group ||
          search.sort ||
          search.page
        ),
      view: customerLegacyView,
      filters: customerLegacyFilters,
      sort: (search) => legacySortParam(search.sort),
      drop: {
        view: undefined,
        balance: undefined,
        type: undefined,
        group: undefined,
        sort: undefined,
        page: undefined,
      },
    },
  ]
