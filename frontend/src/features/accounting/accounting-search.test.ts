import { describe, expect, it } from "vite-plus/test"

import {
  REPORT_SEARCH_VALUES,
  reportSearchPatch,
  searchReport,
  searchScope,
  validateAccountingSearch,
} from "./accounting-search"

describe("validateAccountingSearch", () => {
  it("opens Trial balance with nothing in the URL", () => {
    const search = validateAccountingSearch({})
    expect(searchReport(search)).toBe("trial_balance")
    expect(search.report).toBeUndefined()
    expect(searchScope(search)).toEqual({
      asOf: "",
      from: "",
      to: "",
      ledger: "",
    })
  })

  it("keeps a report's own scope and drops what it does not use", () => {
    expect(
      validateAccountingSearch({
        report: "profit_loss",
        from: "2026-01-01",
        to: "2026-01-31",
        asOf: "2026-01-31",
        ledger: "acc-opex",
        q: "Ali",
      })
    ).toEqual({
      report: "profit_loss",
      from: "2026-01-01",
      to: "2026-01-31",
    })
    expect(
      validateAccountingSearch({
        report: "balance_sheet",
        asOf: "2026-01-31",
        from: "2026-01-01",
      })
    ).toEqual({ report: "balance_sheet", asOf: "2026-01-31" })
    expect(
      validateAccountingSearch({
        report: "general_ledger",
        ledger: "acc-opex",
        from: "2026-01-01",
      })
    ).toEqual({
      report: "general_ledger",
      ledger: "acc-opex",
      from: "2026-01-01",
    })
    expect(
      validateAccountingSearch({ report: "receivables", q: "Ali" })
    ).toEqual({ report: "receivables", q: "Ali" })
  })

  it("names Trial balance by leaving the report out", () => {
    expect(
      validateAccountingSearch({ report: "trial_balance", asOf: "2026-01-31" })
    ).toEqual({ asOf: "2026-01-31" })
    expect(REPORT_SEARCH_VALUES).not.toContain("trial_balance")
  })

  it("drops an unknown report, malformed dates and a backwards range", () => {
    expect(validateAccountingSearch({ report: "cash_flow" })).toEqual({})
    expect(
      validateAccountingSearch({ report: "profit_loss", from: "31/01/2026" })
    ).toEqual({ report: "profit_loss" })
    expect(
      validateAccountingSearch({
        report: "profit_loss",
        from: "2026-02-01",
        to: "2026-01-01",
      })
    ).toEqual({ report: "profit_loss" })
  })

  it("leaves report keys out of the other sections", () => {
    expect(
      validateAccountingSearch({
        view: "accounts",
        q: "cash",
        report: "profit_loss",
        from: "2026-01-01",
      })
    ).toEqual({ view: "accounts", q: "cash" })
    expect(
      validateAccountingSearch({ task: "new-period", report: "stock" })
    ).toEqual({ task: "new-period" })
  })
})

describe("reportSearchPatch", () => {
  it("sets every report key so nothing from another report lingers", () => {
    expect(
      reportSearchPatch("balance_sheet", {
        asOf: "2026-01-31",
        from: "2026-01-01",
        to: "2026-01-31",
        ledger: "acc-opex",
      })
    ).toEqual({
      report: "balance_sheet",
      asOf: "2026-01-31",
      from: undefined,
      to: undefined,
      ledger: undefined,
      q: undefined,
    })
    expect(reportSearchPatch("trial_balance")).toEqual({
      report: undefined,
      asOf: undefined,
      from: undefined,
      to: undefined,
      ledger: undefined,
      q: undefined,
    })
  })
})
