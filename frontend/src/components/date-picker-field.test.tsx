import { describe, expect, it } from "vite-plus/test"

import { formatDateOnly, parseDateOnly } from "@/lib/date-only"

describe("date-only picker helpers", () => {
  it("round-trips a local calendar date without UTC conversion", () => {
    const parsed = parseDateOnly("2026-09-01")

    expect(parsed).toBeDefined()
    expect(parsed?.getHours()).toBe(12)
    expect(formatDateOnly(parsed!)).toBe("2026-09-01")
  })

  it("rejects invalid calendar dates", () => {
    expect(parseDateOnly("2026-02-30")).toBeUndefined()
    expect(parseDateOnly("01-09-2026")).toBeUndefined()
  })
})
