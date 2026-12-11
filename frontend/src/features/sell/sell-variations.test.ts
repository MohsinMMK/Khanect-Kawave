import { describe, expect, it } from "vite-plus/test"

import type { SellVariant } from "@/lib/types"

import { filterCatalog, groupSellProducts } from "./sell-catalog"
import {
  catalogVariations,
  pickersFit,
  variationPickers,
} from "./sell-variations"

function shirt(size: string, color: string, more: Partial<SellVariant> = {}) {
  return {
    id: `${size}-${color}`,
    product_id: "shirt",
    product_name: "Linen shirt",
    name: `${size} · ${color}`,
    brand_name: "",
    attributes: [],
    is_active: true,
    base_selling_price: "120.00",
    on_hand: "5",
    variation_names: ["Size", "Color"],
    variation_values: [size, color],
    ...more,
  } as unknown as SellVariant
}

const shirts = [
  shirt("L", "White"),
  shirt("S", "White"),
  shirt("M", "White"),
  shirt("S", "Navy"),
  shirt("M", "Navy", { sold_out: true }),
]

describe("variationPickers", () => {
  const [product] = groupSellProducts(shirts)

  it("makes one picker per variation, sizes in reading order", () => {
    const pickers = variationPickers(product, shirts[1])!
    expect(pickers.map(({ name, value }) => [name, value])).toEqual([
      ["Size", "S"],
      ["Color", "White"],
    ])
    expect(pickers[0].options.map(({ value }) => value)).toEqual([
      "S",
      "M",
      "L",
    ])
  })

  it("keeps the other choice, or brings up the nearest item", () => {
    const item = (chosen: SellVariant, picker: number, value: string) =>
      variationPickers(product, chosen)![picker].options.find(
        (option) => option.value === value
      )!.itemId
    expect(item(shirts[1], 1, "Navy")).toBe("S-Navy")
    // A sold-out mix still shows, so its badge can say so.
    expect(item(shirts[2], 1, "Navy")).toBe("M-Navy")
    // No L in Navy: the sellable Navy shirt shows.
    expect(item(shirts[0], 1, "Navy")).toBe("S-Navy")
  })

  it("leaves items without variations to the single picker", () => {
    const old = shirt("M", "Red", { id: "old", variation_values: [] })
    const [mixed] = groupSellProducts([...shirts, old])
    expect(variationPickers(mixed, shirts[0])).toBeNull()
  })

  it("stacks pickers on a narrow card", () => {
    expect(pickersFit(2, 144)).toBe(false)
    expect(pickersFit(2, 200)).toBe(true)
    expect(pickersFit(1, 60)).toBe(true)
  })
})

describe("variation filters", () => {
  it("lists what the section has and narrows to the chosen values", () => {
    expect(catalogVariations(shirts)).toEqual([
      { key: "size", name: "Size", values: ["S", "M", "L"] },
      { key: "color", name: "Color", values: ["Navy", "White"] },
    ])
    expect(
      filterCatalog(shirts, { options: { size: "S", color: "navy" } }).map(
        ({ id }) => id
      )
    ).toEqual(["S-Navy"])
  })
})
