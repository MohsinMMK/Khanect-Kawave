import { afterEach, describe, expect, it } from "vite-plus/test"

import { setShopLocation } from "@/lib/shop-location"

import {
  differenceKind,
  noteCountsInvalid,
  noteTotal,
  tillNoteValues,
} from "./cash-shift"

const SHOPS = {
  KWD: { country_code: "KW", time_zone: "Asia/Kuwait", money_scale: 3 },
  JPY: { country_code: "JP", time_zone: "Asia/Tokyo", money_scale: 0 },
  BHD: { country_code: "BH", time_zone: "Asia/Bahrain", money_scale: 3 },
  INR: { country_code: "IN", time_zone: "Asia/Kolkata", money_scale: 2 },
  CHF: { country_code: "CH", time_zone: "Europe/Zurich", money_scale: 2 },
} as const

function shopIn(currency: keyof typeof SHOPS) {
  setShopLocation({ ...SHOPS[currency], base_currency: currency })
}

afterEach(() => setShopLocation(null))

describe("till notes follow the shop currency", () => {
  it("counts Qatari notes by default", () => {
    expect(tillNoteValues()).toContain("500.00")
    expect(noteTotal({ "500.00": "2", "0.25": "3" })).toBe("1000.75")
    expect(noteTotal({ "1.00": "0" })).toBe("0.00")
    expect(noteTotal({})).toBeNull()
  })

  it("counts fils at three decimals in a KWD shop", () => {
    shopIn("KWD")
    const values = tillNoteValues()
    expect(values).toContain("0.005")
    expect(values).toContain("20.000")
    expect(noteTotal({ "20.000": "1", "0.005": "3" })).toBe("20.015")
    expect(noteTotal({ "1.000": "0" })).toBe("0.000")
    expect(noteCountsInvalid({ "0.100": "1.5" })).toBe(true)
  })

  it("counts whole yen in a JPY shop", () => {
    shopIn("JPY")
    expect(tillNoteValues()).toEqual([
      "1",
      "5",
      "10",
      "50",
      "100",
      "500",
      "1000",
      "5000",
      "10000",
    ])
    expect(noteTotal({ "10000": "2", "1": "7" })).toBe("20007")
    expect(noteTotal({ "100": "0" })).toBe("0")
  })

  it("gives every listed currency notes valid at its minor units", () => {
    shopIn("BHD")
    expect(tillNoteValues()).toContain("0.025")
    shopIn("INR")
    expect(tillNoteValues()).toContain("500.00")
  })

  it("leaves only the counted total for a currency without a list or with one that does not fit the shop's minor units", () => {
    shopIn("CHF")
    expect(tillNoteValues()).toBeNull()
    expect(noteTotal({ "100.00": "1" })).toBeNull()
    expect(noteCountsInvalid({ "100.00": "x" })).toBe(false)
    setShopLocation({ ...SHOPS.JPY, base_currency: "KWD" })
    expect(tillNoteValues()).toBeNull()
  })
})

describe("till difference", () => {
  it("reads a zero difference at any minor units", () => {
    expect(differenceKind("0.00")).toEqual({ tone: "none" })
    shopIn("KWD")
    expect(differenceKind("0.000")).toEqual({ tone: "none" })
    expect(differenceKind("-0.250")).toEqual({
      tone: "short",
      amount: "0.250",
    })
    shopIn("JPY")
    expect(differenceKind("0")).toEqual({ tone: "none" })
    expect(differenceKind("300")).toEqual({ tone: "over", amount: "300" })
  })
})
