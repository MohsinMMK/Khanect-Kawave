import { describe, expect, it } from "vite-plus/test"

import {
  productSpecKind,
  SPEC_NAMES,
  suggestedIdentifier,
} from "./product-spec-templates"

describe("productSpecKind", () => {
  it("reads a device's kind from its name, then its category", () => {
    expect(
      productSpecKind({
        kind: "device",
        productName: "MacBook Air 13-inch (M4)",
        categoryName: "",
      })
    ).toBe("laptop")
    expect(
      productSpecKind({
        kind: "device",
        productName: "Series 11",
        categoryName: "Smartwatches",
      })
    ).toBe("watch")
    expect(
      productSpecKind({
        kind: "device",
        productName: "Pixel 10 Pro",
        categoryName: "Smartphones",
      })
    ).toBe("phone")
    expect(
      productSpecKind({
        kind: "device",
        productName: "Steam Deck",
        categoryName: "",
      })
    ).toBe("device")
  })

  it("lets the product name win over its category for accessories", () => {
    expect(
      productSpecKind({
        kind: "accessory",
        productName: "Anker 737 Power Bank",
        categoryName: "Chargers",
      })
    ).toBe("power-bank")
    expect(
      productSpecKind({
        kind: "accessory",
        productName: "Extreme microSDXC",
        categoryName: "Storage",
      })
    ).toBe("memory-card")
    expect(
      productSpecKind({
        kind: "accessory",
        productName: "240W USB-C Charge Cable",
        categoryName: "",
      })
    ).toBe("cable")
    expect(
      productSpecKind({
        kind: "accessory",
        productName: "Flip 6",
        categoryName: "",
      })
    ).toBe("speaker")
    expect(
      productSpecKind({
        kind: "accessory",
        productName: "Lanyard",
        categoryName: "",
      })
    ).toBe("accessory")
  })

  it("has no specifications for services or before a type is chosen", () => {
    expect(
      productSpecKind({ kind: "service", productName: "", categoryName: "" })
    ).toBeNull()
    expect(
      productSpecKind({ kind: null, productName: "", categoryName: "" })
    ).toBeNull()
  })
})

describe("spec templates", () => {
  it("records laptops and watches by serial, others by IMEI", () => {
    expect(suggestedIdentifier("laptop")).toBe("serial")
    expect(suggestedIdentifier("watch")).toBe("serial")
    expect(suggestedIdentifier("phone")).toBe("imei")
    expect(suggestedIdentifier(null)).toBe("imei")
  })

  it("keeps every template within the 20 specification limit", () => {
    for (const names of Object.values(SPEC_NAMES)) {
      expect(names.length).toBeLessThanOrEqual(20)
      expect(new Set(names.map((name) => name.toLowerCase())).size).toBe(
        names.length
      )
    }
  })
})
