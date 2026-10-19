import { describe, expect, it } from "vite-plus/test"

import {
  ACCOUNT_REPORT_GROUPS,
  DEFAULT_ACCOUNT_REPORT_GROUP,
  reportGroupLabel,
} from "./account-report-groups"

describe("account report groups", () => {
  it("offers the built-in chart's groups and defaults to operating expenses", () => {
    expect(ACCOUNT_REPORT_GROUPS.map((group) => group.value)).toEqual([
      "current_assets",
      "current_liabilities",
      "equity",
      "income",
      "cogs",
      "operating_expenses",
    ])
    expect(
      ACCOUNT_REPORT_GROUPS.some(
        (group) => group.value === DEFAULT_ACCOUNT_REPORT_GROUP
      )
    ).toBe(true)
  })

  it("names known, older and unknown codes in plain words", () => {
    expect(reportGroupLabel("cogs")).toBe("Cost of sales")
    expect(reportGroupLabel("operating_expenses")).toBe("Operating expenses")
    expect(reportGroupLabel("operating_expense")).toBe("Operating expenses")
    expect(reportGroupLabel("fixed_assets")).toBe("Fixed assets")
    expect(reportGroupLabel("  ")).toBe("")
  })
})
