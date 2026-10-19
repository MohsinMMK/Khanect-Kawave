import type {
  RegisterColumnOption,
  RegisterSortOption,
  SortDirection,
} from "@/components/register-display-menu"
import type {
  Brand,
  CatalogCategory,
  Product,
  Service,
  Variant,
} from "@/lib/types"

/**
 * The catalog registers' data model: search and status helpers, the counts
 * and price ranges behind the Products, Brands and Categories registers, and
 * each register's columns, sort options and sort order. The cells live in
 * `catalog-register-columns.tsx`.
 */

export const catalogCollator = new Intl.Collator(undefined, {
  numeric: true,
  sensitivity: "base",
})

export function includesCatalogQuery(
  value: string | null | undefined,
  query: string
) {
  return String(value ?? "")
    .toLocaleLowerCase()
    .includes(query)
}

/** A product's brand as staff read it: the managed brand, else its text. */
export function productBrandName(product: Product | undefined): string {
  return (product?.brand_name || product?.brand || "").trim()
}

/** Status filter shared by the Products, Items and Brands registers. */
export type CatalogStatusFilter = "" | "active" | "archived"

export function matchesStatus(isActive: boolean, filter: CatalogStatusFilter) {
  return !filter || (filter === "active") === isActive
}

export function countLabel(count: number, one: string, many: string) {
  return `${count.toLocaleString("en")} ${count === 1 ? one : many}`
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
// Register layout: the viewer's columns, their order and the sort, with the
// Display menu and column header menu, as on the customer register.

export type RegisterSpec<C extends string, K extends string> = {
  /** Every column in its default order; the first is the name. */
  columnIds: readonly C[]
  /** Columns the viewer may hide, with their Display labels. */
  optional: readonly RegisterColumnOption<C>[]
  optionalIds: readonly C[]
  defaultHidden?: readonly C[]
  hiddenKey: string
  orderKey: string
  sortOptions: readonly RegisterSortOption<K>[]
  defaultSort: { key: K; direction: SortDirection }
}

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

export type ProductColumn =
  | "name"
  | "brand"
  | "category"
  | "items"
  | "price"
  | "status"
type ProductSortKey = "name" | "brand" | "items" | "price"

const PRODUCT_COLUMN_IDS: readonly ProductColumn[] = [
  "name",
  "brand",
  "category",
  "items",
  "price",
  "status",
]
const PRODUCT_OPTIONAL: readonly RegisterColumnOption<ProductColumn>[] = [
  { id: "brand", label: "Brand" },
  { id: "category", label: "Category" },
  { id: "items", label: "Items" },
  { id: "price", label: "Price" },
  { id: "status", label: "Status" },
]

export const PRODUCT_REGISTER: RegisterSpec<ProductColumn, ProductSortKey> = {
  columnIds: PRODUCT_COLUMN_IDS,
  optional: PRODUCT_OPTIONAL,
  optionalIds: PRODUCT_OPTIONAL.map((column) => column.id),
  hiddenKey: "kawave.catalog.product-columns",
  orderKey: "kawave.catalog.product-column-order",
  sortOptions: [
    {
      key: "name",
      label: "Name",
      directions: ["A to Z", "Z to A"],
      initial: "asc",
    },
    {
      key: "brand",
      label: "Brand",
      directions: ["A to Z", "Z to A"],
      initial: "asc",
    },
    {
      key: "items",
      label: "Items",
      directions: ["Fewest first", "Most first"],
      initial: "desc",
    },
    {
      key: "price",
      label: "Price",
      directions: ["Lowest first", "Highest first"],
      initial: "asc",
    },
  ],
  defaultSort: { key: "name", direction: "asc" },
}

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

export type ItemColumn =
  | "name"
  | "sku"
  | "product"
  | "edition"
  | "price"
  | "tracking"
  | "unit"
  | "ident"
  | "status"
type ItemSortKey = "name" | "sku" | "product" | "price"

const ITEM_COLUMN_IDS: readonly ItemColumn[] = [
  "name",
  "sku",
  "product",
  "edition",
  "price",
  "tracking",
  "unit",
  "ident",
  "status",
]
const ITEM_OPTIONAL: readonly RegisterColumnOption<ItemColumn>[] = [
  { id: "sku", label: "Item code" },
  { id: "product", label: "Product" },
  { id: "edition", label: "Edition" },
  { id: "price", label: "Selling price" },
  { id: "tracking", label: "Tracking" },
  { id: "unit", label: "Unit" },
  { id: "ident", label: "IMEI or serial" },
  { id: "status", label: "Status" },
]

export const ITEM_REGISTER: RegisterSpec<ItemColumn, ItemSortKey> = {
  columnIds: ITEM_COLUMN_IDS,
  optional: ITEM_OPTIONAL,
  optionalIds: ITEM_OPTIONAL.map((column) => column.id),
  hiddenKey: "kawave.catalog.item-columns",
  orderKey: "kawave.catalog.item-column-order",
  sortOptions: [
    {
      key: "name",
      label: "Name",
      directions: ["A to Z", "Z to A"],
      initial: "asc",
    },
    {
      key: "sku",
      label: "Item code",
      directions: ["A to Z", "Z to A"],
      initial: "asc",
    },
    {
      key: "product",
      label: "Product",
      directions: ["A to Z", "Z to A"],
      initial: "asc",
    },
    {
      key: "price",
      label: "Selling price",
      directions: ["Lowest first", "Highest first"],
      initial: "asc",
    },
  ],
  defaultSort: { key: "product", direction: "asc" },
}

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

export type BrandColumn = "name" | "products" | "items" | "status"
type BrandSortKey = "name" | "products" | "items"

const BRAND_COLUMN_IDS: readonly BrandColumn[] = [
  "name",
  "products",
  "items",
  "status",
]
const BRAND_OPTIONAL: readonly RegisterColumnOption<BrandColumn>[] = [
  { id: "products", label: "Products" },
  { id: "items", label: "Items" },
  { id: "status", label: "Status" },
]

export const BRAND_REGISTER: RegisterSpec<BrandColumn, BrandSortKey> = {
  columnIds: BRAND_COLUMN_IDS,
  optional: BRAND_OPTIONAL,
  optionalIds: BRAND_OPTIONAL.map((column) => column.id),
  hiddenKey: "kawave.catalog.brand-columns",
  orderKey: "kawave.catalog.brand-column-order",
  sortOptions: [
    {
      key: "name",
      label: "Name",
      directions: ["A to Z", "Z to A"],
      initial: "asc",
    },
    {
      key: "products",
      label: "Products",
      directions: ["Fewest first", "Most first"],
      initial: "desc",
    },
    {
      key: "items",
      label: "Items",
      directions: ["Fewest first", "Most first"],
      initial: "desc",
    },
  ],
  defaultSort: { key: "name", direction: "asc" },
}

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

export type CategoryColumn = "name" | "products" | "items" | "status"
type CategorySortKey = "name" | "products"

const CATEGORY_COLUMN_IDS: readonly CategoryColumn[] = [
  "name",
  "products",
  "items",
  "status",
]
const CATEGORY_OPTIONAL: readonly RegisterColumnOption<CategoryColumn>[] = [
  { id: "products", label: "Products" },
  { id: "items", label: "Items" },
  { id: "status", label: "Status" },
]

export const CATEGORY_REGISTER: RegisterSpec<CategoryColumn, CategorySortKey> =
  {
    columnIds: CATEGORY_COLUMN_IDS,
    optional: CATEGORY_OPTIONAL,
    optionalIds: CATEGORY_OPTIONAL.map((column) => column.id),
    hiddenKey: "kawave.catalog.category-columns",
    orderKey: "kawave.catalog.category-column-order",
    sortOptions: [
      {
        key: "name",
        label: "Name",
        directions: ["A to Z", "Z to A"],
        initial: "asc",
      },
      {
        key: "products",
        label: "Products",
        directions: ["Fewest first", "Most first"],
        initial: "desc",
      },
    ],
    defaultSort: { key: "name", direction: "asc" },
  }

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

export type ServiceColumn = "name" | "price" | "notes" | "status"
type ServiceSortKey = "name" | "price"

const SERVICE_COLUMN_IDS: readonly ServiceColumn[] = [
  "name",
  "price",
  "notes",
  "status",
]
const SERVICE_OPTIONAL: readonly RegisterColumnOption<ServiceColumn>[] = [
  { id: "price", label: "Selling price" },
  { id: "notes", label: "Notes" },
  { id: "status", label: "Status" },
]

export const SERVICE_REGISTER: RegisterSpec<ServiceColumn, ServiceSortKey> = {
  columnIds: SERVICE_COLUMN_IDS,
  optional: SERVICE_OPTIONAL,
  optionalIds: SERVICE_OPTIONAL.map((column) => column.id),
  hiddenKey: "kawave.catalog.service-columns",
  orderKey: "kawave.catalog.service-column-order",
  sortOptions: [
    {
      key: "name",
      label: "Name",
      directions: ["A to Z", "Z to A"],
      initial: "asc",
    },
    {
      key: "price",
      label: "Selling price",
      directions: ["Lowest first", "Highest first"],
      initial: "asc",
    },
  ],
  defaultSort: { key: "name", direction: "asc" },
}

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
