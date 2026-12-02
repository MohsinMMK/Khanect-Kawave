import { describe, expect, it } from "vite-plus/test"

import { makeView } from "@/components/database/database-model"

import {
  CATALOG_REGISTER_WORDS,
  catalogCategoryOpen,
  catalogEmptyWords,
  catalogLegacyFilters,
  catalogLegacyLinks,
  catalogRecordKey,
  catalogRegisterOf,
  catalogViewParam,
  catalogViewWithLegacyFilters,
  type CatalogRegister,
} from "./catalog-database-search"
import { validateCatalogSearch } from "./catalog-search"

const REGISTERS: CatalogRegister[] = [
  "catalog",
  "products",
  "brands",
  "categories",
  "options",
  "items",
  "services",
]

describe("catalog register in the URL", () => {
  it("reads the old view values", () => {
    expect(catalogRegisterOf({})).toBe("catalog")
    expect(catalogRegisterOf({ view: "products" })).toBe("products")
    expect(catalogRegisterOf({ view: "variants" })).toBe("items")
    expect(catalogRegisterOf({ view: "brands" })).toBe("brands")
  })

  it("writes back the value it reads", () => {
    for (const register of REGISTERS)
      expect(catalogRegisterOf({ view: catalogViewParam(register) })).toBe(
        register
      )
    expect(catalogViewParam("catalog")).toBeUndefined()
    expect(catalogViewParam("products")).toBe("products")
  })

  it("names each register's record key", () => {
    expect(catalogRecordKey("products")).toBe("product")
    expect(catalogRecordKey("items")).toBe("item")
    expect(catalogRecordKey("categories")).toBeNull()
    expect(catalogRecordKey("options")).toBeNull()
  })
})

describe("validateCatalogSearch", () => {
  it("opens the Catalog tree with no view, and Products by name", () => {
    expect(validateCatalogSearch({}).view).toBeUndefined()
    expect(validateCatalogSearch({ view: "products" }).view).toBe("products")
  })

  it("keeps an old Products link that filters by brand or category on Products", () => {
    expect(validateCatalogSearch({ category: "c1" })).toMatchObject({
      view: "products",
      category: "c1",
    })
    expect(validateCatalogSearch({ brands: "b1" })).toMatchObject({
      view: "products",
      brands: ["b1"],
    })
    expect(
      validateCatalogSearch({ view: "brands", category: "c1" })
    ).toMatchObject({ view: "brands", category: undefined })
  })
})

describe("catalogLegacyFilters", () => {
  it("is null when the URL carries no old filter", () => {
    expect(catalogLegacyFilters({ q: "iphone" })).toBeNull()
  })

  it("turns brands, category and status into view filters and drops them", () => {
    expect(
      catalogLegacyFilters({
        view: "variants",
        brands: ["b1", "brand:generic"],
        category: "c1",
        status: "archived",
      })
    ).toEqual({
      register: "items",
      filters: {
        brand: ["b1", "brand:generic"],
        category: ["c1"],
        status: ["archived"],
      },
      drop: { brands: undefined, category: undefined, status: undefined },
    })
  })

  it("keeps only status off Products and Items", () => {
    expect(
      catalogLegacyFilters({ view: "brands", category: "c1", status: "active" })
    ).toEqual({
      register: "brands",
      filters: { status: ["active"] },
      drop: { category: undefined, status: undefined },
    })
  })

  it("sets the link's filters over the view's own", () => {
    const view = makeView({
      id: "v",
      name: "All",
      layout: "table",
      filters: { brand: ["b2"], status: ["active"] },
    })
    const legacy = catalogLegacyFilters({ status: "archived" })
    expect(legacy && catalogViewWithLegacyFilters(view, legacy)).toEqual({
      brand: ["b2"],
      status: ["archived"],
    })
  })

  it("gives a legacy link that only drops the old keys", () => {
    const [link] = catalogLegacyLinks()
    expect(link.when({ status: "active" })).toBe(true)
    expect(link.when({ q: "x" })).toBe(false)
    expect(link.view).toBeUndefined()
  })
})

describe("catalog register words", () => {
  it("opens Products filtered by a category", () => {
    expect(catalogCategoryOpen("c1")).toEqual({
      patch: { view: "products", category: undefined },
      filters: { category: ["c1"] },
    })
  })

  it("says the old empty words", () => {
    const view = makeView({ id: "v", name: "All", layout: "table" })
    expect(catalogEmptyWords("brands", { searched: false, view })).toEqual({
      title: "No brands yet",
      filtered: false,
    })
    expect(catalogEmptyWords("brands", { searched: true, view })).toEqual({
      title: "No matching brands",
      description: "Try another brand name or status.",
      filtered: true,
    })
    expect(
      catalogEmptyWords("items", {
        searched: false,
        view: { ...view, filters: { status: ["archived"] } },
      }).title
    ).toBe("No matching items")
  })

  it("adds from every register but Services", () => {
    expect(
      REGISTERS.filter((register) => !CATALOG_REGISTER_WORDS[register].newLabel)
    ).toEqual(["services"])
  })
})
