import { describe, expect, it } from "vite-plus/test"

import JsBarcode from "jsbarcode"
import { fitsStandardLabel } from "./label-barcode"
import { suggestItemCode, uniqueItemCode } from "./item-code"

describe("suggestItemCode", () => {
  it("builds a short device code from model, storage and color", () => {
    expect(
      suggestItemCode({
        brand: "Apple",
        product: "iPhone 15",
        edition: "Pro Max",
        storage: "256",
        color: "Natural Titanium",
      })
    ).toBe("IP15PM-256-NTR")
    expect(
      suggestItemCode({
        brand: "Samsung",
        product: "Galaxy S24 Ultra",
        storage: "1",
        storageUnit: "TB",
        color: "Grey",
      })
    ).toBe("GAS24U-1T-GRY")
    expect(
      suggestItemCode({ brand: "Apple", product: "iPhone 16", color: "Blue" })
    ).toBe("IP16-BLU")
    expect(
      suggestItemCode({
        brand: "vivo",
        product: "X200 Pro",
        memory: "12",
        storage: "256",
        color: "Black",
      })
    ).toBe("X200-12-256-BLC")
  })

  it("keeps the brand for accessories, stays scannable on the standard label and ignores letters outside A–Z", () => {
    expect(
      suggestItemCode({
        brand: "Anker",
        product: "USB-C Cable",
        name: "1 m White",
      })
    ).toBe("ANK-USCC-1MW")

    const code = suggestItemCode({
      brand: "Xiaomi",
      product: "Redmi Note 13 Pro Plus 5G",
      edition: "Special Edition",
      storage: "512",
      color: "Aurora Purple",
    })
    expect(code).toBe("REN13PP-512-ARR")
    expect(code.length).toBeLessThanOrEqual(15)
    expect(code).toMatch(/^[A-Z0-9-]+$/)
    expect(fitsStandardLabel(JsBarcode, code)).toBe(true)

    expect(
      suggestItemCode({ brand: "سامسونج", product: "Galaxy A55", color: "" })
    ).toBe("GAA55")
  })
})

describe("uniqueItemCode", () => {
  it("adds a numbered suffix when the code is taken in any case", () => {
    expect(uniqueItemCode("IP15-128-BLC", ["ip15-128-blc"])).toBe(
      "IP15-128-BLC-2"
    )
    expect(
      uniqueItemCode("IP15-128-BLC", ["IP15-128-BLC", "IP15-128-BLC-2"])
    ).toBe("IP15-128-BLC-3")
    expect(uniqueItemCode("CASE", ["IP15"])).toBe("CASE")
  })
})
