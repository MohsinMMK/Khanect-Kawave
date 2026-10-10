import { describe, expect, it } from "vite-plus/test"
import { displayQuantity } from "./display-quantity"

describe("displayQuantity", () => {
  it.each([
    ["1.0000", "1"],
    ["0.0000", "0"],
    ["0.1250", "0.125"],
    ["9999999999999999.1200", "9999999999999999.12"],
    ["invalid", "invalid"],
  ])("displays %s as %s without numeric rounding", (raw, expected) => {
    expect(displayQuantity(raw)).toBe(expected)
  })
})
