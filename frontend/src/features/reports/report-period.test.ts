import { describe, expect, it } from "vite-plus/test"

import { presetDates } from "./report-period"

describe("report period presets", () => {
  // The caller passes the shop's business date from the server.
  const today = "2026-03-10"

  it("count back from the given business date", () => {
    expect(presetDates("all", today)).toEqual({ from: "", to: "" })
    expect(presetDates("today", today)).toEqual({ from: today, to: today })
    expect(presetDates("last-7", today)).toEqual({
      from: "2026-03-04",
      to: today,
    })
    expect(presetDates("last-30", today)).toEqual({
      from: "2026-02-09",
      to: today,
    })
    expect(presetDates("this-month", today)).toEqual({
      from: "2026-03-01",
      to: today,
    })
    expect(presetDates("last-month", today)).toEqual({
      from: "2026-02-01",
      to: "2026-02-28",
    })
  })

  it("cross a year end for Last month", () => {
    expect(presetDates("last-month", "2027-01-05")).toEqual({
      from: "2026-12-01",
      to: "2026-12-31",
    })
  })
})
