import { afterEach, describe, expect, it } from "vite-plus/test"
import { setShopLocation } from "@/lib/shop-location"
import { defaultQuoteValidUntil } from "./quote-issue-defaults"
import { currentValidUntil, defaultQuoteOffer } from "./quote-offer"

describe("quote offer defaults", () => {
  afterEach(() => setShopLocation(null))

  it("ends on the configured shop day, falls back to seven days", () => {
    // 8 Oct 2026 22:30 in Qatar (19:30 UTC).
    const now = Date.parse("2026-10-08T19:30:00Z")
    expect(defaultQuoteValidUntil(10, now)).toBe("2026-10-18T23:59")
    expect(defaultQuoteValidUntil(1, now)).toBe("2026-10-09T23:59")
    expect(defaultQuoteValidUntil(null, now)).toBe("2026-10-15T22:30")
    expect(defaultQuoteValidUntil(undefined, now)).toBe("2026-10-15T22:30")
    expect(
      defaultQuoteOffer(
        { quote_validity_days: 10, quote_default_terms: "50% deposit." },
        now
      )
    ).toEqual({
      validUntil: "2026-10-18",
      terms: "50% deposit.",
      reference: "",
    })
    expect(defaultQuoteOffer(null, now).terms).toBe("")
  })

  it("adds calendar days across a daylight saving change", () => {
    setShopLocation({
      country_code: "US",
      time_zone: "America/New_York",
      base_currency: "USD",
      money_scale: 2,
    })
    // 31 Oct 2026 00:30 in New York (EDT); clocks go back on 1 Nov, so 48
    // hours later is still 1 Nov on the wall clock.
    const now = Date.parse("2026-10-31T04:30:00Z")
    expect(defaultQuoteValidUntil(2, now)).toBe("2026-11-02T23:59")
    expect(defaultQuoteValidUntil(null, now)).toBe("2026-11-07T00:30")
  })
})

describe("currentValidUntil", () => {
  const now = Date.parse("2026-10-20T20:00:00Z") // 23:00 in Qatar

  it("keeps a Valid until day that is still running", () => {
    expect(currentValidUntil("2026-10-20", now)).toBe("2026-10-20")
    expect(currentValidUntil("2026-11-01", now)).toBe("2026-11-01")
  })

  it("treats a day that has ended, or no day, as unset", () => {
    expect(currentValidUntil("2026-10-19", now)).toBeNull()
    expect(
      currentValidUntil("2026-10-20", Date.parse("2026-10-20T21:00:00Z"))
    ).toBeNull()
    expect(currentValidUntil(null, now)).toBeNull()
    expect(currentValidUntil("", now)).toBeNull()
  })
})
