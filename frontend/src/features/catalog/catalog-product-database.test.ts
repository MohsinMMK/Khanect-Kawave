import { describe, expect, it } from "vite-plus/test"

import { clientViewRows } from "@/components/database/database-engine"
import { makeView } from "@/components/database/database-model"

import { NEEDS_BRAND } from "./catalog-database-parts"
import { testCatalog } from "./catalog-database-test-fixtures"
import {
  CATALOG_PRODUCT_VIEWS_STORAGE_KEY,
  DEFAULT_CATALOG_PRODUCT_VIEWS,
  catalogProductColumns,
  catalogProductFilters,
  catalogProductGroups,
  catalogProductMatch,
  catalogProductMuted,
  catalogProductRecordOf,
  catalogProductRowLabel,
  catalogProductRows,
  catalogProductSearchText,
  catalogProductTree,
  type CatalogProductRow,
} from "./catalog-product-database"

const { brands, categories, products, variants } = testCatalog()
const rows = catalogProductRows(products, variants)
const view = (patch: Partial<Parameters<typeof makeView>[0]> = {}) =>
  makeView({ id: "v", name: "All", layout: "table", ...patch })
const ids = (list: readonly CatalogProductRow[]) => list.map((row) => row.id)
const rowOf = (id: string) => rows.find((row) => row.id === `product:${id}`)!
const iphone = rowOf("p-iphone")
const accessory = rowOf("p-case")
const columns = catalogProductColumns()
/** The register's rows for a view, as the engine shows them. */
const shown = (
  list: readonly CatalogProductRow[],
  entry: ReturnType<typeof view>,
  search: string
) =>
  clientViewRows(list, columns, entry, {
    search,
    match: catalogProductMatch,
    searchText: catalogProductSearchText(columns),
    today: "2026-11-14",
  })

describe("catalog product rows", () => {
  it("has one product row per product by name, with ids no item can share", () => {
    expect(ids(rows)).toEqual([
      "product:p-case",
      "product:p-galaxy",
      "product:p-iphone",
    ])
    expect(rows.every((row) => row.kind === "product")).toBe(true)
  })

  it("unfolds a product to its items in the order they were added, whatever their status", () => {
    const tree = catalogProductTree()
    const children = tree.childrenOf(iphone, 0)
    const items = children?.rows ?? []
    expect(ids(items)).toEqual(["item:v-iphone-blue", "item:v-iphone-black"])
    expect(tree.childrenOf(items[0], 1)).toBeNull()
    expect(children?.noun).toEqual(["item", "items"])
    expect(children?.add).toBeUndefined()
  })

  it("offers New item under a product only when the page passes onNew", () => {
    const tree = catalogProductTree({ onNew: () => undefined })
    expect(tree.childrenOf(iphone, 0)?.add?.map((line) => line.label)).toEqual([
      "New item",
    ])
  })

  it("opens a product row as a product and an item row as an item", () => {
    const [item] = itemsOf(iphone)
    expect(catalogProductRecordOf(iphone)).toEqual({ product: "p-iphone" })
    expect(catalogProductRecordOf(item)).toEqual({ item: "v-iphone-blue" })
  })

  it("mutes archived products and items", () => {
    const [, blackItem] = itemsOf(iphone)
    expect(catalogProductMuted(iphone)).toBe(false)
    expect(catalogProductMuted(accessory)).toBe(true)
    expect(catalogProductMuted(blackItem)).toBe(true)
  })

  it("names a row with its brand or its product", () => {
    const [item] = itemsOf(iphone)
    expect(catalogProductRowLabel(iphone)).toBe("iPhone 15, Apple")
    expect(catalogProductRowLabel(item)).toBe("iPhone 15 Blue, iPhone 15")
  })
})

describe("catalog products on the engine", () => {
  it("orders by name when nothing sorts the view", () => {
    expect(ids(shown(rows, view(), ""))).toEqual([
      "product:p-case",
      "product:p-galaxy",
      "product:p-iphone",
    ])
  })

  it("sorts by the typed columns", () => {
    expect(
      ids(shown(rows, view({ sort: { column: "items", dir: "desc" } }), ""))
    ).toEqual(["product:p-iphone", "product:p-case", "product:p-galaxy"])
    // A product with no price set sorts last either way.
    expect(
      ids(shown(rows, view({ sort: { column: "price", dir: "asc" } }), ""))
    ).toEqual(["product:p-galaxy", "product:p-iphone", "product:p-case"])
  })

  it("filters by brand, category and status", () => {
    expect(
      ids(shown(rows, view({ filters: { brand: ["b-apple"] } }), ""))
    ).toEqual(["product:p-iphone"])
    expect(
      ids(shown(rows, view({ filters: { brand: [NEEDS_BRAND] } }), ""))
    ).toEqual(["product:p-case"])
    expect(
      ids(shown(rows, view({ filters: { category: ["c-phones"] } }), ""))
    ).toEqual(["product:p-galaxy", "product:p-iphone"])
    expect(
      ids(shown(rows, view({ filters: { status: ["archived"] } }), ""))
    ).toEqual(["product:p-case"])
  })

  it("finds a product by one of its items' codes", () => {
    expect(ids(shown(rows, view(), " gs24 "))).toEqual(["product:p-galaxy"])
  })

  it("orders brand by brand then name, and by several keys", () => {
    expect(
      ids(shown(rows, view({ sort: { column: "brand", dir: "asc" } }), ""))
    ).toEqual(["product:p-iphone", "product:p-case", "product:p-galaxy"])
    const sorts = [
      { column: "status", dir: "asc" as const },
      { column: "name", dir: "desc" as const },
    ]
    expect(ids(shown(rows, view({ sort: sorts[0], sorts }), ""))).toEqual([
      "product:p-iphone",
      "product:p-galaxy",
      "product:p-case",
    ])
  })

  it("filters by a typed rule", () => {
    expect(
      ids(
        shown(
          rows,
          view({
            rules: [{ id: "r", column: "items", op: "gte", value: 2 }],
          }),
          ""
        )
      )
    ).toEqual(["product:p-iphone"])
    expect(
      ids(
        shown(
          rows,
          view({
            rules: [{ id: "r", column: "code", op: "contains", value: "gs24" }],
          }),
          ""
        )
      )
    ).toEqual(["product:p-galaxy"])
  })

  it("never returns item rows as top rows", () => {
    const [item] = itemsOf(iphone)
    expect(ids(shown([...rows, item], view(), ""))).not.toContain(item.id)
  })
})

describe("catalog product definition", () => {
  it("keeps the views under a versioned key", () => {
    expect(CATALOG_PRODUCT_VIEWS_STORAGE_KEY).toBe(
      "kawave.catalog.products.views.v1"
    )
    expect(DEFAULT_CATALOG_PRODUCT_VIEWS.map((entry) => entry.layout)).toEqual([
      "table",
      "board",
      "gallery",
    ])
  })

  it("adds Cost price only with cost access", () => {
    expect(catalogProductColumns().map((column) => column.id)).toEqual([
      "name",
      "brand",
      "category",
      "items",
      "price",
      "code",
      "barcode",
      "cost",
      "status",
    ])
    expect(
      catalogProductColumns({ cost: false }).map((column) => column.id)
    ).not.toContain("cost")
  })

  it("hides every default view's columns that exist", () => {
    const columnIds = new Set(
      catalogProductColumns().map((column) => column.id)
    )
    for (const entry of DEFAULT_CATALOG_PRODUCT_VIEWS) {
      for (const hidden of entry.hidden)
        expect(columnIds.has(hidden)).toBe(true)
      if (entry.group)
        expect(
          catalogProductGroups(brands, products, categories).map(
            (group) => group.id
          )
        ).toContain(entry.group)
    }
  })

  it("reads an item's cost and a product's price range", () => {
    const columns = catalogProductColumns()
    const cost = columns.find((column) => column.id === "cost")
    const price = columns.find((column) => column.id === "price")
    const [blue] = itemsOf(iphone)
    expect(cost?.value(blue)).toBe(2800)
    expect(cost?.value(iphone)).toBeNull()
    expect(price?.value(iphone)).toBe(3200)
    expect(price?.value(accessory)).toBeNull()
  })

  it("leaves Category out of the filters when the shop has none", () => {
    expect(
      catalogProductFilters(brands, products, []).map((filter) => filter.id)
    ).toEqual(["brand", "status"])
    expect(
      catalogProductFilters(brands, products, categories).map(
        (filter) => filter.id
      )
    ).toEqual(["brand", "category", "status"])
  })

  it("puts a product and its items on the product's brand lane", () => {
    const [brand] = catalogProductGroups(brands, products, categories)
    const [item] = itemsOf(iphone)
    expect(brand.of(iphone)).toBe("b-apple")
    expect(brand.of(item)).toBe("b-apple")
    expect(brand.of(accessory)).toBe("brand:generic")
    expect(brand.locked).toBeTruthy()
  })
})

function itemsOf(
  row: Parameters<ReturnType<typeof catalogProductTree>["childrenOf"]>[0]
) {
  return catalogProductTree().childrenOf(row, 0)?.rows ?? []
}
