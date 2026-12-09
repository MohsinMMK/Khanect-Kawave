import { optionalSearchChoice, optionalSearchText } from "@/lib/route-search"

import type { CatalogTab } from "./catalog-views"

/** The record sheets open on the catalog page, kept in the URL. */
export type CatalogRecords = {
  brand?: string
  product?: string
  item?: string
  service?: string
}

/**
 * The register on screen: the view tab, the search text and the filters.
 * Defaults (the Catalog tree, no search, every brand, category and
 * status) stay out of the URL; Products is `view=products`.
 */
export type CatalogFilters = {
  view?: Exclude<CatalogTab, "catalog">
  q?: string
  /** Brand filter values (managed brand ids or the older brand keys). */
  brands?: string[]
  category?: string
  status?: "active" | "archived"
  /** A pinned view to open once (`lib/route-search.ts` `withSavedView`). */
  savedView?: string
}

/** `/catalog` search params. */
export type CatalogSearch = CatalogRecords &
  CatalogFilters & {
    create?: boolean
  }

const URL_VIEWS = [
  "products",
  "brands",
  "categories",
  "options",
  "variants",
  "services",
] as const
const STATUSES = ["active", "archived"] as const

function optionalList(value: unknown): string[] | undefined {
  const list = (Array.isArray(value) ? value : [value]).filter(
    (item): item is string => typeof item === "string" && item.trim() !== ""
  )
  return list.length ? list : undefined
}

export function validateCatalogSearch(
  search: Record<string, unknown>
): CatalogSearch {
  const chosen = optionalSearchChoice(search.view, URL_VIEWS)
  // Before the Catalog tree, no `view` was Products: an old link that
  // filters by brand or category still opens Products.
  const oldProductsLink =
    !chosen &&
    (optionalList(search.brands) !== undefined ||
      optionalSearchText(search.category) !== undefined)
  const view = oldProductsLink ? "products" : chosen
  // Brand and category filter only the Products and Items registers.
  const filtersProducts = view === "products" || view === "variants"
  return {
    create:
      search.create === true || search.create === "true" ? true : undefined,
    brand: optionalSearchText(search.brand),
    product: optionalSearchText(search.product),
    item: optionalSearchText(search.item),
    service: optionalSearchText(search.service),
    view,
    q: optionalSearchText(search.q),
    brands: filtersProducts ? optionalList(search.brands) : undefined,
    category: filtersProducts ? optionalSearchText(search.category) : undefined,
    status: optionalSearchChoice(search.status, STATUSES),
    savedView: optionalSearchText(search.savedView),
  }
}
