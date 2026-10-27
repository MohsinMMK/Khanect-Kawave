import { beforeEach, describe, expect, it, vi } from "vite-plus/test"

import type {
  CatalogCodeLookup,
  DeviceView,
  LookedUpProduct,
  Variant,
} from "@/lib/types"

const api = vi.hoisted(() => ({
  fetchDevices: vi.fn(),
  lookupCatalogCode: vi.fn(),
}))
vi.mock("@/lib/api", () => api)

import {
  findCatalogItem,
  findImeiMatch,
  isImeiLike,
  isRetailBarcode,
  isValidImei,
  joinWords,
  listedName,
  outsideMatch,
  priceForField,
  sourceAtStart,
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

const galaxy: LookedUpProduct = {
  brand: "Samsung",
  name: "Galaxy S25",
  title: "Samsung Galaxy S25",
  kind: "device",
  category: "Phones",
  color: null,
  storage: null,
  memory: null,
  specifications: [{ name: "Screen size", value: "6.2 in" }],
}

function lookup(overrides: Partial<CatalogCodeLookup>): CatalogCodeLookup {
  return {
    source: null,
    source_name: null,
    variant_ids: [],
    product: null,
    sources: [],
    filled: [],
    alternatives: [],
    photos: [],
    ...overrides,
  }
}

beforeEach(() => {
  api.fetchDevices.mockReset()
  api.lookupCatalogCode.mockReset()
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
    ).resolves.toEqual({ kind: "same-device", device: same })
    expect(api.fetchDevices).toHaveBeenCalledWith(
      { imei: "490154203237518" },
      undefined
    )
    expect(api.lookupCatalogCode).not.toHaveBeenCalled()
  })

  it("asks for the model by its first 8 digits only", async () => {
    api.fetchDevices.mockResolvedValueOnce([])
    api.lookupCatalogCode.mockResolvedValueOnce(
      lookup({
        source: "shop",
        source_name: "shop records",
        variant_ids: ["variant-1", "variant-2"],
      })
    )
    const signal = new AbortController().signal

    await expect(
      findImeiMatch("490154203237518", { sameModel: true }, signal)
    ).resolves.toEqual({
      kind: "same-model",
      variantIds: ["variant-1", "variant-2"],
    })
    expect(api.lookupCatalogCode).toHaveBeenCalledWith(
      { tac: "49015420" },
      signal
    )
  })

  it("passes on an outside source's details when the shop has no such phone", async () => {
    api.fetchDevices.mockResolvedValueOnce([])
    api.lookupCatalogCode.mockResolvedValueOnce(
      lookup({
        source: "tac_file",
        source_name: "the TAC database",
        product: galaxy,
      })
    )

    await expect(
      findImeiMatch("490154203237518", { sameModel: true })
    ).resolves.toEqual({
      kind: "outside",
      sourceName: "the TAC database",
      product: galaxy,
      filledBy: {},
      alternatives: {},
      photos: [],
    })
  })

  it("finds nothing when no source knows the model", async () => {
    api.fetchDevices.mockResolvedValueOnce([])
    api.lookupCatalogCode.mockResolvedValueOnce(lookup({}))

    await expect(
      findImeiMatch("490154203237518", { sameModel: true })
    ).resolves.toBeNull()
  })

  it("looks up only the exact number for a code without a valid check digit", async () => {
    api.fetchDevices.mockResolvedValueOnce([])

    await expect(
      findImeiMatch("4901542032375199", { sameModel: false })
    ).resolves.toBeNull()
    expect(api.lookupCatalogCode).not.toHaveBeenCalled()
  })
})

describe("isRetailBarcode", () => {
  it("takes GTIN-8, UPC-A and EAN-13 with a valid check digit", () => {
    expect(isRetailBarcode("96385074")).toBe(true)
    expect(isRetailBarcode("036000291452")).toBe(true)
    expect(isRetailBarcode("4006381333931")).toBe(true)
    expect(isRetailBarcode("8806095299525")).toBe(true)
  })

  it("leaves a wrong check digit, other lengths and shop codes alone", () => {
    // A valid GTIN-14 check digit, but 14 digits may be an IMEI without its own.
    expect(isRetailBarcode("10012345678902")).toBe(false)
    expect(isImeiLike("10012345678902")).toBe(true)
    expect(isRetailBarcode("4006381333932")).toBe(false)
    expect(isRetailBarcode("1234567")).toBe(false)
    expect(isRetailBarcode("490154203237518")).toBe(false)
    expect(isRetailBarcode("SHOP-0042")).toBe(false)
    expect(isRetailBarcode("")).toBe(false)
  })
})

describe("joinWords", () => {
  it("joins one, two or more words for a sentence", () => {
    expect(joinWords([])).toBe("")
    expect(joinWords(["Open Icecat"])).toBe("Open Icecat")
    expect(joinWords(["A", "B"])).toBe("A and B")
    expect(joinWords(["A", "B", "C"])).toBe("A, B and C")
  })
})

describe("outsideMatch", () => {
  it("names the source that answered", () => {
    expect(
      outsideMatch(
        lookup({
          source: "upcitemdb",
          source_name: "UPCitemdb",
          product: galaxy,
        })
      )
    ).toEqual({
      sourceName: "UPCitemdb",
      product: galaxy,
      filledBy: {},
      alternatives: {},
      photos: [],
    })
    expect(outsideMatch(lookup({ product: galaxy }))?.sourceName).toBe(
      "an outside source"
    )
  })

  it("names each field's source, groups other values and keeps photos", () => {
    const match = outsideMatch(
      lookup({
        source: "icecat",
        source_name: "Open Icecat",
        product: galaxy,
        sources: [
          { id: "icecat", name: "Open Icecat" },
          { id: "tac_file", name: "the TAC database" },
        ],
        filled: [
          { field: "brand", source: "tac_file" },
          { field: "color", source: "icecat" },
          { field: "specification", name: "Screen size", source: "icecat" },
          { field: "storage", source: "retired" },
        ],
        alternatives: [
          { field: "color", value: "Navy", source: "tac_file" },
          { field: "color", value: "Icy Blue", source: "upcitemdb" },
          {
            field: "specification",
            name: "Screen size",
            value: "6.1 in",
            source: "tac_file",
          },
        ],
        photos: [{ url: "https://images.icecat.biz/a.jpg", source: "icecat" }],
      })
    )

    expect(match?.sourceName).toBe("Open Icecat and the TAC database")
    expect(match?.filledBy).toEqual({
      brand: "the TAC database",
      color: "Open Icecat",
      "specification:Screen size": "Open Icecat",
      storage: "Open Icecat",
    })
    expect(match?.alternatives).toEqual({
      color: [
        { value: "Navy", sourceName: "the TAC database" },
        { value: "Icy Blue", sourceName: "Open Icecat" },
      ],
      "specification:Screen size": [
        { value: "6.1 in", sourceName: "the TAC database" },
      ],
    })
    expect(match?.photos).toEqual([
      { url: "https://images.icecat.biz/a.jpg", sourceName: "Open Icecat" },
    ])
  })

  it("is empty when no source had details", () => {
    expect(
      outsideMatch(
        lookup({
          source: "shop",
          source_name: "shop records",
          variant_ids: ["v"],
        })
      )
    ).toBeNull()
  })
})

describe("listedName", () => {
  it("keeps a title that already names the brand", () => {
    expect(listedName(galaxy)).toBe("Samsung Galaxy S25")
  })

  it("puts the brand in front of a title or name without it", () => {
    expect(listedName({ ...galaxy, brand: "Apple", title: "iPhone 15" })).toBe(
      "Apple iPhone 15"
    )
    expect(
      listedName({ ...galaxy, brand: "Apple", name: "iPhone 15", title: null })
    ).toBe("Apple iPhone 15")
  })

  it("falls back to what the source gave", () => {
    expect(listedName({ ...galaxy, brand: null, title: "Galaxy S25" })).toBe(
      "Galaxy S25"
    )
    expect(listedName({ ...galaxy, name: null, title: null })).toBe("Samsung")
    expect(
      listedName({ ...galaxy, brand: null, name: null, title: null })
    ).toBe("")
  })
})

describe("sourceAtStart", () => {
  it("capitalizes a source name that opens a sentence", () => {
    expect(sourceAtStart("the TAC database")).toBe("The TAC database")
    expect(sourceAtStart("UPCitemdb")).toBe("UPCitemdb")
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
