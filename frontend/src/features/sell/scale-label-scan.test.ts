import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test"

import { fetchVariantByBarcode, resolvePrice } from "@/lib/api"
import {
  DEFAULT_SCALE_LABEL_CONFIG,
  ean13CheckDigit,
  writeScaleLabelConfig,
  type ScaleLabelConfig,
} from "@/lib/scale-label"
import { ApiRequestError } from "@/lib/http"
import { setShopLocation } from "@/lib/shop-location"
import type { Variant } from "@/lib/types"

import {
  isKilogramUnit,
  quantityWithPriceLabel,
  readScaleLabelScan,
} from "./scale-label-scan"

vi.mock("@/lib/api", () => ({
  fetchVariantByBarcode: vi.fn(),
  resolvePrice: vi.fn(),
}))

function label(first12: string) {
  return `${first12}${ean13CheckDigit(first12)}`
}

const cheese = {
  id: "cheese",
  product_id: "product",
  sku: "CHEESE",
  barcode: "1234",
  name: "Cheese",
  tracking_mode: "quantity",
} as Variant

function setup(config: Partial<ScaleLabelConfig>) {
  writeScaleLabelConfig({
    ...DEFAULT_SCALE_LABEL_CONFIG,
    enabled: true,
    ...config,
  })
}

function savedPrice(price: string | null) {
  vi.mocked(resolvePrice).mockResolvedValue({
    price,
    source_type: "base",
    source_label: "Base price",
    price_group_id: null,
  })
}

const measured = async () => ({
  precision: "measured" as const,
  name: "Kilogram",
  symbol: "kg",
})
const whole = async () => ({
  precision: "whole" as const,
  name: "Piece",
  symbol: "pc",
})

describe("reading a scale label in Sell", () => {
  beforeEach(() => {
    window.localStorage.clear()
    vi.mocked(fetchVariantByBarcode).mockImplementation(async (code) => {
      if (code === "1234") return cheese
      throw new ApiRequestError("Not found", 404, "not_found")
    })
  })
  afterEach(() => {
    vi.mocked(resolvePrice).mockReset()
    setShopLocation(null)
  })

  it("leaves other barcodes to the normal not-found message", async () => {
    expect(
      await readScaleLabelScan({
        barcode: "999",
        customerId: "",
        unitOf: measured,
      })
    ).toBeNull()
    window.localStorage.clear()
    expect(
      await readScaleLabelScan({
        barcode: label("200123401250"),
        customerId: "",
        unitOf: measured,
      })
    ).toBeNull()
  })

  it("finds the item by its code without leading zeros and uses the weight", async () => {
    setup({})
    expect(
      await readScaleLabelScan({
        barcode: label("200123401250"),
        customerId: "",
        unitOf: measured,
      })
    ).toEqual({
      status: "found",
      variant: cheese,
      quantity: "1.250",
      price: null,
    })
    expect(fetchVariantByBarcode).toHaveBeenCalledWith("001234")
    expect(fetchVariantByBarcode).toHaveBeenCalledWith("1234")
  })

  it("refuses a weight label for an item sold in another measured unit", async () => {
    setup({})
    expect(
      await readScaleLabelScan({
        barcode: label("200123401250"),
        customerId: "",
        unitOf: async () => ({
          precision: "measured",
          name: "Gram",
          symbol: "g",
        }),
      })
    ).toEqual({
      status: "rejected",
      message: expect.stringMatching(
        /^Cheese is sold in g, but a weight label reads kilograms/
      ),
    })
    expect(
      isKilogramUnit({ precision: "measured", name: "كيلو", symbol: null })
    ).toBe(true)
  })

  it("refuses a weight for a whole-unit item and an unknown code", async () => {
    setup({})
    expect(
      await readScaleLabelScan({
        barcode: label("200123401250"),
        customerId: "",
        unitOf: whole,
      })
    ).toEqual({
      status: "rejected",
      message: expect.stringMatching(/^Cheese is sold in whole units/),
    })
    expect(
      await readScaleLabelScan({
        barcode: label("200999901250"),
        customerId: "",
        unitOf: measured,
      })
    ).toEqual({
      status: "rejected",
      message: expect.stringMatching(/^Scale label item code 009999 isn't/),
    })
  })

  it("turns a price into a quantity at the customer's price", async () => {
    setShopLocation({
      country_code: "QA",
      time_zone: "Asia/Qatar",
      base_currency: "QAR",
      money_scale: 2,
    })
    setup({ value: "price" })
    savedPrice("40.00")
    expect(
      await readScaleLabelScan({
        barcode: label("200123401000"),
        customerId: "customer",
        unitOf: measured,
      })
    ).toEqual({
      status: "found",
      variant: cheese,
      quantity: "0.25",
      price: "10.00",
    })
    expect(resolvePrice).toHaveBeenCalledWith("variant", "cheese", "customer")

    savedPrice("5.00")
    expect(
      await readScaleLabelScan({
        barcode: label("200123401500"),
        customerId: "",
        unitOf: whole,
      })
    ).toEqual({
      status: "found",
      variant: cheese,
      quantity: "3",
      price: "15.00",
    })
    expect(
      await readScaleLabelScan({
        barcode: label("200123401200"),
        customerId: "",
        unitOf: whole,
      })
    ).toEqual({
      status: "rejected",
      message: expect.stringMatching(/isn't a whole number of Cheese/),
    })

    // 7.50 at 40.00 is 0.1875 kg exactly; a rounded 0.188 would charge 7.52.
    savedPrice("40.00")
    expect(
      await readScaleLabelScan({
        barcode: label("200123400750"),
        customerId: "",
        unitOf: measured,
      })
    ).toEqual({
      status: "found",
      variant: cheese,
      quantity: "0.1875",
      price: "7.50",
    })
    // 10.00 at 7000.00 is 0.0014 kg at most, which charges 9.80.
    savedPrice("7000.00")
    expect(
      await readScaleLabelScan({
        barcode: label("200123401000"),
        customerId: "",
        unitOf: measured,
      })
    ).toEqual({
      status: "rejected",
      message: expect.stringMatching(/doesn't match an exact weight/),
    })

    savedPrice(null)
    expect(
      await readScaleLabelScan({
        barcode: label("200123401000"),
        customerId: "",
        unitOf: measured,
      })
    ).toEqual({
      status: "rejected",
      message: expect.stringMatching(/^Cheese has no saved price/),
    })
  })

  it("reads a price at the shop currency's decimals", async () => {
    setShopLocation({
      country_code: "KW",
      time_zone: "Asia/Kuwait",
      base_currency: "KWD",
      money_scale: 3,
    })
    setup({ value: "price" })
    savedPrice("2.000")
    expect(
      await readScaleLabelScan({
        barcode: label("200123401000"),
        customerId: "",
        unitOf: measured,
      })
    ).toEqual({
      status: "found",
      variant: cheese,
      quantity: "0.5",
      price: "1.000",
    })
  })

  it("refuses a device's code, an item with no unit, and a lost connection", async () => {
    setup({})
    vi.mocked(fetchVariantByBarcode).mockResolvedValueOnce({
      ...cheese,
      tracking_mode: "serialized",
    } as Variant)
    expect(
      await readScaleLabelScan({
        barcode: label("200123401250"),
        customerId: "",
        unitOf: measured,
      })
    ).toEqual({
      status: "rejected",
      message: expect.stringMatching(/is a device's barcode/),
    })
    expect(
      await readScaleLabelScan({
        barcode: label("200123401250"),
        customerId: "",
        unitOf: async () => null,
      })
    ).toEqual({
      status: "rejected",
      message: expect.stringMatching(/^Cheese has no unit yet/),
    })
    vi.mocked(fetchVariantByBarcode).mockRejectedValueOnce(
      new TypeError("Failed to fetch")
    )
    expect(
      await readScaleLabelScan({
        barcode: label("200123401250"),
        customerId: "",
        unitOf: measured,
      })
    ).toEqual({
      status: "rejected",
      message: expect.stringMatching(/^Couldn't check the scale label/),
    })
  })
})

describe("quantityWithPriceLabel", () => {
  it("works the joined quantity out from the amounts, not the rounded quantities", () => {
    // Two 5.00 labels at 90.00 are 0.0556 each; 0.1112 would charge 10.01.
    expect(
      quantityWithPriceLabel({
        quantity: "0.0556",
        unitPrice: "90.00",
        labelPrice: "5.00",
      })
    ).toBe("0.1111")
    expect(
      quantityWithPriceLabel({
        quantity: "2",
        unitPrice: "5.00",
        labelPrice: "15.00",
      })
    ).toBe("5")
  })

  it("refuses when no quantity charges exactly the line plus the label", () => {
    expect(
      quantityWithPriceLabel({
        quantity: "0.0014",
        unitPrice: "7000.00",
        labelPrice: "10.00",
      })
    ).toBeNull()
    expect(
      quantityWithPriceLabel({
        quantity: "x",
        unitPrice: "5.00",
        labelPrice: "1.00",
      })
    ).toBeNull()
  })
})
