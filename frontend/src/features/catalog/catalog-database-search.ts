import type {
  DatabaseEmptyWords,
  DatabaseLegacyLink,
} from "@/components/database/use-database-register-page"
import type { DatabaseView } from "@/components/database/database-model"

import type { CatalogSearch } from "./catalog-search"

/*
 * The catalog's URL on the shared-database registers. The `/catalog`
 * search keeps its shape (`catalog-search.ts`): `view=` still picks the
 * register and `q`, `create` and the record keys keep their meaning. The
 * old toolbar's `brands`, `category` and `status` become the open view's
 * filters once (`catalogLegacyFilters`), then leave the URL, because a
 * saved view keeps its own filters. A `DatabaseLegacyLink` can only open
 * a saved view, so the page applies these with `views.update` (or
 * `views.setFilter` per filter) and writes `drop` to the URL.
 */

export type CatalogRegister =
  | "catalog"
  | "products"
  | "brands"
  | "categories"
  | "options"
  | "items"
  | "services"

/** The register a `/catalog` URL shows; no `view` is the Catalog tree. */
export function catalogRegisterOf(
  search: Pick<CatalogSearch, "view">
): CatalogRegister {
  switch (search.view) {
    case "products":
    case "brands":
    case "categories":
    case "options":
    case "services":
      return search.view
    case "variants":
      return "items"
    default:
      return "catalog"
  }
}

/** The `view` search value that shows a register; the tree stays out. */
export function catalogViewParam(
  register: CatalogRegister
): CatalogSearch["view"] {
  switch (register) {
    case "catalog":
      return undefined
    case "items":
      return "variants"
    default:
      return register
  }
}

/** Registers whose rows carry a product's brand and category. */
export function catalogRegisterFiltersProducts(register: CatalogRegister) {
  return register === "products" || register === "items"
}

/** The older filter keys an old link may carry. */
export const CATALOG_LEGACY_FILTER_KEYS = [
  "brands",
  "category",
  "status",
] as const satisfies readonly (keyof CatalogSearch)[]

export type CatalogLegacyFilters = {
  register: CatalogRegister
  /** The filters to set on the open view, by filter id. */
  filters: Record<string, string[]>
  /** What to write to the URL once they are set. */
  drop: Partial<CatalogSearch>
}

/**
 * An old link's `brands`, `category` and `status` as the register's view
 * filters (`brand`, `category`, `status`), or null when the URL carries
 * none. Brand and category apply to Products and Items only, as
 * `validateCatalogSearch` already keeps them; on another register they
 * are only dropped.
 */
export function catalogLegacyFilters(
  search: CatalogSearch
): CatalogLegacyFilters | null {
  const present = CATALOG_LEGACY_FILTER_KEYS.filter(
    (key) => search[key] !== undefined
  )
  if (!present.length) return null
  const register = catalogRegisterOf(search)
  const filters: Record<string, string[]> = {}
  if (catalogRegisterFiltersProducts(register)) {
    if (search.brands?.length) filters.brand = [...search.brands]
    if (search.category) filters.category = [search.category]
  }
  if (search.status) filters.status = [search.status]
  const drop: Partial<CatalogSearch> = {}
  for (const key of present) drop[key] = undefined
  return { register, filters, drop }
}

/**
 * The view with an old link's filters set over its own, for
 * `views.update({ filters })`. Filters the link does not name stay.
 */
export function catalogViewWithLegacyFilters(
  view: DatabaseView,
  legacy: CatalogLegacyFilters
): DatabaseView["filters"] {
  return { ...view.filters, ...legacy.filters }
}

/**
 * The legacy-link entry for `useDatabaseRegisterPage`: it never picks
 * another saved view (the filters apply to the open one), and only
 * drops the old keys. Use it when the page cannot apply the filters.
 */
export function catalogLegacyLinks(): readonly DatabaseLegacyLink<CatalogSearch>[] {
  return [
    {
      when: (search) =>
        CATALOG_LEGACY_FILTER_KEYS.some((key) => search[key] !== undefined),
      drop: { brands: undefined, category: undefined, status: undefined },
    },
  ]
}

/**
 * The URL key that holds a register's open record. Products opens a
 * product, and its unfolded items open `item`; Categories has no record
 * of its own (a row opens Products filtered by it), and an option group
 * opens its form, kept by the page.
 */
export function catalogRecordKey(
  register: CatalogRegister
): "product" | "brand" | "item" | "service" | null {
  switch (register) {
    case "catalog":
    case "products":
      return "product"
    case "brands":
      return "brand"
    case "items":
      return "item"
    case "services":
      return "service"
    case "categories":
    case "options":
      return null
  }
}

/**
 * The URL change a category row makes, as the old row did: Products,
 * filtered to that category. The page sets `filters` on the Products
 * register's open view and writes `patch`.
 */
export function catalogCategoryOpen(categoryId: string): {
  patch: Partial<CatalogSearch>
  filters: Record<string, string[]>
} {
  return {
    patch: { view: "products", category: undefined },
    filters: { category: [categoryId] },
  }
}

// ---------------------------------------------------------------------------
// Words each register keeps from the old page

/** One search for every register, as the old toolbar had. */
export const CATALOG_SEARCH_WORDS = {
  label: "Search catalog",
  placeholder: "Search catalog or item code",
} as const

type CatalogRegisterWords = {
  title: string
  noun: readonly [string, string]
  /** New under the rows, for people who may change the catalog. */
  newLabel: string | null
  emptyNone: string
  emptyMatch: string
  emptyHint: string
  loadError: { title: string; recovery: string }
}

export const CATALOG_REGISTER_WORDS: Record<
  CatalogRegister,
  CatalogRegisterWords
> = {
  catalog: {
    title: "Catalog",
    noun: ["brand", "brands"],
    newLabel: "Add brand",
    emptyNone: "No brands yet",
    emptyMatch: "Nothing matches",
    emptyHint: "Try another brand, model, edition, item name or item code.",
    loadError: {
      title: "Could not load catalog",
      recovery:
        "We couldn’t load brands and their models. Try again to continue.",
    },
  },
  products: {
    title: "Products",
    noun: ["product", "products"],
    newLabel: "Add item",
    emptyNone: "No products yet",
    emptyMatch: "No matching products",
    emptyHint: "Try another product, brand, item code or filter.",
    loadError: {
      title: "Could not load catalog",
      recovery: "We couldn’t load products and items. Try again to continue.",
    },
  },
  items: {
    title: "Items",
    noun: ["item", "items"],
    newLabel: "Add item",
    emptyNone: "No items yet",
    emptyMatch: "No matching items",
    emptyHint:
      "Try another item name, product, brand, item code or tracking type.",
    loadError: {
      title: "Could not load items",
      recovery:
        "We couldn’t load items and their products. Try again to continue.",
    },
  },
  brands: {
    title: "Brands",
    noun: ["brand", "brands"],
    newLabel: "Add brand",
    emptyNone: "No brands yet",
    emptyMatch: "No matching brands",
    emptyHint: "Try another brand name or status.",
    loadError: {
      title: "Could not load brands",
      recovery:
        "We couldn’t load brands and their products. Try again to continue.",
    },
  },
  categories: {
    title: "Categories",
    noun: ["category", "categories"],
    newLabel: "Add category",
    emptyNone: "No categories yet",
    emptyMatch: "No matching categories",
    emptyHint: "Try another category name or status.",
    loadError: {
      title: "Could not load categories",
      recovery: "We couldn’t load categories. Try again to continue.",
    },
  },
  options: {
    title: "Options",
    noun: ["option group", "option groups"],
    newLabel: "Add option group",
    emptyNone: "No option groups yet",
    emptyMatch: "No matching option groups",
    emptyHint: "Try another group, choice or product name.",
    loadError: {
      title: "Could not load option groups",
      recovery: "We couldn’t load option groups. Try again to continue.",
    },
  },
  services: {
    title: "Services",
    noun: ["service", "services"],
    // The old page's Add item showed here too, but it adds an item, not
    // a service, so New under service rows is left out.
    newLabel: null,
    emptyNone: "No services yet",
    emptyMatch: "No matching services",
    emptyHint: "Try another service name or note.",
    loadError: {
      title: "Could not load services",
      recovery: "We couldn’t load service fees. Try again to continue.",
    },
  },
}

/** What an empty view says, as the old register did. */
export function catalogEmptyWords(
  register: CatalogRegister,
  state: { searched: boolean; view: DatabaseView }
): DatabaseEmptyWords {
  const words = CATALOG_REGISTER_WORDS[register]
  const filtered =
    state.searched ||
    Object.values(state.view.filters).some((values) => values.length > 0)
  return filtered
    ? { title: words.emptyMatch, description: words.emptyHint, filtered }
    : { title: words.emptyNone, filtered }
}
