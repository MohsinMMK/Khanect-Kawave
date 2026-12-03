import { describe, expect, it } from "vite-plus/test"

import type { SellVariant } from "@/lib/types"

import {
  activeFilterCount,
  cartCounts,
  catalogBrands,
  catalogSectionName,
  catalogSections,
  filterCatalog,
  itemSpec,
  stockNote,
} from "./sell-catalog"

function variant(item: Partial<SellVariant> & { id: string }): SellVariant {
  return {
    sku: item.id.toUpperCase(),
    barcode: null,
    name: "",
    tracking_mode: "quantity",
    base_selling_price: null,
    base_unit_symbol: null,
    is_active: true,
    product_id: `${item.id}-product`,
    product_name: item.id,
    trim_name: null,
    brand_id: null,
    brand_name: "",
    brand_has_logo: false,
    category_name: null,
    attributes: [],
    ...item,
  }
}

const phones = { category_id: "phones", category_name: "Phones" }
const cases = { category_id: "cases", category_name: "Cases" }

const items = [
  variant({
    id: "iphone",
    product_name: "iPhone 16",
    name: "iPhone 16 128GB Black",
    brand_name: "Apple",
    base_selling_price: "3200.00",
    tracking_mode: "serialized",
    on_hand: "4",
    category_sort_order: 1,
    ...phones,
  }),
  variant({
    id: "galaxy",
    product_name: "Galaxy S25",
    brand_name: "Samsung",
    base_selling_price: "2800.00",
    tracking_mode: "serialized",
    on_hand: "0",
    category_sort_order: 1,
    ...phones,
  }),
  variant({
    id: "case",
    product_name: "Clear case",
    brand_name: "Apple",
    base_selling_price: "45.00",
    on_hand: "1",
    category_sort_order: 2,
    ...cases,
  }),
  variant({ id: "cable", product_name: "USB-C cable", on_hand: "12" }),
  variant({ id: "old", product_name: "Old item", is_active: false }),
]

describe("catalogSections", () => {
  it("lists sections in menu order with counts, then Other", () => {
    expect(catalogSections(items)).toEqual([
      expect.objectContaining({ id: "phones", name: "Phones", count: 2 }),
      expect.objectContaining({ id: "cases", name: "Cases", count: 1 }),
      expect.objectContaining({ id: "none", name: "Other", count: 1 }),
    ])
  })

  it("leaves Other out when the shop has no sections", () => {
    expect(catalogSections([variant({ id: "a" })])).toEqual([])
  })

  it("names the section for the page title", () => {
    const sections = catalogSections(items)
    expect(catalogSectionName(sections, "phones")).toBe("Phones")
    expect(catalogSectionName(sections, undefined)).toBe("All items")
    expect(catalogSectionName(sections, "gone")).toBe("All items")
  })
})

describe("filterCatalog", () => {
  const ids = (shown: SellVariant[]) => shown.map((item) => item.id)

  it("shows a section's active items", () => {
    expect(ids(filterCatalog(items, { section: "phones" }))).toEqual([
      "iphone",
      "galaxy",
    ])
    expect(ids(filterCatalog(items, { section: "none" }))).toEqual(["cable"])
    expect(ids(filterCatalog(items, {}))).not.toContain("old")
  })

  it("matches every search word across names, brand and code", () => {
    expect(ids(filterCatalog(items, { q: "apple case" }))).toEqual(["case"])
    expect(ids(filterCatalog(items, { q: "128gb" }))).toEqual(["iphone"])
    expect(ids(filterCatalog(items, { q: "GALAXY" }))).toEqual(["galaxy"])
  })

  it("narrows by brand, stock and price", () => {
    expect(ids(filterCatalog(items, { brand: "apple" }))).toEqual([
      "iphone",
      "case",
    ])
    expect(
      ids(filterCatalog(items, { section: "phones", stock: true }))
    ).toEqual(["iphone"])
    expect(ids(filterCatalog(items, { min: "100", max: "3000" }))).toEqual([
      "galaxy",
    ])
    // A half-typed amount is no bound yet.
    expect(ids(filterCatalog(items, { min: "12." }))).toHaveLength(4)
  })

  it("hides sold-out items only when asked", () => {
    const menu = [
      variant({ id: "tea" }),
      variant({ id: "cake", sold_out: true }),
    ]
    expect(ids(filterCatalog(menu, {}))).toEqual(["tea", "cake"])
    expect(ids(filterCatalog(menu, { available: true }))).toEqual(["tea"])
  })

  it("sorts by name or price, unpriced items last", () => {
    expect(ids(filterCatalog(items, { sort: "name" }))).toEqual([
      "case",
      "galaxy",
      "iphone",
      "cable",
    ])
    expect(ids(filterCatalog(items, { sort: "price_asc" }))).toEqual([
      "case",
      "galaxy",
      "iphone",
      "cable",
    ])
    expect(ids(filterCatalog(items, { sort: "price_desc" }))).toEqual([
      "iphone",
      "galaxy",
      "case",
      "cable",
    ])
  })

  it("counts the filters in use", () => {
    expect(activeFilterCount({ section: "phones", sort: "name" })).toBe(0)
    expect(
      activeFilterCount({ q: " x ", brand: "Apple", stock: true, min: "5" })
    ).toBe(4)
    expect(activeFilterCount({ q: "  ", min: "abc" })).toBe(0)
  })
})

describe("catalogBrands", () => {
  it("lists brands by how many items carry them", () => {
    expect(catalogBrands(items).map((brand) => brand.name)).toEqual([
      "Apple",
      "Samsung",
    ])
  })
})

describe("item card facts", () => {
  it("takes the spec from the item name past the product name", () => {
    expect(itemSpec(items[0])).toBe("128GB Black")
    expect(
      itemSpec(
        variant({
          id: "x",
          product_name: "Shirt",
          name: "Shirt",
          attributes: [{ name: "Size", value: "M" }],
        })
      )
    ).toBe("M")
  })

  it("says how much stock is left", () => {
    expect(stockNote(items[0])).toEqual({ text: "4 in stock", tone: "muted" })
    expect(stockNote(items[1])).toEqual({
      text: "Out of stock",
      tone: "destructive",
    })
    expect(stockNote(items[2])).toEqual({ text: "Last 1", tone: "warning" })
    expect(stockNote(variant({ id: "x", sold_out: true }))).toEqual({
      text: "Sold out",
      tone: "destructive",
    })
    expect(
      stockNote(variant({ id: "x", stock_mode: "made_to_order", on_hand: "0" }))
    ).toBeNull()
  })

  it("counts each item's quantity in the sale", () => {
    const counts = cartCounts([
      { kind: "accessory", variant_id: "case", quantity: "2" },
      { kind: "accessory", variant_id: "case", quantity: "1" },
      { kind: "accessory", variant_id: "rice", quantity: "0.750" },
      { kind: "device", variant_id: "iphone" },
      { kind: "device", variant_id: "iphone" },
      { kind: "service" },
    ])
    expect(Object.fromEntries(counts)).toEqual({ case: 3, rice: 1, iphone: 2 })
  })
})
