import {
  BarCode01Icon,
  CubeIcon,
  Folder01Icon,
  Money01Icon,
  Money03Icon,
  Package01Icon,
  Tag01Icon,
} from "@hugeicons/core-free-icons"

import {
  DatabaseNumberCell,
  DatabaseReadCell,
  DatabaseSelectCell,
  DatabaseTextCell,
} from "@/components/database/database-cells"
import type { DatabaseFace } from "@/components/database/database-layouts"
import {
  copyAs,
  makeView,
  type DatabaseColumn,
  type DatabaseFilter,
  type DatabaseGroup,
  type DatabaseTree,
  type DatabaseView,
} from "@/components/database/database-model"
import { MoneyText } from "@/components/money-text"
import { formatCount, formatMoney } from "@/lib/money"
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
  PRODUCT_SORT,
  catalogCollator,
  productBrandName,
  summarizeProducts,
  type ItemRow,
  type ProductSummary,
} from "./catalog-register-model"

/*
 * The Products register as a shared database (DESIGN.md "Database views"):
 * one row per product, which unfolds in the table to its items. Products
 * and items are one row type (a union), so both share the columns; a cell
 * a kind has no value for stays empty (an item has no item count, a
 * product no item code). The catalog lists load whole, so the shared
 * engine filters, searches and sorts them in the browser
 * (`catalogProductMatch`, `catalogProductSearchText`, the typed columns).
 * For people who may change the catalog, an active product's name, brand
 * and category save from their cells (and its Brand and Category boards
 * move cards), and an active item's name, code, barcode and prices as on
 * Items. Status changes on the record.
 */

export const CATALOG_PRODUCT_VIEWS_STORAGE_KEY =
  "kawave.catalog.products.views.v1"

export type CatalogProductRow =
  | { kind: "product"; id: string; summary: ProductSummary }
  | { kind: "item"; id: string; item: ItemRow; product: Product }

/** Products and items never share an id in one table. */
export function catalogProductRowId(row: CatalogProductRow) {
  return row.id
}

export function productRowOf(summary: ProductSummary): CatalogProductRow {
  return { kind: "product", id: `product:${summary.id}`, summary }
}

export function productItemRowOf(
  variant: Variant,
  product: Product
): CatalogProductRow {
  return {
    kind: "item",
    id: `item:${variant.id}`,
    item: { ...variant, product },
    product,
  }
}

/**
 * The register's rows: one per product, with its items and price range
 * worked out as the old register did (`summarizeProducts`), by name, the
 * order a view without a sort keeps.
 */
export function catalogProductRows(
  products: readonly Product[],
  variants: readonly Variant[]
): CatalogProductRow[] {
  return [...summarizeProducts(products, variants)]
    .sort(PRODUCT_SORT.name)
    .map(productRowOf)
}

/** The product a row is, or belongs to. */
export function catalogRowProduct(row: CatalogProductRow): Product {
  return row.kind === "product" ? row.summary.product : row.product
}

/** What opening a row asks the URL for: its product or its item. */
export function catalogProductRecordOf(
  row: CatalogProductRow
): { product: string } | { item: string } {
  return row.kind === "product"
    ? { product: row.summary.id }
    : { item: row.item.id }
}

function rowActive(row: CatalogProductRow) {
  return row.kind === "product"
    ? row.summary.product.is_active
    : row.item.is_active
}

function rowSerialized(row: CatalogProductRow) {
  return row.kind === "product"
    ? row.summary.serialized
    : row.item.tracking_mode === "serialized"
}

function rowName(row: CatalogProductRow) {
  return row.kind === "product" ? row.summary.product.name : row.item.name
}

/**
 * A product unfolds to its items, by name; an item has none. The items
 * show whatever their own status, as the product's sheet lists them.
 * They are already in memory (the Products list loads every item).
 */
export function catalogProductTree(
  options: { onNew?: (parent: CatalogProductRow) => void } = {}
): DatabaseTree<CatalogProductRow> {
  const onNew = options.onNew
  return {
    childrenOf: (row, level) => {
      if (level > 0 || row.kind !== "product") return null
      return {
        noun: ["item", "items"],
        rows: [...row.summary.items]
          .sort((left, right) => catalogCollator.compare(left.name, right.name))
          .map((variant) => productItemRowOf(variant, row.summary.product)),
        add: onNew
          ? [{ label: "New item", onSelect: () => onNew(row) }]
          : undefined,
      }
    },
  }
}

// ---------------------------------------------------------------------------
// Views

/** Columns the item rows fill; the default views keep them out of cards. */
const ITEM_ONLY = ["code", "barcode", "cost"]

export const DEFAULT_CATALOG_PRODUCT_VIEWS: readonly DatabaseView[] = [
  makeView({
    id: "all",
    name: "All products",
    layout: "table",
    hidden: ["barcode", "cost"],
  }),
  makeView({
    id: "board",
    name: "Board",
    layout: "board",
    group: "brand",
    hidden: [...ITEM_ONLY, "brand"],
  }),
  makeView({
    id: "gallery",
    name: "Gallery",
    layout: "gallery",
    hidden: [...ITEM_ONLY, "category", "status"],
  }),
]

// ---------------------------------------------------------------------------
// Filtering and search (the engine sorts by the typed columns)

/**
 * The view's older filter chips, as the old register read them: product
 * rows only (items show when a product unfolds), the category, any of the
 * chosen brands (managed brand ids, the older `brand:<name>` and
 * "unbranded" keys, or Needs brand) and the product's status.
 */
export function catalogProductMatch(
  row: CatalogProductRow,
  view: DatabaseView
): boolean {
  if (row.kind !== "product") return false
  const product = row.summary.product
  return (
    matchesCatalogCategory(product, view.filters.category?.[0]) &&
    matchesCatalogBrands(product, view.filters.brand) &&
    matchesCatalogStatus(product.is_active, chosenCatalogStatus(view.filters))
  )
}

/**
 * What the search reads in a product row: the product (name, brand,
 * category, specifications), every one of its items (name, item code,
 * barcode, edition, tracking), so an item's code finds its product, and
 * the shop's own properties.
 */
export function catalogProductSearchText(
  columns: readonly DatabaseColumn<CatalogProductRow>[]
): (row: CatalogProductRow) => string {
  return (row) => {
    const product = catalogRowProduct(row)
    const items = row.kind === "product" ? row.summary.items : [row.item]
    return [
      product.name,
      product.brand_name ?? product.brand,
      product.category_name,
      ...(product.attributes ?? []).flatMap((attribute) => [
        attribute.name,
        attribute.value,
      ]),
      ...items.flatMap((item) => [
        item.name,
        item.sku,
        item.barcode,
        item.trim_name,
        item.tracking_mode,
        item.required_identifier_kind,
      ]),
      customColumnsText(columns, row),
    ]
      .filter(Boolean)
      .join(" ")
  }
}

// ---------------------------------------------------------------------------
// Filters and boards

/**
 * Brand (any of several), Category (one) and Status (one), as the old
 * toolbar offered them on Products.
 */
export function catalogProductFilters(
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
 * Brand, Category and Status boards. With `editing` that may change the
 * catalog, a card moved to another brand or category saves it on the
 * product; status changes by archiving, on the record.
 */
export function catalogProductGroups(
  brands: readonly Brand[],
  products: readonly Product[],
  categories: readonly CatalogCategory[],
  editing: CatalogEditing = CATALOG_READ_ONLY
): DatabaseGroup<CatalogProductRow>[] {
  const movable = (row: CatalogProductRow) => {
    if (row.kind !== "product")
      throw new Error("Move the model; its items follow it.")
    if (!row.summary.product.is_active)
      throw new Error("Restore the model before moving it.")
    return row.summary.product
  }
  return [
    catalogBrandGroup(
      catalogBrandOptions(brands, products),
      catalogRowProduct,
      editing.canWrite
        ? (row, to) => editing.product(movable(row).id, { brand_id: to })
        : undefined
    ),
    catalogCategoryGroup(
      categories,
      catalogRowProduct,
      editing.canWrite
        ? (row, to) =>
            editing.product(movable(row).id, { category_id: to || null })
        : undefined
    ),
    catalogStatusGroup("archived", rowActive),
  ]
}

// ---------------------------------------------------------------------------
// Columns and face

function rowTile(row: CatalogProductRow) {
  return (
    <CatalogDatabaseKindTile
      product={catalogRowProduct(row)}
      serialized={rowSerialized(row)}
    />
  )
}

/** An item's selling price, or null when it is set at the sale. */
function itemPrice(item: Variant): number | null {
  const price = Number(item.base_selling_price)
  return item.base_selling_price && Number.isFinite(price) && price > 0
    ? price
    : null
}

function itemCost(item: Variant): number | null {
  const cost = Number(item.reference_cost)
  return item.reference_cost && Number.isFinite(cost) ? cost : null
}

/** A product's price range, shown in its Price cell. */
function priceRangeText(summary: ProductSummary) {
  if (summary.lowPrice === null || summary.highPrice === null)
    return <span className="text-muted-foreground">Manual at sale</span>
  if (summary.lowPrice === summary.highPrice)
    return <MoneyText value={String(summary.lowPrice)} />
  return (
    <span className="inline-flex items-center gap-1 whitespace-nowrap">
      <MoneyText value={String(summary.lowPrice)} />
      <span aria-hidden="true">–</span>
      <span className="sr-only">to</span>
      <MoneyText value={String(summary.highPrice)} />
    </span>
  )
}

function priceShown(row: CatalogProductRow) {
  if (row.kind === "product") return priceRangeText(row.summary)
  const price = itemPrice(row.item)
  return price === null ? (
    <span className="text-muted-foreground">Manual</span>
  ) : (
    <MoneyText value={String(price)} />
  )
}

/**
 * Every Products column; each only shows. `cost` adds the items' Cost
 * price (the owner's reference cost, never posted). Every role that sells
 * may read it (owner decision, 12 Nov 2026), so a page passes true today;
 * the flag is there so the column can follow a later rule without a new
 * definition.
 */
export function catalogProductColumns(
  access: { cost: boolean } = { cost: true },
  editing: CatalogEditing = CATALOG_READ_ONLY
): DatabaseColumn<CatalogProductRow>[] {
  const editable = (row: CatalogProductRow) =>
    editing.canWrite && rowActive(row)
  const saveName = (row: CatalogProductRow, value: string) =>
    row.kind === "product"
      ? editing.product(row.summary.product.id, {
          name: requiredText(value, "A model needs a name."),
        })
      : editing.item(row.item.id, {
          name: requiredText(value, "An item needs a name."),
        })
  // A product row's brand list keeps its current brand, even one that has
  // no managed brand yet, so the cell never reads empty.
  const brandChoices = (product: Product) =>
    product.brand_id &&
    !editing.brandOptions.some((option) => option.value === product.brand_id)
      ? [
          { value: product.brand_id, label: productBrandName(product) },
          ...editing.brandOptions,
        ]
      : editing.brandOptions
  const categoryChoices = [
    { value: "", label: "No category" },
    ...editing.categoryOptions,
  ]
  return copyAs(
    "catalog_product",
    [
      {
        id: "name",
        label: "Product",
        icon: Package01Icon,
        width: 260,
        title: true,
        type: "text",
        sortable: true,
        value: rowName,
        cell: (row, wrapped) => (
          <span className="flex min-w-0 flex-1 items-center gap-2 ps-2">
            {rowTile(row)}
            <DatabaseTextCell
              title
              value={rowName(row)}
              label={row.kind === "product" ? "Product" : "Item"}
              wrapped={wrapped}
              onSave={
                editable(row) ? (value) => saveName(row, value) : undefined
              }
            />
          </span>
        ),
      },
      {
        id: "brand",
        label: "Brand",
        icon: Tag01Icon,
        width: 160,
        type: "text",
        sortable: true,
        // Brand, then product name among one brand's, as the old register.
        compare: (left, right) =>
          catalogCollator.compare(
            productBrandName(catalogRowProduct(left)),
            productBrandName(catalogRowProduct(right))
          ) || catalogCollator.compare(rowName(left), rowName(right)),
        filter: "brand",
        group: "brand",
        value: (row) => productBrandName(catalogRowProduct(row)),
        cell: (row, wrapped) =>
          row.kind === "product" && editable(row) ? (
            <DatabaseSelectCell
              value={row.summary.product.brand_id ?? ""}
              label="Brand"
              options={brandChoices(row.summary.product)}
              wrapped={wrapped}
              onSave={(next) =>
                next
                  ? editing.product(row.summary.product.id, { brand_id: next })
                  : undefined
              }
            />
          ) : (
            <DatabaseReadCell wrapped={wrapped}>
              <bdi>{productBrandName(catalogRowProduct(row))}</bdi>
            </DatabaseReadCell>
          ),
      },
      {
        id: "category",
        label: "Category",
        icon: Folder01Icon,
        width: 160,
        type: "text",
        sortable: true,
        filter: "category",
        group: "category",
        value: (row) => catalogRowProduct(row).category_name ?? "",
        cell: (row, wrapped) =>
          row.kind === "product" && editable(row) ? (
            <DatabaseSelectCell
              value={row.summary.product.category_id ?? ""}
              label="Category"
              options={categoryChoices}
              wrapped={wrapped}
              onSave={(next) =>
                editing.product(row.summary.product.id, {
                  category_id: next || null,
                })
              }
            />
          ) : (
            <DatabaseReadCell wrapped={wrapped}>
              <bdi>{catalogRowProduct(row).category_name ?? ""}</bdi>
            </DatabaseReadCell>
          ),
      },
      {
        id: "items",
        label: "Items",
        icon: CubeIcon,
        width: 100,
        type: "quantity",
        numeric: true,
        sortable: true,
        format: formatCount,
        value: (row) =>
          row.kind === "product" ? row.summary.items.length : null,
        preview: (row) =>
          row.kind === "product" ? formatCount(row.summary.items.length) : null,
        cell: (row) => (
          <DatabaseReadCell numeric>
            {row.kind === "product"
              ? formatCount(row.summary.items.length)
              : null}
          </DatabaseReadCell>
        ),
      },
      {
        id: "price",
        label: "Price",
        icon: Money03Icon,
        width: 190,
        type: "money",
        numeric: true,
        money: true,
        // A product's figure is its items' lowest price, so product and item
        // rows side by side would count prices twice: no Sum or Average.
        noSum: true,
        sortable: true,
        format: (value) => formatMoney(String(value)),
        hint: "A product shows its items' lowest to highest selling price",
        value: (row) =>
          row.kind === "product" ? row.summary.lowPrice : itemPrice(row.item),
        preview: priceShown,
        cell: (row) =>
          row.kind === "item" && editable(row) && editing.canPrice ? (
            <DatabaseNumberCell
              value={row.item.base_selling_price ?? ""}
              label="Price"
              placeholder="Manual"
              format={(value) => <MoneyText value={value} />}
              check={priceProblem}
              onSave={(value) => editing.price("variant", row.item.id, value)}
            />
          ) : (
            <DatabaseReadCell numeric>{priceShown(row)}</DatabaseReadCell>
          ),
      },
      {
        id: "code",
        label: "Item code",
        icon: BarCode01Icon,
        width: 160,
        type: "identifier",
        // A product row filters by its items' codes.
        filterValue: (row) =>
          row.kind === "item"
            ? row.item.sku
            : row.summary.items.map((item) => item.sku).join(" "),
        value: (row) => (row.kind === "item" ? row.item.sku : null),
        cell: (row, wrapped) =>
          row.kind === "item" && editable(row) ? (
            <DatabaseTextCell
              value={row.item.sku}
              label="Item code"
              wrapped={wrapped}
              onSave={(value) =>
                editing.item(row.item.id, {
                  sku: requiredText(value, "An item needs an item code."),
                })
              }
            />
          ) : (
            <DatabaseReadCell wrapped={wrapped}>
              {row.kind === "item" ? <bdi dir="ltr">{row.item.sku}</bdi> : null}
            </DatabaseReadCell>
          ),
      },
      {
        id: "barcode",
        label: "Barcode",
        icon: BarCode01Icon,
        width: 160,
        type: "identifier",
        filterValue: (row) =>
          row.kind === "item"
            ? (row.item.barcode ?? "")
            : row.summary.items
                .map((item) => item.barcode ?? "")
                .filter(Boolean)
                .join(" "),
        value: (row) => (row.kind === "item" ? (row.item.barcode ?? "") : null),
        cell: (row, wrapped) =>
          row.kind === "item" && editable(row) ? (
            <DatabaseTextCell
              value={row.item.barcode ?? ""}
              label="Barcode"
              wrapped={wrapped}
              check={barcodeProblem}
              onSave={(value) =>
                editing.item(row.item.id, { barcode: value.trim() || null })
              }
            />
          ) : (
            <DatabaseReadCell wrapped={wrapped}>
              {row.kind === "item" && row.item.barcode ? (
                <bdi dir="ltr">{row.item.barcode}</bdi>
              ) : null}
            </DatabaseReadCell>
          ),
      },
      ...(access.cost
        ? [
            {
              id: "cost",
              label: "Cost price",
              icon: Money01Icon,
              width: 140,
              type: "money" as const,
              // Only items have a cost and the view lists products, so a
              // rule on it would leave nothing.
              noRules: true,
              numeric: true,
              money: true,
              format: (value: number) => formatMoney(String(value)),
              hint: "The owner's reference cost; it never posts",
              value: (row: CatalogProductRow) =>
                row.kind === "item" ? itemCost(row.item) : null,
              preview: (row: CatalogProductRow) =>
                row.kind === "item" && row.item.reference_cost ? (
                  <MoneyText value={row.item.reference_cost} />
                ) : null,
              cell: (row: CatalogProductRow) =>
                row.kind === "item" && editable(row) && editing.canSetCost ? (
                  <DatabaseNumberCell
                    value={row.item.reference_cost ?? ""}
                    label="Cost price"
                    format={(value) => <MoneyText value={value} />}
                    check={costProblem}
                    onSave={(value) =>
                      editing.item(row.item.id, {
                        reference_cost: amountOrNull(value),
                      })
                    }
                  />
                ) : (
                  <DatabaseReadCell numeric>
                    {row.kind === "item" && row.item.reference_cost ? (
                      <MoneyText value={row.item.reference_cost} />
                    ) : null}
                  </DatabaseReadCell>
                ),
            } satisfies DatabaseColumn<CatalogProductRow>,
          ]
        : []),
      catalogStatusColumn("archived", rowActive),
    ],
    PRODUCT_COPY_FIELDS
  )
}

/**
 * The built-in columns the owner may turn into the shop's own model
 * properties (Change type), by the server's field name. Only a model's
 * own values copy, so its items' codes and prices stay as they are.
 */
const PRODUCT_COPY_FIELDS: Record<string, string> = {
  brand: "brand",
  category: "category",
}

/** Archived products and items read quieter. */
export function catalogProductMuted(row: CatalogProductRow) {
  return !rowActive(row)
}

/** How a product (or an item) reads on a card or a list row. */
export function catalogProductFace(row: CatalogProductRow): DatabaseFace {
  const product = catalogRowProduct(row)
  return {
    title: rowName(row),
    leading: rowTile(row),
    subtitle:
      row.kind === "product"
        ? productBrandName(product) || undefined
        : [productBrandName(product), product.name].filter(Boolean).join(" · "),
    cover: (
      <CatalogDatabaseCover
        brandId={product.brand_id}
        hasLogo={product.brand_has_logo}
        serialized={rowSerialized(row)}
      />
    ),
    muted: catalogProductMuted(row),
  }
}

/** The name screen readers give a row ("Select Galaxy S24, Samsung"). */
export function catalogProductRowLabel(row: CatalogProductRow) {
  const product = catalogRowProduct(row)
  const context =
    row.kind === "product" ? productBrandName(product) : product.name
  return context ? `${rowName(row)}, ${context}` : rowName(row)
}
