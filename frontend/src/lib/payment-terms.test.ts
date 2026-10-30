import { describe, expect, it } from "vite-plus/test"

import { MAX_PAYMENT_TERMS_DAYS, parseTermsDays } from "./payment-terms"

describe("parseTermsDays", () => {
  it("reads whole days up to ten years, blank as the default and anything else as unsaveable", () => {
    expect(parseTermsDays(" 45 ")).toBe(45)
    expect(parseTermsDays(String(MAX_PAYMENT_TERMS_DAYS))).toBe(3650)
    expect(parseTermsDays("  ")).toBeNull()
    expect(parseTermsDays("3651")).toBeUndefined()
    expect(parseTermsDays("4.5")).toBeUndefined()
    expect(parseTermsDays("-1")).toBeUndefined()
  })
})
