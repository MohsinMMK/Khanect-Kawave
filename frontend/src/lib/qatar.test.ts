import { describe, expect, it } from "vite-plus/test"

import { formatQatar, qatarWallToUtc, utcToQatarWall } from "./qatar"

describe("qatar time", () => {
  it("converts a Qatar wall time to the UTC instant regardless of browser timezone", () => {
    // 23:00 in Qatar (UTC+3, no DST) is 20:00 UTC.
    expect(qatarWallToUtc("2026-10-01T23:00")).toBe("2026-10-01T20:00:00.000Z")
    // Explicit +03:00 offset: identical result under any process timezone
    // (this suite also runs under TZ=America/New_York).
  })

  it("rejects blank or invalid wall times", () => {
    expect(() => qatarWallToUtc("  ")).toThrow()
    expect(() => qatarWallToUtc("not-a-date")).toThrow()
  })

  it("shows an instant as a Qatar datetime-local value that round-trips", () => {
    expect(utcToQatarWall(new Date("2026-10-01T20:00:00.000Z"))).toBe(
      "2026-10-01T23:00"
    )
    expect(utcToQatarWall(new Date("2026-10-01T22:30:00.000Z"))).toBe(
      "2026-10-02T01:30"
    )
    expect(
      qatarWallToUtc(utcToQatarWall(new Date("2026-10-01T22:30:00Z")))
    ).toBe("2026-10-01T22:30:00.000Z")
  })

  it("formats instants in Asia/Qatar", () => {
    expect(formatQatar("2026-10-01T20:00:00.000Z")).toContain("23:00")
  })
})
