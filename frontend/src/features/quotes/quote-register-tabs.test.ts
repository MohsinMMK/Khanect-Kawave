import { afterEach, describe, expect, it } from "vite-plus/test"

import { setShopLocation } from "@/lib/shop-location"
import type { SalesWorkTotals } from "@/lib/types"

import type { QuoteQuery } from "./quote-register-source"
import { quoteQueryTotals } from "./quote-register-tabs"

describe("quoteQueryTotals", () => {
  afterEach(() => setShopLocation(null))

  it("adds a Kuwaiti shop's quotes exactly, to three decimals", () => {
    setShopLocation({
      country_code: "KW",
      time_zone: "Asia/Kuwait",
      base_currency: "KWD",
      money_scale: 3,
    })
    const none = { count: 0, total: "0.000" }
    const totals: SalesWorkTotals = {
      draft: { count: 1, total: "0.105" },
      issued: { count: 2, total: "0.200" },
      accepted: none,
      partially_fulfilled: none,
      fulfilled: none,
      cancelled: none,
      declined: none,
      expiring_soon: none,
      expired: none,
    }
    const query = { cpFilters: [], stage: undefined } as unknown as QuoteQuery
    expect(quoteQueryTotals(totals, query)).toEqual({
      count: 3,
      total: "0.305",
    })
  })
})
