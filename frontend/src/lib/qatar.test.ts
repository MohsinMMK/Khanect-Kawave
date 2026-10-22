import { afterEach, describe, expect, it } from "vite-plus/test"

import {
  formatQatar,
  formatShop,
  qatarWallToUtc,
  shopDay,
  shopToday,
  shopWallToUtc,
  utcToQatarWall,
  utcToShopWall,
} from "./qatar"
import { setShopLocation } from "./shop-location"

describe("qatar time", () => {
  it("converts a Qatar wall time to the UTC instant regardless of browser timezone and rejects blank or invalid ones", () => {
    // 23:00 in Qatar (UTC+3, no DST) is 20:00 UTC.
    expect(qatarWallToUtc("2026-10-01T23:00")).toBe("2026-10-01T20:00:00.000Z")
    // Explicit +03:00 offset: identical result under any process timezone
    // (this suite also runs under TZ=America/New_York).

    expect(() => qatarWallToUtc("  ")).toThrow()
    expect(() => qatarWallToUtc("not-a-date")).toThrow()
  })

  it("shows an instant as a round-tripping Qatar datetime-local value and formats instants in Asia/Qatar", () => {
    expect(utcToQatarWall(new Date("2026-10-01T20:00:00.000Z"))).toBe(
      "2026-10-01T23:00"
    )
    expect(utcToQatarWall(new Date("2026-10-01T22:30:00.000Z"))).toBe(
      "2026-10-02T01:30"
    )
    expect(
      qatarWallToUtc(utcToQatarWall(new Date("2026-10-01T22:30:00Z")))
    ).toBe("2026-10-01T22:30:00.000Z")

    expect(formatQatar("2026-10-01T20:00:00.000Z")).toContain("23:00")
  })
})

describe("shop time outside Qatar", () => {
  afterEach(() => setShopLocation(null))

  const newYork = {
    country_code: "US",
    time_zone: "America/New_York",
    base_currency: "USD",
    money_scale: 2,
  }

  it("uses the shop zone's own offset, daylight saving included", () => {
    setShopLocation(newYork)
    // Summer (UTC−4) and winter (UTC−5).
    expect(shopWallToUtc("2026-07-01T09:00")).toBe("2026-07-01T13:00:00.000Z")
    expect(shopWallToUtc("2026-12-01T09:00")).toBe("2026-12-01T14:00:00.000Z")
    expect(utcToShopWall(new Date("2026-12-01T14:00:00Z"))).toBe(
      "2026-12-01T09:00"
    )
    // 23:30 UTC on 1 Dec is still 1 Dec in New York, already 2 Dec in Qatar.
    expect(shopToday(new Date("2026-12-01T23:30:00Z"))).toBe("2026-12-01")
    expect(shopDay("2026-12-02T03:00:00Z")).toBe("2026-12-01")
    expect(formatShop("2026-12-01T14:00:00Z")).toContain("09:00")
  })

  it("reads skipped and repeated wall times as PostgreSQL does", () => {
    // 02:30 on 8 Mar 2026 does not exist in New York: the offset from before
    // the change (UTC−5) applies.
    expect(shopWallToUtc("2026-03-08T02:30", newYork.time_zone)).toBe(
      "2026-03-08T07:30:00.000Z"
    )
    // 01:30 on 1 Nov 2026 happens twice: the later one (UTC−5).
    expect(shopWallToUtc("2026-11-01T01:30", newYork.time_zone)).toBe(
      "2026-11-01T06:30:00.000Z"
    )
    expect(() => shopWallToUtc("2026-02-30T10:00")).toThrow()
  })

  it("keeps the Qatar default and old names for existing shops", () => {
    expect(shopToday(new Date("2026-12-01T23:30:00Z"))).toBe("2026-12-02")
    expect(qatarWallToUtc("2026-10-01T23:00")).toBe("2026-10-01T20:00:00.000Z")
  })
})
