import { afterEach, describe, expect, it } from "vite-plus/test"

import {
  addMoney,
  addQuantity,
  allocateRemainingReceiptValue,
  averageMoney,
  divideMoney,
  compareMoney,
  displayQuantity,
  formatCount,
  formatMoney,
  isMoneyString,
  isWholeQuantity,
  moneyAtLeast,
  moneyEqual,
  moneyOf,
  moneyPositive,
  multiplyMoneyByQuantity,
  parsePercent,
  parseStaffMoney,
  percentOfMoney,
  shareOfMoney,
  splitMoneyEvenly,
  quantityForAmount,
  quantityGreater,
  subMoney,
  subQuantity,
  sumMoney,
  zeroMoney,
} from "./money"
import {
  DEFAULT_SHOP_LOCATION,
  setShopLocation,
  shopLocation,
} from "./shop-location"

describe("money strings", () => {
  it("adds and subtracts scale-2 decimals without float and formats QAR", () => {
    expect(addMoney("10.10", "0.05")).toBe("10.15")
    expect(addMoney("999.99", "0.01")).toBe("1000.00")

    expect(subMoney("3300.00", "100.00")).toBe("3200.00")
    expect(formatMoney("3200.00")).toBe("QAR 3,200.00")
    expect(formatCount(1250)).toBe("1,250")
  })

  it("rounds half away from zero on qty preview", () => {
    expect(multiplyMoneyByQuantity("1.00", "1.5")).toBe("1.50")
    expect(multiplyMoneyByQuantity("1.23", "1")).toBe("1.23")
  })

  it("allocates packed receipt value from remaining stock and exhausts final cents", () => {
    expect(allocateRemainingReceiptValue("10.00", "4", "12")).toBe("3.33")
    expect(allocateRemainingReceiptValue("6.67", "4", "8")).toBe("3.34")
    expect(allocateRemainingReceiptValue("3.33", "4", "4")).toBe("3.33")
  })

  it("adds and subtracts quantity at scale 4", () => {
    expect(isWholeQuantity("2")).toBe(true)
    expect(isWholeQuantity("2.0000")).toBe(true)
    expect(isWholeQuantity("2.0001")).toBe(false)
    expect(addQuantity("2", "1.5")).toBe("3.5000")
    expect(subQuantity("2.0000", "0.2500")).toBe("1.7500")
    expect(quantityGreater("3", "2.0000")).toBe(true)
  })

  it("normalizes staff money without floats and rejects invalid", () => {
    expect(parseStaffMoney("50")).toBe("50.00")
    expect(parseStaffMoney("50.0")).toBe("50.00")
    expect(parseStaffMoney("50.00")).toBe("50.00")
    expect(parseStaffMoney("050.00")).toBe("50.00")
    expect(parseStaffMoney("0.5")).toBe("0.50")
    expect(parseStaffMoney("50.001")).toBeNull()
    expect(parseStaffMoney("1e2")).toBeNull()
    expect(parseStaffMoney("1E+2")).toBeNull()
    expect(parseStaffMoney("50.")).toBeNull()
    expect(parseStaffMoney(".5")).toBeNull()
    expect(parseStaffMoney("abc")).toBeNull()
    expect(moneyEqual("050.00", "50.00")).toBe(true)
    expect(moneyEqual("50", "50.00")).toBe(true)
    expect(moneyEqual("50.001", "50.00")).toBe(false)
  })
})

describe("line discount percent", () => {
  it("parses non-negative percents with at most 2 decimals and converts them to money with half-away rounding like the server", () => {
    expect(parsePercent("10")).toBe("10.00")
    expect(parsePercent("12.5")).toBe("12.50")
    expect(parsePercent("-1")).toBeNull()
    expect(parsePercent("1.234")).toBeNull()
    expect(parsePercent("")).toBeNull()

    expect(percentOfMoney("100.00", "10")).toBe("10.00")
    expect(percentOfMoney("33.33", "12.5")).toBe("4.17")
    expect(percentOfMoney("0.05", "10")).toBe("0.01")
    expect(percentOfMoney("0.04", "10")).toBe("0.00")
    expect(percentOfMoney("250.00", "100")).toBe("250.00")
    expect(() => percentOfMoney("10", "5")).toThrow()
  })
})

describe("money at the shop currency's minor units", () => {
  afterEach(() => setShopLocation(null))

  it("keeps three decimals for a Kuwaiti shop and still reads two-decimal amounts", () => {
    setShopLocation({
      country_code: "KW",
      time_zone: "Asia/Kuwait",
      base_currency: "KWD",
      money_scale: 3,
    })
    expect(zeroMoney()).toBe("0.000")
    expect(isMoneyString("1.250")).toBe(true)
    expect(isMoneyString("0.00")).toBe(true)
    expect(isMoneyString("1.25")).toBe(true)
    expect(isMoneyString("1.2505")).toBe(false)
    expect(isMoneyString("1")).toBe(false)
    expect(parseStaffMoney("1.5")).toBe("1.500")
    expect(parseStaffMoney("1.2505")).toBeNull()
    expect(addMoney("0.00", "1.250")).toBe("1.250")
    expect(sumMoney(["0.125", "0.875"])).toBe("1.000")
    expect(multiplyMoneyByQuantity("0.333", "1.5")).toBe("0.500")
    expect(percentOfMoney("10.005", "10")).toBe("1.001")
    expect(allocateRemainingReceiptValue("10.000", "4", "12")).toBe("3.333")
    expect(formatMoney("1250.500")).toBe("KWD 1,250.500")
    expect(formatMoney("-3.000")).toBe("-KWD 3.000")
  })

  it("has no decimals for a Japanese shop", () => {
    setShopLocation({
      country_code: "JP",
      time_zone: "Asia/Tokyo",
      base_currency: "JPY",
      money_scale: 0,
    })
    expect(zeroMoney()).toBe("0")
    expect(isMoneyString("1200")).toBe(true)
    expect(isMoneyString("0.00")).toBe(true)
    expect(isMoneyString("12.50")).toBe(false)
    expect(parseStaffMoney("1200")).toBe("1200")
    expect(parseStaffMoney("12.5")).toBeNull()
    expect(addMoney("0.00", "1200")).toBe("1200")
    expect(multiplyMoneyByQuantity("333", "1.5")).toBe("500")
    expect(percentOfMoney("1005", "10")).toBe("101")
    expect(moneyPositive("1")).toBe(true)
    expect(moneyPositive("0")).toBe(false)
    expect(moneyAtLeast("1200", "1199")).toBe(true)
    expect(moneyEqual("1200", "1200.00")).toBe(true)
    expect(formatMoney("1250000")).toBe("JPY 1,250,000")
    expect(parsePercent("12.5")).toBe("12.50")
  })

  it("falls back to the Qatar default for a location the browser cannot use", () => {
    setShopLocation({
      country_code: "XX",
      time_zone: "Not/AZone",
      base_currency: "QAR",
      money_scale: 2,
    })
    expect(shopLocation()).toEqual(DEFAULT_SHOP_LOCATION)
    expect(formatMoney("3200.00")).toBe("QAR 3,200.00")
  })
})

describe("displayQuantity", () => {
  it("displays quantities without numeric rounding", () => {
    for (const [raw, expected] of [
      ["1.0000", "1"],
      ["0.0000", "0"],
      ["0.1250", "0.125"],
      ["9999999999999999.1200", "9999999999999999.12"],
      ["invalid", "invalid"],
    ])
      expect(displayQuantity(raw)).toBe(expected)
  })
})

describe("footer money helpers", () => {
  afterEach(() => setShopLocation(null))

  it("averages exactly, rounding half away from zero", () => {
    expect(averageMoney([])).toBeNull()
    expect(averageMoney(["0.10", "0.20", "0.05"])).toBe("0.12")
    expect(divideMoney("1792.00", 24)).toBe("74.67")
    expect(divideMoney("0.05", 2)).toBe("0.03")
    expect(divideMoney("10.00", 0)).toBeNull()
    expect(averageMoney(["0.01", "0.02"])).toBe("0.02")
    expect(averageMoney(["-0.01", "-0.02"])).toBe("-0.02")
  })

  it("compares amounts by value", () => {
    expect(compareMoney("10.00", "9.99")).toBe(1)
    expect(compareMoney("-1.00", "0.00")).toBe(-1)
    expect(compareMoney("2.50", "2.50")).toBe(0)
  })

  it("reads a cell's raw value as an amount", () => {
    expect(moneyOf("12.5")).toBe("12.50")
    expect(moneyOf(" 3.00 ")).toBe("3.00")
    expect(moneyOf(0.2)).toBe("0.20")
    expect(moneyOf(null)).toBeNull()
    expect(moneyOf("")).toBeNull()
    expect(moneyOf("n/a")).toBeNull()
    expect(moneyOf(Number.NaN)).toBeNull()
  })

  it("keeps a Kuwaiti shop's three decimals", () => {
    setShopLocation({
      country_code: "KW",
      time_zone: "Asia/Kuwait",
      base_currency: "KWD",
      money_scale: 3,
    })
    expect(moneyOf(1.25)).toBe("1.250")
    expect(averageMoney(["1.000", "2.001"])).toBe("1.501")
  })
})

describe("quantityForAmount", () => {
  afterEach(() => setShopLocation(null))

  it("finds the quantity a price comes to, rounded half up", () => {
    expect(quantityForAmount("10.00", "40.00", 4)).toBe("0.25")
    expect(quantityForAmount("7.50", "40.00", 4)).toBe("0.1875")
    expect(quantityForAmount("15.00", "5.00", 0)).toBe("3")
    expect(quantityForAmount("12.00", "5.00", 0)).toBe("2")
    expect(quantityForAmount("13.00", "5.00", 0)).toBe("3")
    expect(quantityForAmount("10.00", "3.00", 4)).toBe("3.3333")
    expect(quantityForAmount("1.00", "3.00", 2)).toBe("0.33")
  })

  it("refuses amounts that aren't positive or round to nothing", () => {
    expect(quantityForAmount("0.00", "5.00", 4)).toBeNull()
    expect(quantityForAmount("5.00", "0.00", 4)).toBeNull()
    expect(quantityForAmount("-5.00", "5.00", 4)).toBeNull()
    expect(quantityForAmount("abc", "5.00", 4)).toBeNull()
    expect(quantityForAmount("0.01", "500.00", 4)).toBeNull()
    expect(quantityForAmount("1.00", "5.00", 0)).toBeNull()
  })

  it("keeps decimals between none and four", () => {
    expect(quantityForAmount("10.00", "3.00", 9)).toBe("3.3333")
    expect(quantityForAmount("10.00", "4.00", -1)).toBe("3")
  })

  it("reads amounts at the shop currency's minor units", () => {
    setShopLocation({
      country_code: "KW",
      time_zone: "Asia/Kuwait",
      base_currency: "KWD",
      money_scale: 3,
    })
    expect(quantityForAmount("1.000", "2.000", 4)).toBe("0.5")
    expect(quantityForAmount("0.750", "1.500", 4)).toBe("0.5")
  })
})

describe("splitting a bill", () => {
  it("splits evenly with the leftover cents on the first shares", () => {
    expect(splitMoneyEvenly("100.00", 3)).toEqual(["33.34", "33.33", "33.33"])
    expect(splitMoneyEvenly("0.02", 3)).toEqual(["0.01", "0.01", "0.00"])
    expect(splitMoneyEvenly("90.00", 2)).toEqual(["45.00", "45.00"])
    expect(() => splitMoneyEvenly("10.00", 0)).toThrow()
    expect(() => splitMoneyEvenly("-1.00", 2)).toThrow()
  })

  it("takes a share in proportion, half away from zero", () => {
    expect(shareOfMoney("110.00", "30.00", "100.00")).toBe("33.00")
    expect(shareOfMoney("10.00", "1.00", "3.00")).toBe("3.33")
    expect(shareOfMoney("10.00", "2.00", "3.00")).toBe("6.67")
    expect(shareOfMoney("0.05", "1.00", "2.00")).toBe("0.03")
    expect(() => shareOfMoney("10.00", "1.00", "0.00")).toThrow()
  })
})
