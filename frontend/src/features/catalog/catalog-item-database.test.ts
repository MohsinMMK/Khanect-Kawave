import { describe, expect, it } from "vite-plus/test"

import { clientViewRows } from "@/components/database/database-engine"
import { makeView } from "@/components/database/database-model"

import { testCatalog } from "./catalog-database-test-fixtures"
import {
  CATALOG_ITEM_VIEWS_STORAGE_KEY,
  DEFAULT_CATALOG_ITEM_VIEWS,
  catalogItemColumns,
  catalogItemFace,
  catalogItemFilters,
  catalogItemGroups,
  catalogItemMatch,
  catalogItemMuted,
  catalogItemRowLabel,
  catalogItemRows,
  catalogItemSearchText,
  type CatalogItemRow,
} from "./catalog-item-database"

const { brands, categories, products, variants } = testCatalog()
const rows = catalogItemRows(products, variants)
const view = (patch: Partial<Parameters<typeof makeView>[0]> = {}) =>
  makeView({ id: "v", name: "All", layout: "table", ...patch })
const ids = (list: readonly CatalogItemRow[]) => list.map((row) => row.id)
const rowOf = (id: string) => rows.find((row) => row.id === id)!
const blue = rowOf("v-iphone-blue")
const black = rowOf("v-iphone-black")
const clearCase = rowOf("v-case")
const columns = catalogItemColumns()
/** The register's rows for a view, as the engine shows them. */
const shown = (
  list: readonly CatalogItemRow[],
  entry: ReturnType<typeof view>,
  search: string
) =>
  clientViewRows(list, columns, entry, {
    search,
    match: catalogItemMatch,
    searchText: catalogItemSearchText(columns),
    today: "2026-11-14",
  })

describe("catalog item rows", () => {
  it("joins each item to its product, by brand and product then name", () => {
    expect(rows.map((row) => row.product?.id)).toEqual([
      "p-iphone",
      "p-iphone",
      "p-case",
      "p-galaxy",
    ])
  })

  it("mutes archived items and names a row with its code", () => {
    expect(catalogItemMuted(black)).toBe(true)
    expect(catalogItemMuted(blue)).toBe(false)
    expect(catalogItemRowLabel(blue)).toBe("iPhone 15 Blue, IP15-BLU")
  })

  it("reads the brand and product under the name", () => {
    expect(catalogItemFace(blue).subtitle).toBe("Apple · iPhone 15")
    expect(catalogItemFace(clearCase).subtitle).toBe("Generic · Clear case")
  })
})

describe("catalog items on the engine", () => {
  it("orders by brand and product, then name, when nothing sorts the view", () => {
    expect(ids(shown(rows, view(), ""))).toEqual([
      "v-iphone-black",
      "v-iphone-blue",
      "v-case",
      "v-galaxy",
    ])
  })

  it("sorts by item code and price", () => {
    expect(
      ids(shown(rows, view({ sort: { column: "sku", dir: "asc" } }), ""))
    ).toEqual(["v-case", "v-galaxy", "v-iphone-black", "v-iphone-blue"])
    expect(
      ids(shown(rows, view({ sort: { column: "price", dir: "desc" } }), ""))
    ).toEqual(["v-iphone-black", "v-iphone-blue", "v-galaxy", "v-case"])
  })

  it("filters by the product's brand and category and the item's status", () => {
    expect(
      ids(shown(rows, view({ filters: { brand: ["b-samsung"] } }), ""))
    ).toEqual(["v-galaxy"])
    expect(
      ids(shown(rows, view({ filters: { category: ["c-cases"] } }), ""))
    ).toEqual(["v-case"])
    // The case product is archived but its item is not: Items reads the item.
    expect(
      ids(shown(rows, view({ filters: { status: ["archived"] } }), ""))
    ).toEqual(["v-iphone-black"])
  })

  it("finds an item by its product's brand", () => {
    expect(ids(shown(rows, view(), "samsung"))).toEqual(["v-galaxy"])
  })

  it("orders Product by brand and product, then by several keys", () => {
    expect(
      ids(shown(rows, view({ sort: { column: "product", dir: "desc" } }), ""))
    ).toEqual(["v-galaxy", "v-case", "v-iphone-blue", "v-iphone-black"])
    const sorts = [
      { column: "status", dir: "asc" as const },
      { column: "price", dir: "desc" as const },
    ]
    expect(ids(shown(rows, view({ sort: sorts[0], sorts }), ""))).toEqual([
      "v-iphone-blue",
      "v-galaxy",
      "v-case",
      "v-iphone-black",
    ])
  })

  it("filters by a typed rule", () => {
    expect(
      ids(
        shown(
          rows,
          view({
            rules: [{ id: "r", column: "price", op: "gt", value: "3000" }],
          }),
          ""
        )
      )
    ).toEqual(["v-iphone-black", "v-iphone-blue"])
  })
})

describe("catalog item definition", () => {
  it("keeps the views under a versioned key", () => {
    expect(CATALOG_ITEM_VIEWS_STORAGE_KEY).toBe("kawave.catalog.items.views.v1")
  })

  it("keeps the old register's columns and adds the new ones", () => {
    expect(catalogItemColumns().map((column) => column.id)).toEqual([
      "name",
      "sku",
      "product",
      "edition",
      "price",
      "tracking",
      "unit",
      "ident",
      "barcode",
      "brand",
      "category",
      "cost",
      "status",
    ])
    expect(
      catalogItemColumns({ cost: false }).map((column) => column.id)
    ).not.toContain("cost")
  })

  it("hides only columns that exist and groups by a group that exists", () => {
    const columnIds = new Set(catalogItemColumns().map((column) => column.id))
    const groupIds = catalogItemGroups(brands, products, categories).map(
      (group) => group.id
    )
    for (const entry of DEFAULT_CATALOG_ITEM_VIEWS) {
      for (const hidden of entry.hidden)
        expect(columnIds.has(hidden)).toBe(true)
      if (entry.group) expect(groupIds).toContain(entry.group)
    }
  })

  it("offers Brand, Category and Status filters", () => {
    expect(
      catalogItemFilters(brands, products, categories).map(
        (filter) => filter.id
      )
    ).toEqual(["brand", "category", "status"])
  })

  it("reads the cost and leaves a price set at the sale empty", () => {
    const columns = catalogItemColumns()
    expect(columns.find((column) => column.id === "cost")?.value(blue)).toBe(
      2800
    )
    expect(
      columns.find((column) => column.id === "price")?.value(clearCase)
    ).toBeNull()
  })
})
