import { describe, expect, it } from "vite-plus/test"
import { locationLabel } from "./location-label"

describe("locationLabel", () => {
  it("shows the seeded default as Main shop while it keeps its first name", () => {
    expect(
      locationLabel({
        id: "loc_current_shop",
        code: "MAIN",
        name: "Current shop",
      })
    ).toBe("Main shop")
    expect(locationLabel({ code: "MAIN", name: "Current shop" })).toBe(
      "Main shop"
    )
    expect(locationLabel({ name: "Current shop" })).toBe("Main shop")
  })

  it("keeps a renamed default and other locations by name, without the code", () => {
    expect(
      locationLabel({ id: "loc_current_shop", code: "MAIN", name: "Souq" })
    ).toBe("Souq")
    expect(
      locationLabel({ id: "loc_2", code: "STORE", name: "Current shop" })
    ).toBe("Current shop")
    expect(locationLabel({ code: "WH", name: "Warehouse" })).toBe("Warehouse")
  })

  it("falls back to the code, then a plain phrase", () => {
    expect(locationLabel({ code: "WH", name: "" })).toBe("WH")
    expect(locationLabel({})).toBe("Unknown location")
  })
})
