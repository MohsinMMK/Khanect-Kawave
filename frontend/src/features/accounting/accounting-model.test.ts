import { afterEach, describe, expect, it } from "vite-plus/test"

import { setShopLocation } from "@/lib/shop-location"

import {
  journalAmount,
  positiveAmount,
  validJournalSide,
} from "./accounting-model"

const KUWAIT = {
  country_code: "KW",
  time_zone: "Asia/Kuwait",
  base_currency: "KWD",
  money_scale: 3,
}
const JAPAN = {
  country_code: "JP",
  time_zone: "Asia/Tokyo",
  base_currency: "JPY",
  money_scale: 0,
}

afterEach(() => setShopLocation(null))

describe("journal amounts at the shop currency's minor units", () => {
  it("accepts one side above zero and the other zero in a QAR shop", () => {
    expect(journalAmount("")).toBe("0.00")
    expect(journalAmount(" 12.5 ")).toBe("12.50")
    expect(validJournalSide("12.50", "0.00")).toBe(true)
    expect(validJournalSide("", "3")).toBe(true)
    expect(validJournalSide("0.00", "0.00")).toBe(false)
    expect(validJournalSide("5.00", "5.00")).toBe(false)
    expect(validJournalSide("1.005", "0.00")).toBe(false)
    expect(validJournalSide("-5", "0")).toBe(false)
    expect(positiveAmount("0.01")).toBe(true)
    expect(positiveAmount("0")).toBe(false)
  })

  it("posts a three-decimal line in a KWD shop", () => {
    setShopLocation(KUWAIT)
    expect(journalAmount("")).toBe("0.000")
    expect(journalAmount("1.25")).toBe("1.250")
    expect(validJournalSide("1.250", "0.000")).toBe(true)
    expect(validJournalSide("0.005", "")).toBe(true)
    expect(validJournalSide("0.000", "0.000")).toBe(false)
    expect(validJournalSide("1.2505", "0.000")).toBe(false)
    expect(positiveAmount("0.001")).toBe(true)
    expect(positiveAmount("0.000")).toBe(false)
  })

  it("posts a whole-yen line in a JPY shop", () => {
    setShopLocation(JAPAN)
    expect(journalAmount("")).toBe("0")
    expect(validJournalSide("1200", "0")).toBe(true)
    expect(validJournalSide("", "500")).toBe(true)
    expect(validJournalSide("0", "0")).toBe(false)
    expect(validJournalSide("12.50", "0")).toBe(false)
    expect(positiveAmount("1")).toBe(true)
    expect(positiveAmount("0.50")).toBe(false)
  })
})
