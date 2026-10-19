import { beforeEach, describe, expect, it, vi } from "vite-plus/test"

import type { DeviceView, Variant } from "@/lib/types"

const api = vi.hoisted(() => ({
  fetchDevices: vi.fn(),
  fetchDevicePage: vi.fn(),
}))
vi.mock("@/lib/api", () => api)

import {
  SAME_MODEL_PAGES,
  findCatalogItem,
  findImeiMatch,
  isImeiLike,
  isValidImei,
  priceForField,
} from "./add-item-scan"

function variant(overrides: Partial<Variant>): Variant {
  return {
    id: "variant-1",
    product_id: "product-1",
    trim_id: null,
    trim_name: null,
    sku: "IP16-256-BLC",
    barcode: null,
    name: "256 GB · Black",
    tracking_mode: "serialized",
    condition_default: "new",
    required_identifier_kind: "imei",
    base_selling_price: null,
    is_active: true,
    ...overrides,
  }
}

function device(id: string, variantId: string, imei: string): DeviceView {
  return {
    id,
    variant_id: variantId,
    product_name: "Phone",
    product_brand: "",
    variant_name: "Black",
    sku: "PHONE-BLK",
    condition_at_acquisition: "new",
    status: "available",
    acquisition_cost: null,
    current_cost: null,
    notes: "",
    identifiers: [
      {
        id: `${id}-imei`,
        identifier_type: "imei",
        value: imei,
        manufacturer_scope: null,
      },
    ],
    warranties: [],
  }
}

beforeEach(() => {
  api.fetchDevices.mockReset()
  api.fetchDevicePage.mockReset()
})

describe("isValidImei", () => {
  it("accepts 15 digits whose last digit checks out", () => {
    expect(isValidImei("490154203237518")).toBe(true)
    expect(isValidImei("356938035643809")).toBe(true)
  })

  it("rejects a wrong check digit, other lengths and letters", () => {
    expect(isValidImei("490154203237519")).toBe(false)
    expect(isValidImei("49015420323751")).toBe(false)
    expect(isValidImei("4901542032375180")).toBe(false)
    expect(isValidImei("49015420323751A")).toBe(false)
    expect(isValidImei("")).toBe(false)
  })
})

describe("findCatalogItem", () => {
  const items = [
    variant({ id: "box", sku: "IP16-256-BLC", barcode: "0194253000000" }),
    variant({ id: "case", sku: "CASE-CLEAR", barcode: "Case-Bar" }),
  ]

  it("matches a barcode exactly, leading zeros kept", () => {
    expect(findCatalogItem(" 0194253000000 ", items)?.id).toBe("box")
    expect(findCatalogItem("194253000000", items)).toBeUndefined()
  })

  it("matches an item code or barcode ignoring case", () => {
    expect(findCatalogItem("ip16-256-blc", items)?.id).toBe("box")
    expect(findCatalogItem("case-bar", items)?.id).toBe("case")
  })

  it("finds nothing for an unknown or empty code", () => {
    expect(findCatalogItem("UNKNOWN", items)).toBeUndefined()
    expect(findCatalogItem("  ", items)).toBeUndefined()
  })
})

describe("priceForField", () => {
  it("writes a stored price the way staff type it", () => {
    expect(priceForField("3499.00")).toBe("3499")
    expect(priceForField("12.5000")).toBe("12.50")
    expect(priceForField("12.25")).toBe("12.25")
  })

  it("leaves the field empty for no price or one it cannot hold", () => {
    expect(priceForField(null)).toBe("")
    expect(priceForField("12.125")).toBe("")
    expect(priceForField("-5")).toBe("")
  })
})

describe("findImeiMatch", () => {
  it("finds the same phone first", async () => {
    const same = device("d1", "variant-1", "490154203237518")
    api.fetchDevices.mockResolvedValueOnce([same])

    await expect(
      findImeiMatch("490154203237518", { sameModel: true })
    ).resolves.toEqual({
      match: { kind: "same-device", device: same },
      complete: true,
    })
    expect(api.fetchDevices).toHaveBeenCalledWith(
      { imei: "490154203237518" },
      undefined
    )
    expect(api.fetchDevicePage).not.toHaveBeenCalled()
  })

  it("finds a phone of the same model by the first 8 digits", async () => {
    api.fetchDevices.mockResolvedValueOnce([])
    api.fetchDevicePage
      .mockResolvedValueOnce({
        items: [device("other", "variant-9", "356938035643809")],
        next_cursor: "page-2",
      })
      .mockResolvedValueOnce({
        items: [
          device("d2", "variant-1", "490154201111111"),
          device("d3", "variant-2", "490154209999990"),
        ],
        next_cursor: null,
      })

    const lookup = await findImeiMatch("490154203237518", { sameModel: true })
    expect(lookup).toMatchObject({
      match: {
        kind: "same-model",
        device: { id: "d2" },
        variantIds: ["variant-1", "variant-2"],
      },
      complete: true,
    })
    expect(api.fetchDevicePage).toHaveBeenNthCalledWith(
      2,
      { cursor: "page-2", limit: 100 },
      undefined
    )
  })

  it("stops after a few pages and says the search was not complete", async () => {
    api.fetchDevices.mockResolvedValueOnce([])
    api.fetchDevicePage.mockResolvedValue({
      items: [device("other", "variant-9", "356938035643809")],
      next_cursor: "more",
    })

    await expect(
      findImeiMatch("490154203237518", { sameModel: true })
    ).resolves.toEqual({ match: null, complete: false })
    expect(api.fetchDevicePage).toHaveBeenCalledTimes(SAME_MODEL_PAGES)
  })

  it("reads every device and says there is no match", async () => {
    api.fetchDevices.mockResolvedValueOnce([])
    api.fetchDevicePage.mockResolvedValueOnce({
      items: [device("other", "variant-9", "356938035643809")],
      next_cursor: null,
    })

    await expect(
      findImeiMatch("490154203237518", { sameModel: true })
    ).resolves.toEqual({ match: null, complete: true })
  })

  it("looks up only the exact number for a code without a valid check digit", async () => {
    api.fetchDevices.mockResolvedValueOnce([])

    await expect(
      findImeiMatch("4901542032375199", { sameModel: false })
    ).resolves.toEqual({ match: null, complete: true })
    expect(api.fetchDevicePage).not.toHaveBeenCalled()
  })
})

describe("isImeiLike", () => {
  it("takes 14 to 16 digits with or without a check digit", () => {
    expect(isImeiLike("49015420323751")).toBe(true)
    expect(isImeiLike("490154203237519")).toBe(true)
    expect(isImeiLike("4901542032375180")).toBe(true)
  })

  it("leaves shorter barcodes and other codes alone", () => {
    expect(isImeiLike("6291041500213")).toBe(false)
    expect(isImeiLike("49015420323751800")).toBe(false)
    expect(isImeiLike("IP16-256-BLC")).toBe(false)
  })
})
