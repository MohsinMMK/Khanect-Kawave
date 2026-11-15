import {
  Activity01Icon,
  Folder01Icon,
  Tag01Icon,
} from "@hugeicons/core-free-icons"

import {
  DatabaseReadCell,
  OptionChip,
} from "@/components/database/database-cells"
import type {
  DatabaseColumn,
  DatabaseFilter,
  DatabaseGroup,
  DatabaseOption,
} from "@/components/database/database-model"
import type { Brand, CatalogCategory, Product } from "@/lib/types"

import { catalogCollator } from "./catalog-register-model"

/*
 * What the catalog's shared-database registers have in common
 * (`catalog-*-database.tsx`): a brand's initials, the status choice,
 * the brand and category filters with the old registers' meanings. Search
 * and sort are the shared engine's (`database-engine.ts`). The Brand and
 * Category boards move cards when a register passes a save; the rest only
 * shows.
 */

// ---------------------------------------------------------------------------
// Brand initials (the tiles are in `catalog-database-tiles.tsx`)

/** Two letters of a brand without a logo; never a made-up logo. */
export function catalogBrandInitials(name: string) {
  return (
    name
      .split(/\s+/)
      .filter(Boolean)
      .map((word) => word[0])
      .slice(0, 2)
      .join("")
      .toLocaleUpperCase() || "?"
  )
}

// ---------------------------------------------------------------------------
// Status

/** The status filter's values, as the old `status=` search value. */
export type CatalogStatusValue = "active" | "archived"

/**
 * Products and items read Archived when inactive; brands, categories and
 * services read Inactive, as their old registers did.
 */
export type CatalogStatusWords = "archived" | "inactive"

export function catalogStatusOptions(
  words: CatalogStatusWords
): DatabaseOption[] {
  return [
    { value: "active", label: "Active", tone: "success" },
    {
      value: "archived",
      label: words === "archived" ? "Archived" : "Inactive",
      tone: "secondary",
    },
  ]
}

export function catalogStatusOf(isActive: boolean): CatalogStatusValue {
  return isActive ? "active" : "archived"
}

/** The status the view's filter asks for, or "" for every status. */
export function chosenCatalogStatus(
  filters: Record<string, string[]>
): "" | CatalogStatusValue {
  const value = filters.status?.[0]
  return value === "active" || value === "archived" ? value : ""
}

export function matchesCatalogStatus(
  isActive: boolean,
  chosen: "" | CatalogStatusValue
) {
  return !chosen || (chosen === "active") === isActive
}

/** One status choice; "All" keeps every status, as the old register did. */
export function catalogStatusFilter(words: CatalogStatusWords): DatabaseFilter {
  return {
    id: "status",
    label: "Status",
    icon: Activity01Icon,
    anyLabel: "All",
    options: catalogStatusOptions(words),
  }
}

/** A status is set by archiving on the record, so its board only shows. */
export const STATUS_LOCKED =
  "Status changes on the record, by archiving or restoring it"

export function catalogStatusGroup<R>(
  words: CatalogStatusWords,
  isActive: (row: R) => boolean
): DatabaseGroup<R> {
  return {
    id: "status",
    label: "Status",
    icon: Activity01Icon,
    options: catalogStatusOptions(words),
    of: (row) => catalogStatusOf(isActive(row)),
    locked: STATUS_LOCKED,
  }
}

export function catalogStatusColumn<R>(
  words: CatalogStatusWords,
  isActive: (row: R) => boolean
): DatabaseColumn<R> {
  const options = catalogStatusOptions(words)
  const optionOf = (row: R) =>
    options.find((option) => option.value === catalogStatusOf(isActive(row))) ??
    options[0]
  return {
    id: "status",
    label: "Status",
    icon: Activity01Icon,
    width: 130,
    type: "status",
    options,
    filter: "status",
    group: "status",
    sortable: true,
    hint: STATUS_LOCKED,
    value: (row) => catalogStatusOf(isActive(row)),
    preview: (row) => optionOf(row).label,
    cell: (row, wrapped) => (
      <DatabaseReadCell wrapped={wrapped}>
        <OptionChip option={optionOf(row)} />
      </DatabaseReadCell>
    ),
  }
}

// ---------------------------------------------------------------------------
// Brand and category filters (Products and Items)

/** Products whose brand is only text, not a managed brand. */
export const NEEDS_BRAND = "__legacy__"
export const UNBRANDED = "unbranded"

/**
 * The value a product's brand takes in the Brand filter and board: the
 * managed brand's id, else `brand:<name in lower case>` for a brand that is
 * only text, else "unbranded". These are the old register's brand keys, so
 * older `brands=` links keep their meaning.
 */
export function catalogBrandKey(product: Product | undefined): string {
  if (!product) return ""
  if (product.brand_id) return product.brand_id
  const brand = (product.brand_name ?? product.brand).trim()
  return brand ? `brand:${brand.toLocaleLowerCase()}` : UNBRANDED
}

/** The old register's brand test, for one chosen value. */
export function matchesCatalogBrand(
  product: Product | undefined,
  chosen: string
) {
  if (!chosen) return true
  if (!product) return false
  if (chosen === NEEDS_BRAND) return !product.brand_id
  if (chosen === UNBRANDED || chosen.startsWith("brand:")) {
    return !product.brand_id && catalogBrandKey(product) === chosen
  }
  return product.brand_id === chosen
}

/** Any of the chosen brands; none chosen keeps every product. */
export function matchesCatalogBrands(
  product: Product | undefined,
  chosen: readonly string[] | undefined
) {
  if (!chosen?.length) return true
  return chosen.some((value) => matchesCatalogBrand(product, value))
}

/** Brands that are only text on a product, sorted by name. */
export function textBrandOptions(
  products: readonly Product[]
): DatabaseOption[] {
  const options = new Map<string, string>()
  for (const product of products) {
    if (product.brand_id) continue
    const brand = (product.brand_name ?? product.brand).trim()
    const value = catalogBrandKey(product)
    if (!options.has(value)) options.set(value, brand || "Brand needed")
  }
  return [...options.entries()]
    .map(([value, label]) => ({ value, label }))
    .sort((left, right) => catalogCollator.compare(left.label, right.label))
}

/**
 * Every brand a product can have, for the Brand board: the managed brands
 * in their loaded order, then brands that are only text.
 */
export function catalogBrandOptions(
  brands: readonly Brand[],
  products: readonly Product[]
): DatabaseOption[] {
  return [
    ...brands.map((brand) => ({ value: brand.id, label: brand.name })),
    ...textBrandOptions(products),
  ]
}

/**
 * The Brand filter's choices, as the old toolbar offered them: managed
 * brands, brands that are only text, then Needs brand while any product
 * lacks a managed brand.
 */
export function catalogBrandFilter(
  brands: readonly Brand[],
  products: readonly Product[]
): DatabaseFilter {
  return {
    id: "brand",
    label: "Brand",
    icon: Tag01Icon,
    multiple: true,
    options: [
      ...catalogBrandOptions(brands, products),
      ...(products.some((product) => !product.brand_id)
        ? [{ value: NEEDS_BRAND, label: "Needs brand" }]
        : []),
    ],
  }
}

export function catalogCategoryOptions(
  categories: readonly CatalogCategory[]
): DatabaseOption[] {
  return categories.map((category) => ({
    value: category.id,
    label: category.name,
  }))
}

/** One category, as the old toolbar's Category choice. */
export function catalogCategoryFilter(
  categories: readonly CatalogCategory[]
): DatabaseFilter {
  return {
    id: "category",
    label: "Category",
    icon: Folder01Icon,
    anyLabel: "All categories",
    options: catalogCategoryOptions(categories),
  }
}

export function matchesCatalogCategory(
  product: Product | undefined,
  chosen: string | undefined
) {
  return !chosen || product?.category_id === chosen
}

/**
 * Where a board says a card's brand or category changes: on the model,
 * which every item of it shares. The Models board moves cards for people
 * who may change the catalog; the Items board only shows.
 */
export const BRAND_LOCKED = "Brand changes on the model"
export const CATEGORY_LOCKED = "Category changes on the model"

/** True for a managed brand's lane, which a card can move into. */
export function isManagedBrandKey(key: string) {
  return Boolean(key) && key !== UNBRANDED && !key.startsWith("brand:")
}

export function catalogBrandGroup<R>(
  options: readonly DatabaseOption[],
  productOf: (row: R) => Product | undefined,
  move?: (row: R, to: string) => Promise<unknown>
): DatabaseGroup<R> {
  return {
    id: "brand",
    label: "Brand",
    icon: Tag01Icon,
    options,
    of: (row) => catalogBrandKey(productOf(row)),
    move: move
      ? (row, to) => {
          if (!isManagedBrandKey(to))
            throw new Error("Move it into one of the shop's brands.")
          return move(row, to)
        }
      : undefined,
    locked: BRAND_LOCKED,
  }
}

export function catalogCategoryGroup<R>(
  categories: readonly CatalogCategory[],
  productOf: (row: R) => Product | undefined,
  move?: (row: R, to: string) => Promise<unknown>
): DatabaseGroup<R> {
  return {
    id: "category",
    label: "Category",
    icon: Folder01Icon,
    options: catalogCategoryOptions(categories),
    of: (row) => productOf(row)?.category_id ?? "",
    move,
    locked: CATEGORY_LOCKED,
  }
}
