import { describe, expect, it } from "vite-plus/test"

import { formatPostedOn, formatQatarPostedOn } from "./posted-on"

describe("formatPostedOn", () => {
  it("keeps the purchase reader and full bill on the same Qatar date across midnight", () => {
    expect(formatQatarPostedOn("2026-09-29T22:09:00Z")).toBe(
      "30 Sept 2026, 01:09"
    )
    expect(formatQatarPostedOn("invalid")).toBe("Date unavailable")
    expect(formatQatarPostedOn(null)).toBe("Date unavailable")
  })
  it("uses UTC calendar date not machine timestamp", () => {
    expect(formatPostedOn("2026-01-01T00:00:00Z")).toBe("1 January 2026")
    expect(formatPostedOn("2026-09-15T18:22:33.123Z")).toBe("15 September 2026")
    expect(formatPostedOn("2026-01-01T00:00:00Z")).not.toContain("T")
    expect(formatPostedOn(null)).toBe("—")
  })
})
