import { describe, expect, it } from "vite-plus/test"
import { currentValidUntil } from "./quote-offer"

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
