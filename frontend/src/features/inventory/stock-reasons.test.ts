import { describe, expect, it } from "vite-plus/test"

import {
  ADJUSTMENT_REASON_CODES,
  stockReasonName,
  stockReasonPickerOptions,
} from "./stock-reasons"

describe("stock reasons", () => {
  it("offers waste, staff meal and comp on stock corrections only", () => {
    const corrections = stockReasonPickerOptions(ADJUSTMENT_REASON_CODES).map(
      (option) => option.value
    )
    expect(corrections).toEqual(
      expect.arrayContaining(["waste", "staff_meal", "comp"])
    )
    const counts = stockReasonPickerOptions().map((option) => option.value)
    expect(counts).not.toContain("waste")
    expect(counts).not.toContain("staff_meal")
    expect(counts).not.toContain("comp")
    expect(counts).toContain("count_correction")
  })

  it("names the new reasons", () => {
    expect(stockReasonName("staff_meal")).toBe("Staff meal")
    expect(stockReasonName("comp")).toBe("Comp (given away)")
  })
})
