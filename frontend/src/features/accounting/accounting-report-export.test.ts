import { afterEach, describe, expect, it } from "vite-plus/test"

import { setShopLocation } from "@/lib/shop-location"

import {
  accountingReportSheet,
  reportCellText,
  reportCellValue,
} from "./accounting-report-export"

afterEach(() => setShopLocation(null))

function trialBalance(amount: string, zero: string) {
  return {
    accounts: [
      {
        account_id: "a1",
        code: "1000",
        name: "Cash",
        debit: amount,
        credit: zero,
        balance: amount,
      },
    ],
    total_debit: amount,
    total_credit: zero,
  }
}

describe("accounting report export amounts", () => {
  it("keeps a KWD amount exact for Excel and formats its text for the PDF", () => {
    setShopLocation({
      country_code: "KW",
      time_zone: "Asia/Kuwait",
      base_currency: "KWD",
      money_scale: 3,
    })
    const sheet = accountingReportSheet(
      "trial_balance",
      trialBalance("1250.505", "0.000")
    )
    const debit = sheet?.rows[0]?.[3]
    expect(reportCellValue(debit)).toBe(1250.505)
    expect(reportCellText(debit)).toBe("KWD 1,250.505")
    expect(reportCellText(sheet?.rows[0]?.[4])).toBe("KWD 0.000")
    expect(reportCellText(sheet?.rows[1]?.[0])).toBe("Total")
  })

  it("prints a JPY amount without decimals", () => {
    setShopLocation({
      country_code: "JP",
      time_zone: "Asia/Tokyo",
      base_currency: "JPY",
      money_scale: 0,
    })
    const sheet = accountingReportSheet(
      "trial_balance",
      trialBalance("1200", "0")
    )
    expect(reportCellValue(sheet?.rows[0]?.[3])).toBe(1200)
    expect(reportCellText(sheet?.rows[0]?.[3])).toBe("JPY 1,200")
  })

  it("keeps an amount beyond 15 digits as exact text in both", () => {
    const amount = "12345678901234567890.55"
    const sheet = accountingReportSheet(
      "trial_balance",
      trialBalance(amount, "0.00")
    )
    const debit = sheet?.rows[0]?.[3]
    expect(reportCellValue(debit)).toBe(amount)
    expect(reportCellText(debit)).toBe("QAR 12,345,678,901,234,567,890.55")
  })
})

describe("general ledger export", () => {
  it("prints the business date, not the UTC instant it was recorded", () => {
    // Recorded late on 31 Oct UTC, which is 1 Nov in the shop's time zone.
    const sheet = accountingReportSheet("general_ledger", [
      {
        transaction_date: "2026-11-01",
        transaction_sequence: 1,
        transaction_date_source: "explicit",
        posted_at: "2026-10-31T21:40:00Z",
        journal_id: "j1",
        document_id: "d1",
        account_id: "a1",
        debit: "10.00",
        credit: "0.00",
        memo: "Late sale",
      },
    ])
    expect(sheet?.headers[0]).toBe("Date")
    expect(sheet?.rows[0]?.[0]).toBe("1 Nov 2026")
  })
})
