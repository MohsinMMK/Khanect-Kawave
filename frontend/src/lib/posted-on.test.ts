import { describe, expect, it } from "vite-plus/test"

import { formatPostedOn, formatQatarPostedOn } from "./posted-on"

describe("formatPostedOn", () => {
  it("keeps the purchase reader and full bill on the same Qatar date across midnight", () => {
    expect(formatQatarPostedOn("2026-09-29T22:09:00Z")).toBe(
      "30 Sept 2026, 01:09"
    )
    expect(formatQatarPostedOn("invalid")).toBe("Date unavailable")
    expect(formatQatarPostedOn(null)).toBe("Date unavailable")

    expect(formatPostedOn("2026-01-01T00:00:00Z")).toBe("1 January 2026")
    expect(formatPostedOn("2026-09-15T18:22:33.123Z")).toBe("15 September 2026")
    expect(formatPostedOn("2026-01-01T00:00:00Z")).not.toContain("T")
    expect(formatPostedOn(null)).toBe("—")
  })

  it("uses the Qatar business date, not the UTC date, between 00:00 and 03:00 Qatar time", () => {
    // 02:18 on 21 Oct in Qatar is still 20 Oct in UTC.
    expect(formatPostedOn("2026-10-20T23:18:00Z")).toBe("21 October 2026")
    expect(formatPostedOn("2026-10-20T21:00:00Z")).toBe("21 October 2026")
    expect(formatPostedOn("2026-10-20T20:59:59Z")).toBe("20 October 2026")
    expect(formatPostedOn("2026-12-31T22:30:00+00:00")).toBe("1 January 2027")
    expect(formatPostedOn("2026-10-21")).toBe("21 October 2026")
    expect(formatPostedOn("invalid")).toBe("—")
  })
})
