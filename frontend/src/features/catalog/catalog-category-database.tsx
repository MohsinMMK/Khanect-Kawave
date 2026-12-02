import {
  CubeIcon,
  Folder01Icon,
  Package01Icon,
  PaintBoardIcon,
  SortingAZ01Icon,
  StarIcon,
} from "@hugeicons/core-free-icons"

import {
  DatabaseNumberCell,
  DatabaseReadCell,
  DatabaseSelectCell,
  DatabaseTextCell,
} from "@/components/database/database-cells"
import { customColumnsText } from "@/components/database/database-custom-query"
import type { DatabaseFace } from "@/components/database/database-layouts"
import { recordKindColumns } from "@/components/database/database-kinds"
import {
  makeView,
  type DatabaseColumn,
  type DatabaseOption,
  type DatabaseFilter,
  type DatabaseGroup,
  type DatabaseView,
} from "@/components/database/database-model"
import { formatCount } from "@/lib/money"
import type {
  CatalogCategory,
  CategoryColour,
  Product,
  Variant,
} from "@/lib/types"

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
import {
  MENU_SECTION_COLOURS,
  MENU_SECTION_COLOUR_NAMES,
  MENU_SECTION_ICONS,
  menuSectionIcon,
} from "./menu-sections"

/*
 * The Categories register as a shared database (DESIGN.md "Database
 * views"): one row per category with how many products and items it holds.
 * The lists load whole, so the shared engine filters, searches and sorts
 * them in the browser (`catalogCategoryMatch`, `catalogCategorySearchText`,
 * the typed columns). People who may change the catalog rename a category
 * in its name cell. Opening a category shows its products
 * (`catalogCategoryProductsFilter`), as the old register's row did.
 *
 * A restaurant's categories are its menu sections (owner decision D5): the
 * rows keep the shop's menu order, and Place, Colour and Icon cells set
 * where each section shows in Sell and how it looks.
 */

export const CATALOG_CATEGORY_VIEWS_STORAGE_KEY =
  "kawave.catalog.categories.views.v1"

export type CatalogCategoryRow = CategorySummary

/**
 * Each category with its counts, by name, or in the menu's order for a
 * restaurant: a view without a sort keeps it.
 */
export function catalogCategoryRows(
  categories: readonly CatalogCategory[],
  products: readonly Product[],
  variants: readonly Variant[],
  menuOrder = false
): CatalogCategoryRow[] {
  return summarizeCategories(
    categories,
    summarizeProducts(products, variants)
  ).sort(
    menuOrder
      ? (left, right) =>
          menuPlace(left.category) - menuPlace(right.category) ||
          CATEGORY_SORT.name(left, right)
      : CATEGORY_SORT.name
  )
}

function menuPlace(category: CatalogCategory) {
  return category.sort_order ?? 0
}

/** The categories in menu order, as the order save takes them. */
export function menuOrderIds(categories: readonly CatalogCategory[]) {
  return [...categories]
    .sort(
      (left, right) =>
        menuPlace(left) - menuPlace(right) ||
        left.name.localeCompare(right.name)
    )
    .map((category) => category.id)
}

/**
 * The whole menu order with one category moved to a 1-based place; places
 * past the end put it last. Null when it would not move.
 */
export function movedMenuOrder(
  categories: readonly CatalogCategory[],
  id: string,
  place: number
): string[] | null {
  const ids = menuOrderIds(categories)
  const from = ids.indexOf(id)
  if (from < 0 || !Number.isFinite(place)) return null
  const to = Math.min(Math.max(Math.round(place), 1), ids.length) - 1
  if (to === from) return null
  ids.splice(from, 1)
  ids.splice(to, 0, id)
  return ids
}

const NO_CHOICE: DatabaseOption = { value: "", label: "None" }

const COLOUR_OPTIONS: readonly DatabaseOption[] = [
  NO_CHOICE,
  ...MENU_SECTION_COLOURS.map((colour) => ({
    value: colour,
    label: MENU_SECTION_COLOUR_NAMES[colour],
    tone: colour,
  })),
]

const ICON_OPTIONS: readonly DatabaseOption[] = [
  NO_CHOICE,
  ...MENU_SECTION_ICONS.map((entry) => ({
    value: entry.name,
    label: entry.label,
  })),
]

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

function categoryTile(category?: CatalogCategory) {
  return <CatalogDatabaseIconTile icon={menuSectionIcon(category?.icon)} />
}

/**
 * Category, Products, Items and Status, as the old register; the name saves
 * in place. A restaurant's menu (`menu`) adds Place, Colour and Icon after
 * the name, each saving in place.
 */
export function catalogCategoryColumns(
  editing: CatalogEditing = CATALOG_READ_ONLY,
  menu?: { categories: readonly CatalogCategory[] }
): DatabaseColumn<CatalogCategoryRow>[] {
  const editable = (_row: CatalogCategoryRow) => editing.canWrite
  const menuColumns: DatabaseColumn<CatalogCategoryRow>[] = menu
    ? [
        {
          id: "menu_place",
          label: "Place",
          icon: SortingAZ01Icon,
          width: 90,
          type: "quantity",
          numeric: true,
          sortable: true,
          format: formatCount,
          value: (row) => menuPlace(row.category) + 1,
          preview: (row) => formatCount(menuPlace(row.category) + 1),
          cell: (row) => (
            <DatabaseNumberCell
              value={String(menuPlace(row.category) + 1)}
              label="Place in the menu"
              format={(value) => formatCount(Number(value))}
              readOnly={!editable(row)}
              onSave={async (value) => {
                const ids = movedMenuOrder(
                  menu.categories,
                  row.category.id,
                  Number(value)
                )
                if (ids) await editing.categoryOrder(ids)
              }}
            />
          ),
        },
        {
          id: "menu_colour",
          label: "Colour",
          icon: PaintBoardIcon,
          width: 120,
          type: "select",
          options: COLOUR_OPTIONS,
          value: (row) => row.category.colour ?? "",
          cell: (row, wrapped) => (
            <DatabaseSelectCell
              value={row.category.colour ?? ""}
              label="Colour"
              options={COLOUR_OPTIONS}
              wrapped={wrapped}
              onSave={
                editable(row)
                  ? (next) =>
                      editing.category(row.category.id, {
                        colour: (next || null) as CategoryColour | null,
                      })
                  : undefined
              }
            />
          ),
        },
        {
          id: "menu_icon",
          label: "Icon",
          icon: StarIcon,
          width: 140,
          type: "select",
          options: ICON_OPTIONS,
          value: (row) => row.category.icon ?? "",
          cell: (row, wrapped) => (
            <DatabaseSelectCell
              value={row.category.icon ?? ""}
              label="Icon"
              options={ICON_OPTIONS}
              wrapped={wrapped}
              onSave={
                editable(row)
                  ? (next) =>
                      editing.category(row.category.id, { icon: next || null })
                  : undefined
              }
            />
          ),
        },
      ]
    : []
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
          {categoryTile(row.category)}
          <DatabaseTextCell
            title
            value={row.category.name}
            label="Category"
            wrapped={wrapped}
            onSave={
              editable(row)
                ? (value) =>
                    editing.category(row.category.id, {
                      name: requiredText(value, "A category needs a name."),
                    })
                : undefined
            }
          />
        </span>
      ),
    },
    ...menuColumns,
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
    leading: categoryTile(row.category),
    subtitle: `${formatCount(row.products)} ${row.products === 1 ? "product" : "products"}`,
    muted: catalogCategoryMuted(row),
  }
}

export function catalogCategoryRowLabel(row: CatalogCategoryRow) {
  return row.category.name
}
