import { describe, expect, it } from "vite-plus/test"
import { displayQuantity } from "./display-quantity"

describe("displayQuantity", () => {
  it("displays quantities without numeric rounding", () => {
    for (const [raw, expected] of [
      ["1.0000", "1"],
      ["0.0000", "0"],
      ["0.1250", "0.125"],
      ["9999999999999999.1200", "9999999999999999.12"],
      ["invalid", "invalid"],
    ])
      expect(displayQuantity(raw)).toBe(expected)
  })
})
