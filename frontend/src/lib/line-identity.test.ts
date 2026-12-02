import { describe, expect, it } from "vite-plus/test"

import {
  lineCatalogDetailLines,
  lineIdentityLines,
  lineQuantityLabel,
} from "./line-identity"
import type { DocumentLineView, LineIdentityView } from "./types"
import { unrecordedLineIdentity } from "./types"

function line(
  identity: Partial<LineIdentityView>,
  quantity = "24.0000"
): DocumentLineView {
  return {
    line_no: 1,
    line_kind: "accessory",
    variant_id: "v1",
    device_id: null,
    service_id: null,
    quantity,
    unit_price: "8.33",
    unit_cost: "8.33",
    line_amount: "200.00",
    memo: "",
    identity: {
      ...unrecordedLineIdentity,
      recorded_at_posting: true,
      product_name: "Case",
      variant_name: "Clear",
      sku: "CASE-1",
      base_unit_symbol: "ea",
      ...identity,
    },
  }
}

describe("line identity conversion labels", () => {
  it("shows accessory brand, edition and real attributes without inventing storage", () => {
    const accessory = line({
      brand: "Acme",
      trim_name: "Pro",
      attributes: [{ name: "Color", value: "Black" }],
    })
    expect(lineCatalogDetailLines(accessory)).toEqual([
      "Brand: Acme",
      "Edition: Pro",
      "Color: Black",
    ])
    expect(lineIdentityLines(accessory)).toContain("Color: Black")
    expect(lineIdentityLines(accessory).join(" ")).not.toMatch(
      /Storage|IMEI|Serial/
    )
    expect(lineCatalogDetailLines(line({}))).toEqual([])
  })
  it("names a variant called like its product once", () => {
    expect(
      lineIdentityLines(
        line({ product_name: "AirPods 4", variant_name: "AirPods 4" })
      )[0]
    ).toBe("AirPods 4")
    expect(lineIdentityLines(line({}))[0]).toBe("Case Clear")
  })
  it("keeps stock-only quantities on unconverted lines and labels an exact partial pack without inventing a rounded quantity", () => {
    expect(lineQuantityLabel(line({}))).toBe("24 ea")

    const partial = line(
      {
        pack_name: "Triple pack",
        pack_symbol: "3pk",
        stock_numerator: "3",
        stock_denominator: "1",
        partial_pack_fulfillment: true,
      },
      "1.0000"
    )
    expect(lineQuantityLabel(partial)).toBe("1 ea")
    expect(lineIdentityLines(partial)).toContain(
      "Part of a 3pk · exact stock quantity recorded"
    )
  })

  it("shows pack transaction quantity converting into stock", () => {
    const packed = line({
      pack_name: "Box",
      pack_symbol: "box",
      stock_numerator: "12",
      stock_denominator: "1",
      transaction_quantity: "2.0000",
      transaction_unit_cost: "100.00",
    })
    expect(lineQuantityLabel(packed)).toBe("2 box → 24 ea")
    expect(
      lineIdentityLines(packed).some((part) => part.includes("1 box = 12/1 ea"))
    ).toBe(true)
  })
})

describe("item options on a posted line (D3)", () => {
  it("prints each option with its price after the catalog details", () => {
    const latte = line(
      {
        product_name: "Latte",
        variant_name: "Large",
        sku: "LATTE-L",
        options: [
          { group: "Milk", name: "Oat milk", price: "3.00" },
          { group: "Sweetener", name: "None", price: "0.00" },
        ],
      },
      "1.0000"
    )
    const parts = lineIdentityLines(latte)
    expect(parts).toContain("Milk: Oat milk +3.00")
    expect(parts).toContain("Sweetener: None")
    expect(parts.indexOf("Milk: Oat milk +3.00")).toBeLessThan(
      parts.indexOf("Item code LATTE-L")
    )
  })
})
