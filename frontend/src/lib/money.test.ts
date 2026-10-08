import { describe, expect, it } from "vite-plus/test"

import {
  addMoney,
  addQuantity,
  allocateRemainingReceiptValue,
  formatQar,
  isWholeQuantity,
  moneyEqual,
  multiplyMoneyByQuantity,
  parsePercent,
  parseStaffMoney,
  percentOfMoney,
  quantityGreater,
  subMoney,
  subQuantity,
} from "./money"

describe("money strings", () => {
  it("adds scale-2 decimals without float", () => {
    expect(addMoney("10.10", "0.05")).toBe("10.15")
    expect(addMoney("999.99", "0.01")).toBe("1000.00")
  })

  it("subtracts and formats QAR", () => {
    expect(subMoney("3300.00", "100.00")).toBe("3200.00")
    expect(formatQar("3200.00")).toBe("QAR 3,200.00")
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
  it("parses non-negative percents with at most 2 decimals", () => {
    expect(parsePercent("10")).toBe("10.00")
    expect(parsePercent("12.5")).toBe("12.50")
    expect(parsePercent("-1")).toBeNull()
    expect(parsePercent("1.234")).toBeNull()
    expect(parsePercent("")).toBeNull()
  })

  it("converts a percent to money with half-away rounding like the server", () => {
    expect(percentOfMoney("100.00", "10")).toBe("10.00")
    expect(percentOfMoney("33.33", "12.5")).toBe("4.17")
    expect(percentOfMoney("0.05", "10")).toBe("0.01")
    expect(percentOfMoney("0.04", "10")).toBe("0.00")
    expect(percentOfMoney("250.00", "100")).toBe("250.00")
    expect(() => percentOfMoney("10", "5")).toThrow()
  })
})
