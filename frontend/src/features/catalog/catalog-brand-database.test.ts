import { describe, expect, it } from "vite-plus/test"

import { clientViewRows } from "@/components/database/database-engine"
import { makeView } from "@/components/database/database-model"

import {
  CATALOG_BRAND_VIEWS_STORAGE_KEY,
  DEFAULT_CATALOG_BRAND_VIEWS,
  catalogBrandColumns,
  catalogBrandFilters,
  catalogBrandGroups,
  catalogBrandMatch,
  catalogBrandMuted,
  catalogBrandRows,
  catalogBrandSearchText,
  type CatalogBrandRow,
} from "./catalog-brand-database"
import { testBrand, testCatalog } from "./catalog-database-test-fixtures"

const { brands, products, variants } = testCatalog()
const rows = catalogBrandRows(
  [...brands, testBrand({ id: "b-nokia", name: "Nokia" })],
  products,
  variants
)
const view = (patch: Partial<Parameters<typeof makeView>[0]> = {}) =>
  makeView({ id: "v", name: "All", layout: "table", ...patch })
const ids = (list: readonly CatalogBrandRow[]) => list.map((row) => row.id)
const rowOf = (id: string) => rows.find((row) => row.id === id)!
const columns = catalogBrandColumns()
/** The register's rows for a view, as the engine shows them. */
const shown = (
  list: readonly CatalogBrandRow[],
  entry: ReturnType<typeof view>,
  search: string
) =>
  clientViewRows(list, columns, entry, {
    search,
    match: catalogBrandMatch,
    searchText: catalogBrandSearchText(columns),
    today: "2026-11-14",
  })

describe("catalog brand rows", () => {
  it("counts each managed brand's products and items, by name", () => {
    expect(rows.map((row) => [row.id, row.products, row.items])).toEqual([
      ["b-apple", 1, 2],
      ["b-nokia", 0, 0],
      ["b-samsung", 1, 1],
    ])
  })

  it("mutes inactive brands", () => {
    expect(catalogBrandMuted(rowOf("b-samsung"))).toBe(true)
    expect(catalogBrandMuted(rowOf("b-apple"))).toBe(false)
  })
})

describe("catalog brands on the engine", () => {
  it("orders by name when nothing sorts the view", () => {
    expect(ids(shown(rows, view(), ""))).toEqual([
      "b-apple",
      "b-nokia",
      "b-samsung",
    ])
  })

  it("sorts by products and items", () => {
    expect(
      ids(shown(rows, view({ sort: { column: "items", dir: "desc" } }), ""))
    ).toEqual(["b-apple", "b-samsung", "b-nokia"])
  })

  it("filters by status and searches the name", () => {
    expect(
      ids(shown(rows, view({ filters: { status: ["archived"] } }), ""))
    ).toEqual(["b-samsung"])
    expect(ids(shown(rows, view(), "NOK"))).toEqual(["b-nokia"])
  })

  it("sorts by several keys and filters by a typed rule", () => {
    const sorts = [
      { column: "products", dir: "desc" as const },
      { column: "name", dir: "desc" as const },
    ]
    expect(ids(shown(rows, view({ sort: sorts[0], sorts }), ""))).toEqual([
      "b-samsung",
      "b-apple",
      "b-nokia",
    ])
    expect(
      ids(
        shown(
          rows,
          view({ rules: [{ id: "r", column: "items", op: "eq", value: 0 }] }),
          ""
        )
      )
    ).toEqual(["b-nokia"])
  })
})

describe("catalog brand definition", () => {
  it("keeps the old register's columns, filter and board", () => {
    expect(CATALOG_BRAND_VIEWS_STORAGE_KEY).toBe(
      "kawave.catalog.brands.views.v1"
    )
    expect(catalogBrandColumns().map((column) => column.id)).toEqual([
      "name",
      "products",
      "items",
      "status",
    ])
    expect(catalogBrandFilters().map((filter) => filter.id)).toEqual(["status"])
    expect(catalogBrandFilters()[0].options[1].label).toBe("Inactive")
    expect(catalogBrandGroups()[0].locked).toBeTruthy()
  })

  it("hides only columns that exist", () => {
    const columnIds = new Set(catalogBrandColumns().map((column) => column.id))
    for (const entry of DEFAULT_CATALOG_BRAND_VIEWS)
      for (const hidden of entry.hidden)
        expect(columnIds.has(hidden)).toBe(true)
  })
})
