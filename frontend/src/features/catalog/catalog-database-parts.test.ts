import { describe, expect, it } from "vite-plus/test"

import {
  NEEDS_BRAND,
  UNBRANDED,
  catalogBrandFilter,
  catalogBrandInitials,
  catalogBrandKey,
  catalogStatusColumn,
  catalogStatusFilter,
  catalogStatusGroup,
  chosenCatalogStatus,
  matchesCatalogBrands,
  matchesCatalogCategory,
  matchesCatalogStatus,
} from "./catalog-database-parts"
import { testCatalog, testProduct } from "./catalog-database-test-fixtures"

describe("catalog status", () => {
  it("reads Archived for products and items, Inactive for the rest", () => {
    expect(
      catalogStatusFilter("archived").options.map((option) => option.label)
    ).toEqual(["Active", "Archived"])
    expect(
      catalogStatusFilter("inactive").options.map((option) => option.label)
    ).toEqual(["Active", "Inactive"])
    expect(catalogStatusFilter("inactive").options[1].value).toBe("archived")
  })

  it("keeps every status when nothing is chosen", () => {
    expect(chosenCatalogStatus({})).toBe("")
    expect(chosenCatalogStatus({ status: ["nonsense"] })).toBe("")
    expect(matchesCatalogStatus(false, "")).toBe(true)
    expect(matchesCatalogStatus(true, "archived")).toBe(false)
    expect(matchesCatalogStatus(false, "archived")).toBe(true)
  })

  it("locks the status board and column to the record", () => {
    const group = catalogStatusGroup(
      "archived",
      (row: { on: boolean }) => row.on
    )
    expect(group.locked).toBeTruthy()
    expect(group.of({ on: false })).toBe("archived")
    const column = catalogStatusColumn(
      "inactive",
      (row: { on: boolean }) => row.on
    )
    expect(column.value({ on: true })).toBe("active")
    expect(column.filter).toBe("status")
    expect(column.group).toBe("status")
  })

  it("types the status column with both choices for the rules", () => {
    const column = catalogStatusColumn(
      "archived",
      (row: { on: boolean }) => row.on
    )
    expect(column.type).toBe("status")
    expect(column.options?.map((option) => option.value)).toEqual([
      "active",
      "archived",
    ])
    expect(column.sortable).toBe(true)
  })
})

describe("catalog brand keys", () => {
  it("uses the managed brand, else the brand text, else unbranded", () => {
    expect(catalogBrandKey(testProduct({ id: "a", brand_id: "b1" }))).toBe("b1")
    expect(catalogBrandKey(testProduct({ id: "a", brand: " Generic " }))).toBe(
      "brand:generic"
    )
    expect(catalogBrandKey(testProduct({ id: "a" }))).toBe(UNBRANDED)
  })

  it("matches any chosen brand as the old register did", () => {
    const managed = testProduct({ id: "a", brand_id: "b1" })
    const text = testProduct({ id: "b", brand: "Generic" })
    expect(matchesCatalogBrands(managed, undefined)).toBe(true)
    expect(matchesCatalogBrands(managed, ["b1"])).toBe(true)
    expect(matchesCatalogBrands(text, ["b1"])).toBe(false)
    expect(matchesCatalogBrands(text, ["b1", "brand:generic"])).toBe(true)
    expect(matchesCatalogBrands(text, [NEEDS_BRAND])).toBe(true)
    expect(matchesCatalogBrands(managed, [NEEDS_BRAND])).toBe(false)
  })

  it("offers Needs brand only while a product lacks a managed brand", () => {
    const { brands, products } = testCatalog()
    const values = catalogBrandFilter(brands, products).options.map(
      (option) => option.value
    )
    expect(values).toEqual([
      "b-apple",
      "b-samsung",
      "brand:generic",
      NEEDS_BRAND,
    ])
    const managedOnly = products.filter((product) => product.brand_id)
    expect(
      catalogBrandFilter(brands, managedOnly).options.map(
        (option) => option.value
      )
    ).toEqual(["b-apple", "b-samsung"])
  })

  it("matches one category or every category", () => {
    const product = testProduct({ id: "a", category_id: "c1" })
    expect(matchesCatalogCategory(product, undefined)).toBe(true)
    expect(matchesCatalogCategory(product, "c1")).toBe(true)
    expect(matchesCatalogCategory(product, "c2")).toBe(false)
  })
})

describe("catalog brand initials", () => {
  it("makes two letters for a brand without a logo", () => {
    expect(catalogBrandInitials("hello world again")).toBe("HW")
    expect(catalogBrandInitials("  ")).toBe("?")
  })
})
