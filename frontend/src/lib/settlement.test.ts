import { describe, expect, it } from "vite-plus/test"

import {
  EMPTY_SETTLEMENT,
  hasValidSettlements,
  settlementEntered,
} from "./settlement"

describe("hasValidSettlements", () => {
  it("rejects empty, zero, negative and card-without-reference drafts and accepts positive tender with a card reference", () => {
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

describe("settlementEntered", () => {
  it("ignores an automatically chosen till and counts any typed payment", () => {
    expect(settlementEntered(EMPTY_SETTLEMENT)).toBe(false)
    expect(
      settlementEntered({ ...EMPTY_SETTLEMENT, cash_session_id: "till-1" })
    ).toBe(false)
    expect(settlementEntered({ ...EMPTY_SETTLEMENT, cash: "  " })).toBe(false)
    expect(settlementEntered({ ...EMPTY_SETTLEMENT, on_account: "10" })).toBe(
      true
    )
    expect(
      settlementEntered({ ...EMPTY_SETTLEMENT, terminal_reference: "REF" })
    ).toBe(true)
  })
})
