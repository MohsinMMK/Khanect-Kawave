import { TextIcon } from "@hugeicons/core-free-icons"
import { describe, expect, it } from "vite-plus/test"

import { customColumnId } from "@/components/database/database-custom-properties"
import { clientViewRows } from "@/components/database/database-engine"
import {
  makeView,
  type DatabaseColumn,
} from "@/components/database/database-model"

import {
  CATALOG_CATEGORY_VIEWS_STORAGE_KEY,
  DEFAULT_CATALOG_CATEGORY_VIEWS,
  catalogCategoryColumns,
  catalogCategoryFilters,
  catalogCategoryMatch,
  catalogCategoryMuted,
  catalogCategoryProductsFilter,
  catalogCategoryRows,
  catalogCategorySearchText,
  type CatalogCategoryRow,
} from "./catalog-category-database"
import { testCatalog } from "./catalog-database-test-fixtures"

const { categories, products, variants } = testCatalog()
const rows = catalogCategoryRows(categories, products, variants)
const view = (patch: Partial<Parameters<typeof makeView>[0]> = {}) =>
  makeView({ id: "v", name: "All", layout: "table", ...patch })
const ids = (list: readonly CatalogCategoryRow[]) => list.map((row) => row.id)
const rowOf = (id: string) => rows.find((row) => row.id === id)!
/** The shop's own Aisle property, as `useCustomProperties` adds it. */
const aisle: DatabaseColumn<CatalogCategoryRow> = {
  id: customColumnId("p-aisle"),
  label: "Aisle",
  icon: TextIcon,
  width: 160,
  type: "text",
  value: (row) => (row.id === "c-phones" ? "A3" : null),
  cell: () => null,
}
const columns = [...catalogCategoryColumns(), aisle]
/** The register's rows for a view, as the engine shows them. */
const shown = (
  list: readonly CatalogCategoryRow[],
  entry: ReturnType<typeof view>,
  search: string
) =>
  clientViewRows(list, columns, entry, {
    search,
    match: catalogCategoryMatch,
    searchText: catalogCategorySearchText(columns),
    today: "2026-11-14",
  })

describe("catalog category rows", () => {
  it("counts each category's products and items, by name", () => {
    expect(rows.map((row) => [row.id, row.products, row.items])).toEqual([
      ["c-cases", 1, 1],
      ["c-phones", 2, 3],
    ])
  })

  it("mutes inactive categories", () => {
    expect(catalogCategoryMuted(rowOf("c-cases"))).toBe(true)
  })

  it("opens Products filtered to the category", () => {
    expect(catalogCategoryProductsFilter(rowOf("c-phones"))).toEqual({
      category: ["c-phones"],
    })
  })
})

describe("catalog categories on the engine", () => {
  it("searches the shop's own properties too", () => {
    expect(ids(shown(rows, view(), "a3"))).toEqual(["c-phones"])
  })

  it("orders by name when nothing sorts the view", () => {
    expect(ids(shown(rows, view(), ""))).toEqual(["c-cases", "c-phones"])
  })

  it("sorts by products and by items", () => {
    expect(
      ids(shown(rows, view({ sort: { column: "products", dir: "desc" } }), ""))
    ).toEqual(["c-phones", "c-cases"])
    expect(
      ids(shown(rows, view({ sort: { column: "items", dir: "asc" } }), ""))
    ).toEqual(["c-cases", "c-phones"])
  })

  it("filters by status and searches the name", () => {
    expect(
      ids(shown(rows, view({ filters: { status: ["active"] } }), ""))
    ).toEqual(["c-phones"])
    expect(ids(shown(rows, view(), "case"))).toEqual(["c-cases"])
  })

  it("filters by a typed rule", () => {
    expect(
      ids(
        shown(
          rows,
          view({
            rules: [{ id: "r", column: "products", op: "gte", value: 2 }],
          }),
          ""
        )
      )
    ).toEqual(["c-phones"])
  })
})

describe("catalog category definition", () => {
  it("keeps the old register's columns and filter", () => {
    expect(CATALOG_CATEGORY_VIEWS_STORAGE_KEY).toBe(
      "kawave.catalog.categories.views.v1"
    )
    expect(catalogCategoryColumns().map((column) => column.id)).toEqual([
      "name",
      "products",
      "items",
      "status",
    ])
    expect(catalogCategoryFilters().map((filter) => filter.id)).toEqual([
      "status",
    ])
  })

  it("hides only columns that exist", () => {
    const columnIds = new Set(
      catalogCategoryColumns().map((column) => column.id)
    )
    for (const entry of DEFAULT_CATALOG_CATEGORY_VIEWS)
      for (const hidden of entry.hidden)
        expect(columnIds.has(hidden)).toBe(true)
  })
})
