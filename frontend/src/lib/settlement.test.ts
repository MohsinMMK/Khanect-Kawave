import { describe, expect, it } from "vite-plus/test"

import { EMPTY_SETTLEMENT, hasValidSettlements } from "./settlement"

describe("hasValidSettlements", () => {
  it("rejects empty, zero, negative, and card-without-reference drafts", () => {
    expect(hasValidSettlements(EMPTY_SETTLEMENT, true)).toBe(false)
    expect(hasValidSettlements({ ...EMPTY_SETTLEMENT, cash: "0" }, true)).toBe(
      false
    )
    expect(hasValidSettlements({ ...EMPTY_SETTLEMENT, cash: "-1" }, true)).toBe(
      false
    )
    expect(hasValidSettlements({ ...EMPTY_SETTLEMENT, card: "1" }, true)).toBe(
      false
    )
  })

  it("accepts positive tender and card reference", () => {
    expect(hasValidSettlements({ ...EMPTY_SETTLEMENT, cash: "1" }, true)).toBe(
      true
    )
    expect(
      hasValidSettlements(
        { ...EMPTY_SETTLEMENT, card: "1", terminal_reference: "T-1" },
        true
      )
    ).toBe(true)
  })
})
