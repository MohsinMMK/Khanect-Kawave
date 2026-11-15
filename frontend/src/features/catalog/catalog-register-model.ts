import type {
  Brand,
  CatalogCategory,
  Product,
  Service,
  Variant,
} from "@/lib/types"

/**
 * The catalog databases' data model: the brand name helper, the counts
 * and price ranges behind the Products, Brands and Categories databases, and
 * each one's sort order. Columns live in `catalog-*-database.tsx`.
 */

/** A sort direction for the catalog's sort helpers. */
export type SortDirection = "asc" | "desc"

export const catalogCollator = new Intl.Collator(undefined, {
  numeric: true,
  sensitivity: "base",
})

/** A product's brand as staff read it: the managed brand, else its text. */
export function productBrandName(product: Product | undefined): string {
  return (product?.brand_name || product?.brand || "").trim()
}

// ---------------------------------------------------------------------------
// Catalog index: counts and price ranges worked out from the full lists the
// catalog already loads (none of these lists is paged).

export type ProductSummary = {
  id: string
  product: Product
  items: Variant[]
  serialized: boolean
  lowPrice: number | null
  highPrice: number | null
}

export type BrandSummary = {
  id: string
  brand: Brand
  products: number
  items: number
}

export type CategorySummary = {
  id: string
  category: CatalogCategory
  products: number
  items: number
}

export function summarizeProducts(
  products: readonly Product[],
  variants: readonly Variant[]
): ProductSummary[] {
  const itemsByProduct = new Map<string, Variant[]>()
  for (const variant of variants) {
    const list = itemsByProduct.get(variant.product_id) ?? []
    list.push(variant)
    itemsByProduct.set(variant.product_id, list)
  }
  return products.map((product) => {
    const items = itemsByProduct.get(product.id) ?? []
    const prices = items
      .map((item) => Number(item.base_selling_price))
      .filter((price) => isPositivePrice(price))
    return {
      id: product.id,
      product,
      items,
      serialized: items.some((item) => item.tracking_mode === "serialized"),
      lowPrice: prices.length ? Math.min(...prices) : null,
      highPrice: prices.length ? Math.max(...prices) : null,
    }
  })
}

function isPositivePrice(price: number) {
  return Number.isFinite(price) && price > 0
}

export function summarizeBrands(
  brands: readonly Brand[],
  products: readonly ProductSummary[]
): BrandSummary[] {
  return brands.map((brand) => {
    const owned = products.filter(
      (entry) => entry.product.brand_id === brand.id
    )
    return {
      id: brand.id,
      brand,
      products: owned.length,
      items: owned.reduce((total, entry) => total + entry.items.length, 0),
    }
  })
}

export function summarizeCategories(
  categories: readonly CatalogCategory[],
  products: readonly ProductSummary[]
): CategorySummary[] {
  return categories.map((category) => {
    const owned = products.filter(
      (entry) => entry.product.category_id === category.id
    )
    return {
      id: category.id,
      category,
      products: owned.length,
      items: owned.reduce((total, entry) => total + entry.items.length, 0),
    }
  })
}

// ---------------------------------------------------------------------------
// Sorting: each database's sort keys and order.

/** Sorts a copy of `rows` by the register's chosen key and order. */
export function sortRows<T, K extends string>(
  rows: readonly T[],
  sort: { key: K; direction: SortDirection },
  compare: Record<K, (left: T, right: T) => number>
): T[] {
  const sign = sort.direction === "asc" ? 1 : -1
  return [...rows].sort((left, right) => sign * compare[sort.key](left, right))
}

function byNumber(left: number | null, right: number | null) {
  return (left ?? -1) - (right ?? -1)
}

// ---------------------------------------------------------------------------
// Products register: one row per product (brand and model).

type ProductSortKey = "name" | "brand" | "items" | "price"

export const PRODUCT_SORT: Record<
  ProductSortKey,
  (left: ProductSummary, right: ProductSummary) => number
> = {
  name: (left, right) =>
    catalogCollator.compare(left.product.name, right.product.name),
  brand: (left, right) =>
    catalogCollator.compare(
      productBrandName(left.product),
      productBrandName(right.product)
    ) || catalogCollator.compare(left.product.name, right.product.name),
  items: (left, right) => left.items.length - right.items.length,
  price: (left, right) => byNumber(left.lowPrice, right.lowPrice),
}

// ---------------------------------------------------------------------------
// Items register: one row per item (what is sold).

type ItemSortKey = "name" | "sku" | "product" | "price"

export type ItemRow = Variant & { product?: Product }

function itemPrice(row: ItemRow) {
  const price = Number(row.base_selling_price)
  return isPositivePrice(price) ? price : null
}

export const ITEM_SORT: Record<
  ItemSortKey,
  (left: ItemRow, right: ItemRow) => number
> = {
  name: (left, right) => catalogCollator.compare(left.name, right.name),
  sku: (left, right) => catalogCollator.compare(left.sku, right.sku),
  product: (left, right) =>
    catalogCollator.compare(
      `${productBrandName(left.product)} ${left.product?.name ?? ""}`,
      `${productBrandName(right.product)} ${right.product?.name ?? ""}`
    ) || catalogCollator.compare(left.name, right.name),
  price: (left, right) => byNumber(itemPrice(left), itemPrice(right)),
}

// ---------------------------------------------------------------------------
// Brands register.

type BrandSortKey = "name" | "products" | "items"

export const BRAND_SORT: Record<
  BrandSortKey,
  (left: BrandSummary, right: BrandSummary) => number
> = {
  name: (left, right) =>
    catalogCollator.compare(left.brand.name, right.brand.name),
  products: (left, right) => left.products - right.products,
  items: (left, right) => left.items - right.items,
}

// ---------------------------------------------------------------------------
// Categories register.

type CategorySortKey = "name" | "products"

export const CATEGORY_SORT: Record<
  CategorySortKey,
  (left: CategorySummary, right: CategorySummary) => number
> = {
  name: (left, right) =>
    catalogCollator.compare(left.category.name, right.category.name),
  products: (left, right) => left.products - right.products,
}

// ---------------------------------------------------------------------------
// Services register (fees; no profile, as there is no service detail API).

type ServiceSortKey = "name" | "price"

function servicePrice(row: Service) {
  const price = Number(row.base_selling_price)
  return isPositivePrice(price) ? price : null
}

export const SERVICE_SORT: Record<
  ServiceSortKey,
  (left: Service, right: Service) => number
> = {
  name: (left, right) => catalogCollator.compare(left.name, right.name),
  price: (left, right) => byNumber(servicePrice(left), servicePrice(right)),
}
