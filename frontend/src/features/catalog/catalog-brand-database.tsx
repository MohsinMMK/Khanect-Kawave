import { CubeIcon, Package01Icon, Tag01Icon } from "@hugeicons/core-free-icons"

import {
  DatabaseReadCell,
  DatabaseTextCell,
} from "@/components/database/database-cells"
import type { DatabaseFace } from "@/components/database/database-layouts"
import { recordKindColumns } from "@/components/database/database-kinds"
import {
  makeView,
  type DatabaseColumn,
  type DatabaseFilter,
  type DatabaseGroup,
  type DatabaseView,
} from "@/components/database/database-model"
import { brandLogoUrl } from "@/lib/api"
import { formatCount } from "@/lib/money"
import type { Brand, Product, Variant } from "@/lib/types"

import { customColumnsText } from "@/components/database/database-custom-query"
import {
  catalogBrandInitials,
  catalogStatusColumn,
  catalogStatusFilter,
  catalogStatusGroup,
  chosenCatalogStatus,
  matchesCatalogStatus,
} from "./catalog-database-parts"
import { CatalogDatabaseBrandTile } from "./catalog-database-tiles"
import {
  BRAND_SORT,
  summarizeBrands,
  summarizeProducts,
  type BrandSummary,
} from "./catalog-register-model"
import {
  CATALOG_READ_ONLY,
  requiredText,
  type CatalogEditing,
} from "./catalog-editing"

/*
 * The Brands register as a shared database (DESIGN.md "Database views"):
 * one row per managed brand with how many products and items carry it.
 * The lists load whole, so the shared engine filters, searches and sorts
 * them in the browser (`catalogBrandMatch`, `catalogBrandSearchText`, the
 * typed columns). People who may change the catalog rename an active brand
 * in its name cell; its logo and status change on its record.
 */

export const CATALOG_BRAND_VIEWS_STORAGE_KEY = "kawave.catalog.brands.views.v1"

export type CatalogBrandRow = BrandSummary

/**
 * Each brand with its product and item counts, as the old register
 * counted, by name: the order a view without a sort keeps.
 */
export function catalogBrandRows(
  brands: readonly Brand[],
  products: readonly Product[],
  variants: readonly Variant[]
): CatalogBrandRow[] {
  return summarizeBrands(brands, summarizeProducts(products, variants)).sort(
    BRAND_SORT.name
  )
}

export function catalogBrandRowId(row: CatalogBrandRow) {
  return row.id
}

export const DEFAULT_CATALOG_BRAND_VIEWS: readonly DatabaseView[] = [
  makeView({ id: "all", name: "All brands", layout: "table" }),
  makeView({
    id: "gallery",
    name: "Gallery",
    layout: "gallery",
    hidden: ["status"],
  }),
]

/** The view's older Status chip, as the old register read it. */
export function catalogBrandMatch(
  row: CatalogBrandRow,
  view: DatabaseView
): boolean {
  return matchesCatalogStatus(
    row.brand.is_active,
    chosenCatalogStatus(view.filters)
  )
}

/** The search reads a brand's name and the shop's own properties. */
export function catalogBrandSearchText(
  columns: readonly DatabaseColumn<CatalogBrandRow>[]
): (row: CatalogBrandRow) => string {
  return (row) => `${row.brand.name} ${customColumnsText(columns, row)}`
}

/** Status only, reading Inactive as the old register did. */
export function catalogBrandFilters(): DatabaseFilter[] {
  return [catalogStatusFilter("inactive")]
}

export function catalogBrandGroups(): DatabaseGroup<CatalogBrandRow>[] {
  return [catalogStatusGroup("inactive", (row) => row.brand.is_active)]
}

function brandTile(row: CatalogBrandRow) {
  return (
    <CatalogDatabaseBrandTile
      brandId={row.brand.id}
      hasLogo={row.brand.has_logo}
      name={row.brand.name}
    />
  )
}

function countColumn(
  id: "products" | "items",
  label: string,
  icon: typeof Package01Icon
): DatabaseColumn<CatalogBrandRow> {
  return {
    id,
    label,
    icon,
    width: 110,
    type: "quantity",
    numeric: true,
    sortable: true,
    format: formatCount,
    value: (row) => row[id],
    preview: (row) => formatCount(row[id]),
    cell: (row) => (
      <DatabaseReadCell numeric>{formatCount(row[id])}</DatabaseReadCell>
    ),
  }
}

/** Brand, Products, Items and Status, as the old register; the name saves in place. */
export function catalogBrandColumns(
  editing: CatalogEditing = CATALOG_READ_ONLY
): DatabaseColumn<CatalogBrandRow>[] {
  const editable = (row: CatalogBrandRow) =>
    editing.canWrite && row.brand.is_active
  return recordKindColumns("catalog_brand", [
    {
      id: "name",
      label: "Brand",
      icon: Tag01Icon,
      width: 240,
      title: true,
      type: "text",
      sortable: true,
      value: (row) => row.brand.name,
      cell: (row, wrapped) => (
        <span className="flex min-w-0 flex-1 items-center gap-2 ps-2">
          {brandTile(row)}
          <DatabaseTextCell
            title
            value={row.brand.name}
            label="Brand"
            wrapped={wrapped}
            onSave={
              editable(row)
                ? (value) =>
                    editing.brand(row.brand.id, {
                      name: requiredText(value, "A brand needs a name."),
                    })
                : undefined
            }
          />
        </span>
      ),
    },
    countColumn("products", "Products", Package01Icon),
    countColumn("items", "Items", CubeIcon),
    catalogStatusColumn(
      "inactive",
      (row: CatalogBrandRow) => row.brand.is_active
    ),
  ])
}

export function catalogBrandMuted(row: CatalogBrandRow) {
  return !row.brand.is_active
}

/** A gallery card leads with the brand's logo, else its initials. */
export function catalogBrandFace(row: CatalogBrandRow): DatabaseFace {
  return {
    title: row.brand.name,
    leading: brandTile(row),
    subtitle: `${formatCount(row.products)} ${row.products === 1 ? "product" : "products"}`,
    cover: (
      <span
        aria-hidden="true"
        className="mb-2 flex aspect-[4/3] w-full items-center justify-center overflow-hidden bg-muted text-muted-foreground"
      >
        {row.brand.has_logo ? (
          <img
            src={brandLogoUrl(row.brand.id)}
            alt=""
            loading="lazy"
            decoding="async"
            className="size-1/2 object-contain"
          />
        ) : (
          <span className="text-lg font-medium">
            {catalogBrandInitials(row.brand.name)}
          </span>
        )}
      </span>
    ),
    muted: catalogBrandMuted(row),
  }
}

export function catalogBrandRowLabel(row: CatalogBrandRow) {
  return row.brand.name
}
