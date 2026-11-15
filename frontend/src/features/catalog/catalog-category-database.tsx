import {
  CubeIcon,
  Folder01Icon,
  Package01Icon,
} from "@hugeicons/core-free-icons"

import {
  DatabaseReadCell,
  DatabaseTextCell,
} from "@/components/database/database-cells"
import { customColumnsText } from "@/components/database/database-custom-query"
import type { DatabaseFace } from "@/components/database/database-layouts"
import { recordKindColumns } from "@/components/database/database-kinds"
import {
  makeView,
  type DatabaseColumn,
  type DatabaseFilter,
  type DatabaseGroup,
  type DatabaseView,
} from "@/components/database/database-model"
import { formatCount } from "@/lib/money"
import type { CatalogCategory, Product, Variant } from "@/lib/types"

import {
  catalogStatusColumn,
  catalogStatusFilter,
  catalogStatusGroup,
  chosenCatalogStatus,
  matchesCatalogStatus,
} from "./catalog-database-parts"
import { CatalogDatabaseIconTile } from "./catalog-database-tiles"
import {
  CATEGORY_SORT,
  summarizeCategories,
  summarizeProducts,
  type CategorySummary,
} from "./catalog-register-model"
import {
  CATALOG_READ_ONLY,
  requiredText,
  type CatalogEditing,
} from "./catalog-editing"

/*
 * The Categories register as a shared database (DESIGN.md "Database
 * views"): one row per category with how many products and items it holds.
 * The lists load whole, so the shared engine filters, searches and sorts
 * them in the browser (`catalogCategoryMatch`, `catalogCategorySearchText`,
 * the typed columns). People who may change the catalog rename a category
 * in its name cell. Opening a category shows its products
 * (`catalogCategoryProductsFilter`), as the old register's row did.
 */

export const CATALOG_CATEGORY_VIEWS_STORAGE_KEY =
  "kawave.catalog.categories.views.v1"

export type CatalogCategoryRow = CategorySummary

/** Each category with its counts, by name: a view without a sort keeps it. */
export function catalogCategoryRows(
  categories: readonly CatalogCategory[],
  products: readonly Product[],
  variants: readonly Variant[]
): CatalogCategoryRow[] {
  return summarizeCategories(
    categories,
    summarizeProducts(products, variants)
  ).sort(CATEGORY_SORT.name)
}

export function catalogCategoryRowId(row: CatalogCategoryRow) {
  return row.id
}

export const DEFAULT_CATALOG_CATEGORY_VIEWS: readonly DatabaseView[] = [
  makeView({ id: "all", name: "All categories", layout: "table" }),
  makeView({ id: "list", name: "List", layout: "list", hidden: ["status"] }),
]

/** The view's older Status chip, as the old register read it. */
export function catalogCategoryMatch(
  row: CatalogCategoryRow,
  view: DatabaseView
): boolean {
  return matchesCatalogStatus(
    row.category.is_active,
    chosenCatalogStatus(view.filters)
  )
}

/** The search reads a category's name and the shop's own properties. */
export function catalogCategorySearchText(
  columns: readonly DatabaseColumn<CatalogCategoryRow>[]
): (row: CatalogCategoryRow) => string {
  return (row) => `${row.category.name} ${customColumnsText(columns, row)}`
}

export function catalogCategoryFilters(): DatabaseFilter[] {
  return [catalogStatusFilter("inactive")]
}

export function catalogCategoryGroups(): DatabaseGroup<CatalogCategoryRow>[] {
  return [catalogStatusGroup("inactive", (row) => row.category.is_active)]
}

/**
 * The Products view filter a category row opens, as the old row press
 * did (`category=<id>` on Products): the page sets it on the Products
 * register and switches to it.
 */
export function catalogCategoryProductsFilter(row: CatalogCategoryRow) {
  return { category: [row.id] }
}

function categoryTile() {
  return <CatalogDatabaseIconTile icon={Folder01Icon} />
}

/** Category, Products, Items and Status, as the old register; the name saves in place. */
export function catalogCategoryColumns(
  editing: CatalogEditing = CATALOG_READ_ONLY
): DatabaseColumn<CatalogCategoryRow>[] {
  const editable = (_row: CatalogCategoryRow) => editing.canWrite
  return recordKindColumns("catalog_category", [
    {
      id: "name",
      label: "Category",
      icon: Folder01Icon,
      width: 240,
      title: true,
      type: "text",
      sortable: true,
      value: (row) => row.category.name,
      cell: (row, wrapped) => (
        <span className="flex min-w-0 flex-1 items-center gap-2 ps-2">
          {categoryTile()}
          <DatabaseTextCell
            title
            value={row.category.name}
            label="Category"
            wrapped={wrapped}
            onSave={
              editable(row)
                ? (value) =>
                    editing.category(
                      row.category.id,
                      requiredText(value, "A category needs a name.")
                    )
                : undefined
            }
          />
        </span>
      ),
    },
    {
      id: "products",
      label: "Products",
      icon: Package01Icon,
      width: 110,
      type: "quantity",
      numeric: true,
      sortable: true,
      format: formatCount,
      value: (row) => row.products,
      preview: (row) => formatCount(row.products),
      cell: (row) => (
        <DatabaseReadCell numeric>{formatCount(row.products)}</DatabaseReadCell>
      ),
    },
    {
      id: "items",
      label: "Items",
      icon: CubeIcon,
      width: 110,
      type: "quantity",
      numeric: true,
      sortable: true,
      format: formatCount,
      value: (row) => row.items,
      preview: (row) => formatCount(row.items),
      cell: (row) => (
        <DatabaseReadCell numeric>{formatCount(row.items)}</DatabaseReadCell>
      ),
    },
    catalogStatusColumn(
      "inactive",
      (row: CatalogCategoryRow) => row.category.is_active
    ),
  ])
}

export function catalogCategoryMuted(row: CatalogCategoryRow) {
  return !row.category.is_active
}

export function catalogCategoryFace(row: CatalogCategoryRow): DatabaseFace {
  return {
    title: row.category.name,
    leading: categoryTile(),
    subtitle: `${formatCount(row.products)} ${row.products === 1 ? "product" : "products"}`,
    muted: catalogCategoryMuted(row),
  }
}

export function catalogCategoryRowLabel(row: CatalogCategoryRow) {
  return row.category.name
}
