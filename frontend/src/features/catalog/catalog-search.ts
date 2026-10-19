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
 * Defaults (Products, no search, every brand, category and status) stay
 * out of the URL.
 */
export type CatalogFilters = {
  view?: Exclude<CatalogTab, "products">
  q?: string
  /** Brand filter values (managed brand ids or the older brand keys). */
  brands?: string[]
  category?: string
  status?: "active" | "archived"
}

/** `/catalog` search params. */
export type CatalogSearch = CatalogRecords &
  CatalogFilters & {
    create?: boolean
  }

const URL_VIEWS = ["brands", "categories", "variants", "services"] as const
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
  const view = optionalSearchChoice(search.view, URL_VIEWS)
  // Brand and category filter only the Products and Items registers.
  const filtersProducts = !view || view === "variants"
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
  }
}
