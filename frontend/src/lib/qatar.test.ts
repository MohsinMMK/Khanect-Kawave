import { describe, expect, it } from "vite-plus/test"

import { formatQatar, qatarWallToUtc } from "./qatar"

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

  it("formats instants in Asia/Qatar", () => {
    expect(formatQatar("2026-10-01T20:00:00.000Z")).toContain("23:00")
  })
})
