import { describe, expect, it } from "vite-plus/test"

import type { SellVariant } from "@/lib/types"

import {
  arrangedMenuOrder,
  movedTo,
  activeFilterCount,
  catalogBrands,
  catalogSectionName,
  catalogSections,
  defaultSize,
  filterCatalog,
  groupSellProducts,
  isTypedFilterChange,
  itemSpec,
  productCounts,
  sellCardNames,
  sellGridColumns,
  sizeLabel,
  sizePickerKind,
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

  it("counts a product's sizes as one card", () => {
    const latte = (id: string) =>
      variant({
        id,
        product_id: "latte",
        category_id: "coffee",
        category_name: "Coffee",
      })
    expect(
      catalogSections([latte("small"), latte("medium"), latte("large")])
    ).toEqual([expect.objectContaining({ id: "coffee", count: 1 })])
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

  it("replaces the address entry only while a search or price is typed", () => {
    expect(isTypedFilterChange({ q: "lat" })).toBe(true)
    expect(isTypedFilterChange({ q: undefined })).toBe(true)
    expect(isTypedFilterChange({ min: "5", max: "10" })).toBe(true)
    expect(isTypedFilterChange({ brand: "Apple" })).toBe(false)
    // Clearing every filter is a step Back can undo.
    expect(
      isTypedFilterChange({ q: undefined, brand: undefined, stock: undefined })
    ).toBe(false)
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

  it("counts each product in the sale and each item's plain line", () => {
    const productOf = (id: string) =>
      ({ small: "latte", large: "latte", rice: "rice", iphone: "iphone" })[id]
    const { inSale, plain } = productCounts(
      [
        { kind: "accessory", variant_id: "small", quantity: "2" },
        {
          kind: "accessory",
          variant_id: "large",
          quantity: "1",
          options: [{ option_id: "shot" }],
        },
        { kind: "accessory", variant_id: "rice", quantity: "0.750" },
        { kind: "device", variant_id: "iphone" },
        { kind: "device", variant_id: "iphone" },
        { kind: "service" },
      ],
      productOf
    )
    expect(Object.fromEntries(inSale)).toEqual({ latte: 3, rice: 1, iphone: 2 })
    // A line with add-ons, or a weighed one, has no card stepper.
    expect(Object.fromEntries(plain)).toEqual({ small: "2" })
  })
})

describe("sellCardNames", () => {
  const latte = { productName: "Latte", localName: "لاتيه", brand: "" }

  it("shows the product's own name and its brand in English", () => {
    expect(sellCardNames({ ...latte, language: "en" })).toEqual({
      name: "Latte",
      meta: "",
    })
    expect(sellCardNames({ ...latte, brand: "Apple", language: "en" })).toEqual(
      { name: "Latte", meta: "Apple" }
    )
  })

  it("shows the Arabic name in Arabic, with the product's own above it", () => {
    expect(sellCardNames({ ...latte, language: "ar" })).toEqual({
      name: "لاتيه",
      meta: "Latte",
    })
  })

  it("keeps the product's own name in Arabic when the second name is not Arabic", () => {
    for (const localName of [null, "  ", "Caffè latte"])
      expect(
        sellCardNames({ ...latte, localName, brand: "Lavazza", language: "ar" })
      ).toEqual({ name: "Latte", meta: "Lavazza" })
  })
})

describe("Sell product cards", () => {
  const sizes = [
    variant({
      id: "large",
      product_id: "latte",
      product_name: "Latte",
      name: "Latte Large",
      base_selling_price: "18.00",
    }),
    variant({
      id: "small",
      product_id: "latte",
      product_name: "Latte",
      name: "Latte Small",
      base_selling_price: "12.00",
      sold_out: true,
    }),
    variant({
      id: "cookie",
      product_id: "cookie",
      product_name: "Cookie",
      name: "Cookie",
      base_selling_price: "6.00",
    }),
    variant({
      id: "medium",
      product_id: "latte",
      product_name: "Latte",
      name: "Latte Medium",
      base_selling_price: "15.00",
    }),
  ]

  it("puts a product's sizes on one card, cheapest first", () => {
    const products = groupSellProducts(sizes)
    expect(products.map((product) => product.id)).toEqual(["latte", "cookie"])
    expect(products[0].sizes.map((size) => size.id)).toEqual([
      "small",
      "medium",
      "large",
    ])
    expect(products[0].sizes.map(sizeLabel)).toEqual([
      "Small",
      "Medium",
      "Large",
    ])
    expect(sizeLabel(products[1].sizes[0])).toBe("Cookie")
  })

  it("sorts a product by the price its card starts on", () => {
    const menu = [
      ...sizes,
      variant({
        id: "tea",
        product_id: "tea",
        product_name: "Tea",
        base_selling_price: "16.00",
      }),
    ]
    // The latte card starts on Medium (15.00) as Small is sold out, so tea
    // at 16.00 comes first although a Large latte costs 18.00.
    const order = (sort: "price_asc" | "price_desc") =>
      groupSellProducts(filterCatalog(menu, { sort })).map(
        (product) => product.id
      )
    expect(order("price_desc")).toEqual(["tea", "latte", "cookie"])
    expect(order("price_asc")).toEqual(["cookie", "latte", "tea"])
  })

  it("starts a card on the first size that can be sold", () => {
    const [latte, cookie] = groupSellProducts(sizes)
    expect(defaultSize(latte).id).toBe("medium")
    expect(defaultSize(cookie).id).toBe("cookie")
    const allGone = { id: "x", sizes: [latte.sizes[0]] }
    expect(defaultSize(allGone).id).toBe("small")
  })

  it("shows names, first letters or a menu as the room allows", () => {
    expect(sizePickerKind(["Small", "Medium", "Large"], 260)).toBe("names")
    expect(sizePickerKind(["Small", "Medium", "Large"], 140)).toBe("initials")
    // A List row's 200px picker: wide letters count, so Medium never clips.
    expect(sizePickerKind(["Small", "Medium", "Large"], 200)).toBe("initials")
    expect(sizePickerKind(["Small", "Medium", "Large"], 220)).toBe("names")
    expect(sizePickerKind(["Single", "Double"], 140)).toBe("names")
    expect(sizePickerKind(["One scoop", "Two scoops"], 140)).toBe("menu")
    expect(sizePickerKind(["Small", "Smaller"], 60)).toBe("menu")
    expect(sizePickerKind(["A", "B", "C", "D", "E"], 900)).toBe("menu")
  })

  it("fits two to six cards a row", () => {
    expect(sellGridColumns(0)).toBe(2)
    expect(sellGridColumns(343)).toBe(2)
    expect(sellGridColumns(540)).toBe(3)
    expect(sellGridColumns(2400)).toBe(6)
  })
})

describe("Home's Sell group order", () => {
  it("moves one entry, clamped to the list", () => {
    expect(movedTo(["a", "b", "c"], 0, 2)).toEqual(["b", "c", "a"])
    expect(movedTo(["a", "b", "c"], 2, -1)).toEqual(["c", "a", "b"])
    expect(movedTo(["a", "b", "c"], 5, 0)).toEqual(["a", "b", "c"])
  })

  it("puts the shown sections in their new order, in the places they held", () => {
    // b is hidden and e has nothing to sell; both keep their places.
    const full = ["a", "b", "c", "d", "e"]
    expect(arrangedMenuOrder(full, ["d", "a", "c"])).toEqual([
      "d",
      "b",
      "a",
      "c",
      "e",
    ])
    expect(arrangedMenuOrder(full, ["c", "a", "gone", "c"])).toEqual([
      "c",
      "b",
      "a",
      "d",
      "e",
    ])
    expect(arrangedMenuOrder(full, [])).toEqual(full)
  })
})
