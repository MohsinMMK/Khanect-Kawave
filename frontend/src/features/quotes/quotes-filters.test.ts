import { describe, expect, it } from "vite-plus/test"

import { quoteExpired } from "./quotes-filters"

const NOW = new Date("2026-11-16T10:00:00Z")

describe("quoteExpired", () => {
  it("trusts the server flag over the browser clock", () => {
    const pastByBrowser = {
      status: "issued",
      quote_state: "pending",
      expires_at: "2026-11-16T09:00:00Z",
    } as const
    expect(quoteExpired({ ...pastByBrowser, expired: false }, NOW)).toBe(false)
    const futureByBrowser = {
      status: "issued",
      quote_state: "pending",
      expires_at: "2026-11-17T09:00:00Z",
    } as const
    expect(quoteExpired({ ...futureByBrowser, expired: true }, NOW)).toBe(true)
  })

  it("falls back to expires_at when the row has no server flag", () => {
    const row = {
      status: "issued",
      quote_state: "pending",
      expires_at: "2026-11-16T09:00:00Z",
    } as const
    expect(quoteExpired(row, NOW)).toBe(true)
    expect(quoteExpired({ ...row, expires_at: null }, NOW)).toBe(false)
  })

  it("is never expired once the quote is no longer waiting", () => {
    expect(
      quoteExpired(
        {
          status: "accepted",
          quote_state: "accepted",
          expires_at: "2026-11-16T09:00:00Z",
          expired: true,
        },
        NOW
      )
    ).toBe(false)
  })
})
