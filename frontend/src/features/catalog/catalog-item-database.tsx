import {
  Folder01Icon,
  IdIcon,
  Layers01Icon,
  Money01Icon,
  Package01Icon,
  RulerIcon,
  SmartPhone01Icon,
  Tag01Icon,
} from "@hugeicons/core-free-icons"

import { DatabaseTextCell } from "@/components/database/database-cells"
import type { DatabaseFace } from "@/components/database/database-layouts"
import {
  copyAs,
  makeView,
  type DatabaseColumn,
  type DatabaseFilter,
  type DatabaseGroup,
  type DatabaseView,
} from "@/components/database/database-model"
import { propertyColumn } from "@/components/database/database-property"
import { MoneyText } from "@/components/money-text"
import { staffLabel } from "@/lib/staff-labels"
import type { Brand, CatalogCategory, Product, Variant } from "@/lib/types"

import { customColumnsText } from "@/components/database/database-custom-query"
import {
  catalogBrandFilter,
  catalogBrandGroup,
  catalogBrandOptions,
  catalogCategoryFilter,
  catalogCategoryGroup,
  catalogStatusColumn,
  catalogStatusFilter,
  catalogStatusGroup,
  chosenCatalogStatus,
  matchesCatalogBrands,
  matchesCatalogCategory,
  matchesCatalogStatus,
} from "./catalog-database-parts"
import {
  CatalogDatabaseCover,
  CatalogDatabaseKindTile,
} from "./catalog-database-tiles"
import {
  CATALOG_READ_ONLY,
  amountOrNull,
  barcodeProblem,
  costProblem,
  priceProblem,
  requiredText,
  type CatalogEditing,
} from "./catalog-editing"
import {
  ITEM_SORT,
  productBrandName,
  type ItemRow,
} from "./catalog-register-model"

/*
 * The Items register as a shared database (DESIGN.md "Database views"):
 * one row per sellable item with its product beside it. The catalog lists
 * load whole, so the shared engine filters, searches and sorts them in the
 * browser (`catalogItemMatch`, `catalogItemSearchText`, the typed
 * columns). For people who may change the catalog, an active item's
 * name, code, barcode and selling price save from their cells, and the
 * owner's cost too; the rest shows, and archiving happens on the record.
 */

export const CATALOG_ITEM_VIEWS_STORAGE_KEY = "kawave.catalog.items.views.v1"

export type CatalogItemRow = ItemRow

/**
 * Each item with its product, as the old register joined them, by brand
 * and product then name: the order a view without a sort keeps.
 */
export function catalogItemRows(
  products: readonly Product[],
  variants: readonly Variant[]
): CatalogItemRow[] {
  const productsById = new Map(products.map((product) => [product.id, product]))
  return variants
    .map((variant) => ({
      ...variant,
      product: productsById.get(variant.product_id),
    }))
    .sort(ITEM_SORT.product)
}

export function catalogItemRowId(row: CatalogItemRow) {
  return row.id
}

function productOf(row: CatalogItemRow) {
  return row.product
}

function productText(row: CatalogItemRow) {
  return [productBrandName(row.product), row.product?.name]
    .filter(Boolean)
    .join(" · ")
}

function unitText(row: CatalogItemRow) {
  return row.tracking_mode === "quantity"
    ? row.base_unit_symbol || "Not recorded"
    : "One item"
}

function identifierText(row: CatalogItemRow) {
  return row.required_identifier_kind
    ? staffLabel(row.required_identifier_kind)
    : "—"
}

/** An item's selling price, or null when it is set at the sale. */
function itemPrice(row: CatalogItemRow): number | null {
  const price = Number(row.base_selling_price)
  return row.base_selling_price && Number.isFinite(price) && price > 0
    ? price
    : null
}

// ---------------------------------------------------------------------------
// Views

/** The old register's optional columns stay in the table only. */
const DETAIL_COLUMNS = [
  "edition",
  "tracking",
  "unit",
  "ident",
  "barcode",
  "brand",
  "category",
  "cost",
]

export const DEFAULT_CATALOG_ITEM_VIEWS: readonly DatabaseView[] = [
  makeView({
    id: "all",
    name: "All items",
    layout: "table",
    // The old register showed every column but these, which are new here.
    hidden: ["barcode", "brand", "category", "cost"],
  }),
  makeView({
    id: "gallery",
    name: "Gallery",
    layout: "gallery",
    hidden: [...DETAIL_COLUMNS, "sku", "status"],
  }),
  makeView({
    id: "board",
    name: "Board",
    layout: "board",
    group: "brand",
    hidden: [...DETAIL_COLUMNS],
  }),
]

// ---------------------------------------------------------------------------
// Filtering and search (the engine sorts by the typed columns)

/**
 * The view's older filter chips, as the old register read them: the
 * product's category and brand, and the item's own status.
 */
export function catalogItemMatch(
  row: CatalogItemRow,
  view: DatabaseView
): boolean {
  return (
    matchesCatalogCategory(row.product, view.filters.category?.[0]) &&
    matchesCatalogBrands(row.product, view.filters.brand) &&
    matchesCatalogStatus(row.is_active, chosenCatalogStatus(view.filters))
  )
}

/**
 * What the search reads in an item: the item (name, item code, barcode,
 * edition, tracking), its product (name, brand, category,
 * specifications) and the shop's own properties.
 */
export function catalogItemSearchText(
  columns: readonly DatabaseColumn<CatalogItemRow>[]
): (row: CatalogItemRow) => string {
  return (row) => {
    const product = row.product
    return [
      row.name,
      row.sku,
      row.barcode,
      row.trim_name,
      row.tracking_mode,
      row.required_identifier_kind,
      product?.name,
      product ? (product.brand_name ?? product.brand) : "",
      product?.category_name,
      ...(product?.attributes ?? []).flatMap((attribute) => [
        attribute.name,
        attribute.value,
      ]),
      customColumnsText(columns, row),
    ]
      .filter(Boolean)
      .join(" ")
  }
}

// ---------------------------------------------------------------------------
// Filters and boards

/** Brand, Category and Status, as the old toolbar offered them on Items. */
export function catalogItemFilters(
  brands: readonly Brand[],
  products: readonly Product[],
  categories: readonly CatalogCategory[]
): DatabaseFilter[] {
  return [
    catalogBrandFilter(brands, products),
    ...(categories.length ? [catalogCategoryFilter(categories)] : []),
    catalogStatusFilter("archived"),
  ]
}

/**
 * Brand, Category and Status boards. Brand and category belong to the
 * product and status changes by archiving the item, so each board only
 * shows.
 */
export function catalogItemGroups(
  brands: readonly Brand[],
  products: readonly Product[],
  categories: readonly CatalogCategory[]
): DatabaseGroup<CatalogItemRow>[] {
  return [
    catalogBrandGroup(catalogBrandOptions(brands, products), productOf),
    catalogCategoryGroup(categories, productOf),
    catalogStatusGroup("archived", (row: CatalogItemRow) => row.is_active),
  ]
}

// ---------------------------------------------------------------------------
// Columns and face

function itemTile(row: CatalogItemRow) {
  return (
    <CatalogDatabaseKindTile
      product={row.product}
      serialized={row.tracking_mode === "serialized"}
    />
  )
}

function priceShown(row: CatalogItemRow) {
  return row.base_selling_price ? (
    <MoneyText value={row.base_selling_price} />
  ) : (
    <span className="text-muted-foreground">Manual</span>
  )
}

const column = propertyColumn<CatalogItemRow>

/**
 * Every Items column; each only shows. The first nine are the old
 * register's (Item, Item code, Product, Edition, Selling price, Tracking,
 * Unit, IMEI or serial, Status); Barcode, Brand, Category and Cost price
 * are new and start hidden. `cost` adds the Cost price (the owner's
 * reference cost, never posted), which every role that sells may read
 * (owner decision, 12 Nov 2026), so a page passes true today.
 */
export function catalogItemColumns(
  access: { cost: boolean } = { cost: true },
  editing: CatalogEditing = CATALOG_READ_ONLY
): DatabaseColumn<CatalogItemRow>[] {
  const editable = (row: CatalogItemRow) => editing.canWrite && row.is_active
  return copyAs(
    "catalog_item",
    [
      {
        id: "name",
        label: "Item",
        icon: SmartPhone01Icon,
        width: 260,
        title: true,
        type: "text",
        sortable: true,
        value: (row) => row.name,
        cell: (row, wrapped) => (
          <span className="flex min-w-0 flex-1 items-center gap-2 ps-2">
            {itemTile(row)}
            <DatabaseTextCell
              title
              value={row.name}
              label="Item"
              wrapped={wrapped}
              onSave={
                editable(row)
                  ? (value) =>
                      editing.item(row.id, {
                        name: requiredText(value, "An item needs a name."),
                      })
                  : undefined
              }
            />
          </span>
        ),
      },
      column({
        type: "identifier",
        id: "sku",
        label: "Item code",
        sortable: true,
        read: (row) => row.sku,
        editable,
        save: (row, value) =>
          editing.item(row.id, {
            sku: requiredText(value, "An item needs an item code."),
          }),
      }),
      {
        ...column({
          type: "text",
          id: "product",
          label: "Product",
          icon: Package01Icon,
          width: 220,
          sortable: true,
          read: productText,
        }),
        // Brand and product, then item name among one product's.
        compare: ITEM_SORT.product,
      },
      column({
        type: "text",
        id: "edition",
        label: "Edition",
        width: 140,
        read: (row) => row.trim_name,
      }),
      column({
        type: "money",
        id: "price",
        label: "Selling price",
        width: 150,
        sortable: true,
        read: (row) => row.base_selling_price,
        empty: <span className="text-muted-foreground">Manual</span>,
        value: itemPrice,
        preview: priceShown,
        editable: (row) => editable(row) && editing.canPrice,
        check: (_row, next) => priceProblem(next),
        save: (row, value) => editing.price("variant", row.id, value),
      }),
      column({
        type: "text",
        id: "tracking",
        label: "Tracking",
        icon: Layers01Icon,
        width: 130,
        read: (row) => staffLabel(row.tracking_mode),
      }),
      column({
        type: "text",
        id: "unit",
        label: "Unit",
        icon: RulerIcon,
        width: 120,
        read: unitText,
      }),
      column({
        type: "text",
        id: "ident",
        label: "IMEI or serial",
        icon: IdIcon,
        width: 150,
        read: identifierText,
      }),
      column({
        type: "identifier",
        id: "barcode",
        label: "Barcode",
        read: (row) => row.barcode,
        editable,
        check: (_row, next) => barcodeProblem(next),
        save: (row, value) =>
          editing.item(row.id, { barcode: value.trim() || null }),
      }),
      column({
        type: "text",
        id: "brand",
        label: "Brand",
        icon: Tag01Icon,
        width: 160,
        sortable: true,
        filter: "brand",
        group: "brand",
        read: (row) => productBrandName(row.product),
      }),
      column({
        type: "text",
        id: "category",
        label: "Category",
        icon: Folder01Icon,
        width: 160,
        sortable: true,
        filter: "category",
        group: "category",
        read: (row) => row.product?.category_name,
      }),
      ...(access.cost
        ? [
            column({
              type: "money",
              id: "cost",
              label: "Cost price",
              icon: Money01Icon,
              hint: "The owner's reference cost; it never posts",
              read: (row) => row.reference_cost,
              editable: (row) => editable(row) && editing.canSetCost,
              check: (_row, next) => costProblem(next),
              save: (row, value) =>
                editing.item(row.id, { reference_cost: amountOrNull(value) }),
            }),
          ]
        : []),
      catalogStatusColumn("archived", (row: CatalogItemRow) => row.is_active),
    ],
    ITEM_COPY_FIELDS
  )
}

/** Archived items read quieter. */
export function catalogItemMuted(row: CatalogItemRow) {
  return !row.is_active
}

/** How an item reads on a card or a list row. */
export function catalogItemFace(row: CatalogItemRow): DatabaseFace {
  return {
    title: row.name,
    leading: itemTile(row),
    subtitle: productText(row) || undefined,
    cover: (
      <CatalogDatabaseCover
        brandId={row.product?.brand_id}
        hasLogo={row.product?.brand_has_logo}
        serialized={row.tracking_mode === "serialized"}
      />
    ),
    muted: catalogItemMuted(row),
  }
}

/** The name screen readers give a row ("Select Galaxy S24 256 GB, ABC-1"). */
export function catalogItemRowLabel(row: CatalogItemRow) {
  return row.sku ? `${row.name}, ${row.sku}` : row.name
}

/**
 * The built-in columns the owner may turn into properties of the shop's
 * own (Change type), by the server's field name.
 */
const ITEM_COPY_FIELDS: Record<string, string> = {
  sku: "code",
  barcode: "barcode",
  product: "product",
  edition: "edition",
  brand: "brand",
  category: "category",
  price: "price",
}
