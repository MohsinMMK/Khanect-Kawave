/**
 * URL search contract for the Customers register (`/customers`). Defaults
 * (List view, every balance and type, every group, A to Z, no open sheet)
 * stay out of the URL.
 */
import { optionalSearchChoice, optionalSearchText } from "@/lib/route-search"
import type {
  CustomerBalance,
  CustomerSort,
  CustomerSortKey,
  PartyEntityType,
} from "@/lib/types"

/**
 * Register views that appear in the URL. The default List view is omitted;
 * a new view adds its value here, an entry in `CUSTOMER_VIEWS`
 * (customer-register-views.ts) and a branch in the view switch of
 * `CustomersPage` (customers-page.tsx), which renders `CustomerBoard` or
 * `CustomerList`.
 */
export const CUSTOMER_URL_VIEWS = ["board", "archived"] as const
export type CustomerUrlView = (typeof CUSTOMER_URL_VIEWS)[number]
export type CustomerView = "list" | CustomerUrlView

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

export const CUSTOMER_SORT_KEYS: readonly CustomerSortKey[] = [
  "name",
  "owed",
  "activity",
  "added",
]
/** A to Z: the server default, kept out of the URL. */
export const DEFAULT_CUSTOMER_SORT: CustomerSort = "name_asc"

export type CustomersSearch = {
  view?: CustomerUrlView
  q?: string
  /** Comma list of balances in `CUSTOMER_BALANCES` order. */
  balance?: string
  type?: PartyEntityType
  /** Customer group id. */
  group?: string
  sort?: CustomerSort
  /** Shows this customer in the side sheet. */
  customer?: string
}

function parseBalance(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined
  const chosen = new Set(value.split(",").map((part) => part.trim()))
  return balanceSearchValue(
    CUSTOMER_BALANCES.filter((state) => chosen.has(state))
  )
}

/** Every order the register knows: exactly `<key>_<asc|desc>`. */
const CUSTOMER_SORTS: readonly CustomerSort[] = CUSTOMER_SORT_KEYS.flatMap(
  (key) => [`${key}_asc`, `${key}_desc`] as const
)

function parseSort(value: unknown): CustomerSort | undefined {
  if (typeof value !== "string") return undefined
  const sort = CUSTOMER_SORTS.find((known) => known === value)
  return sort === DEFAULT_CUSTOMER_SORT ? undefined : sort
}

export function validateCustomersSearch(
  search: Record<string, unknown>
): CustomersSearch {
  return {
    view: optionalSearchChoice(search.view, CUSTOMER_URL_VIEWS),
    q: optionalSearchText(search.q),
    balance: parseBalance(search.balance),
    type: optionalSearchChoice(search.type, CUSTOMER_TYPES),
    group: optionalSearchText(search.group),
    sort: parseSort(search.sort),
    customer: optionalSearchText(search.customer),
  }
}

export function customerView(search: CustomersSearch): CustomerView {
  return search.view ?? "list"
}

/** The chosen balances, in display order; empty means all. */
export function customerBalanceFilters(
  search: Pick<CustomersSearch, "balance">
): CustomerBalance[] {
  const chosen = new Set(search.balance?.split(",") ?? [])
  return CUSTOMER_BALANCES.filter((state) => chosen.has(state))
}

/** Canonical URL value for chosen balances; undefined for all. */
export function balanceSearchValue(
  states: readonly CustomerBalance[]
): string | undefined {
  const ordered = CUSTOMER_BALANCES.filter((state) => states.includes(state))
  return ordered.length ? ordered.join(",") : undefined
}

export function customerSort(search: Pick<CustomersSearch, "sort">) {
  return search.sort ?? DEFAULT_CUSTOMER_SORT
}

/** The order a newly chosen key starts in: names A to Z, figures largest or newest first. */
export function initialCustomerDirection(key: CustomerSortKey): "asc" | "desc" {
  return key === "name" ? "asc" : "desc"
}

/**
 * A clicked column heading: the sorted column flips its direction, another
 * column starts the way the Display menu does.
 */
export function nextCustomerSort(
  current: CustomerSort,
  key: CustomerSortKey
): CustomerSort {
  const [currentKey, direction] = current.split("_")
  if (currentKey === key)
    return `${key}_${direction === "asc" ? "desc" : "asc"}`
  return `${key}_${initialCustomerDirection(key)}`
}

/** The register order as `RecordsTable` reads it. */
export function customerTableSort(sort: CustomerSort) {
  const [key, direction] = sort.split("_") as [CustomerSortKey, "asc" | "desc"]
  return { key, direction }
}
